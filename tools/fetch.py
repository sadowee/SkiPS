"""Download the raw inputs of tools/build.py and tools/basemap.py. Standard library only.

Usage: python3 tools/fetch.py <raw folder>      (files already there are kept; delete one to refresh it)
Writes dolomiti.json, places.json (Overpass: lifts, pistes, places), dss1.json, dss2.json (Open Data Hub)
and dem/{12,13}/x-y.png (AWS terrarium tiles). Nothing is ever asked of dolomitisuperski.com.

The base map (woods, rock, water, towns, roads, peaks, buildings) is not asked of Overpass: download
https://download.geofabrik.de/europe/italy/nord-est/nord-est-261226.osm.pbf (a later date works the same) (about 630 MB, check its .md5) into a folder
of its own, then run tools/extract.py on it (see there).
"""
import gzip, json, math, sys, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

S, W, N, E = 46.25, 11.30, 46.85, 12.45
AGENT = {"User-Agent": "osm-query-script/1.0"}
OVERPASS = "https://overpass-api.de/api/interpreter"

def get(url, data=None, tries=10):
    for n in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data, {**AGENT, "Accept-Encoding": "gzip"}), timeout=300) as r:
                body = r.read()
                return gzip.decompress(body) if r.headers.get("Content-Encoding") == "gzip" else body
        except urllib.error.HTTPError as e:
            if e.code not in (429, 502, 503, 504) or n == tries - 1: raise
        except OSError:
            if n == tries - 1: raise
        wait = 30 * (n + 1)
        print(f"  retry in {wait} s", flush=True)
        time.sleep(wait)

def overpass(path, parts, box, out, depth=0):
    """parts are Overpass filters without the box. A too heavy query is split into four."""
    if path.exists(): return
    bb = ",".join(f"{v:.5f}" for v in box)
    q = f"[out:json][timeout:180];({''.join(f'{p}({bb});' for p in parts)});out {out};"
    try:
        r = json.loads(get(OVERPASS, urllib.parse.urlencode({"data": q}).encode()))
        if "remark" in r: raise RuntimeError(r["remark"])
    except (RuntimeError, urllib.error.HTTPError) as e:
        # Only a too heavy query is worth splitting; when the server turns us away, more requests make it worse.
        if depth > 2 or getattr(e, "code", 504) != 504: raise
        print(f"  splitting {path.name}: {e}", flush=True)
        s, w, n, e_ = box
        ys, xs, got = (s, (s + n) / 2, n), (w, (w + e_) / 2, e_), {}
        for i in (0, 1):
            for j in (0, 1):
                sub = path.with_name(f"{path.stem}-{i}{j}.part")
                overpass(sub, parts, (ys[i], xs[j], ys[i + 1], xs[j + 1]), out, depth + 1)
                for el in json.loads(sub.read_text())["elements"]: got[el["type"], el["id"]] = el
                sub.unlink()
        r = {"elements": list(got.values())}
    path.write_text(json.dumps(r, ensure_ascii=False, separators=(",", ":")))
    print(path.name, len(r["elements"]), flush=True)
    time.sleep(8)

def tile_xy(lat, lon, z):
    n = 2 ** z
    return (lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n

def rectangle():
    """The zoom 12 tiles covering the area: x0, x1, y0, y1."""
    (x0, y0), (x1, y1) = tile_xy(N, W, 12), tile_xy(S, E, 12)
    return int(x0), int(x1), int(y0), int(y1)

def bounds():
    """S, W, N, E of the terrain rectangle."""
    x0, x1, y0, y1 = rectangle()
    lat = lambda y: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 4096))))
    return lat(y1 + 1), x0 / 4096 * 360 - 180, lat(y0), (x1 + 1) / 4096 * 360 - 180

def points(raw):
    for e in json.loads((raw / "dolomiti.json").read_text())["elements"]:
        for p in e.get("geometry", ()): yield p["lat"], p["lon"]

def near_cells(raw):
    """(row, column) of the 0.1 by 0.115 degree cells of the rectangle within about 3 km of a lift or piste."""
    s, w, n, e = bounds()
    cells = set()
    for lat, lon in points(raw):
        for dy in (-.027, 0, .027):
            for dx in (-.039, 0, .039):
                i, j = int((lat + dy - s) // .1), int((lon + dx - w) // .115)
                if 0 <= i <= (n - s) // .1 and 0 <= j <= (e - w) // .115: cells.add((i, j))
    return cells

def dem(raw, z, tiles):
    (raw / "dem" / str(z)).mkdir(parents=True, exist_ok=True)
    def one(t):
        p = raw / "dem" / str(z) / f"{t[0]}-{t[1]}.png"
        if not p.exists():
            p.write_bytes(get(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{t[0]}/{t[1]}.png"))
    with ThreadPoolExecutor(8) as pool: list(pool.map(one, sorted(tiles)))
    print(f"dem z{z}: {len(tiles)} tiles", flush=True)

def main(raw):
    raw.mkdir(parents=True, exist_ok=True)
    box = bounds()  # the whole terrain rectangle, a little more than the area
    for n in (1, 2):
        p = raw / f"dss{n}.json"
        if not p.exists():
            p.write_bytes(get(f"https://tourism.api.opendatahub.com/v1/ODHActivityPoi?source=dss&pagesize=1000&pagenumber={n}&seed=1"))
    overpass(raw / "dolomiti.json", ['way["piste:type"="downhill"]', 'relation["piste:type"="downhill"]', 'way["aerialway"]'], box, "tags geom")
    overpass(raw / "places.json", ['node["place"~"^(town|village|hamlet)$"]', 'node["mountain_pass"="yes"]',
                                   'nwr["tourism"="alpine_hut"]', 'nwr["amenity"~"^(restaurant|cafe|bar)$"]'], box, "tags center")

    # zoom 13 heights under lines and places, zoom 12 for the whole rectangle
    spots = list(points(raw))
    spots += [(c["lat"], c["lon"]) for e in json.loads((raw / "places.json").read_text())["elements"] if (c := e.get("center", e))]
    need = set()
    for lat, lon in spots:
        x, y = tile_xy(lat, lon, 13)
        for dx in (-.002, .002):  # bilinear sampling reaches half a pixel into the neighbour
            for dy in (-.002, .002): need.add((int(x + dx), int(y + dy)))
    dem(raw, 13, need)
    x0, x1, y0, y1 = rectangle()
    dem(raw, 12, [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)])

    print("done")

if __name__ == "__main__":
    main(Path(sys.argv[1]))
