"""The screens for all 12 valleys, in the Wayfinder design: python3 design/all-valleys/build.py -> design/all-valleys/look/."""
import importlib.util, sys
from pathlib import Path
HERE = Path(__file__).parent; sys.path.insert(0, str(HERE.parent / 'wayfinder'))
spec = importlib.util.spec_from_file_location('way', HERE.parent / 'wayfinder/build.py'); way = importlib.util.module_from_spec(spec); spec.loader.exec_module(way)
from maps import *
W, H, FONT, I, sign, tile, dist, LEVEL, LIFT = way.W, way.H, way.FONT, way.I, way.sign, way.tile, way.dist, way.LEVEL, way.LIFT
CSS = way.CSS + (HERE / 'ui.css').read_text()
SCREENS = way.SCREENS; SCREENS.clear()
way.SPRITE = way.SPRITE.replace('</svg>', """<symbol id="save" viewBox="0 0 256 256"><path d="M116 32a12 12 0 0 1 24 0v83l27-27a12 12 0 0 1 17 17l-48 48a12 12 0 0 1-17 0l-47-48a12 12 0 0 1 17-17l27 27ZM36 148a12 12 0 0 1 24 0v52h136v-52a12 12 0 0 1 24 0v60a16 16 0 0 1-16 16H52a16 16 0 0 1-16-16Z"/></symbol><symbol id="check" viewBox="0 0 256 256"><path d="M232.500 80.500l-128 128a12 12 0 0 1-17 0l-56-56a12 12 0 0 1 17-17L96 183 215.500 63.500a12 12 0 0 1 17 17Z"/></symbol></svg>""")
# open and total on 27 December 2026, from the Open Data Hub
VALLEYS = [('Linked to Alta Badia on skis', [('Alta Badia', 47, 47, 97, 109, 'kept'), ('Arabba, Marmolada', 22, 22, 32, 39, 'going'), ('Val Gardena, Alpe di Siusi', 73, 76, 186, 189, ''), ('Val di Fassa, Carezza', 53, 56, 76, 94, '')]),
    ('Other valleys', [('Kronplatz', 35, 35, 59, 59, ''), ('Cortina d’Ampezzo', 30, 35, 52, 89, ''), ('Civetta', 25, 27, 37, 48, ''), ('Alpe Lusia, San Pellegrino', 23, 23, 49, 64, ''), ('Rio Pusteria, Bressanone', 25, 26, 45, 54, ''), ('Val di Fiemme, Obereggen', 35, 35, 79, 85, ''), ('3 Peaks', 30, 30, 79, 86, ''), ('San Martino, Passo Rolle', 23, 25, 31, 42, '')])]
SHUT = {30074461, 95083109, 30075940, 570501501}
shutsign = lambda x: x.replace('class="', 'class="shut ', 1)

def closedmap(f, pale=False):
    """The usual map, with closed pistes dashed and faint."""
    every = D['pistes']; D['pistes'] = [p for p in every if p['id'] not in SHUT]; o = basemap(f, pale=pale); D['pistes'] = every
    d = ''.join(path(p['line'], f) for p in every if p['id'] in SHUT); c = '#8FA0BA' if T['glow'] < 1 else '#6B7B95'
    return o + [f'<path {J} stroke="{T["case"]}" stroke-width="6" d="{d}"/><path {J} stroke="{c}" stroke-width="3" stroke-dasharray="3 7" d="{d}"/>']
def shutdisc(x, y, ref):
    c = '#A9B8CF' if T['glow'] < 1 else '#4C5B75'; bg = '#16223A' if T['glow'] < 1 else '#fff'
    return f'<circle cx="{x:.0f}" cy="{y:.0f}" r="11.500" fill="{bg}" stroke="{c}" stroke-width="2"/><text x="{x:.0f}" y="{y + 4.6:.1f}" text-anchor="middle" font-size="13" font-weight="700" fill="{c}">{ref}</text><path stroke="{c}" stroke-width="2" d="M{x - 8:.0f} {y + 8:.0f}l16-16"/>'

def screens(dark):
    T.update(DARK if dark else LIGHT); say = way.screen
    f = flat(46.5575, 11.9095, .13); o = closedmap(f) + [way.CONE]
    for n, side in (('Piz la Ila', 1), ('Braia Fraida', -1), ('La Brancia', -1), ('Piz Sorega', -1)):
        p = f(way.lift[n]['line'][0]); o.append(station(p[0], p[1], LIFT.get(way.lift[n]['kind'], ('drag',))[0]) + text(p[0] + 17 * side, p[1] + 4.5, n, 15, T['label'], 700, 'start' if side > 0 else 'end'))
    for p in D['pistes']:
        q = p['line'][len(p['line']) // 2]
        if p['id'] in (30074461, 30075940): o.append(shutdisc(*f(q)[:2], p['ref']))
        elif p.get('name') in ('Gran Risa', 'Altin', 'Bamby', 'Piz Sorega A', 'Biok') and not p.get('area'): o.append(disc(*f(q)[:2], p.get('ref', ''), p['level']))
    u = f(way.lift['Bamby']['line'][1]); o.append(way.you(u[0], u[1], 215))
    say('ValleyMap', 'Explore, with the valley on top', svg(o, 'Map around San Cassiano. Closed pistes are dashed') + f'''<h1 class="sr">SkiPS</h1>
    <button class="valley"><span><span class="n">Alta Badia</span><span class="sub">47 of 47 lifts open</span></span>{I('down')}</button>
    <div class="stack" style="bottom:196px"><button aria-label="{'Light' if dark else 'Dark'} mode">{I('sun' if dark else 'moon')}</button><button aria-label="Show the map in 3D">3D</button><button class="on" aria-label="Go to my position">{I('you')}</button></div><p class="credit" style="bottom:182px">© OpenStreetMap contributors</p>
    <div class="dock"><button class="go where">{I('search')}Where to?</button><div class="kinds"><button>{sign('intermediate', '')}Pistes</button><button>{tile('lift', 'gondola')}Lifts</button><button>{tile('hut', 'hut')}Huts</button></div></div>''')

    keep = {'kept': lambda n: f'<span class="keep kept" role="img" aria-label="{n} is saved for offline">{I("check")}</span>', 'going': lambda n: f'<span class="keep" role="img" aria-label="Saving {n}, 62 percent"><span class="ring"></span></span>', '': lambda n: f'<button class="keep" aria-label="Save {n} for offline">{I("save")}</button>'}
    row = lambda v: f'<li class="line row{" here" if v[0] == "Alta Badia" else ""}"><button class="name">{v[0]}</button><span class="num">{v[1]}<small>/{v[2]}</small></span><span class="num">{v[3]}<small>/{v[4]}</small></span>{keep[v[5]](v[0])}</li>'
    say('Valleys', 'Valleys: what is open today', f'''<div class="board"><header><button aria-label="Back">{I('back')}</button><h1>Valleys</h1></header><p class="when">Open now, checked today at 14:05</p>
    <div class="line heads"><span>Valley</span><span>Lifts</span><span>Pistes</span><span>Save</span></div><div style="overflow:hidden">{''.join(f'<h2>{t}</h2><ul>{"".join(map(row, vs))}</ul>' for t, vs in VALLEYS)}</div></div>''')

    hit = lambda b, n, s, d, shut=False: f'<button class="hit{" shut" if shut else ""}">{shutsign(b) if shut else b}<span class="t"><span class="n">{n}</span><span class="sub">{s}</span></span><span class="d">{"Closed" if shut else d}</span></button>'
    rows = [hit(sign('easy', '10'), '<b>Biok</b> - Saraghes', 'Blue piste, Alta Badia', '', True), hit(tile('lift', 'chair'), '<b>Biok</b>', 'Chairlift, Alta Badia', '1.9 km'), hit(sign('easy', '13'), '<b>Biok</b>', 'Blue piste, Alta Badia', '2.1 km'), hit(sign('easy', '7'), '<b>Biok</b> - Pralongia II', 'Blue piste, Alta Badia', '2.6 km'), hit(sign('easy', ''), 'Piz Sorega - <b>Biok</b>', 'Blue piste, Alta Badia', '1.6 km')]
    say('SearchClosed', 'Search, with a closed piste', f'''<div class="search"><h1 class="sr">Search</h1><div class="field"><button aria-label="Back">{I('back')}</button><input aria-label="Where to?" value="biok"><button aria-label="Clear">{I('close')}</button></div>
    <div class="tabs"><button aria-pressed="true">All</button><button aria-pressed="false">Pistes</button><button aria-pressed="false">Lifts</button><button aria-pressed="false">Huts</button></div><div class="hits">{''.join(rows)}</div></div>''')

    P = way.R['plan']; f = flat(46.5375, 11.8955, .062); o = closedmap(f, True) + flatroute(P, f); a, e = f(P['line'][0]), f(P['line'][-1])
    o.append(f'<circle cx="{a[0]:.0f}" cy="{a[1]:.0f}" r="8.500" fill="#fff" stroke="{T["route"][2]}" stroke-width="5"/>' + pin(*e[:2]) + text(e[0] + 21, e[1] - 22, 'Gran Risa', 18, weight=700, anchor='start') + text(a[0], a[1] - 18, 'Corvara', 18, weight=700))
    mark = lambda s: tile('quiet', 'walk') if s['type'] == 'walk' else tile('lift', LIFT.get(s['kind'], ('drag',))[0]) if s['type'] == 'lift' else sign(s['level'], s.get('ref'))
    ends = f'<div class="ends"><button class="back" aria-label="Back">{I("back")}</button><span class="wire">{I("pin")}</span><button class="end">Corvara</button><button class="end">Gran Risa</button></div>'
    say('RouteOpen', 'Route around what is closed', svg(o, 'Route from Corvara to the top of Gran Risa') + ends + f'''<section class="sheet" style="height:500px"><button class="grab" aria-label="Show more"></button><div class="sum"><h1 class="big">32<small>min</small></h1><p class="r"><b>Arrive 14:38</b>5.2 km, 3 lifts</p></div>
    <ol class="chain" aria-label="Signs to follow">{''.join(f'<li>{mark(x)}</li>' for x in P['steps'])}</ol>{profile(P, 358, 104)}
    <button class="go">Start</button><div class="opts"><label class="opt">{sign('advanced', ' ')}Avoid black runs<input class="switch" type="checkbox" role="switch" checked></label><label class="opt">{shutsign(sign('easy', ' '))}Avoid what is closed<input class="switch" type="checkbox" role="switch" checked></label></div><p class="seen">Open and closed as of today, 14:05</p></section>''')

    s = next(x for x in reversed(P['steps']) if x['type'] == 'lift'); k = LIFT.get(s['kind'], ('drag', 'Drag lift'))
    q = f(way.lift[s['name']]['line'][0]); c = '#A9B8CF' if dark else '#4C5B75'
    o.append(f'<rect x="{q[0] - 12:.0f}" y="{q[1] - 12:.0f}" width="24" height="24" rx="4" fill="{"#16223A" if dark else "#fff"}" stroke="{c}" stroke-width="2"/>' + use(k[0], q[0] - 8, q[1] - 8, 16, c) + f'<path stroke="{c}" stroke-width="2" d="M{q[0] - 9:.0f} {q[1] + 9:.0f}l18-18"/>')
    say('NoWay', 'When a closed lift is in the way', svg(o, 'Map between Corvara and Gran Risa') + ends + f'''<section class="dock stuck"><div class="why">{shutsign(tile('lift', k[0]))}<h1>{s['name']} is closed</h1></div><p class="t">There is no open way to Gran Risa without this {k[1].lower()}. Closed as of today, 14:05.</p><button class="go">Go somewhere else</button><button class="stop">Show the way anyway</button></section>''')

for dark in (False, True): screens(dark)
out = HERE / 'look'; out.mkdir(exist_ok=True)
for n, (t, b) in SCREENS.items(): (out / f'{n}.html').write_text(f'<!doctype html><html lang="en"><meta charset="utf-8"><title>{t}</title><link rel="stylesheet" href="{FONT}"><style>body{{margin:0}}{CSS}</style>{b}</html>')
(out / 'index.html').write_text('<!doctype html><title>SkiPS valleys</title><body style="margin:0;padding:24px;display:grid;grid-template-columns:repeat(5,390px);gap:24px;background:#8D99AB">' + ''.join(f'<iframe title="{t}" src="{n}.html" width="{W}" height="{H}" style="border:0;flex:none"></iframe>' for n, (t, _) in SCREENS.items()))
if __name__ == '__main__': print(*SCREENS)
