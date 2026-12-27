# Build brief: version 2, live navigation that feels like Google Maps

A static, installable phone web app for skiing in Alta Badia. Search a piste, lift, village or hut, see the route, press Start, and follow an arrow that moves with you and turns when you turn. It works offline after the first load. The user called version 1 ugly and cheap: polish matters as much as function.

**Design to match:** open `design/look/{Main,Search,Route,Navigate}.html` in a browser, and read `design/make.py` for exact colours, widths, sizes and icons. The maps in the mock-ups are drawings; the real one is MapLibre.

## Rules for everyone
- Plain ES modules, no build step, no frameworks, no new dependencies, nothing loaded from another host.
- Smallest code that does the job well. Comments only where the reason is not obvious.
- Edit only the files you own. If another part needs to change, say so in your report.
- `app/route.js`, `app/data.json`, `app/basemap.geojson`, `app/terrain/` are finished. Import them, do not change them.
- Positions are `[lat, lon]` everywhere in our code. Only `map.js` converts to MapLibre's `[lon, lat]`.
- Headings are degrees clockwise from north, 0-360, or `null` when unknown.
- Respect `prefers-reduced-motion` for decorative motion. Following the skier is not decorative.
- No git, no downloads, no installs, no spawning agents. Stop only servers you started.

## Data
`route.js` exports `buildGraph(data)`, `pointsFor(graph, item)`, `findRoute(graph, from, to, {avoidBlack})`, `locate(line, pos, at)`, `metres(a, b)`.
A route is `{sec, metres, line: [[lat, lon, ele, metresAlong]], steps: [{type: 'lift'|'piste'|'walk', name, ref, level, kind, down, from, to, sec}], levels: Set}`; `from` and `to` are metres along the line.
`data.json`: `lifts` and `pistes` (`id, name, ref, line`, plus `kind, min` or `level, area`), `places` (`name, alt, kind, at`).
`basemap.geojson`: features by property `k`: wood, rock, town, water, building, stream (`big`), road (`c` 1-3, `name`), peak (`name`, `ele`). There is no ice.
`terrain/{z}/{x}/{y}.png`: terrarium encoding, zoom 10-13, 256 px.

## Module contracts

### `app/map.js` (map coder)
```js
export async function createMap(element, data)  // resolves when the first frame is drawn; rejects if WebGL is missing
// returns:
{
  onPick(fn),              // fn(item) when a piste, lift or place (raw data.json object) is tapped
  onPan(fn),               // fn() when the user drags, rotates or pinches: following stops by itself
  setPadding({top, bottom}),  // px covered by panels
  home(),                  // the whole ski area
  showItem(item | null),   // pin and highlight, fly there
  showRoute(route | null, {fit = true}),  // route on top, every other piste pale
  setMe({pos, heading, accuracy} | null), // blue dot, accuracy halo, direction cone
  flyToMe(),
  toggle3D(),              // returns true when tilted
  startNav(), stopNav(),
  nav({pos, heading, at, speed}),  // called on every GPS fix (about 1/s) and every heading change (up to 20/s)
  follow(on),              // re-centre behind the arrow
}
```

### `app/position.js` (navigation coder)
```js
export function compassHeading(event, screenAngle)   // number | null, pure
export function chooseHeading({course, speed, compass, routeBearing, previous})  // {heading, source, course}, pure; pass it back as previous
export function smoothAngle(from, to, amount)        // shortest way round, pure
export function createPosition()
// returns { start(), startCompass(): Promise<boolean>, stop(), onFix(fn), onHeading(fn), onError(fn), last }
// fix: {pos, accuracy, speed, course}; error: 'denied' | 'unavailable' | 'unsupported'
export function playRoute(route, onFix)               // preview: {pause(), resume(), stop(), paused}
```

### `app/trip.js` (navigation coder)
```js
export function createTrip({graph, route, to, avoidBlack})
// returns { route, update(fix) }  update returns:
{ at, pos, bearing, step, next, stepLeft, left: {metres, sec}, state: 'on'|'weak'|'lost'|'far'|'arrived', rerouted: boolean }
```

### `app/index.html`, `style.css`, `app.js`, `sw.js`, `manifest.webmanifest` (screens coder)
Everything the user sees except the map itself, and the wiring between the modules.
