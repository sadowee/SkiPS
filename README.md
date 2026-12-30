<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/banner-dark.png">
  <img src="docs/readme/banner-light.png" alt="SkiPS. Ski + GPS. Directions over lifts and pistes." width="100%">
</picture>

<p align="center">
  <b>Pick a piste, a lift, a village or a hut, press Start, and follow the arrow.</b><br>
  Live ski navigation for all 12 valleys of the Dolomiti Superski area, on iPhone and Android.
</p>

<p align="center">
  <b><a href="https://sadowee.github.io/SkiPS/">Open SkiPS</a></b> &nbsp;·&nbsp;
  <a href="#why-i-made-this">Why</a> &nbsp;·&nbsp;
  <a href="#what-it-does">What it does</a> &nbsp;·&nbsp;
  <a href="#put-it-on-your-phone">Install</a> &nbsp;·&nbsp;
  <a href="#how-it-works">How it works</a>
</p>

<p align="center">
  <img src="docs/readme/route.gif" width="262" alt="Searching for a place, seeing the route on the map and pressing Start">
  <img src="docs/readme/navigate.gif" width="262" alt="The arrow following the route down the mountain">
  <img src="docs/readme/family.gif" width="262" alt="Finding Mom on the map and getting a route to her">
</p>

## Why I made this

I go on ski trips with my parents all the time, and somehow I always end up losing my mom.

Google Maps knows roads, not pistes. A paper piste map shows every slope, but not where you are on it, and definitely not where your mom is. So I made the app I wanted on the mountain: it tells me which lifts and pistes to take, shows me moving along them, and shows my family on the same map.

So when Mom goes missing: open the group, find **Mom**, tap **Go there**.

## What it does

- **Finds the way.** Routes go over real lifts and pistes, not roads. You can avoid black runs, and lifts and pistes that are closed today.
- **Shows you live.** The map tilts, the arrow moves with you and turns when you turn.
- **Finds your family.** Make a group, send the link, and everyone sees each other on the map. No accounts.
- **Works without signal.** Save a valley before you leave the hotel. Family positions do need internet.
- **Changes its mind when you do.** Got on a different lift? It plans again from the top of that one.
- **Light and dark**, for bright snow and early evenings.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/reroute-dark.png">
  <img src="docs/readme/reroute-light.png" alt="You got on a different lift than planned. SkiPS makes a new route to the same place from the top of that lift." width="100%">
</picture>

## Put it on your phone

It is a web app, so there is no app store.

| iPhone | Android |
|---|---|
| Open [SkiPS](https://sadowee.github.io/SkiPS/) in Safari | Open [SkiPS](https://sadowee.github.io/SkiPS/) in Chrome |
| Tap **Share**, then **Add to Home Screen** | Tap the menu, then **Add to Home screen** |
| Open it from the Home Screen and allow location | Open it from the Home Screen and allow location |

## How it works

### Finding a way down

Every lift and piste is a one-way or two-way path on a big net, with the time it takes to ride or ski it. SkiPS looks for the quickest way through that net on the phone itself, not on a server.

```mermaid
flowchart LR
  A["Your GPS position"] --> C{"Quickest way<br/>over lifts and pistes"}
  B["Where you want to go"] --> C
  D["What is closed today"] --> C
  E["Avoid black runs"] --> C
  C --> F["Route on the map"]
  F --> G["Live view<br/>with the arrow"]
  G -- "you went another way" --> C
```

### Finding Mom

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/family-dark.png">
  <img src="docs/readme/family-light.png" alt="Mom's phone locks its position with the group code. The server passes it on but cannot read it. Your phone unlocks it and shows Mom on the map." width="100%">
</picture>

Names and positions are encrypted on the phone with a key made from the group code. The code never goes to the server, so whoever runs it can't see who or where you are. Anyone who has the code can, so only send it to family. You can stop sharing or leave at any time.

**One limit:** phones pause web apps in the background, so your position only moves for the others while SkiPS is open on your screen. After that they see your last position and how old it is.

## For developers

Plain JavaScript and [MapLibre GL JS](https://maplibre.org/). No framework and no build step: everything the phone needs is in `app/`.

```bash
python3 -m http.server 8123 --directory app
```

Then open http://localhost:8123. Choose a start by hand and Start plays a preview. Run the tests with `npm install` once, then `npm test`.

| File | Job |
|---|---|
| `route.js` | finds the way |
| `trip.js` | follows you along the route |
| `position.js` | reads GPS and compass |
| `status.js` | knows what is open |
| `group.js` | family groups |
| `offline.js`, `sw.js` | saved valleys, working without signal |
| `map.js` | draws the map |
| `app.js`, `sheet.js` | the screens |

<details>
<summary><b>Releasing, map data and design files</b></summary>

- **Hosting:** put `app/` on any **https** host. Phones only share position and compass with secure pages.
- **Every release:** raise the number in `CACHE` in `app/sw.js`, or phones keep the old version. Then commit and run `npm run deploy` (it puts `app/` online).
- **Refresh the map data:** `python3 tools/fetch.py raw && python3 -I tools/extract.py <extract.osm.pbf> raw && python3 tools/build.py raw && python3 tools/basemap.py raw` (`raw` is any folder for the downloads; each script says at the top what it needs and writes). If files in `app/map/12` or `app/terrain/12` changed, also raise the number in `skips-map-1` (`app/sw.js` and `app/offline.js`), or phones keep the saved old ones.
- **Design:** the rules are in [DESIGN.md](DESIGN.md). Earlier ideas: `python3 design/wayfinder/build.py`, then open `design/wayfinder/look/index.html`; also `design/trail-signs/` and `design/all-valleys/`. They draw from the app data of commit 674cdfe, see `design/wayfinder/maps.py`.
- **Family groups on your own server:** put the address of a Firebase Realtime Database in `SERVER` in `app/group.js` and the rules from [docs/firebase-rules.json](docs/firebase-rules.json) in its console.

</details>

## Good to know

SkiPS is a family project and has nothing to do with Dolomiti Superski. Open and closed status covers most lifts and pistes but not all, and can lag behind. The map knows nothing about snow conditions. **Signs on the mountain always come first.**

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL), also in the banner. Open and closed: [Open Data Hub](https://opendatahub.com/), records of Dolomiti Superski (CC0); the app asks for the whole list and sends nothing about you. Terrain: Mapzen terrain tiles on AWS. Icons: Phosphor (MIT).
