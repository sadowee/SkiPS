# Build brief: SkiPS with the Wayfinder design

A static, installable phone web app for skiing in Alta Badia. Search a piste, lift, village or hut, see the route, press Start, and follow an arrow that moves with you and turns when you turn. It works offline after the first load. Polish matters as much as function.

**The design is code.** Run `python3 design/wayfinder/build.py`, then open `design/wayfinder/look/index.html` (six screens, light on top, dark below; one file per screen beside it, 390x844). `design/wayfinder/ui.css` is the finished stylesheet: it replaces `app/style.css`, plus only what real states need, as new rules in the same style. `design/wayfinder/build.py` shows the markup for every component; `design/wayfinder/maps.py` holds the map colours, route drawing, markers and the `profile()` chart. Icons are symbols in `app/icons.svg`.

What makes it Wayfinder, so never water it down:
- What you press or drag is rounded (14px, the sheet 20px). What you read is square and belongs to a screen edge. Circles are only ever piste signs, small squares lifts and huts.
- The route wears the colour of each leg: blue, red or black piste, navy for a lift, grey for a walk, with white arrows on it while navigating. Behind the skier it turns grey.
- `--go` (`#2340E6`) is you and the one thing to press. It is not piste blue (`#0072BC`). Red is a piste, never a button; the destination pin is `--go` too.
- "Where to?" sits at the bottom, under the thumb.
- The next instruction fills the top edge in the colour of what comes next, distance at 84px. "Then" hangs below it as a small tab.
- The route sheet shows the signs to follow in order; arriving sums up the trip.
- Signika for everything, its Negative cut for light words on dark. Sizes 15, 18, 24, 36, 56, 84, and 12 for the map credit. Weights 400 and 700.
- Light and dark are equals. `data-theme="light|dark"` on `<html>` switches the CSS tokens; `LIGHT` and `DARK` in `design/wayfinder/maps.py` are the matching map colours. Black runs get a light outline in the dark.

Fonts are local: `app/fonts/signika-latin.woff2`, `signika-latin-ext.woff2`, `signika-negative-latin.woff2`, `signika-negative-latin-ext.woff2` (variable, weight 400 to 700). A missing font file must never stop the map or a screen.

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
  setPadding({top, bottom, left}),  // px covered by panels; the map credit sits just above `bottom`, 12 px in, and panels leave it 22 px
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
