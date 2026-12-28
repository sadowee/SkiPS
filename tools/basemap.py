"""Turn the raw downloads into app/map/ (vector tiles) and app/terrain/ (heights).

Usage: python3 tools/basemap.py <raw folder>      (filled by tools/fetch.py; app/data.json from tools/build.py first)
Needs numpy and Pillow; runs on 4 processes. Reads its own tiles back as a self-check.
app/map/overview.bin holds zoom 8 to 11, app/map/12/<x>-<y>.bin one zoom 12 tile with its zoom 13 and 14 children.
A file is gzip of: uint32 LE header length, header JSON {"z/x/y": [offset, length]} with offsets from the
header's end, then Mapbox Vector Tiles with one layer "base". A tile with nothing in it has length 0.
app/terrain/{10,11,12}/x/y.png: terrarium, heights rounded to 0.25 m.
"""
import collections, gzip, json, math, multiprocessing, shutil, struct, sys
from pathlib import Path
import numpy as np
from PIL import Image
from fetch import rectangle

app = Path(__file__).resolve().parent.parent / "app"
EXTENT, BUFFER = 4096, 64
AROUND = 40075016 * math.cos(math.radians(46.55))  # metres for one whole turn of the map square
# Per zoom: simplification tolerance and smallest polygon worth keeping, in metres and square metres.
TOL = {8: 120, 9: 60, 10: 30, 11: 15, 12: 7, 13: 3, 14: 1.3}
MIN_AREA = {8: 250_000, 9: 80_000, 10: 25_000, 11: 8_000, 12: 2_000, 13: 300, 14: 1}
ROADS = {**dict.fromkeys(("primary", "secondary"), 1),
         **dict.fromkeys(("tertiary", "unclassified", "residential", "living_street"), 2),
         **dict.fromkeys(("service", "track"), 3)}
POLYGONS = ("rock", "ice", "wood", "town", "water", "building")

# --- geometry: points are (x, y) on the Web Mercator square, 0 to 1, y growing southwards ---
def project(g):
    return [((p["lon"] + 180) / 360, (1 - math.asinh(math.tan(math.radians(p["lat"]))) / math.pi) / 2) for p in g]

def kind(t):
    n = t.get("natural")
    if "building" in t: return "building"
    if n == "water": return "water"
    if n == "glacier": return "ice"
    if n in ("scree", "bare_rock"): return "rock"
    if n == "wood" or t.get("landuse") == "forest": return "wood"
    if t.get("landuse") == "residential": return "town"

dropped = 0
def stitch(parts):
    """Join way pieces, in any order and direction, into closed rings."""
    global dropped
    ends = collections.defaultdict(list)
    for i, p in enumerate(parts):
        if len(p) > 1: ends[p[0]].append(i); ends[p[-1]].append(i)
    rings, used = [], set()
    for i, p in enumerate(parts):
        if i in used or len(p) < 2: continue
        used.add(i)
        r = list(p)
        while r[0] != r[-1]:
            j = next((j for j in ends[r[-1]] if j not in used), None)
            if j is None:
                dropped += 1
                break
            used.add(j)
            r += (parts[j] if parts[j][0] == r[-1] else parts[j][::-1])[1:]
        if r[0] == r[-1] and len(r) >= 4: rings.append(r)
    return rings

def area(r): return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:])) / 2

def inside(p, r):
    x, y = p
    return sum((a[1] > y) != (b[1] > y) and x < a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]) for a, b in zip(r, r[1:])) % 2 == 1

def clip_ring(r, box):
    W, S, E, N = box  # x0, y0, x1, y1
    r = r[:-1]
    for axis, lim, sign in ((0, W, 1), (0, E, -1), (1, S, 1), (1, N, -1)):
        if not r: break
        new = []
        a = r[-1]
        ia = (a[axis] - lim) * sign >= 0
        for b in r:
            ib = (b[axis] - lim) * sign >= 0
            if ia != ib:
                f = (lim - a[axis]) / (b[axis] - a[axis])
                c = [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])]
                c[axis] = lim
                new.append(tuple(c))
            if ib: new.append(b)
            a, ia = b, ib
        r = new
    return r + r[:1]

def clip_line(line, box):
    """Liang-Barsky per segment; a line leaving the box is split."""
    W, S, E, N = box
    parts, cur = [], []
    for a, b in zip(line, line[1:]):
        d = (b[0] - a[0], b[1] - a[1])
        t0, t1 = 0, 1
        for p, q in ((-d[0], a[0] - W), (d[0], E - a[0]), (-d[1], a[1] - S), (d[1], N - a[1])):
            if p < 0: t0 = max(t0, q / p)
            elif p > 0: t1 = min(t1, q / p)
            elif q < 0: t1 = -1
        if t0 <= t1:
            c, e = ((a[0] + t * d[0], a[1] + t * d[1]) if 0 < t < 1 else (a if t == 0 else b) for t in (t0, t1))
            if not cur or cur[-1] != c:
                parts.append(cur); cur = [c]
            cur.append(e)
    return [p for p in parts + [cur] if len(p) > 1]

def simplify(line, tol):
    """Douglas-Peucker. A closed ring splits at its farthest point by itself."""
    if len(line) < 3: return line
    p = np.array(line)
    keep = np.zeros(len(p), bool)
    keep[[0, -1]] = True
    todo = [(0, len(p) - 1)]
    while todo:
        i, j = todo.pop()
        if j - i < 2: continue
        a, d = p[i], p[j] - p[i]
        q = p[i + 1:j] - a
        t = np.clip(q @ d / (d @ d or 1), 0, 1)
        e = q - t[:, None] * d
        dist = e[:, 0] ** 2 + e[:, 1] ** 2
        k = int(dist.argmax())
        if dist[k] > tol * tol:
            k += i + 1
            keep[k] = True
            todo += [(i, k), (k, j)]
    return [x for x, k in zip(line, keep) if k]

def bbox(pts):
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)

# --- features: (k, extra properties, geometry type 1 point / 2 line / 3 polygon, parts, bbox) ---
# A polygon's parts are [outer, hole, ...]; multipolygons become several features.
def read(raw):
    elements = {}
    for f in sorted((raw / "base").glob("*.json")):
        for e in json.loads(f.read_text())["elements"]:
            elements[e["type"], e["id"]] = e
    x0, x1, y0, y1 = rectangle()
    edge = (x0 / 4096, y0 / 4096, (x1 + 1) / 4096, (y1 + 1) / 4096)
    out = []
    def add(k, props, gtype, parts):
        out.append((k, props, gtype, parts, bbox(parts[0])))
    for e in elements.values():
        t = e.get("tags", {})
        if e["type"] == "node":
            name = t.get("name:it") or t.get("name")
            if t.get("natural") == "peak" and name:
                p = project([e])[0]
                if edge[0] <= p[0] <= edge[2] and edge[1] <= p[1] <= edge[3]:
                    props = {"name": name}
                    try: props["ele"] = float(t["ele"].replace(",", ".").removesuffix("m"))
                    except (KeyError, ValueError): pass
                    add("peak", props, 1, [[p]])
            continue
        hw, ww, k = ROADS.get(t.get("highway")), t.get("waterway"), kind(t)
        if k:
            if e["type"] == "way":
                outers, inners = stitch([project(e["geometry"])]), []
            else:
                outers, inners = (stitch([project(m["geometry"]) for m in e["members"]
                                          if m["type"] == "way" and m.get("geometry") and (m.get("role") == "inner") == hole])
                                  for hole in (False, True))
            holes = collections.defaultdict(list)
            for h in inners:
                # majority vote, so a hole touching its outer ring is still placed
                owners = [i for i, o in enumerate(outers) if sum(inside(p, o) for p in h) * 2 > len(h)]
                if owners:
                    h = clip_ring(h, edge)
                    if len(h) >= 4: holes[min(owners, key=lambda i: abs(area(outers[i])))].append(h)
            for i, r in enumerate(outers):
                r = clip_ring(r, edge)
                if len(r) >= 4: add(k, {}, 3, [r, *holes[i]])
        elif e["type"] == "way" and (ww in ("river", "stream") or hw):
            for part in clip_line(project(e["geometry"]), edge):
                if hw:
                    add("road", {"c": hw, **({"name": t["name"]} if "name" in t else {})}, 2, [part])
                else:
                    add("stream", {"big": True} if ww == "river" else {}, 2, [part])
    return out

def shown(k, props, z):
    if k == "building": return z >= 13
    if k == "road": return z >= (13 if props["c"] == 3 else 11 if props["c"] == 2 else 8)
    if k == "stream": return "big" in props or z >= 12
    if k == "peak": return z >= 12
    return True

def at_zoom(features, z):
    """Features as they look at zoom z: filtered and simplified."""
    tol, small = TOL[z] / AROUND, MIN_AREA[z] / AROUND ** 2
    out = []
    for k, props, gtype, parts, box in features:
        if not shown(k, props, z): continue
        t = tol * .3 if k == "building" else tol
        if gtype == 3:
            if (box[2] - box[0]) * (box[3] - box[1]) < small or abs(area(parts[0])) < small: continue
            parts = [s for i, r in enumerate(parts)
                     if (not i or abs(area(r)) >= small) and len(s := simplify(r, t)) >= 4]
            if not parts: continue
        elif gtype == 2:
            parts = [simplify(parts[0], t)]
        out.append((k, props, gtype, parts, box))
    return out

# --- Mapbox Vector Tile ---
def varint(n):
    out = bytearray()
    while n > 127:
        out.append(n & 127 | 128); n >>= 7
    out.append(n)
    return bytes(out)

def field(num, data):
    """Length-delimited field for bytes, varint field for an int."""
    if isinstance(data, int): return varint(num << 3) + varint(data)
    return varint(num << 3 | 2) + varint(len(data)) + data

def commands(gtype, parts):
    out, x, y = [], 0, 0
    def go(pts):
        nonlocal x, y
        for px, py in pts:
            for d in (px - x, py - y): out.append(d * 2 if d >= 0 else -d * 2 - 1)
            x, y = px, py
    if gtype == 1:
        out.append(1 | len(parts) << 3)
        go([p[0] for p in parts])
        return out
    for p in parts:
        if gtype == 3: p = p[:-1]
        out.append(1 | 1 << 3); go(p[:1])
        out.append(2 | (len(p) - 1) << 3); go(p[1:])
        if gtype == 3: out.append(7 | 1 << 3)
    return out

def encode(groups):
    """groups: {(properties as tuple of pairs, geometry type): [parts]}"""
    if not groups: return b""
    keys, values, body = {}, {}, bytearray()
    for (props, gtype), parts in groups.items():
        tags = []
        for key, v in props:
            tags.append(keys.setdefault(key, len(keys)))
            tags.append(values.setdefault((type(v), v), len(values)))
        body += field(2, field(2, b"".join(map(varint, tags))) + field(3, gtype)
                      + field(4, b"".join(map(varint, commands(gtype, parts)))))
    layer = field(15, 2) + field(1, b"base") + bytes(body)
    for key in keys: layer += field(3, key.encode())
    for t, v in values:
        layer += field(4, field(1, v.encode()) if t is str else field(7, 1) if t is bool else
                       field(5, v) if t is int else varint(3 << 3 | 1) + struct.pack("<d", v))
    layer += field(5, EXTENT)
    return field(3, layer)

def ints(points, z, x, y):
    n = 2 ** z
    out = []
    for px, py in points:
        p = (round((px * n - x) * EXTENT), round((py * n - y) * EXTENT))
        if not out or p != out[-1]: out.append(p)
    return out

def tile(features, z, x, y):
    n, b = 2 ** z, BUFFER / EXTENT
    box = ((x - b) / n, (y - b) / n, (x + 1 + b) / n, (y + 1 + b) / n)
    groups = collections.defaultdict(list)
    for k, props, gtype, parts, (ax, ay, bx, by) in features:
        if bx < box[0] or ax > box[2] or by < box[1] or ay > box[3]: continue
        within = ax >= box[0] and bx <= box[2] and ay >= box[1] and by <= box[3]
        key = (("k", k), *props.items()), gtype
        if gtype == 1:
            groups[key].append(ints(parts[0], z, x, y))
        elif gtype == 2:
            for part in [parts[0]] if within else clip_line(parts[0], box):
                q = ints(part, z, x, y)
                if len(q) > 1: groups[key].append(q)
        else:
            for i, r in enumerate(parts):
                q = ints(r if within else clip_ring(r, box), z, x, y)
                a = area(q) if len(q) >= 4 else 0
                if not a:
                    if not i: break  # no outline, so no holes either
                    continue
                groups[key].append(q if (a > 0) == (not i) else q[::-1])  # outlines positive, holes negative
    # the drawing order inside one tile does not matter: every kind has its own map layer
    return encode({k: v for k, v in groups.items() if v})

def pack(path, tiles):
    head, body = {}, bytearray()
    for name, data in tiles.items():
        head[name] = [len(body), len(data)]
        body += data
    h = json.dumps(head, separators=(",", ":")).encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(struct.pack("<I", len(h)) + h + body, 9, mtime=0))

# --- cells, in worker processes ---
LEVELS = {}   # zoom -> features, inherited by the forked workers
BUCKETS = {}  # zoom -> (x, y) of a zoom 12 tile -> features touching it

def cell(xy):
    x, y = xy
    tiles = {}
    for z in (12, 13, 14):
        near, f = BUCKETS[z].get(xy, []), 2 ** (z - 12)
        for i in range(x * f, (x + 1) * f):
            for j in range(y * f, (y + 1) * f):
                tiles[f"{z}/{i}/{j}"] = tile(near, z, i, j)
    pack(app / "map" / "12" / f"{x}-{y}.bin", tiles)

# --- terrain ---
def decode_heights(path):
    a = np.asarray(Image.open(path).convert("RGB"), float)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

def terrain(raw):
    for z in (10, 11, 12): shutil.rmtree(app / "terrain" / str(z), ignore_errors=True)
    x0, x1, y0, y1 = rectangle()
    H = np.block([[decode_heights(raw / "dem" / "12" / f"{x}-{y}.png") for x in range(x0, x1 + 1)] for y in range(y0, y1 + 1)])
    for z in (12, 11, 10):
        if z < 12:  # pad to whole parent tiles with the nearest edge height, then average 2x2
            H = np.pad(H, ((y0 % 2 * 256, (1 - y1 % 2) * 256), (x0 % 2 * 256, (1 - x1 % 2) * 256)), mode="edge")
            H = (H[::2, ::2] + H[1::2, ::2] + H[::2, 1::2] + H[1::2, 1::2]) / 4
            x0, x1, y0, y1 = x0 // 2, x1 // 2, y0 // 2, y1 // 2
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                v = np.round((H[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] + 32768) * 4).astype(np.int64)
                p = app / "terrain" / str(z) / str(x) / f"{y}.png"
                p.parent.mkdir(parents=True, exist_ok=True)
                Image.fromarray(np.stack([v >> 10, v >> 2 & 255, (v & 3) << 6], -1).astype("uint8")).save(p, optimize=True)
        print(f"terrain z{z}: {H.min():.0f}-{H.max():.0f} m", flush=True)

# --- self-check: read the tiles back ---
def read_varint(b, i):
    n = s = 0
    while True:
        n |= (b[i] & 127) << s; s += 7; i += 1
        if b[i - 1] < 128: return n, i

def fields(b):
    i = 0
    while i < len(b):
        tag, i = read_varint(b, i)
        if tag & 7 == 0: v, i = read_varint(b, i)
        elif tag & 7 == 1: v, i = b[i:i + 8], i + 8
        else:
            n, i = read_varint(b, i)
            v, i = b[i:i + n], i + n
        yield tag >> 3, v

def packed(b):
    i = 0
    while i < len(b):
        n, i = read_varint(b, i)
        yield n

def decode(data):
    """A tile as [(properties, geometry type, parts)]."""
    out = []
    for num, layer in fields(data):
        assert num == 3
        fs = list(fields(layer))
        assert dict(fs)[15] == 2 and dict(fs)[1] == b"base" and dict(fs)[5] == EXTENT
        keys = [v.decode() for n, v in fs if n == 3]
        values = []
        for n, v in fs:
            if n == 4:
                (t, raw), = fields(v)
                values.append(raw.decode() if t == 1 else struct.unpack("<d", raw)[0] if t == 3 else bool(raw) if t == 7 else raw)
        for n, f in fs:
            if n != 2: continue
            f = dict(fields(f))
            tags, cmds = list(packed(f[2])), list(packed(f[4]))
            props = {keys[a]: values[b] for a, b in zip(tags[::2], tags[1::2])}
            parts, x, y, i = [], 0, 0, 0
            while i < len(cmds):
                cmd, count = cmds[i] & 7, cmds[i] >> 3; i += 1
                if cmd == 7:
                    parts[-1].append(parts[-1][0])
                    continue
                for _ in range(count):
                    x += cmds[i] >> 1 ^ -(cmds[i] & 1); y += cmds[i + 1] >> 1 ^ -(cmds[i + 1] & 1); i += 2
                    if cmd == 1: parts.append([])
                    parts[-1].append((x, y))
            out.append((props, f[3], parts))
    return out

def unpack(path):
    b = gzip.decompress(path.read_bytes())
    n = struct.unpack("<I", b[:4])[0]
    head, body = json.loads(b[4:4 + n]), b[4 + n:]
    assert sum(l for _, l in head.values()) == len(body), path
    return {k: body[o:o + l] for k, (o, l) in head.items()}

def check(path):
    count = collections.Counter()
    for name, data in unpack(path).items():
        for props, gtype, parts in decode(data):
            count[props["k"]] += len(parts)
            assert all(-BUFFER <= v <= EXTENT + BUFFER for p in parts for q in p for v in q) or gtype == 1, (path, name, "outside")
            if gtype == 3:
                assert area(parts[0]) > 0 and all(len(r) >= 4 and r[0] == r[-1] and area(r) for r in parts), (path, name, "ring")
            if gtype == 2: assert all(len(p) > 1 for p in parts), (path, name, "line")
    return count

def main(raw):
    data = json.loads((app / "data.json").read_text())
    terrain(raw)
    features = read(raw)
    print(len(features), "features, rings dropped:", dropped, dict(collections.Counter(f[0] for f in features)), flush=True)
    for z in (14, 13, 12):  # each from the one before, which is far quicker
        LEVELS[z] = at_zoom(LEVELS.get(z + 1, features), z)
    for z in (11, 10, 9, 8):
        LEVELS[z] = at_zoom(LEVELS[z + 1], z)
    x0, x1, y0, y1 = rectangle()
    b = BUFFER / EXTENT / 4096
    for z in (12, 13, 14):
        BUCKETS[z] = collections.defaultdict(list)
        for f in LEVELS[z]:
            ax, ay, bx, by = f[4]
            for x in range(max(x0, int((ax - b) * 4096)), min(x1, int((bx + b) * 4096)) + 1):
                for y in range(max(y0, int((ay - b) * 4096)), min(y1, int((by + b) * 4096)) + 1):
                    BUCKETS[z][x, y].append(f)
    shutil.rmtree(app / "map", ignore_errors=True)
    overview = {}
    for z in (8, 9, 10, 11):
        f = 2 ** (12 - z)
        for x in range(x0 // f, x1 // f + 1):
            for y in range(y0 // f, y1 // f + 1):
                overview[f"{z}/{x}/{y}"] = tile(LEVELS[z], z, x, y)
    pack(app / "map" / "overview.bin", overview)
    print("overview done", flush=True)
    first = [tuple(map(int, c.split("-"))) for c in data["valleys"][2]["cells"]]  # Alta Badia
    rest = [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1) if (x, y) not in first]
    with multiprocessing.get_context("fork").Pool(4) as pool:
        pool.map(cell, first)
        print("Alta Badia cells done", flush=True)
        pool.map(cell, rest, chunksize=1)
        print("all cells done", flush=True)
        count = sum(pool.map(check, sorted((app / "map").rglob("*.bin"))), collections.Counter())
    missing = {"wood", "rock", "ice", "town", "water", "building", "stream", "road", "peak"} - set(count)
    assert not missing, f"missing {missing}"
    print("read back:", dict(count))

    size = lambda paths: sum(p.stat().st_size for p in paths) / 1e6
    terr = lambda z: (app / "terrain" / str(z)).rglob("*.png")
    core = [app / "map" / "overview.bin", *terr(10), *terr(11)]
    print(f"core (overview + terrain 10, 11): {size(core):.2f} MB, of which overview {size(core[:1]):.2f}")
    print(f"total map + terrain: {size([*(app / 'map').rglob('*.bin'), *(app / 'terrain').rglob('*.png')]):.2f} MB")
    for v in data["valleys"]:
        cells = size(app / "map" / "12" / f"{c}.bin" for c in v["cells"])
        dem = size(app / "terrain" / "12" / c.split("-")[0] / f"{c.split('-')[1]}.png" for c in v["cells"])
        print(f"  {v['id']:>2} {v['name']:<40} {len(v['cells']):>3} cells: map {cells:.2f} + terrain {dem:.2f} = {cells + dem:.2f} MB")

if __name__ == "__main__":
    main(Path(sys.argv[1]))
