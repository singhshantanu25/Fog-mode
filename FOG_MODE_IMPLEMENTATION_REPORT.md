# Fog Mode: real-time journey planning, two-train tracking and dummy-data removal

Implementation report, 19 Dec 2026 (v13). Written for the brief "Real-time
journey planning, live train intelligence and complete dummy-data removal".

## Status at a glance

| Level | State |
| --- | --- |
| Implemented locally | **Yes**: all four phases, committed |
| Unit-tested | **Yes**: 247 tests pass (shared 117, backend 100, web 9, contracts 5, infra 16); typecheck clean; production web build passes |
| Integration-tested | **Timetables: yes** (19 Dec, 16:33 IST, your terminal): 12488 and 15484 parsed from RailRadar, 12 shared stations found by code |
| Connected to the real RailRadar timetable API | **Yes**: from the check script and through the deployed API (`check:pipeline` and the live site) |
| Deployed to AWS | **Yes** (19 Dec, v13b): `cdk deploy` succeeded; Amplify job 3 succeeded |
| Verified against live train data | **Partly**: live status (v11) and timetables (v13b, 11/11 pipeline check) verified; run-status exceptions (cancelled, diverted) not yet seen in a real response |
| Verified end to end in the frontend | **Yes** (19 Dec, ~16:45 IST): train lookup, boarding stops, 11 real change stations and the PRYJ plan on the live site; /demo isolated. No journey was submitted from the browser |

Nothing in this report claims a live result that hasn't happened.

## 1. Initial audit findings

1. **The live journey form offered fake data.** Train numbers came from a
   10-train demo catalogue, boarding stations from a 10-station demo list, and
   the change station could only be one of four demo junctions. A real
   passenger couldn't enter most connections without typing codes by hand.
2. **The live route strip drew demo stops.** For a real journey (12488 via
   Prayagraj) the site said "On the way to Kanpur Central, about 17 min away".
   Kanpur Central and its time came from the illustrative demo route, not from
   any timetable. The "Departed 10:15" time came from a demo run time.
3. **The backend made up a station code** for any destination it didn't
   know, from the first four letters of the name.
4. **The second train only influenced risk through its delay**: there was no
   handling of cancellation, diversion or "already departed".
5. **The live status call guessed which run to fetch** (an extra call when
   the guess was wrong), because the journey didn't know each run's start date.
6. **Five demo journeys** (with real train numbers like 12417 and invented
   delays) lived in the web demo layer, plus a separate landing-page example.
7. The production build already kept demo data out of the live pages (v10,
   v12), and the backend refused the mock provider at synth.

## 2. Files changed

66 files, +3,231 / −1,092 lines (`git diff --stat c25f98d..HEAD`). New files:

- `packages/shared/src/schedule.ts`: timetable types, run days, interchange
  finder, connection planner
- `apps/backend/src/providers/railradar-schedule.ts`: RailRadar timetable client
- `apps/backend/src/services/train-lookup.ts`: cache, monthly budget, errors
- `apps/web/components/journey/train-picker.tsx`: train number box that identifies the train
- `apps/web/components/journey/journey-detail.tsx`: journey screen, shared by `/journeys/detail` and `/demo`
- `apps/web/app/(app)/demo/page.tsx`: the one demo journey
- `apps/web/services/demo/demo-journey.ts`: the one demo dataset
- `apps/web/lib/observation-text.ts`: plain-words text for every kind of train update
- Tests: `packages/shared/tests/schedule.test.ts`, `packages/shared/tests/two-train.test.ts`,
  `apps/backend/tests/timetable.test.ts`, `apps/web/tests/dummy-data.test.ts`

Main changes: `journey-form.tsx` (rewritten steps 1–3), `risk.ts` and
`alerts.ts` (two-train disruption), `normalise.ts` and `railradar.ts` (run
status), `api.ts` handler (two routes, timetable checks), `dynamo.ts`
(timetable cache, call tally, run-status reads), `fog-mode-stack.ts` (routes,
grants), `demo-routes.ts` (routes from timetables).

## 3. Dummy data removed

| Removed | Where |
| --- | --- |
| Demo train catalogue (10 real train numbers) | `packages/shared/src/demo-stations.ts` (`DEMO_TRAINS`) |
| Demo boarding-station list (10 stations) | same file (`DEMO_BOARDING_STATIONS`) |
| Four demo junctions as the only change stations | `journey-form.tsx` |
| Pre-filled NDLS and PRYJ in a new journey | `journeys/new/page.tsx` |
| Four of five demo journeys | `services/mock/seed.ts` |
| Real train numbers in the demo (12417, 15159, …) | demo journey now uses 00001/00002 |
| Demo route stops and run times on live journeys | `demo-routes.ts`: demo legs drawn only for `isDemo` journeys |
| Made-up destination station codes | `apps/backend/src/domain/journey.ts`, `services/mock/mock-api.ts` |
| "Platforms aren't set, so this is the longest change at …" from a demo layout | form preview now uses the same cautious default as the live engine |

Kept on purpose, all labelled:

- **Test fixtures** in `*/tests/`: synthetic trains 90001/90002 and stations
  XA–XF, plus existing fixtures. Never imported by product code.
- **`apps/backend/src/providers/mock.ts`**: local development and tests only;
  the CDK stack refuses to deploy it.
- **`DEMO_STATIONS` layouts** (four illustrative station maps): used by the demo
  journey and by the backend only when `allowIllustrativeLayouts` is on, which
  it isn't in your deployment.
- **The mock assistant** (`services/mock/assistant.ts`): answers only on the
  demo page; its replies are marked as demo answers.

## 4. The single demo journey and how it's kept apart

`apps/web/services/demo/demo-journey.ts` is the only invented journey:
trains **00001 Demo Express One** and **00002 Demo Express Two** (numbers that
don't exist), New Delhi → Prayagraj Jn → Varanasi Jn, label "DEMO journey
(invented data)".

Isolation:

1. It exists only in the browser, at **`/demo/`**, under a "DEMO" banner. The
   landing-page illustration uses the same dataset, labelled "DEMO: invented trains".
2. `getApi()` returns the browser-only demo API **only** on `/demo` routes;
   everywhere else the live API is used. Query caches are keyed by scope
   (`demo` / `live`), and the cache is cleared when you move between them, so
   neither can show up in the other, even briefly.
3. The demo API refuses to create or edit journeys and refuses train lookups
   ("only available in the live app"), so there is never more than one demo
   journey and no invented train is ever offered.
4. The demo journey has no email or phone; its alerts have no channels.
5. The backend never stores a demo journey: `isDemo` is always false on save,
   whatever the request says (tested).
6. Every demo observation is tagged `DEMO_SIMULATOR`.

## 5. RailRadar endpoints used

| Endpoint | Purpose | Source |
| --- | --- | --- |
| `GET /v1/trains/{number}?haltsOnly=true` | timetable: name, route, halts, times, run days | railradar.in/docs/get-train-details, read 19 Dec |
| `GET /v1/trains/{number}/live?date=YYYY-MM-DD` | live status of one run (already in use) | railradar.in/docs/live-train-status, read 18–19 Dec |

Not used: `GET /v1/trains/exceptions` (one network-wide list with no
train filter; the live response already carries the run's own `exceptions`).
RailRadar has no station search endpoint in its docs, so station
suggestions come from each train's own route.

## 6. Response fields used

**Timetable:** `data.train.number`, `name`, `type`, `source{code,name}`,
`destination{code,name}`, `runDays`; `data.route[]`: `sequence`,
`station{code,name}`, `isHalt`, `arrival`, `arrivalDay`, `departure`,
`departureDay`, `platform`, `distance`. Day numbers are turned into offsets
from the origin; where a day number is missing, a midnight crossing is
inferred from the clock going backwards. Unreadable run days are reported as
"not checked", never guessed.

**Live (new uses):** `data.status`, `data.exceptions[].type`, and per stop
`status` and `actualDeparture`. The docs show `exceptions: []` and
`status: "running"` but don't list other values, so matching is lenient
(`cancel`, `divert`, `skip`) and **must be confirmed against a real cancelled
or diverted train**.

## 7. How train identification works

1. You type a train number. Nothing is suggested while typing.
2. After 5 digits and a 400 ms pause, the browser calls `GET /trains/{n}` on
   Fog Mode's API (never RailRadar directly; the key stays in Parameter Store).
3. The API Lambda validates the number, then checks DynamoDB for a timetable
   under 7 days old. On a miss, and if the monthly budget allows, it calls
   RailRadar, validates the body against the documented schema, normalises it,
   caches it, and counts the call.
4. The form shows the name, origin and destination, number of stops, run days,
   and "Timetable from RailRadar … Not live running status."
5. Errors are shown as they are: unknown train (no retry button), rate limit,
   budget used, timeout or RailRadar failure (with Retry). Simultaneous
   requests for one train share one call, and the browser keeps each answer
   for the session.

## 8. How station suggestions work

- **Boarding at**: every halt of the first train that has a departure, with
  its timetable time, searchable by name or code. Only these can be chosen.
- **Getting off at**: the second train's halts after the change station
  (optional; defaults to its last stop).
- **Platforms**: the timetable's usual platform is offered with one tap and
  labelled as such; the live platform replaces it on the day.
- The **date you board** sets everything else: the first train's run start
  date (from the boarding stop's day offset), its arrival at the change
  station, and the second train's first run that leaves after that arrival on
  a day it runs.

## 9. How interchange suggestions work

`findInterchanges(first, second, boarding)` lists stations the first train
reaches after your boarding station where the second train departs, matched
**by station code only** (a test checks that "Charlie Jn" and "Charlie Road"
are not matched). Each card shows both timetable times and the clock gap.
With no shared station, the form says so plainly. `planConnection` then
works out the exact times and refuses: a station not on a route, a change
station before boarding, a destination before the change, a date the first
train doesn't run, no second-train run after you arrive, a gap over 12 hours,
or (on the server) a connection that has already left. The server repeats all
of this on save; the times in the form are ignored and replaced by timetable
times.

## 10. How both trains are monitored

- The dispatcher plans one live call per train run, shared by every journey
  watching it, for both trains across the whole 4-hour window (every 15 min,
  every 5 min in the last hour). The run's start date from the timetable is
  passed to RailRadar directly, so no guessing call is made.
- Each fetch stores the station facts (delay, platform, confirmed arrival)
  and now a **run status** for each watched station: `RUNNING`, `CANCELLED`,
  `STATION_SKIPPED` (diverted or part-cancelled) or, for the connecting train,
  `DEPARTED` with the time it left. An "actual" departure only counts when it
  is in the past on a stop marked departed (RailRadar fills "actual" times in
  advance; see defect 16 in the readiness report).
- A later `RUNNING` report withdraws an earlier cancellation.
- Every live call is added to the month's tally in DynamoDB.

## 11. How the risk engine calculates feasibility

Deterministic; Gemini only explains it.

```
spare = planned departure of train 2 at the change station
      − planning arrival of train 1 at the change station
      − transfer time − your safety margin
```

- **Planning arrival:** the expected arrival from a fresh report, or the
  latest likely arrival when data is old or there's only the timetable. No
  report never means "on time": it is marked uncertain and can't produce
  CRITICAL on its own.
- **Planned departure:** the timetable, moved later by a fresh delay report
  for train 2 beyond a 15-minute make-up allowance (capped at 60 min), never
  earlier than the timetable. So both trains being equally late is still
  tighter than on time (tested).
- **Transfer:** a surveyed layout when one exists; same platform = crowd
  allowance only; otherwise the cautious station default (12 min + 2 crowd),
  labelled as an estimate.
- **Disruption overrides:** train 1 cancelled or not calling at the change
  station, train 2 cancelled or not calling there, or train 2 reported gone
  before train 1 was expected → CRITICAL, with the reason first and one
  urgent alert per kind (sent even after the timetable departure).
- States, hysteresis, freshness, out-of-order and duplicate handling,
  cooldowns and recovery confirmation are unchanged and still tested.

## 12. Test results

```
packages/shared         117 passed  (12 timetable/route, 16 two-train)
apps/backend            100 passed  (21 lookup/cache/budget/API, 5 run status)
apps/web                  9 passed  (dummy-data rules)
packages/event-contracts  5 passed
infrastructure/cdk       16 passed  (routes list updated)
```

No test was skipped. The spec's test list is covered as follows. Train
identification: valid, invalid, unknown, timeout, rate limit, empty route,
duplicate requests, budget used, provider down with an older timetable.
Suggestions: correct stations, invalid boarding, shared station, similar names
with different codes, no shared station, missing times, provider failure.
Two-train risk: both on time, first late, second late, both late, second
cancelled, second diverted, second departed (and departed after you arrived),
stale second-train data, missing data, conflicting and out-of-order reports,
recovery after a withdrawn cancellation. Dummy data: one demo journey, no
channels, simulated data only, the demo API can't add journeys or trains,
the live client never falls back to demo data, the planner has no built-in
trains or stations, the backend never stores a demo journey.

Failures found and fixed while building: the budget test's threshold (test
error), five existing tests that counted observations before run status
existed, and a "departed" boundary (arrival exactly at the departure time
now counts as missed).

## 13. AWS resources changed (deployed 19 Dec, v13b)

No new table, function, queue, topic, schedule or alarm. In the FogMode stack:

- **API Gateway:** two routes, `GET /trains/{trainNumber}` and `GET /connections`, on the existing journey API Lambda.
- **Journey API Lambda:** timeout 10 s → 15 s; gains `RAIL_PROVIDER`,
  `RAIL_API_BASE_URL`, `RAIL_API_KEY_PARAMETER`; may read the RailRadar key
  parameter; read **and write** on FogMode-TrainObservations (was read-only).
- **FogMode-TrainObservations:** two new item kinds under new keys
  (`TIMETABLE#…`, `USAGE#RAILRADAR#…`), inside the existing free capacity.

Expected cost: **$0**. Lambda and API Gateway calls stay well inside the free
tier and the always-free DynamoDB capacity; the zero-spend budget stays on.

## 14. Deployment status

Deployed on 19 Dec. Results:

- `--schedule 12488,15484`: 3/3 passed; fields match the docs.
- `cdk diff` as expected (no replacements, no CORS change); `cdk deploy` succeeded.
- `deploy-web.sh`: Amplify job 3 succeeded. Its closing "-c allowedOrigins" hint is stale: `cdk.json` now holds the Amplify origin, and the live site's lookups confirm CORS works.
- `check:pipeline`: 11/11 (both trains looked up, CNB chosen, journey created 201, MONITORING_STARTED after 1 s, assessment CLEAR, 5/5 assistant answers, test journey deleted).
- Browser check on the live site: 12488 and 15484 identified, 11 change stations listed (GZB left out as over 12 h), PRYJ plan shown (arr 16:55, dep 17:45, about 31 min spare). /demo shows the DEMO banner and only the demo journey; its alerts say nothing was sent.

The order that was followed:

1. `--schedule 12488,15484` integration check from your terminal (2 RailRadar
   calls). This checks the real timetable fields against the docs before
   anything depends on them.
2. `cdk diff`, then `cdk deploy` (the changes in section 13).
3. `scripts/deploy-web.sh` (Amplify, same app and address).
4. `npm run check:pipeline` against the deployed API (creates and deletes one
   test journey on real timetables, 3+ days out, so no live calls).
5. I check the live site in a browser: plan a journey with real numbers,
   then the demo page.

## 15. Remaining limitations and blockers

- **Seen live on 19 Dec:** the timetable response matches the docs (run days
  come as lowercase "mon".."sun"; day numbers start at 1). Not yet seen: the
  shape of a cancelled or diverted train's live response. The code is lenient
  and refuses to guess, but the matching words may need adjusting.
- **Budget:** about 500 RailRadar calls a month cover roughly 7 monitored
  journeys plus their lookups. Lookups stop at 150 a month or when monitoring
  would be left with fewer than 150 calls; the form then says so.
- **Call tally starts at deploy:** calls made before v13 (the 18–19 Dec
  checks) aren't in the month's count, so the budget guard may allow a few
  more lookups than the plan really has left this month.
- **Shared stations far apart in time** (the connecting train leaves more
  than 12 h after you arrive) are left out of the suggestions and counted.
- **Station layouts:** none are surveyed, so every transfer is the cautious
  default unless both trains use the same platform.
- **No station search:** RailRadar's docs have none, so stations come only from
  the two trains' routes.
- **Position:** still an estimate from the timetable and the last RailRadar
  report, labelled as such; no position is drawn without a timetable.
- **Email and SMS** remain off until you approve a test send.
- **Older journeys** saved before this change have no timetable check; they
  keep working and get real route stops once their trains are looked up.
