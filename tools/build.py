"""Turn the raw downloads into app/data.json (all 12 valleys) and test/official.json.

Usage: python3 tools/build.py <raw folder>      (filled by tools/fetch.py; needs numpy and Pillow)
Prints, per valley, how many official lifts and slopes found their line, and what did not.
Writes <raw folder>/matches.tsv, one line per official record matched, for checking by hand.
"""
import collections, json, math, re, sys, unicodedata
from pathlib import Path
import numpy as np
from PIL import Image
from fetch import rectangle

VALLEYS = ["Cortina d'Ampezzo", "Kronplatz", "Alta Badia", "Val Gardena / Alpe di Siusi", "Val di Fassa / Carezza",
           "Arabba / Marmolada", "3 Peaks Dolomites", "Val di Fiemme / Obereggen", "San Martino di Castrozza / Passo Rolle",
           "Rio Pusteria / Bressanone", "Alpe Lusia / San Pellegrino", "Civetta"]
KY, KX = 111320, 111320 * math.cos(math.radians(46.56))
REACH = 1000  # as in app/route.js: the furthest a place may be from a piste or lift
GRADE = {"novice": "2", "easy": "2", "intermediate": "4", "advanced": "6", "expert": "6"}
LEVEL = {"2": "easy", "4": "intermediate", "6": "advanced"}

def metres(a, b): return math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * KX)
def length(line): return sum(map(metres, line, line[1:]))
def clean(d): return {k: v for k, v in d.items() if v not in (None, "", False)}

def dense(line, step=25):
    out = [line[0][:2]]
    for a, b in zip(line, line[1:]):
        n = max(1, math.ceil(metres(a, b) / step))
        out += [(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n) for k in range(1, n + 1)]
    return out

class Grid:
    """Points with a payload, asked for by distance."""
    def __init__(self, cell):
        self.cell, self.g = cell, collections.defaultdict(list)
    def key(self, p): return int(p[0] * KY // self.cell), int(p[1] * KX // self.cell)
    def add(self, p, v): self.g[self.key(p)].append((p, v))
    def near(self, p, r):
        """{payload: distance of its nearest point} within r metres."""
        y, x, n, out = *self.key(p), math.ceil(r / self.cell), {}
        for i in range(y - n, y + n + 1):
            for j in range(x - n, x + n + 1):
                for q, v in self.g.get((i, j), ()):
                    d = metres(p, q)
                    if d <= r and d < out.get(v, r + 1): out[v] = d
        return out

# --- names and numbers ---
FILLER = set("""cabinovia seggiovia funivia sciovia skilift ski lift bahn sessellift kabinenbahn umlaufbahn gondelbahn
    seilbahn telecabina telemix pista piste abfahrt run slope the""".split())

UMLAUTS = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"})

def words(s):
    s = unicodedata.normalize("NFKD", s.lower().translate(UMLAUTS)).encode("ascii", "ignore").decode()
    s = re.sub(r"\b(i{1,3})\b", lambda m: str(len(m[1])), s)  # "Pralongia II" is "Pralongia 2"
    s = re.sub(r"(?<=[a-z]{4})bahn\b", "", s)  # "Plosebahn" is "Plose"
    return tuple(w for w in re.findall(r"[a-z]+|\d+", s) if w not in FILLER)

def variants(names):
    """(whole names, parts of names): German, Italian and Ladin forms are written with - or /."""
    whole, part = set(), set()
    for n in filter(None, names):
        for one in n.split(";"):
            whole.add("".join(words(one)))
            for p in re.split(r"\s+[-–]\s*|\s*[-–]\s+|\s*/\s*|[()]", one):
                if words(p): part.add("".join(words(p)))
    return whole - {""}, part - whole - {""}

def name_score(a, b):
    """2: the same whole name. 1: they share a part, or one starts the other. 0: nothing."""
    if a[0] & b[0]: return 2
    x, y = a[0] | a[1], b[0] | b[1]
    if x & y: return 1
    return int(any(len(s) >= 5 and len(l) >= 5 and s.rstrip("0123456789") == s and (l.startswith(s) or l.endswith(s))
                   for p in x for q in y for s, l in [sorted((p, q), key=len)]))

def numbers(ref):
    """"16 A" and "16a" are one number, "5;6" two."""
    return {re.sub(r"[\s.]", "", r).upper().lstrip("0") for r in re.split(r"[;,/]", ref or "")} - {""}

# Many pieces carry their number in the name: "19b - Mandoriese", "22 Frommer", "12 - Hahnspiel - 12 - Gallo".
NUMBERED = r"^\s*(\d{1,3}(?:\s?[a-z](?![a-z]))?|I{1,3})\s*(?:-\s*|\s+(?=\D{3}))"

def unnumbered(name):
    """(name without its leading number, the number)."""
    m = re.match(NUMBERED, name)
    if not m: return name, set()
    rest = re.sub(rf"\s+-\s+{re.escape(m[1])}\s+-\s+", " - ", name[m.end():])
    return rest, numbers(m[1])

def digits(names):
    return {w for n in names for w in words(n) if w.isdigit()}

# --- official records ---
def official(raw):
    recs = []
    # Records without real coordinates share one placeholder near Alpe di Siusi, or Zurich.
    def real(lat, lon): return bool(lat) and metres((lat, lon), (46.574162, 11.673888)) > 5 and lat < 47
    for f in ("dss1.json", "dss2.json"):
        for i in json.loads((raw / f).read_text())["Items"]:
            head = i["Id"].split(":")
            if len(head) != 5 or head[3] not in ("lift", "slope"): continue
            vid = head[4].split("_")[0]
            if vid == "0": continue
            pos = {g["Gpstype"]: (g["Latitude"], g["Longitude"] % 360) for g in i["GpsInfo"] or [] if real(g["Latitude"], g["Longitude"] % 360)}
            names = [i["Shortname"], *((v or {}).get("Title") for v in (i["Detail"] or {}).values())]
            name = re.sub(r"\s+", " ", i["Shortname"] or "").strip()
            recs.append(dict(id=head[4], kind=head[3], v=vid, name=name, forms=variants(names), digits=digits(filter(None, names)),
                             num=numbers(i["Number"]), ref=(i["Number"] or "").strip(), grade=i["Difficulty"], len=i["DistanceLength"] or 0,
                             ends=[pos[k] for k in ("valleystationpoint", "mountainstationpoint") if k in pos],
                             at=pos.get("position") or pos.get("valleystationpoint") or pos.get("mountainstationpoint"), link=name.lower().startswith("verbindung")))
    return sorted(recs, key=lambda r: (r["kind"], int(r["v"]), r["id"]))

# --- elevation ---
class Heights:
    def __init__(self, folder, z=13):
        self.folder, self.z, self.tiles = folder / str(z), z, {}
    def pixel(self, x, y):
        key = x // 256, y // 256
        if key not in self.tiles:
            a = np.asarray(Image.open(self.folder / f"{key[0]}-{key[1]}.png").convert("RGB"), float)
            self.tiles[key] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
        return self.tiles[key][y % 256, x % 256]
    def __call__(self, lat, lon):
        n = 2 ** self.z * 256
        px = (lon + 180) / 360 * n - .5
        py = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n - .5
        i, j = int(py), int(px); fy, fx = py - i, px - j
        return float((self.pixel(j, i) * (1 - fx) + self.pixel(j + 1, i) * fx) * (1 - fy)
                     + (self.pixel(j, i + 1) * (1 - fx) + self.pixel(j + 1, i + 1) * fx) * fy)

# --- OpenStreetMap lines ---
def minutes(v):
    if not v: return None
    m = re.fullmatch(r"(\d+):(\d\d)(?::\d\d)?", v)
    if m: return int(m[1]) + int(m[2]) / 60
    try: return float(v)
    except ValueError: return None

def lines(raw, ele):
    lifts, pistes = [], []
    for w in json.loads((raw / "dolomiti.json").read_text())["elements"]:
        if w["type"] != "way": continue  # relations carry no geometry of their own
        t = w["tags"]
        g = [[round(p["lat"], 5), round(p["lon"], 5), round(ele(p["lat"], p["lon"]))] for p in w["geometry"]]
        g = [p for i, p in enumerate(g) if not i or p[:2] != g[i - 1][:2]]
        if len(g) < 2: continue
        L = length(g)
        if "aerialway" in t:
            if t["aerialway"] not in ("cable_car", "gondola", "mixed_lift", "chair_lift", "drag_lift", "t-bar", "j-bar",
                                      "platter", "rope_tow", "magic_carpet"): continue
            if g[-1][2] < g[0][2] - 15: g.reverse()
            two = t.get("oneway") == "no" or t["aerialway"] in ("gondola", "cable_car")
            speed = 0.7 if t["aerialway"] == "magic_carpet" else 2.5
            names = [t.get(k) for k in ("name", "name:it", "name:de", "name:lld", "alt_name", "official_name")]
            lifts.append(dict(id=w["id"], name=t.get("name"), ref=t.get("ref"), kind=t["aerialway"],
                              min=round(minutes(t.get("aerialway:duration")) or L / speed / 60, 1), two=two, line=g,
                              names=[n for n in names if n]))
        elif t.get("piste:difficulty") != "freeride":
            area = t.get("area") == "yes" or g[0] == g[-1]
            way = t.get("piste:oneway") or t.get("oneway")
            drop = g[0][2] - g[-1][2]
            if way != "yes" and drop < -10: g.reverse(); drop = -drop
            # OpenStreetMap draws pistes downhill; only nearly flat or explicitly two-way ones go both ways.
            both = area or way == "no" or (way != "yes" and drop < L * .03)
            own, street = t.get("piste:name"), t.get("name")
            name = own or street if "highway" in t else street or own
            names = [name, own, t.get("name:it"), t.get("name:de"), t.get("name:lld"), t.get("alt_name")]
            pistes.append(dict(id=w["id"], name=name, ref=t.get("piste:ref") or t.get("ref") or t.get("piste:number"),
                               level=t.get("piste:difficulty"), both=both, area=area, line=g, names=[n for n in names if n]))
    for l in lifts + pistes:
        cut = [unnumbered(n) for n in l["names"]]
        l["forms"], l["pts"] = variants([n for n, _ in cut]), dense(l["line"])
        l["num"] = numbers(l["ref"]).union(*(k for _, k in cut))
        l["digits"] = digits(n for n, _ in cut)
    return lifts, pistes

def groups(pistes):
    """Pieces of one run: same name and number, touching."""
    root = list(range(len(pistes)))
    def find(i):
        while root[i] != i: root[i] = root[root[i]]; i = root[i]
        return i
    ends = Grid(100)
    key = lambda p: (words(p["name"] or ""), tuple(sorted(p["num"])), GRADE.get(p["level"]))
    for i, p in enumerate(pistes):
        if p["name"] or p["num"]:
            for q in p["pts"]: ends.add(q, i)
    for i, p in enumerate(pistes):
        if not (p["name"] or p["num"]): continue
        for q in (p["pts"][0], p["pts"][-1]):
            for j in ends.near(q, 40):
                if key(pistes[j])[:2] == key(p)[:2] and (p["name"] or key(pistes[j])[2] == key(p)[2]):
                    root[find(i)] = find(j)
    out = collections.defaultdict(list)
    for i in range(len(pistes)): out[find(i)].append(i)
    return list(out.values())

# --- matching ---
def match_lifts(recs, lifts):
    """One record to one lift, by both stations, then name or number. Best pairs first."""
    at = Grid(500)
    for i, l in enumerate(lifts):
        for p in (l["line"][0], l["line"][-1]): at.add(p, i)
    pairs, by = [], {r["id"]: r for r in recs if r["kind"] == "lift"}
    for r in recs:
        if r["kind"] != "lift" or not r["at"]: continue
        for i in at.near(r["at"], 700):
            l = lifts[i]
            a, b = l["line"][0], l["line"][-1]
            name = name_score(r["forms"], l["forms"])
            other = l["names"] and l["digits"] != r["digits"] and name < 2
            num = bool(r["num"] & l["num"])
            if len(r["ends"]) == 2:
                p, q = r["ends"]
                both = min((sorted((metres(p, a), metres(q, b))), sorted((metres(p, b), metres(q, a)))), key=max)
                near, far = both
                if metres(p, q) < 40: far = near  # a record whose two stations are the same point
            else:
                near = far = min(metres(r["at"], a), metres(r["at"], b))
                if not (name or num): continue
            sure = (far <= 100 or (far <= 250 and (name or num)) or (name == 2 and far <= 500)
                    or (name == 2 and near <= 60 and abs(length(l["line"]) - r["len"]) < .25 * r["len"])
                    or (name and num and near <= 60))  # one station of the record is wrong
            if other and far > 60 and not num: sure = False
            if sure: pairs.append((far + near - 300 * name - 100 * num, r["id"], i, far))
    got, used = {}, set()
    for score, rid, i, far in sorted(pairs):
        if rid not in got and i not in used:
            got[rid] = i; used.add(i)
    # "Coston andata" and "Coston ritorno" are one lift: a second record on a taken one, if both stations fit.
    for score, rid, i, far in sorted(pairs):
        if rid not in got and far <= 50 and name_score(by[rid]["forms"], lifts[i]["forms"]): got[rid] = i
    return got

def match_slopes(recs, pistes, grp):
    """A record goes to one group of pieces, by position plus name or number; difficulty and length break ties."""
    at, of = Grid(200), {i: g for g, m in enumerate(grp) for i in m}
    for i, p in enumerate(pistes):
        for q in p["pts"]: at.add(q, i)
    got = {}
    for r in recs:
        if r["kind"] != "slope" or not r["at"]: continue
        near = {}
        for i, d in at.near(r["at"], 600).items():
            if d < near.get(of[i], (1e9,))[0]: near[of[i]] = d, i
        best = []
        for g, (d, i) in near.items():
            ps = [pistes[k] for k in grp[g]]
            forms = (set().union(*(p["forms"][0] for p in ps)), set().union(*(p["forms"][1] for p in ps)))
            nums = set().union(*(p["num"] for p in ps))
            name, num = name_score(r["forms"], forms), bool(r["num"] & nums)
            grades = {GRADE.get(p["level"]) for p in ps}
            same = r["grade"] in grades
            wrong = bool(r["num"] and nums and not num)
            if name and name < 2 and r["digits"] != set().union(*(p["digits"] for p in ps)): name = 0
            sure = ((name == 2 and d <= 400 and not (wrong and d > 150)) or (name == 2 and num and d <= 600)
                    or (num and name and d <= 300) or (num and same and d <= 100) or (num and d <= 40)
                    or (name and same and not wrong and d <= 80))
            if not sure: continue
            total = sum(length(p["line"]) for p in ps)
            fit = abs(total - r["len"]) / max(total, r["len"], 1)
            best.append((d - 350 * name - 250 * num - 120 * same + 150 * wrong + 60 * fit, g, i, d))
        if best:
            score, g, i, d = min(best)
            got[r["id"]] = g, i, d
    return got

def inside(p, ring):
    y, x = p
    return sum((a[0] > y) != (b[0] > y) and x < a[1] + (y - a[0]) / (b[0] - a[0]) * (b[1] - a[1])
               for a, b in zip(ring, ring[1:] + ring[:1])) % 2 == 1

def inherit(pistes, on):
    """Outlines and small pieces take the official id of the run they belong to, or a closed run would
    look open and be routed down its outline. Adds to on: {line id: [records]}."""
    at = Grid(50)
    for i, p in enumerate(pistes):
        for q in p["pts"]: at.add(q, i)
    named = [words(p["name"] or "") for p in pistes]
    touching = [set().union(*(at.near(q, 50) for q in p["pts"])) - {i} if named[i] else set() for i, p in enumerate(pistes)]
    number = {p["id"]: p["num"] for p in pistes if p["id"] in on}  # the numbers a chain carries
    areas = []
    for i, p in enumerate(pistes):
        if p["area"]:
            ring = [q[:2] for q in p["line"]]
            ys, xs = [q[0] for q in ring], [q[1] for q in ring]
            within = {}  # line -> share of it inside, metres inside
            for k, l in enumerate(pistes):
                if l["area"]: continue
                n = sum(min(ys) <= y <= max(ys) and min(xs) <= x <= max(xs) and inside((y, x), ring) for y, x in l["pts"])
                if n: within[k] = n / len(l["pts"]), n / len(l["pts"]) * length(l["line"])
            areas.append((i, within))
    changed = True
    while changed:
        changed = False
        for i, p in enumerate(pistes):
            if p["id"] in on: continue
            src = [q for j in sorted(touching[i]) if (q := pistes[j])["id"] in on and named[j] == named[i]
                   and q["v"] == p["v"] and q["level"] == p["level"]
                   and (not p["num"] or not number[q["id"]] or p["num"] == number[q["id"]])]
            if src:
                on[p["id"]] = list({r["id"]: r for q in src for r in on[q["id"]]}.values())
                number[p["id"]] = p["num"].union(*(number[q["id"]] for q in src))
                changed = True
        for i, within in areas:
            p = pistes[i]
            if p["id"] in on or any(m >= 100 and pistes[k]["id"] not in on for k, (share, m) in within.items()): continue
            src = [pistes[k] for k, (share, m) in within.items() if share > .5 and pistes[k]["id"] in on]
            if src:
                on[p["id"]] = list({r["id"]: r for q in src for r in on[q["id"]]}.values())
                number[p["id"]] = p["num"].union(*(number[q["id"]] for q in src))
                changed = True

def main(raw):
    ele = Heights(raw / "dem")
    recs = official(raw)
    lifts, pistes = lines(raw, ele)
    grp = groups(pistes)
    lm, sm = match_lifts(recs, lifts), match_slopes(recs, pistes, grp)
    by_id = {(r["kind"], r["id"]): r for r in recs}

    matched = []  # (line, record)
    for rid, i in lm.items():
        matched.append((lifts[i], by_id["lift", rid]))
    for rid, (g, seed, d) in sm.items():
        matched += [(pistes[i], by_id["slope", rid]) for i in grp[g]]
    on = collections.defaultdict(list)
    for line, r in matched: on[line["id"]].append(r)

    # valley: from the matches, else from the nearest matched line, else from the nearest official point
    refs, sure = Grid(1000), Grid(200)
    for r in recs:
        for p in r["ends"] or ([r["at"]] if r["at"] else []): refs.add(p, r["v"])
    for line in lifts + pistes:
        if line["id"] in on:
            line["v"] = collections.Counter(r["v"] for r in on[line["id"]]).most_common(1)[0][0]
            line["dss"] = sorted({r["id"] for r in on[line["id"]]})
            for q in line["pts"][::2]: sure.add(q, line["v"])
    dropped = []
    for line in lifts + pistes:
        close = {}
        for q in line["pts"][::8] + [line["pts"][-1]]:
            for v, d in refs.near(q, 3000).items(): close[v] = min(d, close.get(v, 1e9))
        if "v" in line: continue
        if not close: dropped.append(line); continue
        votes = collections.Counter()
        for q in line["pts"][::4] + [line["pts"][-1]]:
            n = sure.near(q, 600)
            if n: votes[min(n, key=n.get)] += 1
        line["v"] = votes.most_common(1)[0][0] if votes else min(close, key=close.get)
    lost = {l["id"] for l in dropped}
    inherit([p for p in pistes if p["id"] not in lost], on)
    for p in pistes:
        if p["id"] in on: p["dss"] = sorted({r["id"] for r in on[p["id"]]})

    # names and numbers from the official record, only when all matched records agree
    filled = collections.Counter()
    for line in lifts + pistes:
        rs = on.get(line["id"])
        if not rs: continue
        for key, field in (("name", "name"), ("ref", "ref")):
            values = {r[field] for r in rs}
            if not line[key] and len(values) == 1 and (v := values.pop()) and not rs[0]["link"]:
                line[key] = v; filled[key] += 1
        if "level" in line and not line["level"]:
            line["level"] = LEVEL.get(min(r["grade"] or "9" for r in rs))
    nolevel = [p["id"] for p in pistes if "v" in p and not p["level"]]
    gone = {l["id"] for l in dropped} | set(nolevel)

    def out(line, keys): return clean({k: line.get(k) for k in keys})
    L = [out(l, ("id", "v", "name", "ref", "kind", "min", "two", "dss", "line")) for l in lifts if l["id"] not in gone]
    P = [out(p, ("id", "v", "name", "ref", "level", "both", "area", "dss", "line")) for p in pistes if p["id"] not in gone]

    # places within reach of a lift or piste
    reach = Grid(500)
    for line in lifts + pistes:
        if line["id"] not in gone:
            for q in line["pts"][::2] + [line["pts"][-1]]: reach.add(q, line["v"])
    places, seen = [], collections.defaultdict(list)
    for e in json.loads((raw / "places.json").read_text())["elements"]:
        t, c = e.get("tags", {}), e.get("center", e)
        kind = t["place"] if "place" in t else "pass" if "mountain_pass" in t else "hut" if t.get("tourism") == "alpine_hut" else "food"
        kind = "village" if kind == "town" else kind
        if "lat" not in c or not t.get("name"): continue
        at = (c["lat"], c["lon"])
        near = reach.near(at, REACH)
        if not near: continue
        names = [n.strip() for n in t["name"].split(" - ")]
        name = t.get("name:it") or names[-1]
        if any(metres(at, o) < 500 for o in seen[name, kind]): continue
        seen[name, kind].append(at)
        alt = " ".join(sorted({*names, *(v for k, v in t.items() if re.fullmatch(r"(name:(it|de|en|lld)|alt_name)", k))} - {name}))
        places.append(clean(dict(name=name, alt=alt, kind=kind, v=min(near, key=near.get),
                                 at=[round(at[0], 5), round(at[1], 5), round(ele(*at))])))

    x0, x1, y0, y1 = rectangle()
    def corner(x, y):
        return [round(math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 4096)))), 6), round(x / 4096 * 360 - 180, 6)]
    def tile(lat, lon):
        return (int((lon + 180) / 360 * 4096), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 4096))
    valleys = []
    for n, vname in enumerate(VALLEYS, 1):
        mine = [l for l in L + P if l["v"] == str(n)]
        pts = [p for l in mine for p in dense(l["line"], 200)]
        lats, lons = [p[0] for p in pts], [p[1] for p in pts]
        cells = {tile(a + dy / KY, o + dx / KX) for a, o in pts for dy in (-1500, 0, 1500) for dx in (-1500, 0, 1500)}
        bases = [l["line"][0] for l in mine if "kind" in l]
        mid = [float(np.median([p[0] for p in bases])), float(np.median([p[1] for p in bases]))]
        mid = min(bases, key=lambda p: metres(p, mid))  # a lift station, so the label sits among the slopes
        valleys.append(dict(id=str(n), name=vname, at=mid[:2], box=[[min(lats), min(lons)], [max(lats), max(lons)]],
                            cells=sorted(f"{x}-{y}" for x, y in cells if x0 <= x <= x1 and y0 <= y <= y1)))
    data = dict(bounds=[corner(x0, y1 + 1), corner(x1 + 1, y0)], valleys=valleys, lifts=L, pistes=P, places=places)
    root = Path(__file__).resolve().parent.parent
    (root / "app" / "data.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    used = {(("lift" if "kind" in l else "slope"), i) for l in L + P for i in l.get("dss", ())}
    (root / "test" / "official.json").write_text(json.dumps(
        {f"{k}:{i}": [round(c, 5) for p in (by_id[k, i]["ends"] or [by_id[k, i]["at"]]) for c in p] for k, i in sorted(used)},
        separators=(",", ":")))

    # --- report ---
    with (raw / "matches.tsv").open("w") as f:
        for r in recs:
            key = r["kind"], r["id"]
            if key not in used: continue
            if r["kind"] == "lift":
                l = lifts[lm[r["id"]]]
                a, b = l["line"][0], l["line"][-1]
                d = max(min(metres(p, a), metres(p, b)) for p in (r["ends"] or [r["at"]]))
            else:
                g, i, d = sm[r["id"]]
                l = pistes[i]
            f.write("\t".join(map(str, (r["kind"], r["id"], r["name"], r["ref"], r["grade"] or "", "->", "|".join(dict.fromkeys(l["names"])),
                                        l["ref"] or "", l.get("level") or l.get("kind"), round(d), l["id"]))) + "\n")
    print("\nvalley                                   lifts        slopes       lines: lifts pistes places cells")
    for v in valleys:
        row = [v["name"].ljust(40)]
        for kind in ("lift", "slope"):
            all_ = [r for r in recs if r["v"] == v["id"] and r["kind"] == kind]
            row.append(f"{sum((kind, r['id']) in used for r in all_)}/{len(all_)}".ljust(12))
        row += [sum(x["v"] == v["id"] for x in s) for s in (L, P, places)] + [len(v["cells"])]
        print(*row)
    for v in valleys:
        print(f"\n## {v['id']} {v['name']}: unmatched")
        for r in recs:
            if r["v"] != v["id"] or (r["kind"], r["id"]) in used: continue
            why = ""
            if not r["at"]: why = "no position"
            else:
                pool = lifts if r["kind"] == "lift" else pistes
                d, k = min((min(metres(r["at"], q) for q in (l["pts"][0], l["pts"][-1]) ) if r["kind"] == "lift" else
                            min(metres(r["at"], q) for q in l["pts"]), n) for n, l in enumerate(pool))
                l = pool[k]
                why = f"nearest {round(d)} m: {l['name'] or ''} [{l['ref'] or ''}] {l.get('level') or l.get('kind')}"
            print(f"  {r['kind']} {r['id']} '{r['name']}' n={r['ref']} d={r['grade'] or ''}  {why}")
    print(f"\ndropped, nothing official within 3 km: {len(dropped)} lines")
    for l in dropped:
        print(f"  {'lift' if 'kind' in l else 'piste'} {l['id']} {l['name'] or ''} @ {l['line'][0][0]:.3f},{l['line'][0][1]:.3f}")
    runs = collections.defaultdict(list)
    for p in P:
        if p.get("name"): runs[p["v"], words(p["name"])].append(p)
    mixed = {k: m for k, m in runs.items() if 0 < sum("dss" in p for p in m) < len(m)}
    print(f"\nnamed runs with both matched and unmatched pieces: {len(mixed)}")
    for (v, _), m in sorted(mixed.items(), key=lambda x: (int(x[0][0]), x[1][0]["name"])):
        has = [p for p in m if "dss" in p]
        for p in (p for p in m if "dss" not in p):
            near = [q for q in has if any(metres(a, b) <= 50 for a in dense(p["line"]) for b in dense(q["line"]))]
            why = ("does not touch a matched piece" if not near else
                   "different level" if all(q["level"] != p["level"] for q in near) else "different number")
            print(f"  {v} {p['name']} [{p.get('ref', '')}] {p['level']} {p['id']}{' area' if p.get('area') else ''}: {why}")
    print("pistes without difficulty skipped:", len(nolevel), "| filled:", dict(filled))
    print(len(L), "lifts", len(P), "pistes", len(places), "places", (root / "app" / "data.json").stat().st_size, "bytes")

if __name__ == "__main__":
    main(Path(sys.argv[1]))
