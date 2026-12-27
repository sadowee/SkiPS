"""Turn OpenStreetMap and elevation files into app/basemap.geojson and app/terrain/.

Usage: python3 tools/basemap.py <base folder> <elevation tile folder>
Inputs: Overpass API JSON ("out geom") and AWS "terrarium" zoom-13 tiles named x-y.png.
"""
import collections, json, math, shutil, sys
from pathlib import Path
import numpy as np
from PIL import Image

base, dem = map(Path, sys.argv[1:3])
out = Path(__file__).resolve().parent.parent / "app"
Z, X0, X1, Y0, Y1 = 13, 4364, 4368, 2893, 2897  # tiles covering Alta Badia
S, W, N, E = 46.49, 11.78, 46.63, 12.00
MY, MX = 111320, 111320 * math.cos(math.radians(46.56))  # metres per degree
ROADS = {**dict.fromkeys(("primary", "secondary"), 1),
         **dict.fromkeys(("tertiary", "unclassified", "residential", "living_street"), 2),
         **dict.fromkeys(("service", "track"), 3)}

# Points are (lon, lat) from here on.
def pts(g): return [(p["lon"], p["lat"]) for p in g]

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
    rings, left = [], [p for p in parts if len(p) > 1]
    while left:
        r = list(left.pop())
        while r[0] != r[-1]:
            for i, p in enumerate(left):
                if r[-1] in (p[0], p[-1]):
                    r += (p if p[0] == r[-1] else p[::-1])[1:]
                    del left[i]
                    break
            else:
                dropped += 1
                break
        if r[0] == r[-1] and len(r) >= 4: rings.append(r)
    return rings

def area(r): return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:])) / 2

def inside(p, r):
    x, y = p
    return sum((a[1] > y) != (b[1] > y) and x < a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]) for a, b in zip(r, r[1:])) % 2 == 1

def clip_ring(r):
    r = r[:-1]
    for axis, lim, sign in ((0, W, 1), (0, E, -1), (1, S, 1), (1, N, -1)):
        new = []
        for a, b in zip(r[-1:] + r[:-1], r):
            ia, ib = (a[axis] - lim) * sign >= 0, (b[axis] - lim) * sign >= 0
            if ia != ib:
                f = (lim - a[axis]) / (b[axis] - a[axis])
                c = [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])]
                c[axis] = lim
                new.append(tuple(c))
            if ib: new.append(b)
        r = new
    return r + r[:1]

def clip_line(line):
    """Liang-Barsky per segment; a line leaving the box is split."""
    parts, cur = [], []
    for a, b in zip(line, line[1:]):
        d = (b[0] - a[0], b[1] - a[1])
        t0, t1 = 0, 1
        for p, q in ((-d[0], a[0] - W), (d[0], E - a[0]), (-d[1], a[1] - S), (d[1], N - a[1])):
            if p < 0: t0 = max(t0, q / p)
            elif p > 0: t1 = min(t1, q / p)
            elif q < 0: t1 = -1
        if t0 <= t1:
            c, e = ((min(max(a[0] + t * d[0], W), E), min(max(a[1] + t * d[1], S), N)) for t in (t0, t1))
            if not cur or cur[-1] != c:
                parts.append(cur); cur = [c]
            cur.append(e)
    return [p for p in parts + [cur] if len(p) > 1]

def simplify(line, tol):
    """Douglas-Peucker, tolerance in metres. A closed ring splits at its farthest point by itself."""
    p = np.array(line) * (MX, MY)
    keep = np.zeros(len(p), bool)
    keep[[0, -1]] = True
    todo = [(0, len(p) - 1)]
    while todo:
        i, j = todo.pop()
        if j - i < 2: continue
        a, d = p[i], p[j] - p[i]
        q = p[i + 1:j] - a
        t = np.clip(q @ d / (d @ d or 1), 0, 1)
        dist = np.hypot(*(q - t[:, None] * d).T)
        k = int(dist.argmax())
        if dist[k] > tol:
            k += i + 1
            keep[k] = True
            todo += [(i, k), (k, j)]
    return [x for x, k in zip(line, keep) if k]

def rounded(line):
    r = [(round(x, 6), round(y, 6)) for x, y in line]
    return [p for i, p in enumerate(r) if not i or p != r[i - 1]]

def finish_ring(r, tol, ccw):
    r = clip_ring(r)
    if len(r) < 4: return None
    s = rounded(simplify(r, tol))
    if len(s) < 4 or not area(s): s = rounded(r)
    if len(s) < 4 or abs(area(s)) * MX * MY < 1: return None  # slivers left by clipping
    return s if (area(s) > 0) == ccw else s[::-1]

elements = {}
for name in ("wood", "rock", "water", "building", "road", "peak"):
    for e in json.loads((base / f"{name}.json").read_text())["elements"]:
        elements[e["type"], e["id"]] = e

features = []
def add(k, gtype, coords, **props):
    features.append({"type": "Feature", "properties": {"k": k, **props}, "geometry": {"type": gtype, "coordinates": coords}})

for e in elements.values():
    t = e.get("tags", {})
    if t.get("natural") == "peak" and e["type"] == "node":
        name = t.get("name:it") or t.get("name")
        if name and W <= e["lon"] <= E and S <= e["lat"] <= N:
            props = {"name": name}
            try: props["ele"] = float(t["ele"].replace(",", ".").removesuffix("m"))
            except (KeyError, ValueError): pass
            add("peak", "Point", [round(e["lon"], 6), round(e["lat"], 6)], **props)
        continue
    if e["type"] == "node": continue
    hw, ww = ROADS.get(t.get("highway")), t.get("waterway")
    k = kind(t)
    if k:
        if e["type"] == "way":
            outers, inners = stitch([pts(e["geometry"])]), []
        else:
            outers, inners = (stitch([pts(m["geometry"]) for m in e["members"]
                                      if m["type"] == "way" and (m.get("role") == "inner") == hole]) for hole in (False, True))
        tol = 0.4 if k == "building" else 1.5
        holes = collections.defaultdict(list)
        for h in inners:
            # majority vote, so a hole touching its outer ring is still placed
            owners = [i for i, o in enumerate(outers) if sum(inside(p, o) for p in h) * 2 > len(h)]
            if owners:
                i = min(owners, key=lambda i: abs(area(outers[i])))
                h = finish_ring(h, tol, False)
                if h: holes[i].append(h)
        polys = [[o, *holes[i]] for i, r in enumerate(outers) if (o := finish_ring(r, tol, True))]
        if polys:
            add(k, "Polygon" if len(polys) == 1 else "MultiPolygon", polys[0] if len(polys) == 1 else polys)
    elif e["type"] == "way" and (ww in ("river", "stream") or hw):
        for part in clip_line(pts(e["geometry"])):
            line = rounded(simplify(part, 1.5))
            if len(line) < 2: continue
            if hw:
                add("road", "LineString", line, c=hw, **({"name": t["name"]} if "name" in t else {}))
            else:
                add("stream", "LineString", line, **({"big": True} if ww == "river" else {}))

(out / "basemap.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": features},
                                                ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

# --- terrain tiles ---
def decode(path):
    a = np.asarray(Image.open(path).convert("RGB"), float)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

def encode(h):
    v = np.round((h + 32768) * 256).astype(np.int64)
    return Image.fromarray(np.stack([v >> 16, v >> 8 & 255, v & 255], -1).astype("uint8"))

def tile(z, x, y):
    p = out / "terrain" / str(z) / str(x) / f"{y}.png"
    p.parent.mkdir(parents=True, exist_ok=True)
    return p

xs, ys = range(X0, X1 + 1), range(Y0, Y1 + 1)
for x in xs:
    for y in ys:
        shutil.copyfile(dem / f"{x}-{y}.png", tile(Z, x, y))
H = np.block([[decode(dem / f"{x}-{y}.png") for x in xs] for y in ys])
base_mean = H.mean()
x0, x1, y0, y1 = X0, X1, Y0, Y1
for z in (12, 11, 10):
    # pad to whole parent tiles with the nearest edge height, then average 2x2 metres
    H = np.pad(H, ((y0 % 2 * 256, (1 - y1 % 2) * 256), (x0 % 2 * 256, (1 - x1 % 2) * 256)), mode="edge")
    H = (H[::2, ::2] + H[1::2, ::2] + H[::2, 1::2] + H[1::2, 1::2]) / 4
    x0, x1, y0, y1 = x0 // 2, x1 // 2, y0 // 2, y1 // 2
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            encode(H[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256]).save(tile(z, x, y), optimize=True)

# --- self-check ---
def rings(g):
    for poly in [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]:
        yield from poly

for f in features:
    g = f["geometry"]
    if "Polygon" in g["type"]:
        assert all(len(r) >= 4 and r[0] == r[-1] for r in rings(g)), "bad ring"
        cs = [p for r in rings(g) for p in r]
    else:
        cs = [g["coordinates"]] if g["type"] == "Point" else g["coordinates"]
    assert all(W <= x <= E and S <= y <= N for x, y in cs), "outside box"
count = collections.Counter(f["properties"]["k"] for f in features)
has_ice = any(e.get("tags", {}).get("natural") == "glacier" for e in elements.values())
missing = {"wood", "rock", "ice", "town", "water", "building", "stream", "road", "peak"} - set(count) - (set() if has_ice else {"ice"})
assert not missing, f"missing {missing}"
for z in (13, 12, 11, 10):
    f = 2 ** (Z - z)
    xs, ys = range(X0 // f, X1 // f + 1), range(Y0 // f, Y1 // f + 1)
    T = np.block([[decode(tile(z, x, y)) for x in xs] for y in ys])
    assert 800 <= T.min() and T.max() <= 3300, (z, T.min(), T.max())
    top, left = Y0 * 256 // f - ys[0] * 256, X0 * 256 // f - xs[0] * 256
    mean = T[top:top + 1280 // f, left:left + 1280 // f].mean()
    assert abs(mean - base_mean) < 10, (z, mean, base_mean)
    print(f"z{z}: {T.min():.0f}-{T.max():.0f} m, shared mean {mean:.2f}")

print(dict(count), "| rings dropped:", dropped, "| no glacier in input" if not has_ice else "")
