"""Turn OpenStreetMap and elevation files into app/data.json and app/relief.jpg.

Usage: python3 tools/build.py <slopes.json> <context.json> <elevation tile folder>
Inputs: Overpass API JSON ("out geom") and AWS "terrarium" zoom-13 tiles named x-y.png.
"""
import json, math, re, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

slopes, context, dem = map(Path, sys.argv[1:4])
out = Path(__file__).resolve().parent.parent / "app"
Z, X0, X1, Y0, Y1 = 13, 4364, 4368, 2893, 2897  # tiles covering Alta Badia
SEPARATE = {4702284}  # Sass Pordoi cable car: inside the map, but not linked to Alta Badia

# --- elevation ---
H = np.zeros(((Y1 - Y0 + 1) * 256, (X1 - X0 + 1) * 256))
for x in range(X0, X1 + 1):
    for y in range(Y0, Y1 + 1):
        a = np.asarray(Image.open(dem / f"{x}-{y}.png").convert("RGB"), float)
        H[(y - Y0) * 256:(y - Y0 + 1) * 256, (x - X0) * 256:(x - X0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

def ele(lat, lon):
    n = 2 ** Z
    px = ((lon + 180) / 360 * n - X0) * 256 - .5
    py = ((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n - Y0) * 256 - .5
    px = min(max(px, 0), H.shape[1] - 1.001); py = min(max(py, 0), H.shape[0] - 1.001)
    i, j = int(py), int(px); fy, fx = py - i, px - j
    return (H[i, j] * (1 - fx) + H[i, j + 1] * fx) * (1 - fy) + (H[i + 1, j] * (1 - fx) + H[i + 1, j + 1] * fx) * fy

def corner(x, y):
    return [math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 2 ** Z)))), x / 2 ** Z * 360 - 180]

# --- shaded relief, drawn as snow ---
cell = 40075017 * math.cos(math.radians(46.56)) / 2 ** Z / 256
gy, gx = np.gradient(H, cell)
nz = 1 / np.sqrt(gx ** 2 + gy ** 2 + 1)
light = np.clip((gx * .5 + gy * .5 + .707) * nz, 0, 1)  # sun from the north-west, the map convention
valley = np.clip((1900 - H) / 700, 0, 1)[..., None]
snow, shade, low = (np.array(c, float) for c in ((250, 252, 255), (120, 146, 184), (206, 219, 205)))
t = np.clip(light / .8, 0, 1)[..., None] ** .8
rgb = (shade + (snow - shade) * t) * (1 - valley * .55) + low * (.55 + .45 * t) * valley * .55
img = Image.fromarray(np.clip(rgb, 0, 255).astype("uint8")).resize((2048, 2048), Image.BICUBIC).filter(ImageFilter.GaussianBlur(.8))
img.save(out / "relief.jpg", quality=78, optimize=True)

# --- pistes and lifts ---
def metres(a, b):
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * math.cos(math.radians(46.56)))

def line(w):
    return [[round(p["lat"], 6), round(p["lon"], 6), round(ele(p["lat"], p["lon"]))] for p in w["geometry"]]

def minutes(v):
    if not v: return None
    m = re.fullmatch(r"(\d+):(\d\d)", v)
    return int(m[1]) + int(m[2]) / 60 if m else float(v)

def clean(d): return {k: v for k, v in d.items() if v not in (None, "", False)}

lifts, pistes = [], []
for w in json.loads(slopes.read_text())["elements"]:
    t = w["tags"]; g = line(w); L = sum(map(metres, g, g[1:]))
    if "aerialway" in t:
        if t["aerialway"] in ("goods", "zip_line") or w["id"] in SEPARATE: continue
        if g[-1][2] < g[0][2] - 15: g.reverse()
        two = t.get("oneway") == "no" or t["aerialway"] in ("gondola", "cable_car")
        speed = 0.7 if t["aerialway"] == "magic_carpet" else 2.5
        lifts.append(clean(dict(id=w["id"], name=t.get("name"), ref=t.get("ref"), kind=t["aerialway"],
                                min=round(minutes(t.get("aerialway:duration")) or L / speed / 60, 1), two=two, line=g)))
    elif t["piste:difficulty"] != "freeride":
        area = t.get("area") == "yes" or g[0] == g[-1]
        way = t.get("piste:oneway") or t.get("oneway")
        drop = g[0][2] - g[-1][2]
        if way != "yes" and drop < -10: g.reverse(); drop = -drop
        # OpenStreetMap draws pistes downhill; only nearly flat or explicitly two-way ones go both ways.
        both = area or way == "no" or (way != "yes" and drop < L * .03)
        pistes.append(clean(dict(id=w["id"], name=t.get("name") or t.get("piste:name"), ref=t.get("ref") or t.get("piste:ref"),
                                 level=t["piste:difficulty"], both=both, area=area, line=g)))

# --- places and roads ---
places, roads, seen = [], [], set()
for e in json.loads(context.read_text())["elements"]:
    t = e["tags"]
    if "highway" in t:
        roads.append([[round(p["lat"], 5), round(p["lon"], 5)] for p in e["geometry"]]); continue
    b = e.get("bounds")  # buildings come with a bounding box instead of a point
    c = e if "lat" in e else {k: (b["min" + k] + b["max" + k]) / 2 for k in ("lat", "lon")} if b else None
    kind = t["place"] if "place" in t else "pass" if "mountain_pass" in t else "hut" if t.get("tourism") == "alpine_hut" else "food"
    if not c or not t.get("name"): continue
    names = [n.strip() for n in t["name"].split(" - ")]
    name = t.get("name:it") or names[-1]
    if (name, kind) in seen: continue
    seen.add((name, kind))
    alt = " ".join(sorted({*names, *(v for k, v in t.items() if re.fullmatch(r"(name:(it|de|en|lld)|alt_name)", k))} - {name}))
    places.append(clean(dict(name=name, alt=alt, kind=kind, at=[round(c["lat"], 6), round(c["lon"], 6), round(ele(c["lat"], c["lon"]))])))

data = dict(bounds=[corner(X0, Y1 + 1), corner(X1 + 1, Y0)], lifts=lifts, pistes=pistes, places=places, roads=roads)
(out / "data.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
print(len(lifts), "lifts", len(pistes), "pistes", len(places), "places")
