# Fog Mode v16: redesign to the reference image

Web only. No backend, AWS or data change, so the journey being monitored tonight is not touched.

## 1. What changed on screen

- **Palette and type (app/globals.css, app/layout.tsx):** warm off-white page `#f5f3ee`, white cards, charcoal type `#1c1d1f`, warm-grey borders, signal red `#d3261e` for identity and active states, forest green for the connection-status panel, amber and red only for risk. Inter for text, IBM Plex Mono (tabular) for numbers, times and platforms, IBM Plex Serif for the hero headline only (the reference's headline is a serif). The old token names are remapped, so every page moved together.
- **Sidebar (components/layout/app-shell.tsx):** red rail logo, "Rail Connection Intelligence", Plan Journey, My Journeys, Live Tracking, Alerts (red unread count), AI Assistant, then Profile and Settings at the bottom over a faint railway scene. Active page: light red background, red bar, red icon, animated between items.
- **Plan Journey page (`/dashboard/`, app/(app)/dashboard/page.tsx):** the reference layout.
  - Hero: "Never Miss / Your Next Train." with the red full stop, the supporting line, and an original SVG landscape on the right (snow peaks, mist, pines, stone viaduct, red train crossing).
  - Plan a Journey card: First Train and Connecting Train side by side, Boarding Station, Boarding at (Interchange), Date of Journey, swap button, steps 1 Trains, 2 Details, 3 Confirm, and Check Connection.
  - Connection Status panel: deep forest green, a railway clock showing India time, CLEAR / WATCH / AT RISK / CRITICAL, connection buffer, transfer time and risk level.
  - Journey Overview: both trains with names and status, the change station, predicted and timetabled arrival and departure, transfer time, the route line with the moving train, and four tabs.
  - Active Alerts and Ask Fog Mode on the right.
- **My Journeys (`/journeys/`):** the old overview list, filters and stage, retitled.
- **Live Tracking (`/live/`):** every monitored journey with its full route and moving train.
- **Landing page and demo:** light palette, the new headline; the public `/demo/` page now opens with the overview, status panel and alerts for the demo journey above the simulator.

## 2. Real data only

- Planner: trains are looked up through the backend's RailRadar timetable route, exactly as before; boarding and interchange lists come only from those timetables; the line under the card is the same timetable check the full form uses (planConnection, estimateTransfer, classifyRisk). Check Connection opens the full form at step 2 with the trains, stations and date filled in (`/journeys/new/?first=…`), where destination, platforms and alerts are set and the journey is saved. Nothing is saved from the card itself.
- Status panel: the state, buffer and transfer time are the risk engine's assessment. The chip says LIVE only for a monitored journey with a fresh running update; otherwise TIMETABLE, DATA STALE, FINISHED or DEMO.
- Train pills: "On Time" / "N min late" only from a running update (first train) or a reported live delay (connecting train); otherwise "Timetable".
- Train position: from the existing timetable/running-update estimate, labelled under the line ("estimated from the timetable, not GPS" or "from the latest running update"). With no timetable, no train is drawn.
- The hero train is decoration: hidden from screen readers, not a train position, and still for reduced motion.
- Sample trains, stations and alerts in the reference are not used anywhere.

## 3. Animation

- Kept: the existing animated train (spring along the track, clamped so it never leaves its container), now red and charcoal like the reference; station markers lighting as passed; rail shimmer; live pulse; toasts; dropdown, sheet and page transitions; assistant messages and typing indicator.
- New: hero entrance; looping train over the viaduct and drifting mist; card entrances; status word crossfade when risk changes; risk-level dots; clock second hand; alerts slide in and out when dismissed; active nav highlight glides between items.
- `prefers-reduced-motion`: Motion's `reducedMotion="user"`, `useReducedMotion` in the new parts (hero train parked, no entrance movement), and the global CSS rule.

## 4. Preserved

Cognito sign-in and protected routes, SNS email alerts, the Gemini assistant (Ask Fog Mode uses the same chat and backend route), RailRadar lookups, journey creation and editing, two-train monitoring, adaptive polling, the risk engine, stale-data indicators, alert dismissal (marks read; records and risk untouched), the isolated demo journey, command palette and shortcuts.

## 5. Files

New: components/home/{hero,planner-card,status-panel,journey-overview,side-panels}.tsx, lib/home-status.ts, app/(app)/live/page.tsx, app/(app)/journeys/page.tsx (moved from dashboard), tests/home.test.ts.
Changed: app/globals.css, app/layout.tsx, app/page.tsx, app/(app)/dashboard/page.tsx, app/(app)/demo/page.tsx, app/(app)/journeys/new/page.tsx, app/(app)/account/page.tsx, components/layout/{app-shell,providers}.tsx, components/rail/{rail,journey-route}.tsx, components/ui/{button,input,combobox,form-controls,misc,sheet}.tsx, small colour fixes in viz, journey, landing and layout components. package.json: @fontsource-variable/inter, @fontsource/ibm-plex-mono, @fontsource/ibm-plex-serif.

## 6. Build and tests

293 tests pass (web 34, backend 119, shared 117, contracts 5, infrastructure 18). Typecheck clean. Production build passes with all 18 pages.

## 7. Live check (19 Dec, 22:48 IST, Amplify job 6)

- Checked in a browser without signing in: `/demo/` at 1440 px and 500 px, and the landing page at 1440 px and 500 px. The layout matches the reference; after Reset demo the red train moves along the overview route with "Train position estimated from the timetable, not GPS."
- Found and fixed in v16b (commit 4169492): content wider than the screen on phones; dark grey loading placeholders; a finished journey still showing its last state (now "ENDED" with "last estimate"); a grey panel on the landing demo; the search label wrapping.
- Re-checked after v16b went live (Amplify job 7, 22:55 IST): `/demo/` at 500 px and 820 px and the landing page at 500 px and 820 px. Loading placeholders are light, nothing is wider than the screen, the overview card, Connection Status panel and Active Alerts stack in one column on phones, the overview tabs and table scroll inside their card, and the bottom tab bar shows Plan, Journeys, Alerts, Ask and More.

## 8. Not verified yet

- The signed-in Plan Journey page (hero, planner, status panel) needs your screenshots, since I don't sign in to your account.
- Phone and tablet layouts were checked at 500 px and 820 px in a browser window, not on a real phone.
