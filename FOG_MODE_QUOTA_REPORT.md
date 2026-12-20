# Fog Mode v17: quota-aware railway monitoring and a calmer assistant

Built on v16b, 19 Dec 2026. Status words used below:

- **Implemented**: the code is written and its tests pass here.
- **Deployed**: running in AWS account <your-account-id>.
- **Connected**: talking to the real RailRadar or Gemini.
- **Verified**: seen working live.

Everything in v17 is **implemented and tested**. None of it is **deployed** yet: deploying needs your approval and your `cdk deploy`. It adds no new AWS resources and has no expected cost (section 6).

## 1. Audit of v16

| Finding | Effect |
|---|---|
| Calls were shared only when journeys were due in the same 2-minute dispatcher pass. There was no train-run registry. | Two people on the same train, added at different times, paid twice. |
| Each due journey fetched both trains, and the second train was fetched for the whole 4-hour window. | About 42 calls per journey, even for a 4-hour-apart change. |
| The first train kept being polled after it had reached the change station. | Wasted calls in the final stretch. |
| The client read `x-ratelimit-limit` and `x-ratelimit-remaining`. RailRadar sends `X-RateLimit-Limit-Month`, `-Remaining-Month`, `-Limit-Min` and `-Remaining-Min` (railradar.in/docs/rate-limits, read 19 Dec). | The real quota headers were never captured. |
| A 429 backed off only on a `Retry-After` header, which RailRadar doesn't document. | A rate limit led to a retry at the normal interval. Monthly and per-minute limits weren't told apart. |
| The only quota guard was a monthly tally that blocked timetable lookups. | Monitoring itself could use up the month. |
| The overview header said "Last updated" with the time the page was recalculated. | Old data looked current. |
| The assistant's system prompt said "if data is STALE or AGING, say the estimate is uncertain" for every question. Every prompt also carried the engine's stale wording. The demo assistant appended a caveat to most answers. | This was the repeated warning. |

## 2. What v17 does

**Central train-run monitoring.**
- Each run is keyed `TRAINRUN#<train>#<date>` in the existing observations table.
- Every journey registers as a watcher (`W#<journeyId>#<role>`) with its own change station.
- One fetch per run serves every watcher. If another journey on the run is due soon after, the last fetch is reused and no new call is made.
- A DynamoDB lease makes deduplication safe under concurrency. A fetch first takes the run's lease, using a conditional write: no other live lease, and no fetch within the minimum gap. Duplicate or parallel invocations stop without calling RailRadar.
- Finished, cancelled, edited and deleted journeys leave the registry.

**Static and dynamic data are kept apart.**
- Timetables (names, routes, stops, scheduled times) were already cached for 7 days, and an unknown train for 1 day. That stays.
- Live observations are stored per run.
- Journey predictions stay on the journey record.
- A cached timetable is never shown as live status.

**Adaptive polling** (`packages/shared/src/polling.ts`).
- Each train runs on its own clock:
  - the first train by minutes until its predicted arrival at the change station;
  - the connecting train by minutes until its predicted departure.
- Your proposed values are the defaults. For the first train:
  - more than 6 h: every 30 min;
  - 2 to 6 h: every 15 min;
  - 30 min to 2 h: every 5 min;
  - under 30 min: every 2 min.
- An at-risk or critical connection within 2 h is checked every 3 min.
- A comfortable connection (CLEAR with 45 min or more spare) is checked one tier slower.
- Once RailRadar's update time has stayed the same twice, checks slow down (never for critical checks).
- Quota pressure stretches low and normal checks.
- The first train stops being polled once its arrival is confirmed. A completed journey stops entirely.
- Every value can be overridden with the `railPollingPolicy` CDK context.

**Quota manager** (`apps/backend/src/services/quota.ts`).
- It stores the four documented headers from every response, 429s included.
- It keeps its own month and day tallies as a fallback.
- Per-minute limit:
  - An atomic DynamoDB counter, shared by all Lambdas, keeps calls 4 under RailRadar's 30 a minute.
  - A 429 whose headers show minute calls left at 0 pauses for one minute.
- Monthly quota:
  - A 429 whose headers show monthly calls left at 0 stops all automatic calls.
  - Fog Mode then makes one probe a day, so monitoring resumes by itself when the billing period turns over.
  - A larger configured plan lifts the pause at once.
- A 429 is never retried blindly.
- Reserves:
  - The last 25 calls are kept for connections under 30 minutes or at risk.
  - Below 100 calls left, only checks within 2 hours go out.
  - Timetable lookups stop below 150 calls left.
  - Checks for far-off journeys follow a daily pace.
- Only one API key is ever used.

**Shared observation and freshness.**
- The run record keeps `providerUpdatedAt` (RailRadar's time) and `lastAttemptAt`/`lastSuccessAt` (Fog Mode's fetches) apart, along with the age, source, NEW or UNCHANGED, and the monitoring state.
- An unchanged update stores nothing new and only moves "we asked".
- An older update arriving late is ignored.
- Display categories are FRESH (under 10 min), RECENT (under 30 min), STALE and UNAVAILABLE. They use fixed limits, so 35-minute-old data is never called fresh.
- The risk engine now judges freshness against the interval actually being polled.
- A CLEAR state with old data shows as "UNCONFIRMED", never as CLEAR.

**Two trains.**
- Both trains are fetched independently: delay, position, platform, departed, cancelled or diverted.
- Either one changing re-runs the risk calculation for every journey on it.
- A missing connecting-train update is labelled "Timetable", never "on time".

**RailRadar.**
- Routine checks use the standard endpoint and its default caching.
- `authoritative=true` is sent only for a critical check of an at-risk connection whose data is at least 20 minutes old, at most once every 30 minutes per run.
- No NTES scraping and no other endpoints.

**User-facing.**
- A "Railway data" panel appears on the journey page and the Live Tracking tab. For each train it shows:
  - "Last railway update received 12 minutes ago";
  - RailRadar's time;
  - when Fog Mode last asked;
  - the monitoring state;
  - the next check;
  - a note when updates are paused.
- "Check now" asks for a manual refresh. It is quota-checked, shared, and allowed at most every 3 minutes per run. When it's refused, the panel explains why automatic updates are paused.
- The overview header shows the railway update age instead of the recalculation time.
- The status chip says LIVE only for data under 10 minutes old.

**Assistant** (`packages/shared/src/assistant-policy.ts`, `apps/backend/src/ai/assistant.ts`).
- Each question is classified as general, journey details, train status or connection safety.
- The model gets only the facts that kind of question needs. A definition question gets no risk state and no data ages.
- The age of the data is mentioned only for status or safety questions where it matters.
- Replies are structured: `{answer, freshnessDisclosure, disclosureReason}`.
- The server decides whether there is a disclosure at all, and the web shows it as one small line under the answer. Nothing is appended to the answer.
- A per-conversation context remembers what was already said:
  - the same old update gets a brief reminder;
  - fresh data clears the warning;
  - a newer or much older update is said again.
- The demo's mock assistant follows the same policy.

**How the services talk.**
1. EventBridge Scheduler starts the dispatcher every 2 minutes.
2. The dispatcher queries due journeys in DynamoDB (sparse index, no scans).
3. It registers watchers and reads run state.
4. It asks the quota manager, then sends one `TrainStatusCheckRequested` per run to the EventBridge bus.
5. The fetch Lambda takes the lease and a minute slot, calls RailRadar, and gives the headers to the quota manager.
6. It stores observations and releases the lease with the outcome.
7. It sends `TrainStatusUpdated` to every watching journey.
8. The evaluate Lambda re-plans each journey, writes the assessment and the next check, and requests notifications.
9. The send Lambda publishes to SNS.
10. Failed async events go to the existing SQS dead-letter queue.

## 3. Request estimate (model, `npx tsx scripts/quota-estimate.ts`)

The model ticks every 2 minutes and assumes RailRadar's data changes on every call, so it gives v17 no credit for the unchanged-data backoff.

| Connection | v16 calls | v17 with your values | v17 free-plan preset |
|---|---|---|---|
| Comfortable, 4 h apart (like 12424 → 14006) | 42 | 22 (−48%) | 7 (−83%) |
| Typical, 50 min apart, 25 min spare | 42 | 68 (+62%) | 33 (−21%) |
| Tight, 30 min apart, at risk throughout | 42 | 91 (+117%) | 51 (+21%) |
| Typical, 5 travellers on the same trains | 210 | 68 (−68%) | 33 (−84%) |
| Tight, 5 travellers on the same trains | 210 | 91 (−57%) | 51 (−76%) |

Sharing and stopping early save the most.

Your proposed values check much more often in the last 2 hours: every 5 and 2 minutes, against v16's 15 and 5. So a single tight journey costs more than before.

On the 500-call free plan, with 100 calls kept in reserve, that is about 5 typical connections a month with your values, against 9 with v16 and 12 with the preset.

The preset is:

```
{"windowStartMinutes":240,"firstTrain":{"near":10,"imminent":5},"secondTrain":{"mid":45,"near":15,"imminent":10},"highRisk":{"everyMinutes":5}}
```

## 4. Files

**Shared**
- New:
  - `packages/shared/src/polling.ts`
  - `packages/shared/src/data-freshness.ts`
  - `packages/shared/src/assistant-policy.ts`
- Changed: `risk.ts` (optional `pollIntervalMinutes`) and `index.ts`.
- Changed: `packages/event-contracts/src/index.ts` (priority, authoritative and minimum gap on checks; MINUTE_LIMIT and MONTHLY_QUOTA reasons).

**Backend new**
- `src/repositories/monitoring.ts`
- `src/services/quota.ts`
- `src/services/runs.ts`
- `src/domain/run-plan.ts`
- `scripts/quota-estimate.ts`
- `tests/monitoring.test.ts`
- `tests/assistant-freshness.test.ts`

**Backend changed**
- `handlers/dispatch.ts`, `fetch-train-status.ts`, `api.ts` (the refresh route and `dataStatus`) and `ai-chat.ts`
- `services/connection.ts`, `deps.ts` and `train-lookup.ts`
- `domain/evaluate.ts` and `live-config.ts`
- `providers/railradar.ts` (headers, `authoritative`), `railradar-schedule.ts`, `types.ts` and `mock.ts`
- `ai/assistant.ts` and `audit/scenarios.ts`
- tests: `helpers.ts`, `pipeline.test.ts`, `domain.test.ts` and `railradar.test.ts`

**Web new**
- `components/journey/data-freshness.tsx`
- `tests/assistant-mock.test.ts`

**Web changed**
- `types/api.ts`, `services/api.ts`, `http-api.ts`, `mock/mock-api.ts` and `mock/assistant.ts`
- `lib/chat-store.ts` and `lib/home-status.ts`
- `hooks/use-fog-mode.ts`
- `components/assistant/chat.tsx`, `home/status-panel.tsx`, `home/journey-overview.tsx` and `journey/journey-detail.tsx`
- the dashboard and demo pages
- `tests/home.test.ts`

**Infrastructure**
- `lib/fog-mode-stack.ts` and `lib/config.ts`
- `tests/stack.test.ts`

## 5. Tests (run here, 19 Dec)

- 332 tests pass: shared 117, contracts 5, backend 153, web 38, infrastructure 19.
- The typecheck is clean, and the production web build makes all its pages.
- The 14 required monitoring cases are in `tests/monitoring.test.ts` (21 tests):
  - shared runs for several users;
  - a shared first train only;
  - independent trains;
  - a run being reused;
  - concurrent invocations making one call;
  - a monthly quota that is nearly used;
  - the per-minute budget;
  - a 429 for the minute and a 429 for the month;
  - a 429 inside the pipeline;
  - a timeout;
  - stale data staying stale;
  - fan-out to another change station;
  - a change in the connecting train alone;
  - no assumed "on time";
  - completion clearing the registry;
  - manual refresh, including another user and the reserve;
  - `dataStatus` on the journey page.
- The 10 assistant cases are in `tests/assistant-freshness.test.ts` (12 tests), with 2 more for the demo assistant.

## 6. AWS changes (on your approval)

- No new tables, indexes, queues, schedules, topics or parameters. A stack test pins 5 tables, 1 queue and 1 schedule.
- IAM:
  - the dispatcher gains read and write on `FogMode-TrainObservations` (the run registry and quota state);
  - the evaluator's read on it becomes read and write, to remove watchers.
- API route `POST /journeys/{journeyId}/refresh`, behind the same Cognito authorizer.
- Optional environment variable `RAIL_POLLING_POLICY`, from the `railPollingPolicy` CDK context.
- Cost: none expected. The extra DynamoDB reads and writes are a few per check, inside the existing provisioned 4 read and 4 write units (free tier). The Lambda schedule is unchanged.

## 7. RailRadar evidence

- Header names, the 500 a month and 30 a minute free plan, "every request counts whatever its status", and 429 `TOO_MANY_REQUESTS` for both limits are from railradar.in/docs/rate-limits.
- `authoritative=true` and caching are from /docs/live-train-status.
- The terms (section 7) allow showing API data in your own apps and forbid bulk redistribution, resale and getting around limits. They don't mention caching or showing one response to several users of one app.
- Not yet seen from your account:
  - the real rate-limit headers;
  - your billing reset day;
  - whether `authoritative=true` costs more than one request.

  After deploy, the first fetch logs them in `/aws/lambda/fog-mode-fetch-train-status` as `"Provider calls"`.

## 8. Remaining constraints

- The billing period's reset day is unknown, so after the month runs out Fog Mode probes once a day. Setting `RAIL_BILLING_RESET_DAY` would replace that.
- Quota pressure is estimated from the journeys due in each pass, not from journeys added later.
- The per-minute counter uses IST minute buckets, so a burst across a minute boundary can briefly exceed 26 calls by our count. RailRadar's own header still stops it.
- An SQS work queue between dispatch and fetch was not added. The existing EventBridge async retries, the SQS dead-letter queue and the DynamoDB lease already give retries, dead-lettering and stronger deduplication than standard SQS, and a new poller would add requests.
- Deploy after your real journey 12424 → 14006 finishes (its monitoring ends about 03:50 IST on 20 Dec) so nothing changes mid-journey.
