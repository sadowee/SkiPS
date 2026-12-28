# SkiPS

Live ski navigation for the 12 valleys of the Dolomiti Superski area: search a piste, lift, village or hut, press Start, and follow an arrow that moves with you and turns when you turn. Routes go round lifts and pistes that are closed today. Works offline for every valley you save.

Live at https://sadowee.github.io/SkiPS/

Everything the phone needs is in `app/`; there is no build step. Put that folder on any **https** host: phones only share position and compass with secure pages.

- Try it: `python3 -m http.server 8123 --directory app`, then open http://localhost:8123. Choose a start by hand and Start plays a preview.
- Tests: `npm test`
- Design: `python3 design/wayfinder/build.py`, then open `design/wayfinder/look/index.html` (an earlier idea is in `design/trail-signs/`, the screens for all valleys in `design/all-valleys/`). They draw from the app data of commit 674cdfe, see `design/wayfinder/maps.py`
- **Every release:** raise the number in `CACHE` in `app/sw.js`, or phones keep the old version. Then commit and run `npm run deploy` (it puts `app/` online).
- Refresh the map data: `python3 tools/fetch.py raw && python3 -I tools/extract.py <extract.osm.pbf> raw && python3 tools/build.py raw && python3 tools/basemap.py raw` (`raw` is any folder for the downloads; each script says at the top what it needs and writes). If files in `app/map/12` or `app/terrain/12` changed, also raise the number in `skips-map-1` (`app/sw.js` and `app/offline.js`), or phones keep the saved old ones.

How it fits together: `route.js` finds the way, `position.js` reads GPS and compass, `trip.js` follows you along the route, `status.js` knows what is open, `offline.js` saves valleys, `map.js` draws, `app.js` runs the screens.

Map data © OpenStreetMap contributors (ODbL). Open and closed: Open Data Hub, records of Dolomiti Superski (CC0); the app asks for the whole list and sends nothing about you. Terrain: Mapzen terrain tiles on AWS. Map library: MapLibre GL JS. Font: Signika (OFL). Icons: Phosphor (MIT).

Open and closed status covers most lifts and pistes but not all, and can lag behind. The map knows nothing about snow conditions. Signs on the mountain always come first.
