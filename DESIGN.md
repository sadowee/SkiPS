# SkiPS design system

Feel: Apple Maps. Calm, native, map first. The map fills the screen; everything else floats on it and says less.
The CSS variables at the top of `app/style.css` are the source of truth. Use only those; no other sizes, colours, radii or gaps.

## Type
`-apple-system, system-ui, sans-serif`. The map labels use `system-ui` too, set in `app/map.js`.

| Token | Size / line | Use |
|---|---|---|
| `--t-title` | 34 / 40 | the main number of a screen, weight 700, tracking -0.02em |
| `--t-head` | 22 / 28 | screen and sheet titles, 600 |
| `--t-body` | 17 / 22 | rows, buttons (600), names |
| `--t-sub` | 15 / 20 | second lines |
| `--t-note` | 13 / 18 | notes, chart labels, signs, map credit |

Weights 400 and 600. 700 only for the main number. Numbers that change use tabular figures.

## Space, shape
- Gaps: `--s1` 4, `--s2` 8, `--s3` 12, `--s4` 16, `--s5` 24. Side margin 16.
- Radius: `--r-sheet` 28, `--r` 16 for cards and buttons, `--r-nav` 12 for the navigation card, `--r-icon` 8 for small icons. Piste signs are round.
- Touch: `--touch` 48, during navigation `--touch-nav` 56.
- Safe areas: `--safe-top` and `--safe-bottom` are the phone's own insets, nothing else. The map ignores them. A control at
  the top edge adds `--safe-top` once; nothing guesses the height of a status bar.

## Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--surface` | white 50% | #2C2C2E 48% | floating sheets and cards, with `--blur`; a step lighter than the dark map |
| `--solid` | #FFFFFF | #1C1C1E | full-screen panels |
| `--fill` | #767680 12% | #767680 28% | quiet buttons, fields, grouped rows |
| `--label` | #1C1C1E | #FFFFFF | text |
| `--label-2` | #545458 | #E5E5EA | second lines; strong enough to read on the translucent surface |
| `--separator` | #3C3C43 18% | #FFFFFF 14% | hairlines, inset to the text |
| `--accent` | #0A66F0 | #0A66F0 | the one primary action, and you on the map |
| `--switch-on` | #636366 | #8E8E93 | the track of a switch that is on; off is `--fill`, the knob always white |
| `--red-text` | #D70015 | #FF6961 | the word End |
| `--blue`, `--red`, `--black` | #0072BC #CE2B26 #15181E | #1F7FC7 #D8403A #000 + rim | piste difficulty, nothing else |
| `--lift` | #636366 | #636366 | lift icons, squares |

One accent. The destination pin, switches and links stay neutral. Dark is neutral grey, never navy.
Light is the default between 7:00 and 18:00; outside those hours the phone's own setting counts. A choice in the app wins.

## Surfaces
Translucent, `blur(20px) saturate(180%)`, `--shadow`. One layer only: nothing translucent on something translucent; what sits
on a sheet uses `--fill`. With reduced transparency or more contrast they are opaque: white, or #2C2C2E in dark.

## Motion
Transform and opacity only. Movement you can touch is a spring that starts from where the thing is and keeps the finger's
speed; the rest is short.

| What | How |
|---|---|
| Sheet | follows the finger 1:1, projects the flick, springs to one of 3 stops; damping 1, 0.85 after a flick; response 0.35 s; resists past the ends. Home and search, and the route |
| Press | scale 0.97, 100 ms, on touch down |
| Screen in / out | from and back to its own edge, `--ease`, 300 / 200 ms |
| Search | Cancel slides in and the field's fill draws in (200 ms); the filter's thumb slides (200 ms); kinds and filter swap with a 150 ms fade; rows do not animate |
| Preview | camera flies to the route (900 ms), then the route draws in (800 ms), then its signs fade in |
| Start | the header leaves up and the sheet down (200 ms), then the navigation panels come in (300 ms); the camera tilts with you on screen all the way |
| Re-centre | enters with scale and fade; tapped, it presses to 0.92, its arrow shoots up and the pill shrinks towards you (280 ms), then your arrow pulses once |

Reduced motion: no movement, a 150 ms fade.

## Screens
- **Home and search.** One sheet. *Low*: grabber and search field. *Middle* (home): plus Pistes, Lifts, Huts as three equal
  quiet buttons with neutral icons. *Full* (search): field, Cancel, a segmented All / Pistes / Lifts / Huts, and the list,
  up to 8px under the status bar, the map blurred behind. Pulling it up opens search without the keyboard; tapping the field
  opens it with one. Down, Cancel, back and Escape are one step back. Rows: at least 56px, 36px sign, hairlines inset to the
  text; under a heading that names the valley the rows don't. Opened from the route preview it is full, and down leaves it.
  Wide screens: a column, no stops.
- **Valleys.** A sheet over the map up to 8px under the status bar: title, close, when it was checked, one line on saving. Down,
  close, back and Escape are one step back. Rows: at least 60px, name and "x of y lifts · x of y pistes", hairlines inset to
  the text; the chosen one is a `--fill` row marked Selected. Save: download arrow, progress ring, filled neutral check.
  Wide screens: the column.
- **Questions.** A floating card above the home bar on `--solid` at 94%, two equal buttons on a quiet fill; the harmful one in
  `--red-text`, the safe one focused. Black backdrop, 30% light, 50% dark. Scale and fade in.
- **Group.** A full-screen panel on `--surface` with `--blur`, see-through but readable, over explore or
  navigation. Others are 32px neutral grey (`--lift`)
  monogram circles with a white ring and their name; faded after 2 minutes without news. Never a piste colour or the accent.
- **Route preview.** Header card: back, from, to. Sheet stops: *low* (time and Start), *middle* (adds the signs, the elevation
  profile, the status, Options), *full* (adds the steps). Neighbouring steps with the same sign are shown once.
- **Navigation.** One card floating under the status bar, at most 100 px: badge, distance, instruction, then a 28 px *Then*
  row; alerts are a row inside it. Only the badge and signs carry colour. Speed is a 60 px circle. Re-centre is a 40 px pill
  (48 to hit) with no outline. Bottom panel: time, End in `--red-text`. Every floating box uses the surface.
