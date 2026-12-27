# Alta Badia ski navigator

Everything the phone needs is in `app/`. Put that folder on any **https** host; phones only share their position with secure pages.

- Try it here: `python3 -m http.server 8123 --directory app`, then open http://localhost:8123
- Tests: `npm test`
- Refresh the map data: save two Overpass API answers (pistes and lifts; villages, huts and roads) and the elevation tiles, then run `tools/build.py` as described at the top of that file.

Map data © OpenStreetMap contributors (ODbL). Terrain: Mapzen terrain tiles on AWS. Map library: Leaflet.

The map can't know about closed lifts, closed runs or snow conditions. Signs on the mountain always come first.
