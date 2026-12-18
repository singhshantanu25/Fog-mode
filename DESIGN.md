# Fog Mode design system

## Thesis

Fog Mode's whole idea is that a connection is a **range**, not a time. The
interface makes that range visible: train 1's arrival is a soft fog band that
widens as data ages, set against the hard line of train 2's departure. Risk
is read like a railway signal, and the journey is drawn as a strip map with a
moving train.

The second version (December 2026) replaces the light "mist" look with a dark
**railway operations centre**: deep navy content planes, graphite chrome,
electric blue for anything you can act on, and signal colours only for risk.
It still refuses the generic dashboard of identical cards and big-number
heroes: every surface has a job, and one area per page (the stage) gets the
depth and the motion.

## Scene

Passengers check on a laptop while planning and on a phone in a dim coach or
on a foggy platform at dawn. A dark ground suits both. Contrast is kept high:
body text is at least 6:1, secondary text at least 4.4:1.

## Palette

| Role | Token | Hex |
| --- | --- | --- |
| Page | `--navy-900` | #0B1424 |
| Panel | `--navy-850` | #0F1B2F |
| Raised / hover | `--navy-800` / `--navy-750` | #13223A / #182A46 |
| Chrome (sidebar, housings) | `--graphite-900` | #0B0F16 |
| Text | `--ink-50` | #EEF3FA |
| Muted text | `--ink-400` | #93A6BE |
| Borders | `--border` / `--border-strong` | #1D2E4A / #2A4066 |
| Action (electric blue) | `--volt-600` button, `--volt-400` accents, `--volt-300` links | #2466E2 / #5C9DFF / #8EBDFF |
| Clear / Watch / At risk / Critical | `--lamp-green` / `--lamp-yellow` / `--lamp-amber` / `--lamp-red` | #2FD58C / #F6CB45 / #FF9A3C / #FF5D52 |
| Demo data | `--demo` on `--demo-tint` | #C4B1FF on violet tint |

Blue means "you can act on this" or "selected". Green, yellow, amber and red
mean risk and nothing else. Demo data has its own violet so it can never be
mistaken for a live state.

## Type

- **Atkinson Hyperlegible Next** for all words. It was drawn for low-vision
  legibility, which is the product's job.
- **Atkinson Hyperlegible Mono** only for figures people compare: times,
  train numbers, delays, platforms.
- Fixed scale (about 1.18): 12, 13.5, 15 (body), 17, 20, 24, 30, 40, 52.
  Sentence case throughout, no all-caps labels.

## Surfaces

- `.panel`: one step up from the page, hairline border, soft shadow.
- `.stage`: the one deep surface per page, with a faint blue light from the
  top left and a masked track grid. It holds the selected journey.
- Overlays (dialogs, drawers, menus, palette) use `--float-shadow` and blur
  the page behind them slightly.

## Passenger first (third pass)

Every journey screen answers five things in the first screenful: where the
first train is going, when it arrives, when the next train leaves, whether
you'll catch it, and what to do. The connection summary
(`components/journey/connection-summary.tsx`) leads with one status message
per state, the two times that matter, one sentence ("You're likely to miss
your connecting train by about 23 minutes") and three plain reasons. All
engineering detail (arrival range, calculation, freshness, confidence,
thresholds, the arrival-window chart) sits under "Why is my connection at
risk?". Words come from `lib/passenger.ts`, which only rephrases the engine.

Status colours for passengers: green clear, amber watch, red at risk, deeper
red critical. The signal-head lamps keep their real railway colours.

## Train animation system

`components/rail/` holds the reusable kit, driven by journey data only:

- `TrainGlyph`, `AnimatedTrain`: a three-car SVG train placed by progress,
  heavy spring with no overshoot, headlight on while running, number and
  name on hover, focus or click.
- `RailwayTrack`: rails and sleepers, blue fill for the travelled part, a
  soft highlight on the active segment, dashed planned second leg.
- `StationNode`: lights once as the train passes; interchange ring for the
  change station, terminus for the destination.
- `useTrainEvents`, `TrainArrivalIndicator`, `TrainDepartureIndicator`:
  badges that appear only when the train's phase actually changes.
- `RouteLine`, `JourneyRoute`, `MiniRoute`: start, change and destination by
  default; "View all stops" reveals the rest.

Position comes from `locateTrain` in the shared package: the run is spread
over the stops with a short stand at each, and simulated location events
(approaching, arrived, departed) re-anchor it. It is labelled as an estimate
and never as tracking. Shared timings live in `lib/motion.ts`. The landing
hero train is the only looping animation, pauses off screen and parks under
reduced motion.

## Signature components

- **Signal head**: Indian Railways colour-light aspects. Lamp count and
  position carry the state as well as colour; lamps cross-fade on change.
- **Route strip map** (`components/viz/route-map.tsx`): origin, stops, the
  change station as an interchange ringed in the risk colour, destination.
  The train marker springs along leg 1 as time passes and as the delay
  stretches the run. Stations open a details panel. Becomes a vertical line
  map on phones. Stop times and train position are illustrative and labelled.
- **Risk gauge** (`components/viz/risk-gauge.tsx`): an arc from 20 min short
  to 30 min spare, cut at the engine's real thresholds. The needle springs to
  the planning buffer; a dotted span shows the better case when data is
  ageing.
- **Buffer bar** (`components/viz/buffer-bar.tsx`): the window between the
  arrival and the departure, split into platform change, safety margin and
  spare. Segments resize with a spring when any term changes.
- **Connection timeline**: fog band, timetable, expected marker, change bar,
  hatched margin, departure line, "now".
- **Risk change banner**: when the state changes while you watch, it names
  the cause (delay, platform, crowding, freshness) and the buffer change.

## Motion

Built with `motion/react`. Motion answers a change of state: a number rolls
when it changes, the needle and train marker spring, a new alert slides in,
a panel opens. Pages get one short entrance. Nothing loops except the small
"live" ping on the monitoring dot and the train marker. `MotionConfig
reducedMotion="user"` plus a CSS rule respect the system setting.

## Interaction

- Collapsible sidebar (`[`), command palette (Ctrl/Cmd K or `/`), alert drawer
  (`A`), floating assistant (`.`), demo feed switch (`F`), shortcut list (`?`).
- Phones get a bottom tab bar with Overview, Plan, Alerts, Ask and More, and a
  journey switcher above the stage instead of a shrunk desktop grid.
- Every button does something real; demo actions say they are simulated.

## Copy

Plain, specific and calm. A status always says what to do next. Errors say
what happened and how to fix it. Demo data is labelled on every app screen.
