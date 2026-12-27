# SkiPS

Live ski navigation for Alta Badia: search a piste, lift, village or hut, press Start, and follow an arrow that moves with you and turns when you turn. Works offline after the first visit.

Live at https://sadowee.github.io/SkiPS/

Everything the phone needs is in `app/`; there is no build step. Put that folder on any **https** host: phones only share position and compass with secure pages.

- Try it: `python3 -m http.server 8123 --directory app`, then open http://localhost:8123. Choose a start by hand and Start plays a preview.
- Tests: `npm test`
- Design: `python3 design/wayfinder/build.py`, then open `design/wayfinder/look/index.html` (an earlier idea is in `design/trail-signs/`)
- **Every release:** raise the number in `CACHE` in `app/sw.js`, or phones keep the old version. Then commit and run `npm run deploy` (it puts `app/` online).
- Refresh the map data: `tools/build.py` (pistes, lifts, places) and `tools/basemap.py` (land, roads, terrain); each says at the top what it needs.

How it fits together: `route.js` finds the way, `position.js` reads GPS and compass, `trip.js` follows you along the route, `map.js` draws, `app.js` runs the screens.

Map data © OpenStreetMap contributors (ODbL). Terrain: Mapzen terrain tiles on AWS. Map library: MapLibre GL JS. Font: Signika (OFL). Icons: Phosphor (MIT).

The map can't know about closed lifts, closed runs or snow conditions. Signs on the mountain always come first.
