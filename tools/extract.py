"""Cut the base map out of an OpenStreetMap extract into <raw folder>/base/*.json, shaped like Overpass answers.

Usage: python3 -I tools/extract.py <extract.osm.pbf> <raw folder>     (dolomiti.json from tools/fetch.py first)
The extract is Geofabrik's north-east Italy, downloaded by hand (with its .md5) into a folder of its own:
https://download.geofabrik.de/europe/italy/nord-est/nord-est-261226.osm.pbf, 629 MB (a later date works the same).
Needs numpy; 4 processes.
Keeps what touches the terrain rectangle; buildings, streams and small roads only within about 3 km of a lift
or piste. Also writes <raw folder>/ski.json: everything tagged for skiing, for tools/build.py. The extract ends at the Austrian border. The file is only ever parsed, and every length is checked.
"""
import json, multiprocessing, struct, sys, zlib
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script's folder out
from fetch import bounds, near_cells

MAX_HEADER, MAX_BLOB = 64 * 1024, 32 * 1024 * 1024  # the format's own limits
SMALL = {b"tertiary", b"unclassified", b"residential", b"living_street", b"service", b"track"}
KEYS = (b"natural", b"landuse", b"waterway", b"highway", b"building")

def layer(t, way):
    """Which file an element with these tags belongs to, None if it is not wanted."""
    n, lu = t.get(b"natural"), t.get(b"landuse")
    if n == b"wood" or lu == b"forest": return "wood"
    if n in (b"scree", b"bare_rock", b"glacier"): return "rock"
    if n == b"water" or way and t.get(b"waterway") == b"river": return "water"
    if lu == b"residential": return "town"
    if b"building" in t: return "building"
    if way:
        if t.get(b"highway") in (b"primary", b"secondary"): return "road"
        if t.get(b"waterway") == b"stream": return "stream"
        if t.get(b"highway") in SMALL: return "road"

def is_small(t):
    """Wanted only near a slope."""
    return layer(t, True) in ("building", "stream") or t.get(b"highway") in SMALL

def is_ski(t):
    return (any(k.startswith((b"piste:", b"disused:piste:")) for k in t) or b"aerialway" in t
            or t.get(b"railway") == b"funicular" or t.get(b"route") == b"piste")

# --- protobuf ---
def varint(b, i):
    n = s = 0
    while True:
        c = b[i]; i += 1
        n |= (c & 127) << s; s += 7
        if c < 128: return n, i
        if s > 63: raise ValueError("varint too long")

def fields(b):
    i, end = 0, len(b)
    while i < end:
        tag, i = varint(b, i)
        wire = tag & 7
        if wire == 0: v, i = varint(b, i)
        elif wire == 2:
            n, i = varint(b, i)
            if i + n > end: raise ValueError("field runs past its message")
            v, i = b[i:i + n], i + n
        elif wire in (1, 5):
            n = 8 if wire == 1 else 4
            v, i = b[i:i + n], i + n
        else: raise ValueError("unknown wire type")
        yield tag >> 3, v

def packed(b):
    """All varints of a packed field, as uint64."""
    a = np.frombuffer(b, np.uint8)
    if not len(a): return np.zeros(0, np.uint64)
    ends = np.flatnonzero(a < 128)
    if not len(ends) or ends[-1] != len(a) - 1: raise ValueError("cut-off varint")
    starts = np.concatenate(([0], ends[:-1] + 1))
    sizes = ends - starts + 1
    if sizes.max() > 10: raise ValueError("varint too long")
    shift = (np.arange(len(a)) - np.repeat(starts, sizes)) * 7
    return np.add.reduceat((a & 127).astype(np.uint64) << shift.astype(np.uint64), starts)

def signed(u): return (u >> np.uint64(1)).astype(np.int64) ^ -(u & np.uint64(1)).astype(np.int64)

def small_list(b):
    """A short packed field as Python ints (quicker than numpy for a handful)."""
    out, i = [], 0
    while i < len(b):
        n, i = varint(b, i)
        out.append(n)
    return out

# --- blobs ---
def index(path):
    """(offset, size) of every data blob."""
    out, size = [], path.stat().st_size
    with path.open("rb") as f:
        while head := f.read(4):
            n, = struct.unpack(">I", head)
            if n > MAX_HEADER: raise ValueError("blob header too large")
            h = dict(fields(f.read(n)))
            if not 0 < h[3] <= MAX_BLOB or f.tell() + h[3] > size: raise ValueError("bad blob size")
            if h[1] == b"OSMData": out.append((f.tell(), h[3]))
            f.seek(h[3], 1)
    return out

def block(at):
    """One blob unpacked: strings, groups, and how to turn stored numbers into degrees."""
    with PBF.open("rb") as f:
        f.seek(at[0])
        blob = dict(fields(f.read(at[1])))
    if 1 in blob: data = blob[1]
    else:
        if not 0 < blob[2] <= MAX_BLOB: raise ValueError("bad block size")
        d = zlib.decompressobj()
        data = d.decompress(blob[3], blob[2])
        if len(data) != blob[2] or d.unconsumed_tail: raise ValueError("block is not the size it says")
    strings, groups, gran, lat0, lon0 = [], [], 100, 0, 0
    for num, v in fields(data):
        if num == 1: strings = [s for _, s in fields(v)]
        elif num == 2: groups.append(v)
        elif num == 17: gran = v
        elif num == 19: lat0 = v - (v >> 63 << 64)
        elif num == 20: lon0 = v - (v >> 63 << 64)
    return strings, groups, lambda lat, lon: (1e-9 * (lat0 + gran * lat), 1e-9 * (lon0 + gran * lon))

# --- the passes; the globals below are set before each pool forks ---
PBF = None
BOX_NODES = MEMBERS = NEEDED = None  # sorted int64 ids

def has(sorted_ids, ids):
    if not len(sorted_ids): return np.zeros(len(ids), bool)
    i = np.minimum(np.searchsorted(sorted_ids, ids), len(sorted_ids) - 1)
    return sorted_ids[i] == ids

def nodes_in_box(at):
    """Pass 1: ids of the nodes inside the rectangle, the named peaks among them, and whether the blob has ways."""
    strings, groups, degrees = block(at)
    s, w, n, e = bounds()
    found, peaks, other = [], [], False
    for g in groups:
        for num, v in fields(g):
            if num in (3, 4): other = True; break
            if num == 1: raise ValueError("plain nodes are not expected in an extract")
            if num != 2: continue
            d = dict(fields(v))
            ids = np.cumsum(signed(packed(d[1])))
            lat, lon = degrees(np.cumsum(signed(packed(d[8]))), np.cumsum(signed(packed(d[9]))))
            if not len(ids) == len(lat) == len(lon): raise ValueError("node arrays differ in length")
            inside = (lat >= s) & (lat <= n) & (lon >= w) & (lon <= e)
            if not inside.any(): continue
            found.append(ids[inside])
            if b"peak" in strings and 10 in d:
                kv = packed(d[10]).astype(np.int64)
                zero = np.flatnonzero(kv == 0)
                starts = np.concatenate(([0], zero[:-1] + 1))
                if len(zero) != len(ids): raise ValueError("node tags do not match the nodes")
                for i in np.flatnonzero(inside):
                    pairs = kv[starts[i]:zero[i]].tolist()
                    t = {strings[a]: strings[b] for a, b in zip(pairs[::2], pairs[1::2])}
                    if t.get(b"natural") == b"peak":
                        peaks.append({"type": "node", "id": int(ids[i]), "lat": round(float(lat[i]), 7), "lon": round(float(lon[i]), 7),
                                      "tags": text(t)})
    return np.concatenate(found) if found else np.zeros(0, np.int64), peaks, other

def text(t): return {k.decode("utf-8", "replace"): v.decode("utf-8", "replace") for k, v in t.items()}

def tags(d, strings):
    return {strings[a]: strings[b] for a, b in zip(small_list(d.get(2, b"")), small_list(d.get(3, b"")))}

def read_ways(at):
    """Pass 2: wanted ways touching the rectangle, and every wanted relation."""
    strings, groups, _ = block(at)
    keys = {i for i, s in enumerate(strings)
            if s in KEYS or s in (b"aerialway", b"railway", b"route") or s.startswith((b"piste:", b"disused:piste:"))}
    ways, rels = [], []
    for g in groups:
        for num, v in fields(g):
            if num not in (3, 4): continue
            d = dict(fields(v))
            if keys.isdisjoint(small_list(d.get(2, b""))): continue
            t = tags(d, strings)
            for kind in filter(None, (layer(t, num == 3), "ski" if is_ski(t) else None)):
                if num == 3:
                    ways.append((d[1], kind, t, d.get(8, b"")))
                else:
                    ids = np.cumsum(signed(packed(d.get(9, b""))))
                    members = [(int(i), strings[r].decode("utf-8", "replace")) for i, r, ty in
                               zip(ids, small_list(d.get(8, b"")), small_list(d.get(10, b""))) if ty == 1]
                    if members: rels.append((d[1], kind, t, members))
    return touching(ways), rels

def touching(ways):
    """[(id, kind, tags, packed refs)] -> the same with decoded refs, only those with a node in the rectangle."""
    if not ways: return []
    refs = [np.cumsum(signed(packed(w[3]))) for w in ways]
    keep = [w for w in zip(ways, refs) if len(w[1])]
    if not keep: return []
    flat = has(BOX_NODES, np.concatenate([r for _, r in keep]))
    hit = np.logical_or.reduceat(flat, np.cumsum([0] + [len(r) for _, r in keep[:-1]]))
    return [(w[0], w[1], w[2], r) for (w, r), h in zip(keep, hit) if h]

def read_members(at):
    """Pass 3: the refs of the ways that relations are made of."""
    strings, groups, _ = block(at)
    out = []
    for g in groups:
        for num, v in fields(g):
            if num != 3: continue
            _, i = varint(v, 0)
            wid, _ = varint(v, i)
            j = np.searchsorted(MEMBERS, wid)
            if j < len(MEMBERS) and MEMBERS[j] == wid:
                out.append((wid, np.cumsum(signed(packed(dict(fields(v)).get(8, b""))))))
    return out

def read_coords(at):
    """Pass 4: positions of the needed nodes."""
    _, groups, degrees = block(at)
    out = []
    for g in groups:
        for num, v in fields(g):
            if num != 2: continue
            d = dict(fields(v))
            ids = np.cumsum(signed(packed(d[1])))
            want = has(NEEDED, ids)
            if not want.any(): continue
            lat, lon = degrees(np.cumsum(signed(packed(d[8])))[want], np.cumsum(signed(packed(d[9])))[want])
            out.append((ids[want], lat, lon))
    return out

def run(job, blobs):
    with multiprocessing.get_context("fork").Pool(4) as pool:
        return pool.map(job, blobs, chunksize=4)

def main(pbf, raw):
    global PBF, BOX_NODES, MEMBERS, NEEDED
    PBF = pbf
    blobs = index(pbf)
    first = run(nodes_in_box, blobs)
    node_blobs = [b for b, r in zip(blobs, first) if not r[2]]
    way_blobs = [b for b, r in zip(blobs, first) if r[2]]
    BOX_NODES = np.sort(np.concatenate([r[0] for r in first]))
    peaks = [p for r in first for p in r[1]]
    del first
    print(len(blobs), "blobs,", len(BOX_NODES), "nodes in the rectangle,", len(peaks), "peaks", flush=True)

    second = run(read_ways, way_blobs)
    ways = [w for r in second for w in r[0]]
    rels = [x for r in second for x in r[1]]
    MEMBERS = np.unique(np.array([i for x in rels for i, _ in x[3]], np.int64))
    print(len(ways), "ways,", len(rels), "relations anywhere", flush=True)
    refs = dict(x for r in run(read_members, way_blobs) for x in r)
    inbox = {i for i, r in refs.items() if has(BOX_NODES, r).any()}
    rels = [x for x in rels if any(i in inbox for i, _ in x[3])]

    NEEDED = np.unique(np.concatenate([w[3] for w in ways] + [refs[i] for x in rels for i, _ in x[3] if i in refs]))
    found = [x for r in run(read_coords, node_blobs) for x in r]
    ids, lat, lon = (np.concatenate([x[k] for x in found]) for k in range(3))
    order = np.argsort(ids)
    ids, lat, lon = ids[order], np.round(lat[order], 7), np.round(lon[order], 7)
    print(len(NEEDED), "nodes needed,", len(ids), "found", flush=True)

    s, w, _, _ = bounds()
    cells = near_cells(raw)
    mask = np.zeros((100, 100), bool)
    for i, j in cells: mask[i, j] = True
    def place(r):
        """Positions of a way's nodes (those the extract has), and whether any is near a slope."""
        i = np.minimum(np.searchsorted(ids, r), len(ids) - 1)
        i = i[ids[i] == r]
        a, o = lat[i], lon[i]
        ci, cj = ((a - s) // .1).astype(int), ((o - w) // .115).astype(int)
        ok = (ci >= 0) & (cj >= 0) & (ci < 100) & (cj < 100)
        return [{"lat": y, "lon": x} for y, x in zip(a.tolist(), o.tolist())], bool(mask[ci[ok], cj[ok]].any())

    out = {k: [] for k in ("wood", "rock", "water", "town", "road", "stream", "building", "peak", "ski")}
    out["peak"] = peaks
    for wid, kind, t, r in ways:
        geometry, near = place(r)
        if geometry and (near or not is_small(t)):
            out[kind].append({"type": "way", "id": wid, "tags": text(t), "geometry": geometry})
    for rid, kind, t, members in rels:
        got, near = [], False
        for i, role in members:
            if i not in refs: continue
            geometry, close = place(refs[i])
            near |= close
            if geometry: got.append({"type": "way", "ref": i, "role": role, "geometry": geometry})
        if got and (near or kind != "building"):
            out[kind].append({"type": "relation", "id": rid, "tags": text(t), "members": got})
    (raw / "base").mkdir(parents=True, exist_ok=True)
    for name, elements in out.items():
        (raw / ("ski.json" if name == "ski" else f"base/{name}.json")).write_text(json.dumps({"elements": elements}, ensure_ascii=False, separators=(",", ":")))
        print(name, len(elements), flush=True)

if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
