"""Turn the raw downloads into app/data.json (all 12 valleys) and test/official.json.

Usage: python3 tools/build.py <raw folder>      (filled by tools/fetch.py and extract.py; needs numpy and Pillow)
Prints, per valley, how many official lifts and slopes found their line, and what did not.
Writes <raw folder>/matches.tsv, one line per official record matched, for checking by hand.
"""
import collections, heapq, json, math, re, sys, unicodedata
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
# Lifts checked by hand that no rule can safely find: official id -> (OpenStreetMap ways, why).
HAND_LIFTS = {
    "1_218": ([850621640], "Averau: number 5 and 946 m both agree"),
    "1_228": ([26780550, 1547744398], "one record, two sections via Colfiere"),
    "1_230": ([33208987], "title says Bus Tofana, number 28; record's stations are poor"),
    "1_793997110": ([1004286463, 1004286464], "one record, two sections"),
    "5_491": ([776227464], "name, number and length; record's station is the neighbouring gondola's"),
    "6_530": ([28461156, 32548266], "Malga Ciapela to Serauta is two sections"),
    "7_552": ([54237694], "number 4; its stations are swapped with 7_551"),
    "9_639": ([58178097], "only Colbricon Express; record's stations and length are poor"),
    "9_651": ([325845143], "the second of two parallel platters, 9_650 has the first"),
    "10_715": ([1082102040], "Plose 1 is Plosebahn I; record spans both sections"),
    "10_7110": ([1082102039], "Plose 2 is Plosebahn II; record spans both sections"),
    "10_717": ([48468606], "only Rifugio Cai; length agrees, stations 640 m off"),
    "10_730": ([27463455, 1549430847], "one record, Ski Express I and II"),
    "7_212525": ([776522170, 1233496282], "one record, two Stiergarten sections"),
    "3_331": ([30074441], "the funicular to the Gran Risa, number 55"),
    "4_358": ([30213571], "the underground Gardena Ronda Express, number 11"),
    "4_363": ([386837388], "the Raschoetz funicular, number 4"),
}
# For pistes: OpenStreetMap way -> (all the official ids it has, why). Replaces whatever the rules gave it.
HAND_PISTES = {w: (ids.split(), why) for ids, why, *ways in (
    ("3_215699", "'Col Alta' is a slip for 'Col Alt', same Braia Fraida link", 923054911),
    # swaps and copies the rules cannot tell apart
    ("9_216282", "Tognola 1, the black 1 km, not the red 1.7 km", 58178098),
    ("9_216283", "Tognola 1, the red 1.7 km", 58178116),
    ("9_216266", "Ferrari, easy 880 m, is Ferrari I", 202673289),
    ("9_216267", "Ferrari II only", 1024634309),
    ("2_3279", "Trasse 2A is the way numbered 2a", 1580241665),
    ("2_1778593535", "Trasse 2B only", 106092217),
    ("4_216112", "the long Dantercepies, 3000 m", 32196965),
    ("4_216114", "the short Dantercepies, 700 m", 32558799),
    ("3_215752", "not the 100 m link to Baby La Crusc", 30075934),
    ("1_215892", "the Schuss itself; 1_215895 is the whole 2.4 km run", 99343082),
    ("", "an outline around Fermeda, no record of its own", 1131551147),
    ("6_215784", "Incisa number 33 is Forcella Incisia", 30074448),
    ("3_215722", "Frara - Sodlisia is number 40A", 1107322387),
    ("6_65186381", "number 38 is Due Baite, not Rientro 26", 1122492145, 476057387, 51997472),
    # runs no rule finds
    ("8_184921", "number 20A, Variante Muro Pala Santa", 203462716),
    ("1_215884", "only Loita; its official point is 2 km off", 374174787),
    ("1_215856", "Caprioli 1, number 86", 374180250),
    ("7_183130", "Moos, number 6; the way is named just '6'", 245610104),
    ("7_64736672", "number 41c is at the end of the name", 773742066),
    ("7_1764755370", "Skiweg III to Kreuzbergpass and Signaue", 639915753),
    ("1_1681714202", "Skiweg Rumerlo, number 45", 927077209, 1476589952, 1476589953),
    ("5_216019", "Gherdecia is Gardeccia, number 4", 52085632),
    ("5_30122635", "Canazei 6bis", 98477486),
    ("11_86606", "Direttissima number 7 at Le Cune", 145007902),
    ("5_215995", "Aloch Checene, number 8", 839380272),
    ("7_301115", "Pra' di guardiani is Pra dei Guardiani", 308126719),
    ("1_215925", "Tambres 2 is the short branch", 374180256),
) for w in ways}
HAND_PISTES.update({w: (ids.split(), why) for ids, why, *ways in (
    ("2_3297", "outlines of Ried; 16a is a 300 m variant", 1357780018, 1358627289, 1358627290),
    ("6_215798", "Bellunese 60, lower pieces", 1495928351, 1597387742),
    ("12_6550888", "Fernazza; a second title of a Fertazza record also says Fernazza", 43117270, 923006235, 923006236),
    ("", "Skilift Armentarola's record is for the drag lift's slope, not these flats", 621259068, 771063359, 919676131),
    ("", "Gran Paradiso - Piz Seteur: two records fit, neither well", 49067235, 658691911),
    ("", "a short two-way link beside Boé, not the run", 1110233869),
    ("", "Taiarezze 96 is official in Auronzo, 21 km from these Cortina lines", 99343073, 767865776),
    ("1_215923", "Taiarezze in Auronzo", 374172319),
    ("1_30683525 1_215848", "upper Cacciatori: one fits by place and length, the other by number", 49358896),
) for w in ways})
HAND_PISTES.update({w: (ids.split(), why) for ids, why, *ways in (
    # fun slopes and parks, only where an official record fits
    ("3_215734", "Bordercross La Para is Funcross Biok / La Para", 920996108, 920996110),
    ("4_216209", "Speedtrap Punta d'Oro, German Goldknopf", 255023825),
    ("8_1661503380", "Morea Snowpark", 654276634),
    ("11_187546", "Boardercross Lusia", 904513539),
    # official slopes no rule finds: place, length, grade and the number in the way's name
    ("1_215836", "A. Tomba is Alberto Tomba in Auronzo", 374172311, 374172312),
    ("1_215885", "Malon 1 and Malon 2 are the two Malon runs", 374172317, 374172318),
    ("2_1458476", "Puregg, the blue one of two lines from one top", 982919761),
    ("2_1458477", "Hintner Riese, the black one", 1349462067),
    ("2_3352", "the only slope at Terenten", 101787951),
    ("3_609794", "Bioch is Biok", 1505386326),
    ("3_609792 3_215736", "also Pralongia - San Cassiano: same start, 2.9 km, 330 m down", 48800393),
    ("4_1699970886", "Skiweg Costabella, the Costabella variant", 41990865),
    ("5_182271", "number 30A is in the way's name", 329614763, 768717598),
    ("5_182291", "number 43A is in the way's name", 211193214),
    ("7_182959", "number 11 from Helm down to Stiergarten", 238192362, 1232000001, 1232000002, 54457362, 231615113, 231615102, 231615111),
    ("7_84479488", "number 11 from Stiergarten down towards Sexten", 773742065, 1231999987),
    ("7_183135", "number 10a", 699935948),
    ("7_183145", "Rienz, the blue run east of Trenker", 245598090, 1149451802, 1149451803),
    ("7_183143", "Trenker, the red run", 1354998822, 245598089),
    ("7_183146", "Waldheim I, the line that starts at its point", 245610098),
    ("7_183147", "Waldheim I/bis, the other line", 245610099, 1149456636),
    ("7_183150 7_183151", "two Sonnleiten lines, 38 and 38a: which is which is not known", 245599360, 245599361),
    ("7_183152", "Kameriot, number 39", 245599362, 1148056606),
    ("7_71823328", "number 12b", 231609291, 778025195),
    ("7_28554915", "number 41b", 776522149, 776522150, 776522151),
    ("7_301103", "number 41a, Drei Zinnen", 1147610934, 1147610935),
    ("7_301111", "number 6b", 776226818, 887789910, 776226817, 776226816, 776226820),
    ("10_215945", "Filler 1 is the lower, shorter line", 249373839),
    ("10_215946", "Filler 2 starts at the top", 245614434),
    ("10_215971", "the slope at the Randoetsch lift", 772989524, 772989525, 772989526),
    ("11_1798219716 11_187547", "Aquile Funslope 2e, listed twice", 654261088),
    ("11_186578", "exact name; OpenStreetMap writes 31bsi for 31bis", 1011504751),
) for w in ways})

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

# "Verbindung", "collegamento" and "raccordo" are one word; "Plan da Tieja" is "Plan de Tieja".
LINKS = {"verbindung", "verbindungspiste", "collegamento", "raccordo"}

def exact(names):
    """Whole names only, for the second look for pistes: no parts, no beginnings."""
    def one(s): return "".join("link" if w in LINKS else w for w in words(s) if w not in ("da", "de"))
    out = set()
    for n in filter(None, names):
        for s in n.split(";"):
            s = re.sub(r"\(.*?\)", "", s)  # "Seggiovia Pralongiá (Punta Trieste - La Marmotta)"
            parts = re.split(r"\s+[-–]\s*|\s*[-–]\s+", s)
            out |= {one(s), "~" + "+".join(sorted(map(one, parts)))}  # "~": the same ends either way round
    return out - {"", "link", "~", "~link"}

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
                             exact=exact(names), titles=sorted(set(filter(None, names))),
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

# Ways whose tags do not say they are slopes, though they are. Nothing about their tags says so reliably.
EXTRA = {  # way -> (why, tags it lacks)
    498827778: ("the lower end of Furcia 9 B, mapped without a difficulty", {"piste:difficulty": "easy"}),
}
# Highways a skier does not ride, however the way is tagged.
STREET = {"steps", "corridor", "residential", "footway", "pedestrian", "cycleway", "service"}

# Lifts and pistes that are gone or not there yet; many keep their ordinary tags beside one of these.
def is_dead(t): return any(t.get(k) == "yes" for k in ("abandoned", "disused", "construction", "proposed", "demolished", "razed"))

def is_slope(t, wid):
    """Is a way of ski.json (not in the Overpass answer) something to ski down or along?"""
    kind = t.get("piste:type")
    if kind in ("downhill", "yes", "downhill;sled") or wid in EXTRA: return True
    return (kind == "connection" and t.get("highway") not in STREET
            and any(t.get(k) for k in ("piste:difficulty", "piste:name", "piste:ref")))

def chain(ways):
    """[points] of ways that meet end to end -> the shortest way between the two loose ends (a passing loop has two)."""
    at = collections.defaultdict(list)
    for w in ways:
        for one in (w, w[::-1]): at[one[0]["lat"], one[0]["lon"]].append(one)
    loose = [k for k, v in at.items() if len(v) == 1]
    if len(loose) != 2: return None
    queue, seen = [(0, loose[0], at[loose[0]][0][:1])], set()
    while queue:
        d, end, line = heapq.heappop(queue)
        if end == loose[1]: return line
        if end in seen: continue
        seen.add(end)
        for w in at[end]:
            heapq.heappush(queue, (d + length([(p["lat"], p["lon"]) for p in w]), (w[-1]["lat"], w[-1]["lon"]), line + w[1:]))

def elements(raw, box):
    """(ways to build from, ways of them that came from ski.json, area relations)."""
    ways = [w for w in json.loads((raw / "dolomiti.json").read_text())["elements"] if w["type"] == "way"]
    ski = json.loads((raw / "ski.json").read_text())["elements"]
    have = {w["id"] for w in ways}
    def inside(w): return all(box[0] <= p["lat"] <= box[2] and box[1] <= p["lon"] <= box[3] for p in w["geometry"])
    new, rails = [], collections.defaultdict(list)
    for w in ski:
        if w["type"] != "way" or w["id"] in have or not inside(w): continue
        if w["tags"].get("railway") == "funicular": rails[w["tags"].get("name")].append(w)
        else: new.append(w)
    for name, parts in rails.items():  # a railway comes in many pieces; it takes the id of its longest
        line = chain([w["geometry"] for w in parts])
        if not line: sys.exit(f"funicular {name}: its pieces no longer join into one line")
        main_ = max(parts, key=lambda w: length([(p["lat"], p["lon"]) for p in w["geometry"]]))
        new.append(dict(main_, geometry=line))
    # A relation that names one run names its unnamed pieces; tour relations (Sellaronda) carry no number.
    runs, areas = collections.defaultdict(set), []
    for r in ski:
        if r["type"] != "relation": continue
        t = r["tags"]
        ref = t.get("piste:ref") or t.get("ref")
        if t.get("type") == "route" and t.get("route") == "piste" and ref and t.get("piste:type") in (None, "downhill"):
            for m in r["members"]: runs[m["ref"]].add((t.get("piste:name") or t.get("name"), ref))
        elif t.get("type") == "multipolygon" and t.get("piste:type") == "downhill":
            areas.append(r)
    for w in ways + new:
        t = w["tags"]
        if len(runs.get(w["id"], ())) == 1 and "aerialway" not in t:
            (name, ref), = runs[w["id"]]
            if name and not (t.get("name") or t.get("piste:name")): t["piste:name"] = name
            if not (t.get("ref") or t.get("piste:ref") or t.get("piste:number")): t["piste:ref"] = ref
    return ways + new, {w["id"] for w in new}, areas

def lines(raw, ele):
    lifts, pistes = [], []
    x0, x1, y0, y1 = rectangle()
    lat = lambda y: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 4096))))
    ways, new, areas = elements(raw, (lat(y1 + 1), x0 / 4096 * 360 - 180, lat(y0), (x1 + 1) / 4096 * 360 - 180))

    def points(geometry):
        g = [[round(p["lat"], 5), round(p["lon"], 5), round(ele(p["lat"], p["lon"]))] for p in geometry]
        return [p for i, p in enumerate(g) if not i or p[:2] != g[i - 1][:2]]

    def piste(wid, t, g, **more):
        L = length(g)
        area = t.get("area") == "yes" or g[0] == g[-1]
        way = t.get("piste:oneway") or t.get("oneway")
        drop = g[0][2] - g[-1][2]
        if way != "yes" and drop < -10: g.reverse(); drop = -drop
        # OpenStreetMap draws pistes downhill; only nearly flat or explicitly two-way ones go both ways.
        both = area or way == "no" or (way != "yes" and drop < L * .03)
        own, street = t.get("piste:name"), t.get("name")
        name = own or street if "highway" in t else street or own
        names = [name, own, t.get("name:it"), t.get("name:de"), t.get("name:lld"), t.get("alt_name")]
        pistes.append(dict(id=wid, name=name, ref=t.get("piste:ref") or t.get("ref") or t.get("piste:number"),
                           level=t.get("piste:difficulty"), both=both, area=area, line=g, names=[n for n in names if n],
                           other=[t.get(k) for k in ("name", "piste:name", "name:en", "official_name")], **more))

    for w in ways:
        t = {**w["tags"], **EXTRA.get(w["id"], ("", {}))[1]}
        if is_dead(t): continue
        park = t.get("piste:type") in ("snow_park", "playground")
        if not (t.get("railway") == "funicular" or "aerialway" in t or (w["id"] in HAND_PISTES if park else
                t.get("piste:difficulty") != "freeride" and (w["id"] not in new or is_slope(t, w["id"])))): continue
        g = points(w["geometry"])
        if len(g) < 2: continue
        L = length(g)
        names = [t.get(k) for k in ("name", "name:it", "name:de", "name:lld", "alt_name", "official_name")]
        other = [t.get("name:en"), t.get("piste:name")]
        if t.get("railway") == "funicular":
            if t.get("tunnel") == "yes":  # underground: the ground above says nothing about the track
                for i, p in enumerate(g): p[2] = round(g[0][2] + (g[-1][2] - g[0][2]) * length(g[:i + 1]) / L)
            if g[-1][2] < g[0][2] - 15: g.reverse()
            m = re.fullmatch(r"(\d+):(\d\d)", t.get("duration", ""))  # here minutes and seconds
            lifts.append(dict(id=w["id"], name=t.get("name"), ref=t.get("ref"), kind="funicular",
                              min=round(int(m[1]) + int(m[2]) / 60 if m else L / 5 / 60, 1), two=True, line=g,
                              names=[n for n in names if n], other=other))
        elif "aerialway" in t:
            if t["aerialway"] not in ("cable_car", "gondola", "mixed_lift", "chair_lift", "drag_lift", "t-bar", "j-bar",
                                      "platter", "rope_tow", "magic_carpet"): continue
            if g[-1][2] < g[0][2] - 15: g.reverse()
            two = t.get("oneway") == "no" or t["aerialway"] in ("gondola", "cable_car")
            speed = 0.7 if t["aerialway"] == "magic_carpet" else 2.5
            lifts.append(dict(id=w["id"], name=t.get("name"), ref=t.get("ref"), kind=t["aerialway"],
                              min=round(minutes(t.get("aerialway:duration")) or L / speed / 60, 1), two=two, line=g,
                              names=[n for n in names if n], other=other))
        else:
            piste(w["id"], t, g, **({"park": True} if park else {}))  # a park only where an official record fits

    # A mapped area with none of our lines inside it is a slope that would otherwise be missing.
    taken = {l["id"] for l in pistes + lifts}
    for r in areas:
        rest = [(m["ref"], points(m["geometry"])) for m in r["members"] if m["role"] == "outer" and len(m["geometry"]) > 1]
        while rest:
            part = [rest.pop(0)]
            ring = list(part[0][1])
            while ring[0] != ring[-1]:
                nxt = next((x for x in rest if ring[-1] in (x[1][0], x[1][-1])), None)
                if not nxt: break
                rest.remove(nxt); part.append(nxt)
                ring += (nxt[1] if nxt[1][0] == ring[-1] else nxt[1][::-1])[1:]
            flat = [q[:2] for q in ring]
            if ring[0] != ring[-1] or any(sum(inside(q, flat) for q in dense(l["line"])) * 25 > 60
                                          for l in pistes if not l["area"]): continue
            wid = max(part, key=lambda x: length(x[1]))[0]
            if wid in taken: continue
            taken.add(wid)
            piste(wid, dict(r["tags"], area="yes"), ring)
    for wid in EXTRA:
        if wid not in taken: sys.exit(f"EXTRA {wid} ({EXTRA[wid][0]}): no longer in the inputs; check it again")
    for l in lifts + pistes:
        cut = [unnumbered(n) for n in l["names"]]
        l["forms"], l["pts"] = variants([n for n, _ in cut]), dense(l["line"])
        l["num"] = numbers(l["ref"]).union(*(k for _, k in cut))
        l["digits"] = digits(n for n, _ in cut)
        l["exact"] = exact([n for n, _ in cut] + l["names"])  # "3-Tre" is a name, not number 3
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
    """{record id: [lifts]}. By both stations, then name or number, best pairs first; then by name and length."""
    at = Grid(500)
    for i, l in enumerate(lifts):
        for p in (l["line"][0], l["line"][-1]): at.add(p, i)
    pairs, by = [], {r["id"]: r for r in recs if r["kind"] == "lift"}
    index = {l["id"]: i for i, l in enumerate(lifts)}
    for rid, (ways, why) in HAND_LIFTS.items():
        if rid not in by or any(w not in index for w in ways):
            sys.exit(f"HAND_LIFTS {rid} ({why}): the record or one of ways {ways} is gone from the inputs; check it again")
    for r in recs:
        if r["kind"] != "lift" or not r["at"] or r["id"] in HAND_LIFTS: continue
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
            # Several times longer or shorter with no number in common: another lift, or a bus or train.
            L = length(l["line"])
            if r["len"] and not num and max(L, r["len"]) > 2.5 * min(L, r["len"]): sure = False
            if sure: pairs.append((far + near - 300 * name - 100 * num, r["id"], i, far))
    got = {rid: [index[w] for w in ways] for rid, (ways, _) in HAND_LIFTS.items()}
    used = {i for m in got.values() for i in m}
    for score, rid, i, far in sorted(pairs):
        if rid not in got and i not in used:
            got[rid] = [i]; used.add(i)
    # "Coston andata" and "Coston ritorno" are one lift: a second record on a taken one, if both stations fit.
    for score, rid, i, far in sorted(pairs):
        if rid not in got and far <= 50 and name_score(by[rid]["forms"], lifts[i]["forms"]): got[rid] = [i]
    # Records with poor or no stations: a free lift of the same length whose name and position or number agree.
    def same(a, b): return name_score(a["forms"], b["forms"]) == 2
    for r in by.values():
        if r["id"] in got or not r["len"]: continue
        fit = []
        for i, l in enumerate(lifts):
            name = name_score(r["forms"], l["forms"])
            if i in used or not name or abs(length(l["line"]) - r["len"]) > .12 * r["len"]: continue
            num = r["num"] & l["num"]
            alone = name == 2 and sum(same(o, l) for o in by.values()) == 1 and sum(same(r, m) for m in lifts) == 1
            ends = r["ends"] or ([r["at"]] if r["at"] else [])
            if ends:
                near = min(metres(p, q) for p in ends for q in (l["line"][0], l["line"][-1]))
                ok = near <= 60 or (near <= 500 and (alone or num))
            else:  # no position: the lift must at least be in the record's valley
                ok = (alone or num) and any(o["v"] == r["v"] and o["at"] and metres(o["at"], l["line"][0]) < 3000 for o in by.values())
            if ok: fit.append(i)
        if len(fit) == 1: got[r["id"]] = fit; used.add(fit[0])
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

def match_names(recs, pistes, grp, got):
    """{record id: [groups]}. Official positions of pistes are often rough or one dummy shared by many records, so
    a run with exactly the official name is taken from further off. got is match_slopes' answer."""
    slopes = [r for r in recs if r["kind"] == "slope"]
    shared = collections.Counter(r["at"] for r in slopes)
    placed = [r for r in slopes if r["at"] and shared[r["at"]] < 3]
    at = Grid(1000)
    for r in placed: at.add(r["at"], r["v"])
    names = [set().union(*(pistes[i]["exact"] for i in m)) for m in grp]
    nums = [set().union(*(pistes[i]["num"] for i in m)) for m in grp]
    named = {g for rid, (g, _, _) in got.items() for r in slopes if r["id"] == rid and r["exact"] & names[g]}
    found = {r["id"] for r in slopes if r["id"] in got and r["exact"] & names[got[r["id"]][0]]}
    out = {rid: [g] for rid, (g, _, _) in got.items()}
    for r in slopes:
        hits = []
        for g, m in enumerate(grp):
            if not r["exact"] & names[g]: continue
            num = r["num"] & nums[g]
            if r["num"] and nums[g] and not num: continue
            pts = [q for i in m for q in pistes[i]["pts"]]
            far = min(metres(r["at"], q) for q in pts) if r in placed else None
            if not (num or far is not None and far <= 100 or r["grade"] in {GRADE.get(pistes[i]["level"]) for i in m}):
                continue
            # Nowhere near, or nowhere at all: the run must be in the record's valley, and the name the only one.
            if far is None or far > 1500:
                if r["id"] in found: continue  # it has its run already, no reason to look further off
                if sum(bool(r["exact"] & o["exact"]) and o["num"] == r["num"] for o in slopes) > 1: continue
                if not any(v == r["v"] for q in pts[::10] for v in at.near(q, 1000)): continue
            hits.append(g)
        if not hits: continue
        old = out.get(r["id"], [])
        # A run not named for this record, with another number or exactly another record's name, was a neighbour.
        if old and not r["exact"] & names[old[0]] and (old[0] in named or r["num"] and nums[old[0]]
                                                       and not r["num"] & nums[old[0]]): old = []
        out[r["id"]] = list(dict.fromkeys(old + hits))
    return out

def inside(p, ring):
    y, x = p
    return sum((a[0] > y) != (b[0] > y) and x < a[1] + (y - a[0]) / (b[0] - a[0]) * (b[1] - a[1])
               for a, b in zip(ring, ring[1:] + ring[:1])) % 2 == 1

CROSS = re.compile("cross|snowpark|speedtrap", re.I)

def agreeing(p, rs):
    """The records a piste piece really carries: one that is named for it outranks one that only shares its number
    or a copied position."""
    rs = [r for r in rs if not CROSS.search(r["name"]) or any(map(CROSS.search, p["names"]))]
    named = [r for r in rs if r["exact"] & p["exact"]]
    if named:
        # "Colz - Doninz" and "Doninz - Colz" are two records: the order counts when one of them has it.
        named = [r for r in named if any(f[0] != "~" for f in r["exact"] & p["exact"])] or named
        if any(r["num"] & p["num"] for r in named):
            named = [r for r in named if not (r["num"] and p["num"] and not r["num"] & p["num"])]
        return named
    part = [r for r in rs if name_score(r["forms"], p["forms"])]
    return part or rs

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
        for i, p in enumerate(pistes):
            # A short piece between matched pieces of one number, whatever it is called, is the same run.
            if p["id"] in on or p["area"] or not p["num"] or length(p["line"]) > 150: continue
            ends = [[pistes[j] for j in at.near(q, 30) if j != i and pistes[j]["id"] in on and pistes[j]["v"] == p["v"]
                     and p["num"] & number[pistes[j]["id"]]] for q in (p["pts"][0], p["pts"][-1])]
            ids = [{tuple(sorted(r["id"] for r in on[q["id"]])) for q in e} for e in ends]
            if (ids[0] and ids[0] == ids[1] and len(ids[0]) == 1
                    and (not p["names"] or any(name_score(r["forms"], p["forms"]) for r in on[ends[0][0]["id"]]))):
                on[p["id"]] = on[ends[0][0]["id"]]
                number[p["id"]] = p["num"]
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
    parks = [p for p in pistes if p.get("park")]  # matched by hand alone, so they take no record off a real run
    pistes = [p for p in pistes if not p.get("park")]
    grp = groups(pistes)
    lm, sm = match_lifts(recs, lifts), match_slopes(recs, pistes, grp)
    by_id = {(r["kind"], r["id"]): r for r in recs}
    more = match_names(recs, pistes, grp, sm)

    matched = []  # (line, record)
    for rid, m in lm.items():
        matched += [(lifts[i], by_id["lift", rid]) for i in m]
    for rid, groups_ in more.items():
        matched += [(pistes[i], by_id["slope", rid]) for g in groups_ for i in grp[g]]
    on = collections.defaultdict(list)
    for line, r in matched: on[line["id"]].append(r)
    def settle():
        """Drops what a piece should not carry, then applies the hand table."""
        for p in pistes:
            if p["id"] in on: on[p["id"]] = agreeing(p, on[p["id"]])
        for way, (ids, why) in HAND_PISTES.items():
            on[way] = [by_id["slope", i] for i in ids]
        for k in [k for k, v in on.items() if not v]: del on[k]
    pistes += parks
    ways = {p["id"] for p in pistes}
    for way, (ids, why) in HAND_PISTES.items():
        if way not in ways or any(("slope", i) not in by_id for i in ids):
            sys.exit(f"HAND_PISTES {way} ({why}): the way or one of records {ids} is gone from the inputs; check it again")
    settle()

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
    settle()  # an outline collects from several lines
    for p in pistes:
        p.pop("dss", None)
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

    # other names people may type
    def keys(n): return {"".join(words(n)), re.sub(r"[\W_]", "", n.lower())}
    taken = collections.defaultdict(set)  # a name another line has is not a second name of this one
    for line in lifts + pistes:
        if "v" in line and line["name"]:
            for k in keys(line["name"]): taken["level" in line, line["v"], k].add(line["name"])
    for line in lifts + pistes:
        seen, alt = keys(line["name"] or ""), []
        for n in line["names"] + line["other"] + [t for r in on.get(line["id"], ()) for t in r["titles"]]:
            for one in (n or "").split(";"):
                one = re.sub(r"\s+", " ", one).strip()
                if any(taken["level" in line, line.get("v"), k] - {line["name"]} for k in keys(one)): continue
                if not keys(one) & seen and re.search(r"[^\W\d]{2}", one): seen |= keys(one); alt.append(one)
        line["alt"] = " / ".join(alt)

    def out(line, keys): return clean({k: line.get(k) for k in keys})
    L = [out(l, ("id", "v", "name", "ref", "alt", "kind", "min", "two", "dss", "line")) for l in lifts if l["id"] not in gone]
    P = [out(p, ("id", "v", "name", "ref", "alt", "level", "both", "area", "park", "dss", "line")) for p in pistes if p["id"] not in gone]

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
    hand = {i for ids, _ in HAND_PISTES.values() for i in ids}
    used = {(("lift" if "kind" in l else "slope"), i) for l in L + P for i in l.get("dss", ())}
    (root / "test" / "official.json").write_text(json.dumps(
        # empty: matched by hand, by exact name alone or without a position: no distance to test against
        {f"{k}:{i}": [] if (i in HAND_LIFTS if k == "lift" else i in hand or i not in sm or i not in pistes[sm[i][1]].get("dss", ()) or sm[i][0] not in more[i]) else
            [round(c, 5) for p in (by_id[k, i]["ends"] or [by_id[k, i]["at"]]) if p for c in p] for k, i in sorted(used)},
        separators=(",", ":")))

    # --- report ---
    (root / "test" / "names.json").write_text(json.dumps(
        {i: by_id["slope", i]["titles"] for i in sorted({i for p in P for i in p.get("dss", ())})},
        ensure_ascii=False, separators=(",", ":")))
    with (raw / "matches.tsv").open("w") as f:
        for r in recs:
            key = r["kind"], r["id"]
            if key not in used: continue
            if r["kind"] == "lift":
                rows = []
                for l in (lifts[i] for i in lm[r["id"]]):
                    a, b = l["line"][0], l["line"][-1]
                    ends = r["ends"] or ([r["at"]] if r["at"] else [])
                    rows.append((l, max((min(metres(p, a), metres(p, b)) for p in ends), default=-1)))
            else:
                rows = [(p, round(min(metres(r["at"], q) for q in p["pts"])) if r["at"] else -1)
                        for p in pistes if r["id"] in p.get("dss", ())]
            for l, d in rows:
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
