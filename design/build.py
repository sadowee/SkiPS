"""Builds the mock-up screens: python3 design/build.py -> design/look/*.html (index.html shows them side by side)."""
import json, math, re
from pathlib import Path
from maps import *
HERE = Path(__file__).parent; R = json.load(open(HERE / 'route.json')); SPRITE = (HERE / 'icons.svg').read_text().replace('<svg ', '<svg style="display:none" ', 1)
CSS = (HERE / 'ui.css').read_text()
I = lambda n: f'<svg class="i" aria-hidden="true"><use href="#{n}"/></svg>'
LIFT = {'gondola': ('gondola', 'Gondola'), 'chair_lift': ('chair', 'Chairlift'), 'cable_car': ('gondola', 'Cable car')}
LEVEL = {'easy': 'Blue piste', 'intermediate': 'Red piste', 'advanced': 'Black piste'}
place = {p['name']: p['at'] for p in D['places']}; lift = {l.get('name'): l for l in D['lifts']}
sign = lambda lv, ref: f'<span class="sign {lv}{" long" if len(ref or "") > 2 else ""}">{ref or I("ski")}</span>'
tile = lambda c, i: f'<span class="tile {c}">{I(i)}</span>'
dist = lambda m: f'{round(m / 10) * 10:.0f} m' if m < 1000 else f'{m / 1000:.1f} km'
split = lambda s: '{}<small>{}</small>'.format(*s.split(' '))
STATUS = '<div aria-hidden="true" style="position:absolute;left:34px;right:28px;top:17px;display:flex;justify-content:space-between;font-weight:900;font-size:18px;z-index:9;COLOR"><span>14:06</span><svg width="27" height="13" viewBox="0 0 27 13"><rect x=".5" y=".5" width="22" height="12" fill="none" stroke="currentColor" opacity=".45"/><rect x="2" y="2" width="16" height="9" fill="currentColor"/><path d="M24 4h2.500v5H24z" fill="currentColor" opacity=".5"/></svg></div>'
SCREENS = {}
def screen(name, title, body, status='inherit', time='14:06'):
    dark = T['glow'] < 1; SCREENS[name + 'Dark' * dark] = (title + ', dark' * dark, f'<div class="app" data-theme="{"dark" if dark else "light"}" style="width:{W}px;height:{H}px">{SPRITE}{STATUS.replace('COLOR', 'color:' + status).replace('14:06', time)}{body}</div>')

def you(x, y, b): return f'<path d="M{x:.0f} {y:.0f}L{x - 34:.0f} {y - 74:.0f}H{x + 34:.0f}Z" fill="url(#cone)" transform="rotate({b} {x:.0f} {y:.0f})"/><path transform="translate({x:.0f} {y:.0f}) rotate({b})" d="M0-19 14 16 0 9-14 16Z" fill="{T['route'][2]}" stroke="#fff" stroke-width="3"/>'
CONE = '<defs><radialGradient id="cone" gradientUnits="objectBoundingBox" cx=".5" cy="1" r="1"><stop offset="0" stop-color="#D1107A" stop-opacity=".5"/><stop offset="1" stop-color="#D1107A" stop-opacity="0"/></radialGradient></defs>'

def screens(dark):
    T.update(DARK if dark else LIGHT)
    # explore
    f = flat(46.5625, 11.9035, .115); o = basemap(f) + [CONE]
    for n, dx in (('La Villa', -34),): p = f(place[n]); o.append(text(p[0] + dx, p[1] - 4, n, 19, weight=900, name=True))
    for n, side in (('Piz la Ila', 1), ('Braia Fraida', 1), ('La Brancia', -1), ('Piz Sorega', -1)):
        p = f(lift[n]['line'][0]); o.append(station(p[0], p[1], LIFT.get(lift[n]['kind'], ('drag',))[0]) + text(p[0] + 17 * side, p[1] + 4.5, n, 15, T['label'], 700, 'start' if side > 0 else 'end'))
    for n in ('Gran Risa', 'Altin', 'Bamby', 'Piz Sorega A'):
        r = next(x for x in D['pistes'] if x.get('name') == n and not x.get('area')); p = f(r['line'][len(r['line']) // 2]); o.append(disc(p[0], p[1], r.get('ref', ''), r['level']))
    u = f(lift['Bamby']['line'][1]); o.append(you(u[0], u[1], 215))
    screen('Explore', 'Explore', svg(o, 'Map of the pistes and lifts around La Villa and San Cassiano') + f'''<h1 class="sr">SkiPS</h1>
    <div class="stack" style="bottom:204px"><button aria-label="{'Light' if dark else 'Dark'} mode">{I('sun' if dark else 'moon')}</button><button aria-label="Show the map in 3D">3D</button><button class="on" aria-label="Go to my position">{I('you')}</button></div><p class="credit" style="bottom:186px">© OpenStreetMap contributors</p>
    <div class="finder"><button>{I('search')}Where to?</button><div class="kinds"><button>{sign('intermediate', '')}Pistes</button><button>{tile('lift', 'gondola')}Lifts</button><button>{tile('hut', 'hut')}Huts</button></div></div>''')

    # search
    def hit(badge, name, sub, d, q='piz'): return f'<button class="hit">{badge}<span class="t"><span class="n">{re.sub(f"(?i)({q})", "<b>\\1</b>", name)}</span><span class="sub">{sub}</span></span><span class="d">{d}</span></button>'
    drop = lambda n: (lambda r: f"{LEVEL[r['level']]}, {abs(r['line'][0][2] - r['line'][-1][2])} m drop")(next(x for x in D['pistes'] if x.get('name') == n and not x.get('area')))
    rows = [hit(tile('lift', 'gondola'), 'Piz la Ila', 'Gondola from La Villa', '450 m'), hit(tile('lift', 'gondola'), 'Piz Sorega', 'Gondola from San Cassiano', '2.9 km'), hit(sign('intermediate', '12'), 'Piz Sorega A', drop('Piz Sorega A'), '1.1 km'), hit(sign('easy', '11'), 'Piz Sorega B', drop('Piz Sorega B'), '1.1 km'), hit(tile('hut', 'hut'), 'Piz Boè Alpine Lounge', 'Food and drink', '4.6 km')]
    seen = {'Piz la Ila', 'Piz Sorega', 'Piz Sorega A', 'Piz Sorega B', 'Piz Boè Alpine Lounge'}
    for x in [*D['pistes'], *D['places']]:
        n = x.get('name') or ''
        if 'piz' in n.lower() and n not in seen and len(n) < 28 and len(rows) < 10 and x.get('kind') not in ('village', 'town', 'hamlet'):
            seen.add(n); at = x['line'][0] if 'line' in x else x['at']; far = dist(math.hypot((at[0] - 46.5665) * KY, (at[1] - 11.9035) * KX))
            rows.append(hit(sign(x['level'], x.get('ref')), n, drop(n), far) if 'line' in x else hit(tile('hut', 'hut'), n, 'Food and drink', far))
    screen('Search', 'Search', f'''<div class="search"><h1 class="sr">Search</h1><div class="field"><button aria-label="Back">{I('back')}</button><input aria-label="Where to?" value="piz"><button aria-label="Clear">{I('close')}</button></div>
    <div class="tabs"><button aria-pressed="true">All</button><button aria-pressed="false">Pistes</button><button aria-pressed="false">Lifts</button><button aria-pressed="false">Huts</button></div><div class="hits">{''.join(rows)}</div></div>''')

    # route
    P = R['plan']; f = flat(46.5425, 11.8935, .066); o = basemap(f, pale=True); d = path(P['line'], f)
    o.append(f'<path {J} stroke="{T['route'][0]}" stroke-width="13" d="{d}"/><path {J} stroke="{T['route'][1]}" stroke-width="9.5" d="{d}"/><path {J} stroke="{T['route'][2]}" stroke-width="6.5" d="{d}"/>')
    a, e = f(P['line'][0]), f(P['line'][-1]); o.append(f'<rect x="{a[0] - 8:.0f}" y="{a[1] - 8:.0f}" width="16" height="16" fill="#fff" stroke="{T['route'][2]}" stroke-width="5"/>' + pin(*e[:2]) + text(e[0] + 21, e[1] - 22, 'Gran Risa', 19, weight=900, anchor='start', name=True) + text(a[0], a[1] - 18, 'Corvara', 19, weight=900, name=True))
    def leg(s):
        if s['type'] == 'walk': return f'<li class="leg walk">{tile("quiet", "walk")}<span><span class="n">Walk to the lift</span></span><span class="d">{dist(s["to"] - s["from"])}</span></li>'
        if s['type'] == 'lift': k = LIFT.get(s['kind'], ('drag', 'Drag lift')); return f'<li class="leg lift">{tile("lift", k[0])}<span><span class="n">{s["name"]}</span><span class="sub">{k[1]}, about {round(s["sec"] / 60)} min</span></span><span class="d">{dist(s["to"] - s["from"])}</span></li>'
        return f'<li class="leg {s["level"]}">{sign(s["level"], s.get("ref"))}<span><span class="n">{s.get("name") or "Connecting piste"}</span><span class="sub">{LEVEL[s["level"]]}</span></span><span class="d">{dist(s["to"] - s["from"])}</span></li>'
    screen('Route', 'Route', svg(o, 'Route from Corvara to the top of Gran Risa') + f'''<div class="ends"><button class="back" aria-label="Back">{I('back')}</button><span class="wire">{I('pin')}</span><button class="end">Corvara</button><button class="end">Gran Risa</button></div>
    <section class="sheet" style="height:372px">{ridge(P, 390, 118)}<div class="sum"><h1 class="big">32<small>min</small></h1><p class="r"><b>Arrive 14:38</b>5.2 km, 3 lifts</p></div>
    <button class="go">Start</button><label class="opt">{sign('advanced', ' ')}Avoid black runs<input class="switch" type="checkbox" role="switch" checked></label><ol class="legs">{''.join(map(leg, P['steps']))}</ol></section>''')

    # live navigation
    N = R['nav']; L = dens(N['line'], 20)
    def nav(name, title, at, nxt, then, speed, look=70, cy=560):
        i = next(k for k, p in enumerate(L) if p[3] >= at); p0 = L[i]; pb = next(p for p in L if p[3] >= at + look); brg = math.degrees(math.atan2((pb[1] - p0[1]) * KX, (pb[0] - p0[0]) * KY))
        f = tilt(p0[0], p0[1], brg, 195, cy, 1.05, .0012); o = basemap(f, True, True, 1.7)
        past = dens([p for p in L if at - 330 <= p[3] <= at], 12); ahead = dens([p for p in L if at <= p[3] <= at + 3000], 12)
        o.append(f'<path fill="{T['route'][0]}" d="{ribbon(past, f, 27)}"/><path fill="{T['past']}" d="{ribbon(past, f, 20)}"/><path fill="{T['route'][0]}" d="{ribbon(ahead, f, 32)}"/><path fill="{T['route'][1]}" d="{ribbon(ahead, f, 26)}"/><path fill="{T['route'][2]}" d="{ribbon(ahead, f, 19)}"/>')
        o.append(f'<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{T['sky'][0]}"/><stop offset=".5" stop-color="{T['sky'][1]}"/><stop offset="1" stop-color="{T['sky'][2]}" stop-opacity="0"/></linearGradient><radialGradient id="under"><stop offset=".3" stop-color="#0F1C30" stop-opacity=".5"/><stop offset="1" stop-color="#0F1C30" stop-opacity="0"/></radialGradient><linearGradient id="arrow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F0449B"/><stop offset="1" stop-color="#D1107A"/></linearGradient></defs><rect width="390" height="300" fill="url(#sky)"/>')
        o.append(f'<g transform="translate(195 {cy})"><ellipse cy="20" rx="46" ry="26" fill="url(#under)"/><path d="M0-46 36 36 0 19-36 36Z" fill="#fff" stroke="#fff" stroke-width="11" stroke-miterlimit="3"/><path d="M0-46 36 36 0 19-36 36Z" fill="url(#arrow)"/><path d="M0-46 36 36 0 19Z" fill="#8A0650"/></g>')
        if name == 'Arrive': return o + [pin(195, cy - 62)]
        mins = round(sum(s['sec'] * min(1, max(0, (s['to'] - at) / (s['to'] - s['from']))) for s in N['steps']) / 60); left = N['metres'] - at; go = next(s for s in N['steps'] if at < s['to']); badge, cls, what, kind = nxt
        screen(name, title, svg(o, 'Live view, looking the way you are facing') + f'''<section class="next {cls}"><div class="main">{badge}<div><p class="big">{split(dist(go["to"] - at))}</p><h1 class="n">{what}</h1></div></div><p class="then">Then {then}</p></section>
    <div class="speed" style="bottom:204px"><b class="big">{speed}</b><span>km/h</span></div><div class="stack" style="bottom:204px"><button aria-label="Turn the map to north">{I('compass')}</button></div>
    <section class="dash">{ridge(N, 390, 96, at)}<div class="row"><p class="stat"><b class="big">{mins} min</b><span>{dist(left)}, arrive 14:{6 + mins:02d}</span></p><button class="steps" aria-label="All steps">{I('list')}</button><button class="stop">End</button></div></section>''', '#fff')
    nav('NavPiste', 'Next is a red piste', 3560, (sign('intermediate', '12'), 'intermediate', 'Piz Sorega A', ''), f'{tile("quiet", "walk")}walk to San Cassiano', 9, 230)
    nav('NavLift', 'Next is a lift', 2300, (tile('lift', 'chair'), 'lift', 'La Fraina chairlift', ''), f'{sign("intermediate", "12")}Piz Sorega A', 34)

    # arrived: the whole skyline, done
    down = sum(max(0, a[2] - b[2]) for a, b in zip(L, L[1:]) for s in N['steps'] if s['type'] == 'piste' and s['from'] <= a[3] < s['to'])
    o = nav('Arrive', '', N['metres'] - 90, None, '', 0, 60, 360)
    screen('Arrive', 'Arrived', svg(o, 'San Cassiano') + f'''<section class="sheet arrive">{ridge(N, 390, 150)}<h1>You’ve arrived</h1><p class="sub">San Cassiano, 14:42</p>
    <div class="tally"><p><b>{down:,.0f} m</b><span>skied downhill</span></p><p><b>{dist(N['metres'])}</b><span>travelled</span></p><p><b>{sum(s['type'] == 'lift' for s in N['steps'])}</b><span>lifts</span></p></div><button class="done">Done</button></section>''', time='14:42')

for dark in (False, True): screens(dark)

out = HERE / 'look'; out.mkdir(exist_ok=True)
FONT = 'https://fonts.googleapis.com/css2?family=Piazzolla:wght@500;800;900&family=Alegreya+Sans:wght@500;700;900&display=swap'  # the app will need its own copy to work offline
for n, (t, b) in SCREENS.items(): (out / f'{n}.html').write_text(f'<!doctype html><html lang="en"><meta charset="utf-8"><title>{t}</title><link rel="stylesheet" href="{FONT}"><style>body{{margin:0}}{CSS}</style>{b}</html>')
(out / 'index.html').write_text('<!doctype html><title>SkiPS screens</title><body style="margin:0;padding:24px;display:grid;grid-template-columns:repeat(6,390px);gap:24px;background:#8D99AB">' + ''.join(f'<iframe title="{t}" src="{n}.html" width="{W}" height="{H}" style="border:0;flex:none"></iframe>' for n, (t, _) in SCREENS.items()))
if __name__ == '__main__':
    print(*SCREENS)
    # Claude Design canvas: python3 design/build.py <folder>
    import sys
    if len(sys.argv) > 1:
        to = Path(sys.argv[1]); css, font = CSS, FONT
        for n, (t, b) in SCREENS.items(): (to / f'{n}.dc.html').write_text(f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{t}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="{font}">
<style>body{{margin:0}}
{css}</style>
</helmet>
{b}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{W},"height":{H}}}}}'>
class Component extends DCLogic {{ renderVals() {{ return {{}}; }} }}
</script>
</body>
</html>
""")
        c = json.load(open(to / 'canvas.json')); c['title'] = 'SkiPS design'; c['order'] = [f'{n}.dc.html' for n in SCREENS]
        c['boards'] = {f'{n}.dc.html': {'x': i % 6 * 470, 'y': i // 6 * 960, 'w': W, 'h': H, 'title': t, 'radius': 0, 'is_interactive': True} for i, (n, (t, _)) in enumerate(SCREENS.items())}
        json.dump(c, open(to / 'canvas.json', 'w'))
