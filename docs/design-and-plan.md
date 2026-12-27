# Alta Badia ski navigator: design and plan

**Why:** pull out your phone at a junction, see where you are and which lift or piste to take next.

## Approach
- **Chosen: web page added to the home screen.** Works on iPhone and Android, no app store. Tracking pauses when the screen locks.
- Rejected: native app. Only needed for voice from a pocket.
- Rejected: Google Maps or another routing service. None of them knows piste direction or lifts.

## What it does
- Map of the whole area: pistes in blue/red/black, lifts, villages, huts, shaded relief.
- Search a piste, lift, village or hut. Start is GPS or a chosen place.
- Highlighted route, step list, "avoid black runs" switch.
- Live dot, large next step, new route when you leave the current one.
- Works without reception after the first load.

Not included: accounts, other resorts, live lift status, voice.

## Rules
- Pistes are followed in the mapped direction. Off-piste (freeride) runs are never used.
- With "avoid black runs" on and no other way, say so. Never use a black run silently.
- A piste destination means the top of it; a lift means its bottom station.
- Outside the ski area, ask for a starting place instead of routing from far away.

## Files
| File | Job |
|---|---|
| `tools/build.py` | OpenStreetMap + elevation -> `app/data.json`, `app/relief.jpg` |
| `app/route.js` | Pure logic: `buildGraph(data)`, `findRoute(graph, from, to, opts)`, `locate(route, pos, at)` |
| `app/app.js`, `index.html`, `style.css` | Map, search, directions, GPS |
| `app/sw.js`, `manifest.webmanifest` | Offline and home-screen install |
| `test/route.test.mjs` | Routing and tracking checks on the real data |

## Order of work, each checked before the next
1. Data: every lift and piste has a sensible direction and a height.
2. Routing: known trips use known lifts; no uphill pistes; avoid-black holds; no route reported honestly.
3. Map, search, directions.
4. Tracking and offline.
5. Phone-sized run-through with a simulated skier, including leaving the route and denied GPS.

## Most likely to go wrong
- Weak or jumpy GPS must not trigger constant rerouting.
- A route that crosses itself must not jump the skier ahead.
- GPS denied or unavailable: picking a start by hand still works.
- Two pistes with the same name.
- Start and destination the same.
