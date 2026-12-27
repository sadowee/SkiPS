# Build brief: version 2, live navigation that feels like Google Maps

A static, installable phone web app for skiing in Alta Badia. Search a piste, lift, village or hut, see the route, press Start, and follow an arrow that moves with you and turns when you turn. It works offline after the first load. The user called version 1 ugly and cheap: polish matters as much as function.

This describes the design the app has now; it is rewritten once a new one is picked.

**The design is code.** In commit `5ad388f`, run `python3 design/build.py`, then open `design/look/index.html` (five screens, light on top, dark below). `design/ui.css` is the finished stylesheet: copy it to `app/style.css` and add only what real states need, as new rules in the same style. `design/build.py` shows the markup for every component; `design/maps.py` holds the map colours, widths, markers and the `profile()` chart. Icons are symbols in `app/icons.svg`.

What makes it SkiPS, so never water it down:
- Shape carries meaning. A circle is only ever a piste sign with its number; lifts are navy rounded squares, huts timber, walking grey.
- The navigation card takes the colour of what comes next: blue, red or black piste, navy for a lift.
- Every route shows its climbs and descents, coloured by leg, and navigation moves the blue dot along it.
- Steps are one continuous line in the colours you will ski.
- Blue `#1357F5` means you and your route. Red is a piste or the destination, never a button.
- Mona Sans only: wide and heavy for big numbers, slightly narrow for distances and map labels. No tabular figures (their zeros are slashed).
- Light and dark are equals. `data-theme="light|dark"` on `<html>` switches the CSS tokens; `LIGHT` and `DARK` in `design/maps.py` are the matching map colours. Black runs get a light outline in the dark, on the map and in the panels.
- No grey icon circles, no floating pills, no hairline between list rows.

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
export async function createMap(element, data, {dark})  // resolves when the first frame is drawn; rejects if WebGL is missing
// returns:
{
  onPick(fn),              // fn(item) when a piste, lift or place (raw data.json object) is tapped
  onPan(fn),               // fn() when the user drags, rotates or pinches: following stops by itself
  setTheme(dark),          // recolours in place: camera, route, markers and following carry on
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
Dark mode: until the user chooses, follow the phone (`prefers-color-scheme`, live). The moon/sun button on the explore screen switches it and the choice is remembered (localStorage in try/catch). Set `data-theme` in a tiny inline script in `<head>` so the page never flashes the wrong colours, keep `<meta name="theme-color">` in step, and call `map.setTheme(dark)`.
