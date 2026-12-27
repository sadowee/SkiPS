# Design audit of the first design (commit 5ad388f)

Impeccable scanner on all screens at 390x844, plus a read of the screens and stylesheet. Score 13 out of 20.

| Area | Score | Why |
|---|---|---|
| Accessibility | 2/4 | Search at the top, 11px map credit, some white-on-blue at 4.0 to 4.4 to 1 (4.5 is the goal) |
| Speed | 4/4 | About 60 frames a second on a Mac, nothing loaded from other sites; phone not tested |
| Light and dark | 3/4 | One set of tokens, but the route was the same family of blue as blue pistes |
| Fits every phone | 3/4 | Fine from 360 to 1280 wide; the main control is out of thumb reach |
| Free of generic habits | 1/4 | One common typeface for everything, 21 text sizes, 15 weights, about a dozen corner sizes, floating cards everywhere |

Fixes, most important first, as done in `design/wayfinder/`:
1. The route is drawn in the colours you will ride and ski, with arrows on it; blue pistes and the app's own blue are now different blues.
2. "Where to?" sits at the bottom, under the thumb.
3. The next instruction fills the top edge and is about twice as large.
4. Signika, drawn for public signs, in 7 sizes and 2 weights.
5. Rounded means you can press or drag it; signs and readouts are square or round like the real ones.
6. The route shows the signs to follow in order, and arrival sums up the trip.
