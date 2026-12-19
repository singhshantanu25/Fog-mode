# Fog Mode v17e: Journey Overview refresh and controlled RailRadar fetching

Status words used here: **implemented** (code written and tested locally), **deployed** (running in AWS), **connected** (talking to the real service), **verified** (seen working against the real service).
At the time of writing, everything below is **implemented and tested locally against the MOCK provider**. Nothing is deployed yet, no real RailRadar request was made while building it, and nothing here is verified live.

## 1. Root cause

The refresh button looked broken for four reasons:

1. **Fire and forget.** `POST /journeys/{id}/refresh` only published `TrainStatusCheckRequested` and answered 202. The fetch ran later in another Lambda, then risk was recalculated in a third. The page re-read only the journey detail (at 0 s and 6 s), not the journey list the home page's risk comes from, so a result that arrived after 6 s never showed.
2. **Errors were hidden.** A 409 ("live checks haven't started") or 429 (quota) went only into the button's tooltip. The icon just spun and stopped.
3. **Old fetches showed as "no update".** The page's data status read only the run registry. Runs fetched by older code (no `providerUpdatedAt` on the run) showed "No railway update yet" even though their observations were stored.
4. **Labels.** Pills said "Timetable" whenever the engine's basis wasn't observed, with no separate data state, and the connecting train said "Timetable" even when RailRadar had just reported it on time.

## 2. Backend changes

- `services/fetch-run.ts` (new): the fetch core moved out of the fetch Lambda so the scheduled path and the refresh button share one implementation. It takes the per-minute slot, makes one call to the live endpoint, records evidence, stores observations, sets the cooldown, publishes `TrainStatusUpdated`.
- `services/refresh.ts` (new): the refresh button end to end, **synchronous**. Per train run, independently for both trains: ended or too early → no call; fetched in the last 30 min by anyone → cached; quota says no → no call; conditional claim; one call; store; then the journey's risk is recalculated inline and the fresh summary returned. Other journeys on the same runs are recalculated by the `TrainStatusUpdated` event.
- `handlers/api.ts`: the refresh route now returns 200 with `{ checkedAt, trains[], railRadarCalls, updated, recalculated, message, summary }`. GET routes are unchanged and never call RailRadar.
- `handlers/fetch-train-status.ts`: now a thin wrapper over `fetch-run`. Same lease, same gap, same behaviour.
- `providers/railradar.ts`: `fork()` gives each concurrent fetch its own call count and response list, so the two trains' rate-limit headers and call counts can't mix. A request id or cache header is recorded only if a response carries one (RailRadar's docs name neither).
- `domain/run-plan.ts`: data status falls back to the newest stored RailRadar observation, adds `display`, `isLive`, `lastSuccessfulFetchAt`, `lastRefreshAttemptAt`, `nextRefreshAllowedAt`, `refreshOpensAt`.
- `packages/shared`: `TrainDisplayState` (LIVE / RECENT / TIMETABLE / STALE / UNAVAILABLE) and `trainDisplayState()`.

**RailRadar endpoint:** the existing `GET /v1/trains/{trainNumber}/live` (with `?date=` when the run's start date is known). The refresh button never sends `authoritative=true`. No new endpoint, no scraping, one API key.

## 3. Frontend changes

- `RefreshButton`: disabled while working ("Checking railway updates..."), so double clicks can't send a second request; it always comes back, on success, refusal or error, with a 30 s client timeout as a last guard.
- `RefreshStatusLine`: the outcome in words, with tone. New update / nothing newer / recently refreshed with "next refresh in N min" / quota paused / RailRadar error with backoff.
- `RefreshArea` under the Journey Overview header, per train: data state badge, RailRadar's update time and age, Fog Mode's fetch time, next refresh time, monitoring status.
- `DataStateBadge`: Live (green dot, only for RailRadar data under 10 min with the run live), Recent, Stale, Timetable, Unavailable. Timetable data never gets the green indicator. The status chip's LIVE goes by the same rule.
- After a refresh the journey, the journey list and alerts are re-read at once. Mock data never replaces real data.
- Demo: the reload icon re-reads the demo journey and says there's no railway feed in the demo. "Will I catch my next train?" now opens with a direct Yes / Yes, but it's tighter than planned / Yes, but only just / No, not on the current estimate, from the engine's own spare time. "What if I miss it?" still gets the backup advice.

## 4. DynamoDB changes

No new table, index or stream. New attributes on the existing run item in FogMode-TrainObservations: `lastRefreshAttemptAt`, `lastSuccessfulFetchAt`, `nextRefreshAllowedAt`, `lastResponse` (see docs/database-schema.md). Every access is a key lookup or a single-partition query. No scans.

## 5. Cooldown and concurrency

- 30 minutes per train run (trainNumber + serviceDate), shared by every user and journey on the run, enforced by the backend.
- One conditional `UpdateItem` claims a run: no live lease, `nextRefreshAllowedAt <= now`, `lastSuccessAt <= now - 30 min`. It sets a 45 s lease, `lastAttemptAt` and `lastRefreshAttemptAt`. Losing the claim means someone else has it: no second call.
- The lease is released only by its holder. If a Lambda dies mid-fetch, the lease expires after 45 s.
- After an error the button backs off 5, 10, 20, then 30 minutes. After a per-minute 429 it waits for the next minute. After the monthly quota runs out, refresh is paused.
- No per-user schedulers. The dispatcher's automatic schedule is unchanged.

## 6. Quota

Before any call: monthly quota and its reserve (the existing quota manager, MANUAL priority), the per-minute pause, the cooldown and the lease. A 429 is never retried in the request; its headers go to the quota manager, which decides minute vs month.

## 7. Tests

16 new backend tests (`apps/backend/tests/refresh.test.ts`) plus 9 new web tests (`apps/web/tests/refresh-ui.test.ts`). Counts are requests the MOCK provider received:

| # | Scenario | RailRadar requests |
| --- | --- | --- |
| 1 | First refresh, no stored observation | 2 (one per train) |
| 2 | Under 30 min later | 0 (COOLDOWN, "Next refresh available in 20 minutes") |
| 3 | 30 min later | 2 more |
| 4 | Two trains, different timestamps and cooldowns | 12417: 1, 15159: 2 |
| 5 | 10 rapid clicks | 2 in total |
| 6 | Two users on the same trains | 2 in total |
| 7 | 4 concurrent Lambdas, then a dispatcher tick | 2 in total |
| 8 | Timeout | 1, saved data kept, 5 min backoff |
| 9 | 429 | 1, not retried, headers recorded |
| 10 | Monthly quota used / reserve reached | 0 |
| 11 | Old update from RailRadar | stored as STALE, never LIVE, never a confident CLEAR |
| 12 | New observation | run item, observation and stored assessment all updated |
| 13 | Both trains feed the risk | first train's delay cuts the buffer; connecting train's delay restores part of it |
| 14 | Reloads (GET) | 0 |
| 15 | Internal error | lease released, works again after backoff |
| 16 | Journey too far off | 0, says when refresh opens |

All workspaces: 355 tests pass (backend 168, web 46, shared 117, contracts 5, infrastructure 19). Typecheck clean, web build OK.

## 8. Live evidence

None yet. Real RailRadar requests made while building this: **0**. After deploy, the refresh route logs one "Manual refresh" line per press with each train's action, httpStatus, providerUpdatedAt, fetchedAt and cacheStatus, and the run item keeps `lastResponse`.

## 9. Limitations

- The refresh area of a signed-in journey was not checked visually here (it needs her sign-in). The demo view was.
- The API Lambda times out at 15 s. A RailRadar call times out at 8 s, and a run with no known start date can take two calls. Journeys created from timetables carry the start date, so one call is the normal case.
- The automatic dispatcher keeps its adaptive schedule (every 5 to 15 min near the change). Each automatic fetch also starts the 30-minute refresh cooldown for that run.
- RailRadar's docs don't name a trace id or cache header; those fields stay empty unless RailRadar sends one.

## 10. Live result after deploy (v17e, 19 Dec 2026, from her logs and screenshots)

**Verified live** on her journey jrn_e3163c88adf74a25 (12424 → 14006):

| Time (UTC) | Press | Actions | RailRadar calls | Evidence |
| --- | --- | --- | --- | --- |
| 19:32:06 | 1st | 12424 ENDED, 14006 FETCHED | 1 | HTTP 200, RailRadar's update 19:31:44Z, fetched 19:32:05Z, NEW, risk recalculated |
| 19:32:20 | 2nd | 12424 ENDED, 14006 COOLDOWN | 0 | cached 19:31:44Z update |
| 19:32:21 | 3rd | same | 0 | |
| 19:32:24 | 4th | same | 0 | |

The page showed "New railway update for 14006. Connection risk recalculated." and then "Last railway update: just now. Next refresh available in 30 minutes."

A second journey (jrn_0315df317506456b, 15030 and 22490) also refreshed at 19:31:21Z with 2 calls, both HTTP 200. RailRadar's own update for 22490 was from 01:07Z, about 18 hours old. `cacheStatus` NEW only means it was newer than anything stored for that run; the data-state rule labels it Stale, never Live.

## 11. v17f (web only): labels after the first train arrives

Her screenshots showed three wrong labels:
- 12424, confirmed at Prayagraj, read "33 min late · old data" and Stale. It now reads **Arrived**.
- 14006, with a live RailRadar report, read Timetable because the delay was under the engine's make-up allowance. It now shows RailRadar's report (On Time, or N min late). The plan still uses the timetable departure, as before.
- The header and status chip went by the first train's age after it arrived. They now go by the connecting train.

Web: 49 tests pass, build OK.
