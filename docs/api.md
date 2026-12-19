# HTTP API contract (Phase 3)

The web app's `HttpApi` client already targets these routes. Responses use
`{ "data": … }` on success and `{ "error": { "message", "fieldErrors"? } }`
on failure. Request bodies are validated with the same Zod schema the form
uses (`apps/web/lib/journey-schema.ts`).

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| POST | `/journeys` | `JourneyInput` | `Journey` (201) |
| GET | `/journeys` | | `JourneySummary[]` |
| GET | `/journeys/{journeyId}` | | `JourneyDetail` |
| PUT | `/journeys/{journeyId}` | `JourneyInput` or `{ status: "CANCELLED" }` | `Journey` |
| DELETE | `/journeys/{journeyId}` | | 204 |
| GET | `/journeys/{journeyId}/risk` | | `RiskAssessment` |
| POST | `/journeys/{journeyId}/refresh` | | `{ checkedAt, trains[], railRadarCalls, updated, recalculated, message, summary }` (200). Synchronous: per train run, a 30-minute cooldown shared by everyone on the run, quota checks, one conditional claim, at most one call to RailRadar's live endpoint (never `authoritative=true`), then the journey's risk is recalculated and its fresh summary returned. Each `trains[]` entry has `action` FETCHED / UNCHANGED / COOLDOWN / IN_PROGRESS / QUOTA / ERROR / TOO_EARLY / ENDED, `railRadarCalls`, `providerUpdatedAt`, `lastSuccessfulFetchAt`, `fetchedAt`, `nextRefreshAllowedAt`, `httpStatus`, `cacheStatus` and a plain `message`. 409 if the journey isn't monitored. Reads (GET) never call RailRadar. |
| GET | `/journeys/{journeyId}/alerts` | | `AlertRecord[]` |
| GET | `/journeys/{journeyId}/history` | | `TrainObservation[]` |
| POST | `/alerts/read` | `{ alertIds: string[] \| "ALL" }` | 204 |
| POST | `/ai/chat` | `{ journeyId, message }` | `ChatMessage` (with optional `cards`) |
| GET | `/trains/{trainNumber}` | | `{ schedule: TrainSchedule, cached, fetchedAt }` |
| GET | `/connections?first=&second=[&boarding=&transfer=&destination=&date=]` | | `{ interchanges: InterchangeOption[], plan?: ConnectionPlan, issues: PlanIssue[] }` |
| GET | `/me` | | `AccountProfile` + `emailAlertsAvailable` |
| PUT | `/me/preferences` | `{ connectionRisk, critical, trainDelay, disruption, recovery }` (booleans) | `AccountProfile` |
| POST | `/me/email-alerts` | `{ consent: true }` | `AccountProfile` (status `PENDING_CONFIRMATION` until the SNS link is clicked) |
| DELETE | `/me/email-alerts` | | `AccountProfile` |
| POST | `/me/email-alerts/test` | | 202; one per user every 2 minutes |

## Sign-in

Every route needs `Authorization: Bearer <Cognito ID token>` for the
`fog-mode-web` app client. API Gateway's JWT authorizer checks the token's
signature, issuer, audience and expiry before any Lambda runs (401 if it
fails); the Lambda then refuses access tokens and accounts whose email isn't
verified (403). The user's id (`sub`), email and phone come only from the
verified claims. Journeys are owned by `sub`: another user's journey answers
404, so ids can't be probed. A journey never carries a notification address:
its alerts go to the owner's verified email, through that user's own
SNS subscription (filter policy `{"userId": [sub]}`), after they consent and
click AWS's confirmation link.

`JourneyDetail` also carries `activity: ActivityEntry[]` (simulator and feed
events in demo mode; operator events later). `AlertRecord.readAt` is set when
the passenger marks an alert as read. `Journey.transferDelayMinutes` is extra
time reported at the change station (crowding, a closed footbridge) and is
added to the platform-change estimate by the engine.

Status codes: 400 malformed, 401 not signed in, 403 email not verified, 404 unknown journey, 429 too soon (test email, confirmation resend), 409 invalid state change,
422 validation errors (with `fieldErrors` keyed by field name), 5xx upstream.

Types: `packages/shared/src/types.ts` and `apps/web/types/api.ts`.

Third-pass additions: `TrainObservation.kind` can be `LOCATION` with
`locationStatus` (`APPROACHING`, `ARRIVED`, `DEPARTED`) and `stationName`, for
position reports; the risk engine ignores them. `AlertType` adds
`TRAIN_DELAYED`, sent when the first train's delay has grown by 10+ minutes
since the last notice without a risk change. `JourneySummary.latestLocation`
carries the latest position report.

## Timetables and two-train monitoring (19 Dec 2026)

`GET /trains/{trainNumber}` identifies a train from RailRadar's timetable
(`GET https://api.railradar.in/v1/trains/{number}?haltsOnly=true`, read from
RailRadar's published docs). The backend validates the number (5 digits),
serves the timetable from its cache when it has one less than 7 days old,
remembers an unknown number for 24 h, and counts every RailRadar call in a
monthly tally. Lookups stop when 150 timetable calls have been made in the
month, or when the month's total leaves fewer than 150 calls for live
monitoring (the free plan allows about 500). Errors: 422 bad number, 404
unknown train, 429 budget used or RailRadar rate limit, 502/504 RailRadar
failing. A failure never returns made-up train data; an older cached
timetable is returned with its `fetchedAt` when RailRadar is down.

`GET /connections` lists the stations both trains share (matched by station
code only), after `boarding` if given, with both timetable times. With
`boarding`, `transfer` and `date` (the day the first train leaves the
boarding station, IST) it also returns the exact plan: each run's start date,
both trains' timetable times and the scheduled gap, or the reasons it
doesn't work (`issues`).

`POST /journeys` and `PUT /journeys/{id}` now take `journeyDate` and
optional `destinationStationCode`. When RailRadar is the provider, the
journey is checked against both timetables: stations must be on the routes
in the right order, the date must be one the trains run, and the connection
must not have left already. Names and times come from the timetables, not
the form; `Journey.timetable` records the check and each train gets its run
`startDate`, which the live status call uses directly.

`TrainObservation.kind` adds `RUN_STATUS` with `runStatus` `RUNNING`,
`CANCELLED`, `STATION_SKIPPED` (diverted or part-cancelled) or `DEPARTED`
(with `departedAt`, connecting train only). `RiskAssessment.disruption` is set
when one of these breaks the connection; the state is then CRITICAL and one
urgent `CONNECTION_INFEASIBLE` alert is raised per kind of disruption.
