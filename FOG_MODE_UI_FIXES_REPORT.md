# Fog Mode: UI bug fixes and responsive polish (v14)

Web-only changes. No backend, API or AWS change. Republish with `scripts/deploy-web.sh`.

## 1. Root causes

| Bug | Root cause |
| --- | --- |
| Train pokes out of the "Check your connection" card | The train is drawn with its nose on its position and its carriages behind it. Before you board, the position is 0, so the whole 78 px train sat to the left of the track's start, outside the card. The phone (vertical) route had the same fault, upward over the train's name. |
| "Change station" and "Destination" run together | Each name was placed on its own (change station centred, destination right-aligned) with a fixed max width, so in a narrow card they could overlap. |
| "Getting off at" suggestions cut off | The list was absolutely positioned inside the step panel, which has `overflow: hidden` (needed for the sliding step animation), so anything below the panel's edge was clipped at the Back/Continue bar. On phones the fixed bottom navigation (z-index 30) would also cover it. Only 8 matches were ever shown. |
| Date field: icon floats mid-field, blank space on the right | The shared `Input` uses `display: flex`. On a date input that makes Chrome size the date text to its content and put the calendar icon straight after it. The field itself was full width. |
| No close control on alerts | Toasts had no close button. The stale-data warning had none. The risk-change banner had one, labelled only "Dismiss". |
| Live alert toasts said "(Demo alert, nothing was sent.)" | The alert watcher added that text for every journey, live ones too. Found during the audit. |

## 2. Files changed

- `components/rail/rail.tsx`, new `lib/train-geometry.ts`: train placement.
- `components/rail/journey-route.tsx`, new `lib/label-layout.ts`: station name layout; phone line lead-in.
- `components/ui/combobox.tsx`, new `lib/floating.ts`: station suggestion list.
- `components/layout/app-shell.tsx`: guard markers on the header and phone nav; alert toast id and demo wording.
- `components/ui/input.tsx`, `lib/format.ts`, `components/journey/journey-form.tsx`: date field.
- `components/layout/providers.tsx`, `app/globals.css`, new `components/ui/dismiss-button.tsx`, new `lib/dismissals.ts`, `components/journey/risk-change.tsx`, `components/journey/monitoring-panel.tsx`: closing notices.
- `scripts/deploy-web.sh`: the closing "-c allowedOrigins" hint now checks cdk.json instead.
- `tests/layout.test.ts`: 11 new tests.

## 3. Layout and animation fixes

- **Train:** the position (0 to 1) is animated as a number and turned into `min(100%, max(<train length + node clearance>px, <position>%))`. The whole train always stays between the ends of the track, and a train that hasn't left sits beside the boarding station, not over it. Percentages resolve in CSS, so resizing the card moves it smoothly with no re-measuring. The animation is kept, nothing is hidden with overflow rules.
- **Phone route (vertical):** the line now reserves the train's length above the first station, so the carriages sit inside the card while the nose stays at the true position.
- **Station names:** names are measured at their natural width, then laid out so neighbours always keep an 8 px gap and stay inside the card. When they don't fit side by side, the widest are narrowed first and wrap onto a second line instead of colliding. In the planner the card reserves the height the names need.

## 4. Suggestion list clipping and stacking

- The list now renders in a portal on `document.body` with fixed positioning, so no parent's overflow can clip it. z-index 45: above the header (20), phone nav (30) and Ask button (40), below sheets (50) and dialogs (60).
- It opens below the input, or above it when there's less room below, and its height is the room between the input and the sticky header or fixed phone nav (both marked `data-float-guard`), capped at 320 px.
- Up to 80 stations, scrolling inside the list; the highlighted row scrolls into view with the arrow keys. Rows are at least 44 px and names wrap instead of being cut. The list is at least 280 px wide on narrow inputs and never leaves the screen.
- It follows the input on scroll and resize, closes when the input scrolls out of sight, on Escape, on picking and on clicking outside. Keyboard, mouse and touch work as before.

## 5. Date field

- Date-type inputs now use `display: block` with the calendar icon pushed to the right edge; other inputs are unchanged.
- The format shown inside the box is the browser's own (your Mac shows 19-12-2026, day first). Below the field the chosen date is now spelled out in the Indian order, for example "Sun, 20 Dec 2026, from your ticket, in India time".
- The date is kept when moving between steps (the form keeps values of steps that aren't on screen).

## 6. Closing notices

- Every toast has a close (X) button in its top-right corner, 28 px, labelled "Dismiss notification", with hover and focus styles and the toast's own slide-out.
- Alert toasts use the alert's id, so the same alert never shows twice, even after it was closed.
- The risk-change banner and the stale-data warning have the same X. Closing hides only that notice, in this browser session. It never changes the journey, its risk, the alert records or the alert history. The stale-data warning comes back when a new update arrives and the data is still stale, and the red panel border stays while the data is stale.
- Error panels ("couldn't be loaded", with Try again) and form errors stay without an X: they clear when the problem does.

## 7. Build and tests

- 258 tests pass (shared 117, backend 100, web 20, contracts 5, infra 16). Typecheck clean. Production web build passes.
- Visual check on the live site is after you republish. The container can't run a browser against a local build, so the before-state was reproduced on the live site (desktop 1440 px and phone 500 px) and the after-state is checked once it's live.

## 8. Remaining

- The date text format inside the box follows the browser's language setting; it can't be forced from the page.
- The phone route gets about 68 px of empty line above the first station while the train is shown; that's the room its carriages need.
