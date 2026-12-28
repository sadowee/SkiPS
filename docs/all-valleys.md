# All 12 valleys, with open and closed status

SkiPS grows from Alta Badia to the whole Dolomiti Superski area and learns which lifts and pistes are open. The look stays Wayfinder (`docs/build-brief.md`, its rules still apply). A phone must never need the whole area at once: the core stays about as big as today (8 MB) and each valley is saved for offline use on its own.

## Sources
- Shapes: OpenStreetMap through Overpass. Heights: Mapzen terrain tiles on AWS (terrarium).
- Official names, numbers and status: Open Data Hub, `https://tourism.api.opendatahub.com/v1/ODHActivityPoi?source=dss`, CC0. Ids look like `urn:odhactivitypoi:dss:lift:3_331`, `...:slope:4_216113`, `...:snowpark:...` (ignore). The number before `_` is the valley.
- Never fetch anything from dolomitisuperski.com: the site refuses automated visitors.

Valleys: 1 Cortina d'Ampezzo, 2 Kronplatz, 3 Alta Badia, 4 Val Gardena / Alpe di Siusi, 5 Val di Fassa / Carezza, 6 Arabba / Marmolada, 7 3 Peaks Dolomites, 8 Val di Fiemme / Obereggen, 9 San Martino di Castrozza / Passo Rolle, 10 Rio Pusteria / Bressanone, 11 Alpe Lusia / San Pellegrino, 12 Civetta. Region 0 is ignored.

## Data formats (the contract between coders)
Area: zoom 12 tiles covering 46.25 to 46.85 N, 11.30 to 12.45 E.

`app/data.json`, as today plus:
- `bounds`: `[[south, west], [north, east]]` of the terrain rectangle.
- `valleys`: `[{id: "3", name: "Alta Badia", at: [lat, lon], box: [[s, w], [n, e]], cells: ["2184-1446", ...]}]`. `box` frames the valley's lifts and pistes. `cells` are the zoom 12 tiles (`x-y`) within about 1.5 km of them.
- every lift, piste and place: `v`, its valley id. Lifts and pistes: `dss`, a list of official ids without the common part (`"3_331"`), only where the match is certain; absent means status unknown. A wrong match is worse than none.
- lifts may be of kind `funicular`. Pistes may have `park: true` (a fun slope: findable, a start or destination, never a way through). Lifts and pistes may have `alt`, a string of other names as on places.
- `roads` is dropped if nothing uses it.

`app/map/overview.bin` (zoom 8 to 11) and `app/map/12/<x>-<y>.bin` (that tile with its zoom 13 and 14 children): the base map as vector tiles. File = gzip of: uint32 little-endian header length, header JSON `{"z/x/y": [offset, length]}` with offsets from the end of the header, then the tiles. Each tile is a standard Mapbox Vector Tile (version 2, extent 4096, a small buffer) with one layer named `base`, whose features carry the same properties as today's `basemap.geojson` (`k`, `c`, `name`, `ele`, `big`).
`app/terrain/{10,11,12}/x/y.png`: terrarium, no zoom 13. Heights rounded to 0.25 m so the files shrink.
`app/basemap.geojson` goes away.

## Module contracts
`route.js`: `findRoute(graph, from, to, {avoidBlack, closed})`, `closed` an optional Set of way ids never used. `trip.js`: `createTrip({graph, route, to, avoidBlack, closed})`, also when rerouting.

`status.js`:
```js
export function readStatus(data, open, checked)
// open: Map(official id "3_331" -> boolean), kinds kept apart ("lift:3_331", "slope:4_216113")
// returns {closed: Set(our ids), unknown: Set(our ids), valleys: Map(valley id -> {lifts: [open, total], pistes: [open, total]}), checked}
// Of the matched records that are present and active: none, ours is unknown; all open or all closed, it is that.
// If they disagree, a line or lift is unknown (the skier is told, it is never silently open) and an outline
// (`area: true`) is closed. Totals count official records.
export function createStatus(data)  // {value: result | null, load(): Promise<boolean>, onChange(fn)}
```
`load()` asks for `fields=Id,IsOpen,Active&pagesize=2000` (8 KB), times out after 10 s, never throws, rejects implausible answers (fewer than 500 records), and keeps the last good answer in localStorage. The stored answer is `value` at start-up, whatever its age: the screens always say when it was checked. Sends nothing about the user.

`map.js`: `createMap(element, data, {dark, valley})`; `home(valley)`; `setClosed(Set)`: closed pistes are drawn thin, grey and dashed, and signs of closed lifts and pistes lose their colour and are struck through, in both themes; `onPick` also gives a valley (from its label at low zoom).

`offline.js`: `savedValleys()`, `saveValley(valley, onProgress)`, `removeValley(valley)`, `saveCells(cells)`. Cache name `skips-map-1`, separate from the core cache. `sw.js` answers map cells cache first and keeps what it fetches.

## What the skier sees
Drawn in `design/all-valleys/` (canvas page "All valleys"). Nothing here is built before the user approves it.
- The valley button at the top of the explore map: "Alta Badia", under it "43 of 47 lifts open". It opens **Valleys**: all 12 with lifts and pistes open, saved or "Save for offline", and "Checked today 14:05 · Dolomiti Superski".
- The chosen valley is remembered and saves itself for offline use. Starting a trip saves the cells along the route.
- Search covers all valleys, nearest or chosen valley first; a closed result says "Closed". A village typed by name is followed by its lifts, big ones first; their second line says "Gondola from Corvara in Badia". A lift belongs to the village within 650 m of its bottom station (a hamlet: 300 m), else to one within 300 m of its top ("to"). Nameless lifts (beginner carpets) and unnamed pieces are not listed.
- Routes avoid what is closed. "Avoid what is closed" sits under "Avoid black runs", on by default, shown once a status is known. If only a closed lift stands in the way, the app says so.
- Status older than today is shown as old. Without any status the app works as before and says nothing about closures.
