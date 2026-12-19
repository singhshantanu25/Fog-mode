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

## 9. v17b: closer match to the reference, moving trains and the new sign-in pages

Built on v17 (quota-aware monitoring). Status: implemented and tested locally; not deployed yet.

- **Scenery:** new original SVG scenes (`components/home/scenery.tsx`): snow peaks fading into mist, an autumn forest on a steep hillside, a tall stone viaduct that recedes to the left, and a six-car red train. The sidebar has a grey mountain, pine and bridge scene with a four-car train. Both trains cross very slowly (about 90 s and 50 s a crossing), stay inside their scene, and stand still when the device asks for reduced motion. They are decoration, never a train position.
- **Shell:** sidebar 280 px with larger navigation (50 px rows, 22 px icons, pink active pill with a red edge). On Plan Journey and the demo, the top bar is hidden on wide screens and the bell (red dot) and the white initials avatar with a chevron sit over the hero, as on the reference. Search stays on Ctrl/⌘ K.
- **Hero:** runs to the top and right edges; 48 px serif headline.
- **Grid:** planner and status 1.55 : 1, 16 px gaps; the cards overlap the hero mist.
- **Planner:** three aligned rows (trains with the swap between, stations with chevrons, date beside a right-aligned dark Check Connection button). The lookup line shows only once a full train number is typed.
- **Status panel:** faint station-roof drawing behind, sans-serif CLEAR at about 44 px, message aligned under the word, three lamps for the risk level (at risk and critical share red), larger stats with dividers. The train pair is now read out to screen readers only.
- **Overview, alerts, Ask:** larger train numbers, centred times, red 3 px tab underline; alerts as tinted cards with a filled amber triangle or red disc, dismiss shown on hover or focus; Ask Fog Mode is a single input with the send icon inside until a conversation starts.
- **Demo page:** now the same Plan Journey layout, fed only by the invented demo journey, with a DEMO pill in the hero, a read-only planner whose button opens the real planner, and the simulator below.
- **Sign-in, sign-up, verify and password pages:** same look as the app (logo, serif headline, scenery with the slow train, white form card, dark main button) with an overview of Fog Mode beside the form: the two-train check, live updates from RailRadar, email alerts, and the assistant, plus the note that Fog Mode isn't an Indian Railways service. Cognito sign-in code is unchanged; only the shared layout and field styles moved.
- **Polling:** `infrastructure/cdk/cdk.json` now holds the free-plan preset as `railPollingPolicy`, so a plain `npx cdk deploy` uses it.
- **Checks:** typecheck clean, 332 tests pass, web build succeeds.

### v17c fix (after the live check of v17b)

- The scenery trains didn't move on the live site: the animation was set up so it never started, which left both trains parked past the end of the bridge, out of sight. They now use a plain CSS animation along the bridge, start about a third of the way across so they're visible when the page opens, and stay still for reduced motion.
- The sidebar tagline "Rail Connection Intelligence" now fits on one line, as on the reference.
- The bell over the hero has a soft white backing so it reads against the forest.
- On tablet-width sign-in pages the scenery behind the headline is lighter.

### v17d: AI Travel Assistant panel layout fix

Root cause: in v17b the Ask Fog Mode card on Plan Journey was given a "quiet" mode by changing the shared `compact` setting of the chat component. The floating Travel assistant panel also uses `compact`, so it inherited the card's behaviour: the message list was hidden when empty (leaving a large blank area), and its one-line text box with a long placeholder wrapped into a box too short for it, which showed native scrollbar arrows.

Fixed in `components/assistant/chat.tsx`, `assistant-panel.tsx`, the full assistant page and the card:
- The card now uses its own `inline` setting; the panel and the full page are back to a message area that fills the space between the header and the composer, with a centred empty state and suggestion chips.
- One composer for all three: send button inside the box, 46 px minimum, grows with the text (placeholder included) up to 160 px, and only then scrolls, with a thin scrollbar and no arrow buttons.
- The list stays on the newest message while answers stream in and their figure cards appear, and while the composer grows; scrolling up to read earlier messages unpins it.
- Header and journey selector no longer shrink, long journey names truncate, and the risk line can't be clipped. The subtitle said "Mock answers until Gemini is connected" even on the live site; it now says "Demo journey: mock answers, not AI" on the demo and "Answers use Fog Mode's own risk estimate" for real journeys.
- On phones, the Active Alerts time no longer sits under the dismiss button.

Not changed: Gemini integration, prompts, answer logic, APIs, journey selection, risk calculations, sign-in and notifications.

Checked in a headless Chromium against the built site at 1600, 820 and 420 px: empty state, three questions in a row, a four-line question, close and expand. 332 tests pass and the web build succeeds.
