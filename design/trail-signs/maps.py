"""Draws the real area as SVG for the mock-ups: flat() looks down, tilt() is the navigation camera."""
import base64, html, io, json, math
import numpy as np
from PIL import Image
from pathlib import Path
APP = Path(__file__).parent.parent.parent / 'app'
D = json.load(open(APP / 'data.json')); G = json.load(open(APP / 'basemap.geojson'))['features']
W, H = 390, 844
KY = 111320; KX = KY * math.cos(math.radians(46.56))
LEVELS = ('easy', 'intermediate', 'advanced')
# case: outline of runs and lifts; rim: outline of black runs; steep, sunny: shaded and lit slopes; route is (outline, edge, core)
LIGHT = dict(land='#F7F9FC', wood='#D3E4DA', rock='#E9EDF3', town='#ECEAEA', water='#A8D0F0', building='#D3D3DA', road='#fff', roadedge='#CDD5E0', main='#FBE3A2', mainedge='#E3C677',
    runs=('#1766E8', '#CE2B26', '#15181E'), pale=('#A8C8F6', '#EDB0AD', '#A5ADB9'), case='#fff', rim='#fff', palerim='#fff', lift='#1D4A40', palelift='#8FA39B', ink='#12211D', tile='#1D4A40', label='#1D4A40',
    steep=(58, 92, 148), sunny=(255, 255, 255), glow=1, route=('#fff', '#8A0650', '#D1107A'), past='#A9B8B1', sky=('#BFDCF5', '#E3EFFA', '#EDF4FB'))
DARK = dict(land='#192822', wood='#12342B', rock='#24332D', town='#27362F', water='#2B5F78', building='#3B5048', road='#42584F', roadedge='#142019', main='#8A7440', mainedge='#142019',
    runs=('#4C92FF', '#FF5F55', '#080B10'), pale=('#35578C', '#7C444B', '#0E1613'), case='#0F1A16', rim='#E3EDE8', palerim='#66796F', lift='#C3D9CF', palelift='#6B8378', ink='#F1F7F4', tile='#3B7263', label='#D2E3DB',
    steep=(3, 12, 9), sunny=(170, 215, 195), glow=.34, route=('#0B1613', '#FFC2DD', '#FF5CA8'), past='#5C7268', sky=('#0A1511', '#13211C', '#192822'))
T = dict(LIGHT)

def flat(lat, lon, scale):
    f = lambda p: ((p[1] - lon) * KX * scale + W / 2, (lat - p[0]) * KY * scale + H / 2, 1)
    f.back = lambda x, y: (lat - (y - H / 2) / scale / KY, lon + (x - W / 2) / scale / KX)
    return f

def tilt(lat, lon, bearing, cx, cy, scale, horizon):
    b = math.radians(bearing); k = scale * .62
    def f(p):
        x = (p[1] - lon) * KX; y = (p[0] - lat) * KY
        r = x * math.cos(b) - y * math.sin(b); a = x * math.sin(b) + y * math.cos(b); d = 1 + a * horizon
        return (cx + r * scale / d, cy - a * k / d, 1 / d) if d > .35 else None
    def back(x, y):
        u = cy - y; den = np.where(k - u * horizon > .02, k - u * horizon, np.nan); a = u / den
        r = (x - cx) * (1 + a * horizon) / scale
        return lat + (a * math.cos(b) - r * math.sin(b)) / KY, lon + (r * math.cos(b) + a * math.sin(b)) / KX
    f.back = back
    return f

def ground(z=13):
    ts = sorted((int(p.parent.name), int(p.stem)) for p in (APP / f'terrain/{z}').glob('*/*.png'))
    x0, y0, x1, y1 = min(t[0] for t in ts), min(t[1] for t in ts), max(t[0] for t in ts), max(t[1] for t in ts)
    a = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256))
    for x, y in ts:
        c = np.asarray(Image.open(APP / f'terrain/{z}/{x}/{y}.png').convert('RGB'), float)
        a[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = c[..., 0] * 256 + c[..., 1] + c[..., 2] / 256 - 32768
    m = 40075016 * math.cos(math.radians(46.56)) / 256 / 2 ** z
    gy, gx = np.gradient(a, m); s = 1.6
    light = (-gx * s * -.55 + gy * s * -.55 * -1 * -1 + .63) / np.sqrt(1 + (gx * s) ** 2 + (gy * s) ** 2)
    return light, x0, y0, z
SHADE = ground()

def shade(f, strength=1):
    light, x0, y0, z = SHADE; q = 1.5; n = 2 ** z
    x, y = np.meshgrid(np.arange(0, W, 1 / q), np.arange(0, H, 1 / q)); la, lo = f.back(x, y); r = np.radians(la)
    px = ((lo + 180) / 360 * n - x0) * 256; py = ((1 - np.arcsinh(np.tan(r)) / math.pi) / 2 * n - y0) * 256
    ok = np.isfinite(px) & np.isfinite(py); ix = np.clip(np.nan_to_num(px), 0, light.shape[1] - 2); iy = np.clip(np.nan_to_num(py), 0, light.shape[0] - 2)
    i, j = ix.astype(int), iy.astype(int); u, v = ix - i, iy - j
    s = (light[j, i] * (1 - u) + light[j, i + 1] * u) * (1 - v) + (light[j + 1, i] * (1 - u) + light[j + 1, i + 1] * u) * v
    dark = np.clip((.63 - s) * .42, 0, .24) * strength * (1.7 if T['glow'] < 1 else 1); glow = np.clip((s - .63) * .8, 0, .5) * strength * T['glow']
    im = np.zeros(s.shape + (4,), np.uint8); im[..., :3] = np.where((dark > glow)[..., None], T['steep'], T['sunny']); im[..., 3] = np.where(ok, np.maximum(dark, glow), 0) * 255
    out = io.BytesIO(); Image.fromarray(im).save(out, 'webp', quality=72)
    return f'<image width="{W}" height="{H}" preserveAspectRatio="none" href="data:image/webp;base64,{base64.b64encode(out.getvalue()).decode()}"/>'

def dens(line, step=25):
    o = [line[0]]
    for a, b in zip(line, line[1:]):
        n = max(1, int(math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * KX) // step))
        o += [[u + (v - u) * i / n for u, v in zip(a, b)] for i in range(1, n + 1)]
    return o

def path(pts, f, close=False, tol=.7):
    runs, cur = [], []
    for p in [*map(f, pts), None]:
        if p: cur.append(p)
        elif cur: runs.append(cur); cur = []
    if close and (len(runs) != 1 or len(runs[0]) < len(pts)): return ''
    o = ''
    for q in runs:
        if len(q) < 2 or max(p[0] for p in q) < -20 or min(p[0] for p in q) > W + 20 or max(p[1] for p in q) < -20 or min(p[1] for p in q) > H + 20: continue
        k = [q[0]]
        for p in q[1:-1]:
            if math.dist(p[:2], k[-1][:2]) >= tol * 2: k.append(p)
        k.append(q[-1]); c = lambda v: f'{min(max(v, -1500), 3000):.1f}'.removesuffix('.0')
        if close and len(k) < 4: continue
        o += 'M' + 'L'.join(f'{c(p[0])} {c(p[1])}' for p in k) + ('Z' if close else '')
    return o

def ribbon(pts, f, width):
    o = ''; q = []
    for p in [*map(f, pts), None]:
        if p: q.append(p); continue
        if len(q) > 1 and max(a[1] for a in q) > 60 and min(a[1] for a in q) < 900 and max(a[0] for a in q) > -60 and min(a[0] for a in q) < 450:
            l, r = [], []
            for i, p in enumerate(q):
                a, b = q[max(0, i - 1)], q[min(len(q) - 1, i + 1)]; n = math.hypot(b[0] - a[0], b[1] - a[1]) or 1
                nx, ny = -(b[1] - a[1]) / n, (b[0] - a[0]) / n; w = width * min(p[2], 1.7) / 2
                l.append((p[0] + nx * w, p[1] + ny * w)); r.append((p[0] - nx * w, p[1] - ny * w))
            o += 'M' + 'L'.join(f'{x:.1f} {y:.1f}' for x, y in l + r[::-1]) + 'Z'
        q = []
    return o

J = 'fill="none" stroke-linejoin="round" stroke-linecap="round"'
def basemap(f, tilted=False, pale=False, s=1.0):
    o = [f'<rect width="{W}" height="{H}" fill="{T['land']}"/>']; kind = lambda k: [x for x in G if x['properties']['k'] == k]
    def areas(k):
        d = ''
        for x in kind(k):
            g = x['geometry']
            for poly in g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]:
                for r in poly: d += path([c[::-1] for c in r], f, True)
        return d
    for k, c in (('rock', T['rock']), ('wood', T['wood']), ('town', T['town']), ('water', T['water'])): o.append(f'<path fill-rule="evenodd" fill="{c}" d="{areas(k)}"/>')
    o.append(shade(f, .8 if tilted else 1))
    lines = lambda k, c=None: ''.join(path([q[::-1] for q in x['geometry']['coordinates']], f) for x in kind(k) if c is None or x['properties'].get('c') == c)
    o.append(f'<path {J} stroke="{T['water']}" stroke-width="{1.4 * s}" d="{lines("stream")}"/>')
    b = ''.join(path([c[::-1] for c in x['geometry']['coordinates'][0]], f, True, .3) for x in kind('building') if x['geometry']['type'] == 'Polygon')
    o.append(f'<path fill="{T['building']}" d="{b}"/>')
    for c, wd, col in ((3, .9, T['road']), (2, 2.2, T['road']), (1, 4, T['main'])):
        d = lines('road', c); edge = T['mainedge'] if c == 1 else T['roadedge']
        o.append((f'<path {J} stroke="{edge}" stroke-width="{(wd + 1.2) * s}" d="{d}"/>' if c < 3 else '') + f'<path {J} stroke="{col}" stroke-width="{wd * s}" d="{d}"/>')
    pal = dict(zip(LEVELS, T['pale' if pale else 'runs'])); rim = T['palerim' if pale else 'rim']; case = lambda lv: rim if lv == 'advanced' else T['case']; runs = [p for p in D['pistes'] if not p.get('area')]
    if tilted:
        for lv, col in pal.items():
            ps = [dens(p['line']) for p in runs if p['level'] == lv]
            o.append(f'<path fill="{case(lv)}" d="{"".join(ribbon(p, f, 12 if case(lv) == T["case"] else 10) for p in ps)}"/><path fill="{col}" d="{"".join(ribbon(p, f, 7) for p in ps)}"/>')
    else:
        d = {lv: ''.join(path(p['line'], f) for p in runs if p['level'] == lv) for lv in pal}
        for lv in pal: o.append(f'<path {J} stroke="{case(lv)}" stroke-width="{7 if case(lv) == T["case"] else 6}" d="{d[lv]}"/>')
        for lv, col in pal.items(): o.append(f'<path {J} stroke="{col}" stroke-width="4" d="{d[lv]}"/>')
    d = ''.join(path(dens(l['line'], 60), f) for l in D['lifts']); lc = T['palelift' if pale else 'lift']
    o.append(f'<path {J} stroke="{T['case']}" stroke-width="{3.6 * s}" opacity=".85" d="{d}"/><path {J} stroke="{lc}" stroke-width="{1.6 * s}" d="{d}"/>')
    for l in D['lifts']:
        for e in (l['line'][0], l['line'][-1]):
            p = f(e)
            if p and -9 < p[0] < W + 9 and 0 < p[1] < H: o.append(f'<circle cx="{p[0]:.1f}" cy="{p[1]:.1f}" r="{2.8 * s * min(p[2], 1.6):.1f}" fill="{T['case']}" stroke="{lc}" stroke-width="{1.5 * s}"/>')
    return o

def text(x, y, t, size=12, col=None, weight=700, anchor='middle', name=False):
    return f'<text x="{x:.0f}" y="{y:.0f}" text-anchor="{anchor}" font-size="{size}" font-weight="{weight}" style="font-family:var(--{"name" if name else "text"})" fill="{col or T['ink']}" stroke="{T['case']}" stroke-width="4" stroke-linejoin="round" paint-order="stroke">{html.escape(t)}</text>'
def use(i, x, y, s, col='#fff'): return f'<use href="#{i}" x="{x:.1f}" y="{y:.1f}" width="{s}" height="{s}" fill="{col}" color="{col}"/>'
def station(x, y, icon): return f'<rect x="{x - 12:.0f}" y="{y - 12:.0f}" width="24" height="24" fill="{T['tile']}" stroke="#fff" stroke-width="2"/>' + use(icon, x - 8, y - 8, 16)
def disc(x, y, ref, lv): return f'<circle cx="{x:.0f}" cy="{y:.0f}" r="11.5" fill="{dict(zip(LEVELS, ('var(--blue)', 'var(--red)', 'var(--black)')))[lv]}" stroke="#fff" stroke-width="2"/><text x="{x:.0f}" y="{y + 4.5:.0f}" text-anchor="middle" font-size="{13 if len(ref) < 3 else 10.5}" font-weight="900" style="font-family:var(--text)" fill="#fff">{ref}</text>'
def pin(x, y): return f'<path d="M{x - 14:.0f} {y - 46:.0f}h28v26L{x:.0f} {y:.0f}l-14-20z" fill="{T['route'][2]}" stroke="#fff" stroke-width="2.5"/><path d="M{x:.0f} {y - 39:.0f}l7 7.500-7 7.500-7-7.500z" fill="#fff"/>'
def svg(o, label): return f'<svg role="img" aria-label="{label}" width="{W}" height="{H}" viewBox="0 0 {W} {H}" style="position:absolute;inset:0;font-family:inherit">{"".join(o)}</svg>'

def ridge(route, w, h, at=None):
    """The way ahead as the skyline of the panel below it: climbs and descents, coloured by leg."""
    L = route['line']; top, low = max(p[2] for p in L), min(p[2] for p in L); X = lambda m: m / route['metres'] * w; Y = lambda e: 26 + (top - e) / (top - low) * (h - 34)
    M = 'fill="none" stroke-linejoin="miter" stroke-miterlimit="3"'; line = lambda a, b: 'M' + 'L'.join(f'{X(p[3]):.1f} {Y(p[2]):.1f}' for p in L if a - 1 <= p[3] <= b + 1); whole = line(0, route['metres'])
    o = [f'<path class="rock" d="{whole}L{w} {h + 1}L0 {h + 1}Z"/>', f'<path {M} class="snowline" stroke-width="13" d="{whole}"/>']
    for s in route['steps']:
        cls = s.get('level') or {'lift': 'cable', 'walk': 'walk'}[s['type']]; dash = ' stroke-dasharray="3 5"' if s['type'] == 'walk' else ' stroke-dasharray="10 4"' if s['type'] == 'lift' else ''
        if cls == 'advanced': o.append(f'<path {M} class="rim" stroke-width="9" d="{line(s["from"], s["to"])}"/>')
        o.append(f'<path {M} class="{cls}" stroke-width="6"{dash} d="{line(s["from"], s["to"])}"/>')
    k = max(L, key=lambda p: p[2]); x = min(max(X(k[3]), 34), w - 34)
    o.append(f'<text x="{x:.0f}" y="{max(Y(p[2]) for p in L if abs(X(p[3]) - x) < 30) + 21:.0f}" text-anchor="middle">{k[2]:,.0f} m</text>')
    if at is not None:
        i = next(k for k, p in enumerate(L) if p[3] >= at); x, y = X(at), Y(L[i][2])
        o.append(f'<path {M} class="snowline" stroke-width="7" d="{line(0, at)}"/><path {M} class="past" stroke-width="4" d="{line(0, at)}"/><path class="you" stroke-width="3" d="M{x:.1f} {y + 3:.1f}l-10-23h20z"/>')
    return f'<svg class="ridge" role="img" aria-label="Climbs and descents along the way" viewBox="0 0 {w} {h}" height="{h}">{"".join(o)}</svg>'
