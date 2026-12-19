# Fog Mode: production readiness report

Audit date: 18–19 December 2026 (IST). Scope: the whole repository plus the
stack `FogMode` deployed in ap-south-1. Code at the commit that adds this file.

This report keeps four kinds of evidence apart, and only the first counts as
"working" in the sense the brief asks for:

| Label | Meaning |
| --- | --- |
| **VERIFIED LIVE** | Seen working against the real AWS service or real third-party API, with output shown |
| **LOCALLY TESTED** | Real code exercised by automated tests; AWS and third parties replaced by in-memory doubles or fixtures |
| **MOCK ONLY** | Only ever exercised through a labelled mock (mock rail provider, fake model, recording notifier) |
| **NOT DONE / BLOCKED** | Not built, not run, or not possible from where the audit ran |

The audit ran in a cloud sandbox whose network proxy blocks AWS endpoints,
Google's API and browser downloads. So every VERIFIED LIVE row rests on
output the owner ran on her Mac and shared: the deploy and checks of 18 Dec,
and the read-only `scripts/aws-evidence.sh` run of 19 Dec 05:04 IST
(section D.2).

---

## A. Executive summary

**Short answer to the key question.** Not yet, and the reason is evidence,
not design. *Can Fog Mode reliably determine whether a passenger is likely to
miss a connecting train despite incomplete railway updates and changing
platform-transfer requirements, and send an accurate, timely, non-duplicated
alert?*

- **Decision logic: yes on synthetic inputs.** After this audit the engine
  handles missing, late, duplicated, out-of-order and malformed updates
  conservatively. It never treats silence as arrival. It recalculates on a
  platform change and sends each alert once, even when events are delivered
  twice or runs race. 170 automated tests and 10/10 scenarios pass.
- **On AWS: the event chain works.** On 19 Dec a test journey went through
  the API, EventBridge, EvaluateConnection and DynamoDB in 2 s. The deployed
  assistant answered all five audit questions using the engine's figures
  (section D.5).
- **On real railway data: unproven.** No live RailRadar call has been made
  yet. Whether RailRadar reports platforms for a given train is unknown.
- **Changing platform-transfer requirements: only partly real.** No
  surveyed station layouts exist. In live mode every transfer is therefore a
  conservative 12-minute station default, marked "platforms not confirmed".
  The Dijkstra graph logic is correct and tested, but it runs only on
  illustrative layouts, which are now off in live mode by default.
- **Accurate, timely, non-duplicated alerts: logic yes, delivery no.**
  Notifications are switched off by the owner's choice. No message has been
  sent through SNS, so delivery is unverified.
- **The fixes are deployed.** The owner redeployed from the audit build at
  about 05:06 IST on 19 Dec (28 s, no new resources). The 13 fixes in
  section C.3 are now the live code, but they have not yet run on a journey.
- **The deployed pipeline has never evaluated a journey.** The 19 Dec
  evidence shows the following:
  - every resource is deployed and healthy
  - the dispatcher runs every 2 minutes with zero errors
  - the dead-letter queue is empty and all 7 alarms are OK

  But the journeys table is empty, and there have been zero evaluations,
  zero RailRadar fetches and zero notification attempts. Healthy, but idle.

**What the audit found.** I found and fixed 13 defects. Five of them could
produce a wrong or missing alert in production:

- a future-dated update could block every newer one
- missing data could make the engine assume the train had arrived
- a stale "all clear" was shown as confidently safe
- an alert could be lost, or sent without its state change, because writes
  were not atomic
- a failed notification could never be retried

Each fix has a regression test. 11 of those tests fail on the old code.

**Readiness by area** (criteria in section E):

| Area | Verified live | Locally tested (incl. live) |
| --- | --- | --- |
| Frontend | 0% | 33% |
| Backend APIs | 25% | 88% |
| AWS infrastructure | 90% | 100% |
| Railway integration | 0% | 75% |
| Risk engine | 0% | 80% |
| Alert engine | 10% | 90% |
| Gemini assistant | 57% | 100% |
| End-to-end reliability | 0% | 0% |

---

## B. Feature matrix

| Feature | Implemented | Locally tested | AWS deployed | Service connected | End-to-end verified | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Journey API, 10 routes | yes | yes (in-memory DynamoDB double) | yes | yes | list, create, read assessment, read alerts and delete each answered live (D.5) | **PARTLY VERIFIED** |
| Ownership / sign-in | no (`ownerId` is `public`) | — | — | — | — | **NOT DONE** |
| DynamoDB tables and indexes | yes | synth assertions | yes | 4 tables ACTIVE, `byOwner` and `dueForCheck` present | read through the API | **VERIFIED LIVE (deployed); empty** |
| Due-for-check index (no table scans) | yes | yes | yes | index present; dispatcher queries it every 2 min with 0 errors | no journey to find yet | **SERVICE CONNECTED** |
| Scheduler, every 2 min | yes | synth assertion | yes | ENABLED, rate(2 minutes); dispatcher logged 659 lines in 24 h, 0 errors | yes, for an empty table | **VERIFIED LIVE** |
| Dispatcher → FetchTrainStatus → EvaluateConnection | yes | pipeline tests with mock provider | yes | 3 event rules ENABLED | API → EventBridge → EvaluateConnection → DynamoDB proven live in 2 s (D.5); no RailRadar fetch yet | **PARTLY VERIFIED** |
| RailRadar client | yes | fixtures shaped from public docs, fake HTTP | yes | key readable from Parameter Store | no live call | **SERVICE CONNECTED (key only)** |
| Platform data from RailRadar | parsed when present | yes | — | — | unknown | **BLOCKED on a live call** |
| Station transfer graphs | algorithm yes; layouts illustrative | yes (synthetic and illustrative graphs) | illustrative off in live mode after redeploy | — | no surveyed data | **NOT DONE (data)** |
| Risk engine | yes | yes (unit, property, scenarios) | audit build (19 Dec) | — | no | **AWS DEPLOYED, not yet run on a journey** |
| Alert decisions and dedup | yes | yes | audit build (19 Dec) | — | no | **AWS DEPLOYED, not yet run on a journey** |
| Atomic memory + alert commit (TransactWrite) | yes | yes (in-memory store); Dynamo path type-checked, not run | audit build (19 Dec) | — | no | **AWS DEPLOYED, not yet run on a journey** |
| SendNotification retry and dedup | yes | yes (recording notifier) | audit build (19 Dec) | — | no | **AWS DEPLOYED, not yet run on a journey** |
| SNS email | yes, off | yes (recording notifier) | not created (off by choice); confirmed: no `FogModeAlerts` topic | no | no | **BLOCKED by choice** |
| SMS | not built (India needs DLT registration) | — | — | — | — | **NOT DONE** |
| Gemini assistant | yes | yes (fake model) | yes | key readable; deployed route answered all five audit questions in 1.3–3.9 s | engine figures quoted correctly (D.5) | **VERIFIED LIVE** |
| Dead-letter queue and alarms | yes | synth assertions | yes | 0 messages waiting; 7 alarms OK | idle system only | **VERIFIED LIVE** |
| Frontend (Next.js static) | yes | typecheck and build only | not hosted | not pointed at the API | no | **IMPLEMENTED** |
| Frontend demo mode | yes, labelled "Demo data" | build only | — | — | — | **MOCK ONLY (by design)** |
| Browser tests (Playwright) | no | — | — | — | — | **BLOCKED** (browser download blocked here) |

---

## C. Engine report

### C.1 How a decision is made (deterministic; Gemini is not involved)

1. **Observation intake.** Each railway update is validated by
   `invalidObservationReason`. Rejected updates are logged and skipped, never
   crashed on. Rejection reasons:
   - an unparseable time
   - an observed time more than 2 min ahead of when it was received
   - an arrival time in the future
   - a non-finite delay

   A newer `observedAt` wins. Ties are broken by provider sequence, then by
   receive time. Duplicates are dropped by a stable id.
2. **Freshness.** Data age decides the state. The limits are configurable,
   but never tighter than the polling interval allows: FRESH is under
   max(fresh, interval + 3) min and AGING is under max(aging, 2 × interval + 3)
   min, so data is not called stale before the next poll was due. With the
   live schedule:

   | Polling | FRESH | AGING | STALE |
   | --- | --- | --- | --- |
   | Every 15 min (more than 60 min before departure) | under 18 min | under 33 min | from 33 min |
   | Every 5 min (final hour) | under 8 min | under 18 min | from 18 min |
3. **Arrival window.** Earliest ≤ expected ≤ latest always holds (checked on
   400 random inputs).
   - Without a confirmed arrival, latest is never earlier than now.
   - A confirmed arrival (the provider's actual arrival time, or a location
     report that the train has arrived or departed at the station) sets all
     three to that time.
4. **Planning time.** The engine plans on the expected arrival only when data
   is FRESH and observed, or arrival is confirmed. Otherwise it plans on the
   latest likely arrival and marks the result uncertain.
5. **Transfer.** Dijkstra runs over the station graph, honouring step-free
   needs and walking pace, plus a 2 min crowd allowance and any reported
   station delay.
   - An unknown platform takes the worst case over all platforms.
   - An invalid layout, a missing layout, or a pair with no route falls back
     to 12 min or 24 min and is marked uncertain.
   - Illustrative layouts are not used for live journeys unless you turn
     `allowIllustrativeLayouts` on.
6. **Buffer.** Departure − planning arrival − transfer − safety margin,
   computed on UTC instants.
7. **State.** CLEAR ≥ 15, WATCH ≥ 6, AT_RISK ≥ 0, else CRITICAL. Escalation is
   immediate. De-escalation needs 3 min of margin past the threshold.
   - A CRITICAL result from stale data alone is held at AT_RISK unless the
     expected arrival is also critical.
   - All thresholds are configurable with `engineConfigOverrides`, which is
     validated.
8. **Alerts.** An alert goes out on a transition, never on every update. Each
   alert type has a stable dedup key and a 5 min cooldown; urgent alerts skip
   the cooldown.
   - A recovery is announced only after it holds for 3 min.
   - A stale-data warning that coincides with an escalation is folded into one
     message.
   - Memory and alerts are committed in one conditional DynamoDB transaction.

### C.2 Phase 3 results

| Area | Cases | Result | Where |
| --- | --- | --- | --- |
| A. Observations 1–8 | fresh; 10 min and 20 min without an update (5-min and 15-min polling); old after new; duplicate; invalid timestamp; API unavailable | pass | `packages/shared/tests/phase3.test.ts`, `engine.test.ts`, `audit.test.ts`; `apps/backend/tests/pipeline.test.ts`, `railradar.test.ts` |
| A6. Conflicting providers | — | **not applicable: one provider**. If a second is added, newest-observed wins today, with no source weighting | — |
| B. FRESH / AGING / STALE | configurable, floored at the polling interval | pass | `phase3.test.ts` |
| C. Arrival window | ordering on 400 random inputs; normal, delayed, increasing, decreasing, stale, missing | pass | `audit.test.ts` |
| D. Graph (synthetic fixture) | P1→P2 = 3 min walk; P1→P9 = 10; same platform = 0; unknown destination = worst case, uncertain; platform not in graph = unknown; missing graph = 12 default; no step-free path = 24; platform change raises transfer by exactly 7 and lowers buffer by 7 | pass | `phase3.test.ts` |
| E. Buffer | 30 / 15 / 5 / 0 / −7; arrival after departure (−30); same instant in UTC and IST; connection across midnight IST | pass | `phase3.test.ts` |
| F. Thresholds | defaults at 15/14/6/5/0/−1; hysteresis at 8/9 and 17/18; override changes state | pass | `audit.test.ts`, `phase3.test.ts` |
| G. Alert scenarios 1–10 | see C.4 | 10/10 pass | `npm run scenarios -w apps/backend` |

About the transfer minutes: I did not invent any station-specific transfer
times. The graph tests use a synthetic fixture whose numbers exist only to
make the arithmetic checkable. The scenarios use the bundled illustrative
Prayagraj layout and say so in every row.

### C.3 Defects found and fixed

| # | Problem | Impact | Fix | Files | Regression test |
| --- | --- | --- | --- | --- | --- |
| 1 | An update dated in the future was accepted and then outranked every real update | Delay changes ignored until that time passed: **missed alert** | Reject future and unparseable timestamps; skip invalid stored ones | `shared/src/freshness.ts`, `backend/src/handlers/fetch-train-status.ts` | "rejects an observation dated in the future…" |
| 2 | An unparseable provider timestamp threw inside event validation, so the whole run went to the dead-letter queue | Monitoring stopped for that journey | Treat it as an invalid provider response, which is logged and backed off | `fetch-train-status.ts` | "rejects an unparseable provider timestamp without crashing the run" |
| 3 | With no update, the latest likely arrival could fall before now | Silence read as "already arrived": **false all-clear** | Clamp latest to now; only a confirmed arrival ends the window | `shared/src/risk.ts`, `backend/src/providers/normalise.ts` | "never lets the latest likely arrival fall before now…" |
| 4 | Arrival was inferred from timing, not confirmed by the provider | Same as 3 | `arrivedAt` comes only from the provider's actual arrival or an arrived/departed location | `risk.ts`, `alerts.ts`, `normalise.ts` | "treats a provider-confirmed arrival as fact" |
| 5 | A stale CLEAR result showed the comfortable "you have time" headline | Passenger over-confident on old data | Stale CLEAR says updates are missing | `risk.ts` | "a CLEAR result on stale data says updates are missing" |
| 6 | Layouts with negative, NaN or dangling edges were accepted | Shortest path could be negative or nonsense | `validateLayout`; a rejected layout falls back to the default | `shared/src/transfer.ts` | "station graph validation" tests |
| 7 | Worst-case transfer ignored platform pairs with no route | An unknown platform could look quicker than a known one | Any unreachable pair means the conservative fallback | `transfer.ts` | "an unknown platform is never quicker than any known pair" |
| 8 | Live journeys used illustrative (invented) demo layouts | Transfer times not grounded in any survey | Off by default (`allowIllustrativeLayouts=false`) | `repositories/dynamo.ts`, `services/deps.ts`, CDK | "does not use illustrative layouts in live mode…", infra test |
| 9 | A buffer hovering at WATCH/AT_RISK alternated escalation and recovery alerts | Alert spam | Recovery must hold 3 min before it is announced | `shared/src/alerts.ts`, `config.ts` | "a buffer oscillating across WATCH/AT_RISK…" |
| 10 | The DATA_STALE dedup key included the data age, so it changed every poll | Repeated stale warnings | Key on the last observation id | `alerts.ts` | "the stale-data alert key does not depend on how old the data is" |
| 11 | Going stale while risk rose sent two messages | Duplicate-feeling alerts | One escalation message that says updates are missing | `alerts.ts` | "going stale while the risk rises sends one message, not two" |
| 12 | Journey memory and alert rows were written separately | Crash in between: alert lost, or alert recorded without its state change | One conditional `TransactWrite`; a lost publish is requested again after 2 min | `repositories/dynamo.ts`, `memory.ts`, `services/connection.ts` | "a failed commit leaves neither alerts nor memory behind", "two evaluations racing…", "requests a PENDING alert again…" |
| 13 | A FAILED notification could never be retried | One SNS blip and the alert never arrives | Retry from FAILED, at most 3 attempts | `handlers/send-notification.ts` | "retries a FAILED delivery…", "stops retrying after three attempts…" |

**Also changed (not defects).** Engine thresholds can now be changed
without code, through the validated `engineConfigOverrides`. Gemini now
receives engine-computed what-if figures (15, 30 and 60 extra minutes) and
the transfer breakdown, and is told never to do arithmetic. Before, a
question like "what if my first train is 30 minutes later?" invited the
model to calculate.

### C.4 Alert scenarios (generated by `npm run scenarios -w apps/backend`)

The journey for every scenario:

- first train arrives at T0+60
- connecting train departs at T0+110
- platform 1 to platform 2
- 5 min safety margin
- live engine settings
- illustrative Prayagraj layout

Scenario 6 runs the real `SendNotification` handler with a recording
notifier. No scenario calls SNS.

| # | Scenario | Input | Previous → new state | Buffer | Freshness | Transfer | Decision | Reason | SNS invoked | Expected | Result |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Normal journey | Train on time, fresh update at +5 min (after monitoring started) | CLEAR → CLEAR | 38 min | FRESH (0 min old), confidence HIGH | 7 min (platforms, P1→P2, illustrative layout) | NO ALERT | Held: still clear after this update, so there's nothing new to tell you. | No (decision only; SNS is not called here) | No notification | PASS |
| 2 | Risk increases | Delay 0 → 24 min, fresh | CLEAR → WATCH | 14 min | FRESH (0 min old), confidence HIGH | 7 min (platforms, P1→P2, illustrative layout) | NOTIFY RISK_ESCALATED | Risk rose from clear to watch. | No (decision only; SNS is not called here) | Early warning (RISK_ESCALATED to WATCH) | PASS |
| 3 | Serious connection risk | Delay 24 → 33 min, fresh | WATCH → AT_RISK | 5 min | FRESH (0 min old), confidence HIGH | 7 min (platforms, P1→P2, illustrative layout) | NOTIFY RISK_ESCALATED | Risk rose from watch to at risk. | No (decision only; SNS is not called here) | Actionable alert (RISK_ESCALATED to AT_RISK) | PASS |
| 4 | Critical connection | Delay 33 → 44 min, fresh | AT_RISK → CRITICAL | -6 min | FRESH (0 min old), confidence HIGH | 7 min (platforms, P1→P2, illustrative layout) | NOTIFY CONNECTION_INFEASIBLE (urgent) | Risk rose from at risk to critical. Urgent alerts skip the cooldown. | No (decision only; SNS is not called here) | Urgent alert with alternative action | PASS |
| 5 | Minor delay fluctuation | Delay 24 → 26 min, state unchanged | WATCH → WATCH | 12 min | FRESH (0 min old), confidence HIGH | 7 min (platforms, P1→P2, illustrative layout) | NO ALERT | Held: still watch after this update, so there's nothing new to tell you. | No (decision only; SNS is not called here) | No repeated notification | PASS |
| 6 | Repeated duplicate events | The same NotificationRequested event delivered 3 times to the SendNotification handler | - → - | - | - | - | Handler results: sent, duplicate, duplicate | The PENDING→SENDING claim is a conditional write; only one delivery can win it. | Recording double called 1 time(s); real SNS not called | One logical notification | PASS |
| 7 | Risk oscillation | Delay alternates 33/24 min every 2 min, 6 updates | WATCH → WATCH | 14 min | FRESH (0 min old), confidence HIGH | 7 min (platforms, P1→P2, illustrative layout) | HOLD CONNECTION_RECOVERED (notifications across all 6 updates: 1) | Held: the estimate improved to watch, but it must hold for 3 min before we say so, so a buffer near a boundary can't flip alerts back and forth. | No (decision only; SNS is not called here) | No spam: one escalation, recovery held | PASS |
| 8 | Stale railway data | Last update at T0 (on time); at 25 min with no update: AGING, no alert; at 40 min with no update: STALE | CLEAR → WATCH | 13 min | STALE (40 min old), confidence LOW | 7 min (platforms, P1→P2, illustrative layout) | NOTIFY RISK_ESCALATED | Risk rose from clear to watch. | No (decision only; SNS is not called here) | Uncertainty warning, no confident missed-connection claim | PASS |
| 9 | Platform changes | Departure platform 2 → 8, delay unchanged at 24 min (transfer was 7 min) | WATCH → WATCH | 8 min | FRESH (0 min old), confidence HIGH | 13 min (platforms, P1→P8, illustrative layout) | NOTIFY PLATFORM_CHANGED | Platform assignment changed, which changes the walking route. | No (decision only; SNS is not called here) | Immediate recalculation and alert | PASS |
| 10 | Connection recovery | Delay 33 → 0 min; confirmed again 4 min later | AT_RISK → CLEAR | 38 min | FRESH (0 min old), confidence HIGH | 7 min (platforms, P1→P2, illustrative layout) | First update: HOLD CONNECTION_RECOVERED; second: NOTIFY CONNECTION_RECOVERED | Risk eased from at risk to clear on confirmed data. | No (decision only; SNS is not called here) | Recovery notice once the improvement holds 3 min | PASS |

### C.5 Known limitations (not fixed)

1. **No sign-in.** Anyone with the API address can list and read journeys. The
   API is throttled at 10 requests a second, but it is not private. This is
   the biggest gap before real passengers use it.
2. **The connecting train's delay is counted only in part** (D.7, change 17).
   Anything up to 15 min is ignored and at most 60 min is counted. Both
   limits are judgement values, not tuned on data. If the connecting train
   makes up more than that, the engine would be too optimistic; every
   message that relies on it says so.
3. **One rail provider.** There is no cross-check, so if RailRadar is wrong,
   Fog Mode is wrong. RailRadar is not affiliated with Indian Railways.
4. **No surveyed station layouts.** Live transfers are the 12 min default
   until real layouts are added to `FogMode-StationTransfers`.
5. **An alert stuck in SENDING after a Lambda timeout is not resent**
   automatically. This is deliberate, to avoid a duplicate, so that alert
   would need a manual check.
6. **Good news waits 3 minutes** (the recovery confirmation).
7. **The RailRadar free plan allows about 500 calls a month.** Calls are
   shared and cached per train run, but there is no hard monthly cap in code.
8. **The dedup and transaction path for DynamoDB is type-checked but has
   only run against the in-memory store.** It needs one live run after the
   redeploy.

---

## D. Test evidence

All run in the audit sandbox on the final code:

| Check | Command | Result |
| --- | --- | --- |
| Type check, all workspaces | `npm run typecheck` | clean |
| Shared engine tests | `npm test -w packages/shared` | 87 passed |
| Backend tests | `npm test -w apps/backend` | 74 passed |
| Event contract tests | `npm test -w packages/event-contracts` | 5 passed |
| Infrastructure assertions | `npm test -w infrastructure/cdk` | 16 passed |
| **Total** | | **182 passed, 0 failed, 0 skipped** (95 before the audit) |
| Scenarios | `npm run scenarios -w apps/backend` | 10/10 pass |
| CDK synth | `npm run synth` | succeeds |
| Web build | `npm run build` | 8 static routes |
| Old-code check | regression tests run against the pre-audit code with `git stash` | 11 fail, as expected |

### D.1 Live evidence from 18 Dec 2026 (owner's Mac)

**On file:**

- CDK deploy finished.
- Both Parameter Store keys are readable as SecureString.
- `GET /journeys` returned HTTP 200 with an empty list.
- The Gemini integration check passed on `gemini-3.1-flash-lite` in 1.9 s.

### D.2 Live evidence from `scripts/aws-evidence.sh` (19 Dec 2026, 05:04 IST)

Read-only, run by the owner. Account number left out here.

| Check | Result | What it proves |
| --- | --- | --- |
| Signed-in identity | account root | Deploys and checks ran as root, as she chose |
| Stack `FogMode` | UPDATE_COMPLETE, 18 Dec 18:55 UTC | The live code was the pre-audit build at that moment (redeployed right after; see D.4) |
| Lambda functions | 6, all `nodejs22.x`, arm64 | Matches the design |
| Tables | Journeys 3/3, TrainObservations 4/4, AlertLedger 3/3, StationTransfers 1/1 read/write units; all ACTIVE; all 0 items | 11 read and 11 write units in total, inside the always-free 25. Item counts are refreshed by AWS about every 6 hours |
| Event rules on `FogModeEventBus` | 3, all ENABLED | Routing exists |
| Dispatcher schedule | ENABLED, rate(2 minutes) | Polling is on |
| Dead-letter queue | 0 messages | Nothing has failed, but nothing has run |
| Parameter Store | 2 SecureString entries, values not printed | Keys stored encrypted |
| CloudWatch alarms | 7, all OK | — |
| SNS topic `FogModeAlerts` | none | Email is off, as agreed |
| Log lines in 24 h | dispatch 659; api 4; fetch, evaluate, notify and ai-chat 0 | Only the dispatcher and one API read ran |
| `Connection evaluated` in 24 h | 0 | **The risk engine has never run on AWS** |
| Error lines in 24 h | 0 in every function | — |

**Correction to the first version of the script.** The log counts printed
one number per page of results (the dispatcher showed 340, 295, 24 and 0).
The script now adds them up, and it also counts notifications held back
because email is off.

### D.4 Redeploy of the audit build (19 Dec 2026, about 05:06 IST)

The owner ran `npx -w @fog-mode/infrastructure cdk deploy` from the audit
build. All six functions were rebuilt and published, and the change set
deployed in 27.5 s. The outputs were unchanged: the same API, dead-letter
queue and event bus. The CDK warnings about bootstrap roles are expected when
deploying as root, and the deploy proceeded. `cdk.json` still lists the
Gemini models `gemini-3.1-flash-lite,gemini-3.5-flash-lite`.

### D.5 Live pipeline check (19 Dec 2026, about 05:10 IST)

The owner ran `npm run check:pipeline` against the deployed API: **9/9 steps
passed**. It used one test journey labelled "not a real trip", dated 3 days
ahead, so no RailRadar call was made. The journey was deleted at the end.

| Step | Result |
| --- | --- |
| Create journey | HTTP 201 in 2.0 s |
| API → EventBridge → EvaluateConnection → DynamoDB | MONITORING_STARTED recorded 2 s after creation |
| Engine assessment | CLEAR, confidence LOW, data STALE (timetable only), buffer 21 min, transfer 14 min (station default, platforms not confirmed) |
| Assistant, 5 questions | all HTTP 200, 1.3–3.9 s |
| Delete | DELETE 204, then GET 404 |

**Checking the engine by hand.**
- Timetable arrival 11:00, departure 11:50, so the gap is 50 min.
- With timetable data only, the engine plans on the latest likely arrival,
  11:10 (10 min spread), which leaves 40 min.
- Take off the 14 min transfer (12 min station default plus 2 min crowd
  allowance) and the 5 min safety margin: 21 min. That matches.
- LOW confidence and STALE are correct for a journey with no live update.

**Checking the assistant against the engine.**

| Question | Verdict |
| --- | --- |
| 1. Will I catch my next train? | Correct. Says it looks fine but is unconfirmed, and quotes 21 min. Its "15 min more delay leaves 6 min" is the engine's what-if figure. |
| 2. Why is my connection at risk? | Correct. Says the connection is not at risk (CLEAR) and explains the uncertainty. It did not invent a risk. |
| 3. What if my first train is 30 more minutes late? | Correct. Says −9 min and CRITICAL, which is the engine's what-if figure (21 − 30), not the model's own arithmetic. |
| 4. Why is my transfer time higher? | Explanation right, one label wrong. It called the 12-minute station default "12 minutes for walking", because the facts labelled it that way. **Fixed:** the facts now say `stationDefaultMinutes`, and the prompt says this is a flat allowance, not a measured walk. |
| 5. What should I do if information is stale? | Correct. Points to NTES, the IRCTC app or the enquiry counter. |

**Defect found by this live run.** For a journey more than 4 hours away, the
engine's text said "We'll check every 15 min". In fact no check runs until
4 hours before the connecting train leaves. This was not a safety risk,
since nothing is missed before the window opens, but the promise was untrue.
**Fixed:** the text now says live checks start 4 hours before the connecting
train leaves, then every 15 min. The monitoring-started message says the
same. This adds one regression test, for 170 in total.

**Not a defect.** The pasted answers had joined words ("train,so",
"yourspare"). The engine's own text is correct: the same sentence shows
"train, so" in answer 5. The spaces were dropped where the terminal wrapped
long lines when the output was copied. The script now wraps answers at 76
columns itself.

These two fixes changed function code. The owner redeployed them at about
05:17 IST on 19 Dec (21 s, outputs unchanged), so they are live.

### D.7 First real connection (19 Dec 2026, from 05:21 IST)

The journey watches **12418 Prayagraj Express into Prayagraj Jn** (timetable
07:00 IST), then **15017 out of Prayagraj Jn** (timetable 08:10 IST). The
timetables came from third-party sites. RailRadar confirmed both trains
first, using 2 calls:

| Train | RailRadar said at 05:20 IST |
| --- | --- |
| 12418 | running, 81 min late; PRYJ timetable 07:00 IST; "actualArrival" 06:20 IST; platform 1 |
| 15017 | running, 115 min late; PRYJ timetable arrival 07:50 IST; "actualArrival" 09:15 IST; platform 9 (one timetable site said 8). RailRadar names it Kashi Express |

The journey was created at 05:21 IST (status MONITORING).

**Defect 16, found live and fixed.** For a stop the train had not reached,
RailRadar filled `actualArrival` with a time in the future. For 12418 that
time was 40 min *before* the timetable, while the train ran 81 min late.
The normaliser treated any `actualArrival` as a real arrival, which caused
two problems:
- it computed a delay of −40 min
- the observation validator then rejected the whole update, because its
  arrival lay in the future

So the deployed engine never received the 81-min delay. It kept showing
"looks fine, updates missing". **Fix:** an "actual" arrival now counts only
when it is not in the future and the stop is not marked as still to come.
Otherwise the train's running delay is used. The regression test reproduces
the live case and fails on the previous code. Deploying it needs another
redeploy. `--rail` now also prints each stop's status and provenance.

**Evidence of the bug before the fix.** At 05:26 IST the deployed engine
reported CLEAR, LOW confidence, "No status update for train 12418 yet",
delay 0 and 41 min spare, while RailRadar said the train was 81 min late.

**Design change 17: the connecting train's own delay now counts, cautiously.**
The engine used to plan against the connecting train's *timetable*
departure (limitation 2 in C.5). With 12418 81 min late, it would have
called the connection CRITICAL (arrival about 08:21 against 08:10), even
though 15017 was itself 115 min late. The owner left the choice to us, and
we chose to count the delay, with these rules:
- Only a FRESH report counts. An old one falls back to the timetable.
- The first 15 min of the reported delay are never counted, because the
  train may make that up.
- At most 60 min is ever counted. Both limits are configurable
  (`departure.makeUpAllowanceMinutes`, `departure.maxCreditedDelayMinutes`).
- The planned departure is never earlier than the timetable.
- Every message that relies on it says so ("This counts on train 15017
  leaving about 60 min late, as last reported"). The assistant is told the
  same.
- The connecting train is now fetched through the whole 4-hour window, not
  only the last 90 min. Monitoring ends 30 min after the *planned*
  departure, so a late connecting train is still watched.
- A rate-limit back-off from RailRadar is now stored on the journey, so the
  second train's update can't pull the next check earlier than RailRadar
  allows.
- The cost is about one extra RailRadar call per poll.

Eight new tests cover this, including the live case as a fixture:
- 81 min late into PRYJ, and 115 min late on the connection
- CRITICAL without the connecting train's report, not CRITICAL with it
- an old report is not counted
- a small delay is not counted
- the planned departure is never before the timetable
- more delay never shrinks the buffer
- the platform is kept from an earlier report
- alert wording says what it depends on

### D.8 Frontend live mode and hosting (19 Dec 2026, afternoon)

**Defect 18: the frontend said "simulated" even in live mode, fixed.** In
live mode (`NEXT_PUBLIC_USE_MOCKS=false` and an API address) the app
still showed demo-only text and controls:
- the sidebar's "Demo data: nothing here is live" note and "Reset demo"
- the demo feed pill
- the "Simulated feed" label
- the simulator panel, which would have failed against the real API
- the landing page's "everything is simulated" text

Each now depends on the build mode. A live build says the data comes from
RailRadar, an independent service, and hides demo controls. A demo build
is unchanged. The landing-page preview still uses demo journeys and still
says "Demo data". This changes wording and visibility only, not the
design. Both builds were checked: the live build's `index.html` has no
"everything is simulated" text, and the demo build still does.

**Hosting.** `scripts/deploy-web.sh` builds the site in live mode with the
stack's own API address and checks the build for anything that looks like
a key. It then publishes the site with a manual Amplify Hosting deploy (no
Git connection, no build servers) and prints the site address plus the
one-line backend redeploy that adds that address to the API's allowed
origins.

**Run on 19 Dec at about 15:03 IST:** all 6 steps passed. The build
contained the API address and nothing key-like, and the upload was 772 KB.
Amplify created the app, and job 1 reached SUCCEED. The site is at
https://main.dvqdxng66jjjf.amplifyapp.com. A fetch of its landing page
showed the live-mode wording: "Journeys you add are watched with live
updates from RailRadar…" and "Live train data comes from RailRadar". Until
the API allows that address, browsers will refuse the app's API calls, and
that redeploy is the next step.

### D.9 Afternoon connection (19 Dec 2026, from 14:58 IST)

12488 Seemanchal Express into Prayagraj Jn (timetable 16:55), then 15484
Mahananda Express out (timetable 17:45). The journey was created at
14:58 IST. RailRadar at about 14:57:

| Train | Running delay | PRYJ row |
| --- | --- | --- |
| 12488 | 29 min | status upcoming, provenance **predicted**, "actual" arrival 17:12 (future), platform 5 |
| 15484 | 4 min | status upcoming, provenance predicted, departure delay 13 min, platform 5 |

This confirms the explanation behind defect 16: for a stop the train hasn't
reached, RailRadar's "actual" times are predictions, labelled `upcoming` /
`predicted`. The audit build ignores them and uses the running delay
(29 min), which is the later and safer figure.

**Change 19: same platform means no crossing, even without a station
map.** Both trains were reported at platform 5. With no surveyed layout,
the engine still allowed the 12-minute station default, so it would have
judged the change tighter than it is: buffer about 2 min (AT_RISK)
instead of about 14 min (WATCH). Equal platforms now give a 0-minute walk
plus the 2-minute crowd allowance. A platform change re-runs the
calculation and raises its own alert. Three tests were added (182 in
total).

### D.10 Website against the live API (19 Dec 2026, 15:06 IST)

After the CORS redeploy at about 15:05 IST, I opened the hosted dashboard
and Alert centre in a browser. Both loaded real data from the deployed API:
- **Journeys:** 2 (1 monitoring, 1 finished)
- **Afternoon journey card:** "At risk", "Fresh", delay +31, arrives
  17:26, connects 17:45, 0 min spare
- **Route panel:** "12488 Seemanchal Express: On the way to Kanpur
  Central, about 27 min away, 31 min late", and "15484 leaves 17:45,
  platform 4"
- **Alert centre:** 3 alerts, all read live from DynamoDB

**This is the first live, end-to-end proof that Fog Mode catches a real
delay.** The afternoon journey recorded "Monitoring started" (clear,
timetable only) at 14:58. At 14:59 it recorded "Connection at risk: Train
12488 is running 31 min late. Your spare time is down to 0 min for a
change of about 14 min at Prayagraj Jn". The real delay went from RailRadar
through the fetch, the engine, the alert ledger and the API to the
website in about a minute, on the audit build.

**The morning journey shows defect 16 live.** It has only "Monitoring
started" and no escalation, although RailRadar reported 12418 as 81 min
late. It ran on the pre-fix code, which threw every update away.

The afternoon's AT_RISK verdict follows the rules: arrival 17:26 (31 min
late) against departure 17:45. RailRadar now gives the connecting train as
platform 4 against the arrival's platform 5, so the 14-min station default
applies, plus the 5-min margin, leaving 0 min spare. RailRadar's own
predicted arrival (17:12) is earlier than the engine's. The engine plans on
the running delay, which is the cautious choice.

**More live-mode wording fixed** (defect 18 continued). The dashboard
still showed a "Simulate" button. The Alert centre said "Demo alerts", an
alert said "Sent by email (simulated)", and the form said "Demo mode". The
explanation also said "Platforms aren't confirmed" when both platforms
were known and only the station map was missing. All of these are now
conditional or reworded. The explanation also gains a line when the
engine counts on the connecting train's delay. These are web-only changes,
so redeploying the website is enough.

**Re-check after the v12 website deploy (15:17 IST).** The dashboard,
journey page and Alert centre all load live data and show the live
wording: no Simulate button, "Email alerts are switched off for now",
"For email (not sent: alerts are off)" and "We don't have a map of
Prayagraj Jn yet". The afternoon journey has since moved from At risk to
Watch with 14 min spare. RailRadar now reports 15484 as 29 min late, and
the engine counts 14 of those (the cautious credit). The improvement was
held, not sent: a recovery notice goes out only once the better state has
held for 3 minutes on fresh data, which is checked at the next update.
(Correction: an earlier version of this note said recovery notices go out
only on a return to Clear. That was wrong; a move to Watch is announced
too, once confirmed.) One small leftover: the "Why is my connection at
risk?" button still shows at Watch (fixed in v13).

### D.6 Live evidence still to collect

1. ~~`npm run check:pipeline`~~. Done 19 Dec, 9/9 (D.5).
2. One controlled RailRadar call: `npm run test:integration -w @fog-mode/backend -- --rail …`.
3. The five Gemini questions against the deployed `POST /ai/chat`.
4. The frontend against the live API.
5. After the redeploy, one journey through the real pipeline.

No API keys, passwords, temporary credentials, email addresses or phone
numbers appear in this report or in any test output.

---

## E. Readiness percentages

Each area has an explicit list of acceptance criteria. A criterion counts
toward **Verified live** only with live output. It counts toward **Locally
tested** when real code passed automated tests, even with AWS replaced by
doubles. Mock-only criteria (the mock rail provider, the fake model or the
recording notifier being the only thing exercised) count toward neither.

**Status codes:**

- L = verified live
- T = locally tested
- M = mock only
- N = not done or blocked

### Frontend: 0/9 live, 3/9 tested (33%)

T builds as a static export · T typecheck clean · T demo data labelled "Demo
data" · N reads the live API · N creates a journey through the live API · N
shows the live engine state · N assistant against the deployed route · N
browser tests · N hosted

### Backend APIs: 2/8 live (25%), 7/8 tested (88%)

L `GET /journeys` from DynamoDB · L create (HTTP 201, 19 Dec) · T read,
edit, cancel, delete · T alerts read and mark · T field-error envelope · T
throttling configured · T CORS limited to listed origins · N per-user
ownership

### AWS infrastructure: 9/10 live (90%), 10/10 tested (100%)

L stack deployed · L keys in Parameter Store readable · L six arm64 Node
22 functions · L four tables and both indexes (TTL is from synth only) · L
2-minute schedule running without errors · L event rules enabled · L
dead-letter queue empty and alarms OK · T least-privilege IAM · L free-tier
capacity (11 of 25 units) · L audit fixes deployed (19 Dec)

### Railway integration: 0/8 live, 6/8 tested (75%)

T documented endpoint with bearer key · T schema check rejects bad
responses · T timeout becomes TIMEOUT and backs off · T rate-limit backoff · T
invalid timestamps rejected · T one call shared per train run · N live call
returns a parsed run · N platform data confirmed

### Risk engine: 0/10 live, 8/10 tested (80%)

T freshness, configurable · T out-of-order, duplicate and invalid updates
· T arrival-window ordering · T silence never means arrival · T Dijkstra with
worst case for unknowns · T buffer including midnight and time zone · T
thresholds and hysteresis configurable · T stale never shown as confidently
safe · N surveyed station layouts · N run on real railway data

### Alert engine: 1/10 live (10%), 9/10 tested (90%)

T transitions only · T stable dedup keys · T atomic commit · T duplicate
delivery sends once · T FAILED retried at most 3 times · T lost publish
requested again · T no flapping · T one message for stale plus escalation · N
SNS delivery confirmed to a controlled inbox · L fixes deployed

### Gemini assistant: 4/7 live (57%), 7/7 tested (100%)

L key read server-side from Parameter Store · L model answers through the
fallback list · T grounded on engine facts with no contact details · T
what-if and transfer figures computed by the engine · T 502 instead of a
made-up answer · L deployed `POST /ai/chat` called · L the five audit
questions answered by the real model

### End-to-end reliability: 0/6 live, 0/6 tested (0%)

M create → dispatch → fetch → evaluate → alert (in-memory doubles and the
mock provider only) · N same flow on AWS with RailRadar · N dead-letter queue
empty over 24 h *with journeys running* (it is empty, but nothing ran) · N no
error logs over 24 h *with journeys running* · N alert delivered to a
controlled inbox · N frontend to backend live

---

## F. What it takes to finish (in order)

1. ~~Run `bash scripts/aws-evidence.sh`~~. Done 19 Dec: healthy, but idle.
2. ~~Redeploy the audit build~~. Done 19 Dec, 05:06 IST.
3. ~~Run `npm run check:pipeline`~~. Done 19 Dec, 9/9. The two wording
   fixes from D.5 were redeployed at 05:17 IST.
4. **Make one controlled RailRadar call** with `--rail`, for a real train you
   pick that runs today. It uses 1–2 of the roughly 500 monthly calls and
   shows whether platforms are reported.
5. **Create one real journey whose connection is within the next 4 hours**
   and let it run. Expect about 30–50 RailRadar calls over the 4 hours
   (every 15 min, then every 5 min in the last hour). Then rerun
   `aws-evidence.sh` to see evaluations, fetches and zero errors.
6. **Only with your separate yes:** turn on SNS email to the controlled inbox
   and send one test alert.
