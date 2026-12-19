# DynamoDB schema

Four tables in ap-south-1, created by the CDK stack in `infrastructure/cdk`.
They use small provisioned capacity (16 read and 16 write units in total,
indexes included) so they stay inside DynamoDB's always-free 25 + 25 units and
cost nothing. Every routine read is a key lookup or an index
query. **Nothing in the monitoring path scans a table.**

Times are ISO-8601 UTC strings (they sort as text). `expiresAt` is a Unix
timestamp in seconds that DynamoDB's TTL uses to delete old items for free.

## FogMode-Journeys

One item per journey the passenger is watching.

| Key | Attribute | Notes |
| --- | --- | --- |
| PK | `journeyId` | e.g. `jrn_…` |
| | `ownerId` | `"public"` until sign-in exists (see Privacy below) |
| | `createdAt` | |
| | `journey` | the full journey: both trains, change station, contacts, status |
| | `alertMemory` | last risk state and alert keys, so alerts aren't repeated |
| | `lastAssessment` | most recent risk result |
| | `nextCheckAt` | when the dispatcher should next look at this journey |
| | `monitorBucket` | `MON#<0..3>`, **only while status is MONITORING** |
| | `itemVersion` | optimistic lock: every write checks it, so two workers can't overwrite each other |
| | `expiresAt` | train 2 departure + 30 days |

| Index | Keys | Projection | Used by |
| --- | --- | --- | --- |
| `byOwner` | `ownerId` + `createdAt` | ALL | `GET /journeys` lists one owner's journeys, newest first |
| `dueForCheck` | `monitorBucket` + `nextCheckAt` | KEYS_ONLY | the dispatcher, every 2 minutes |

`dueForCheck` is a **sparse** index: a journey that is completed or cancelled
has no `monitorBucket`, so it drops out of the index and the dispatcher never
reads it again. The dispatcher runs one query per bucket
(`monitorBucket = MON#n AND nextCheckAt <= now`, limit 100), then reads each
due journey with a consistent `GetItem`. Four buckets spread the writes; the
count is the `monitorShards` setting.

Who touches it: the journey API (create, read, edit, cancel, delete), the
dispatcher (claims due journeys by moving `nextCheckAt` 4 minutes forward), the
connection evaluator (saves the new risk and the next check time), the
notifier (reads the journey to address the email), the assistant (reads only).

## FogMode-TrainObservations

One item per thing the railway provider told us about a train run.

| Key | Attribute | Notes |
| --- | --- | --- |
| PK | `runKey` | `<trainNumber>#<IST date of the run>`, e.g. `12417#2026-12-20` |
| SK | `sk` | `STN#<station>#<kind>#<observedAt>#<id>` for a station fact, `LOC#<observedAt>#<id>` for the train's position |
| | `kind` | `ARRIVAL_STATUS`, `DEPARTURE_PLATFORM` or `LOCATION` |
| | `dataSource` | `LIVE_PROVIDER` for RailRadar data |
| | other fields | delay, scheduled/actual times, platform, provider timestamps |
| | `expiresAt` | 7 days |

A train run is shared: if two journeys watch 12417 on the same day, it is
fetched and stored once. Writes are conditional on the item not existing, so
the same provider update is never stored twice. Reads are
`runKey = … AND begins_with(sk, "STN#<station>#")`.

Who touches it: the fetch worker writes; the evaluator, the journey API and
the assistant read.

The same table also holds two small kinds of item under their own keys
(added 19 Dec 2026, no new table):

| runKey | sk | What | TTL |
| --- | --- | --- | --- |
| `TIMETABLE#<train>` | `LATEST` | the train's RailRadar timetable (or a "not found" marker), with `cachedAt` and `freshUntil` | 30 days |
| `USAGE#RAILRADAR#<YYYY-MM>` | `CALLS` | atomic counters `schedule` and `live`: RailRadar calls made this month (IST) | 90 days |

Both are single-key `GetItem`/`PutItem`/`UpdateItem` calls. The journey API
reads and writes them (it now has read/write on this table); the fetch
worker adds its live calls to the tally. Run status (`RUN_STATUS`) facts use
the normal station key `STN#<station>#RUN_STATUS#…`.

## FogMode-AlertLedger

One item per alert a journey has produced.

| Key | Attribute | Notes |
| --- | --- | --- |
| PK | `journeyId` | |
| SK | `sk` | `ALERT#<deduplicationKey>` |
| | alert fields | type, risk state, message, created time, read flag |
| | `deliveryStatus` | `PENDING` → `SENDING` → `SENT` or `FAILED`; `DISABLED` while notifications are off; `NOT_REQUIRED` when the passenger chose no email |
| | `providerMessageId` | the SNS `MessageId`, only set once AWS confirms the publish |
| | `expiresAt` | 30 days |

The alert is written with a conditional put on its deduplication key. That
condition is what makes each alert happen exactly once, even if a worker is
retried. The notifier moves `PENDING` to `SENDING` with a condition too, so
two retries can't send the same email twice.

Who touches it: the evaluator writes new alerts; the notifier updates delivery
status; the journey API lists alerts, marks them read and deletes them with the
journey. Delivery fields are stripped from API responses.

## FogMode-StationTransfers

Surveyed layouts of change stations: platforms and walking times between them.

| Key | Attribute |
| --- | --- |
| PK | `stationCode` |
| SK | `sk` = `"LAYOUT"` |

It starts **empty**. When a station has no item, the backend falls back to the
layouts bundled in `packages/shared` (the same ones the frontend demo uses), so
nothing has to be seeded before the first deploy. Read only, by the evaluator,
the journey API and the assistant.

## Privacy

There is no sign-in yet, so every journey is stored under `ownerId = "public"`
and **anyone who has the API URL can list every journey, including the email
addresses and phone numbers on them.** Keep the API URL private and don't put
real contacts in until sign-in (Amazon Cognito) is added. The `byOwner` index
is already in place, so adding sign-in only changes where `ownerId` comes from.


## Train run refresh fields (v17e)

The run item (`runKey = TRAINRUN#<train>#<serviceDate>`, `sk = RUN`, in FogMode-TrainObservations) gains, with no new table or index:

| Attribute | Meaning |
| --- | --- |
| `lastRefreshAttemptAt` | Last time the refresh button went to RailRadar for this run |
| `lastSuccessfulFetchAt` | Last fetch (automatic or refresh) that returned usable data |
| `nextRefreshAllowedAt` | The refresh button may call RailRadar for this run again from here: 30 min after a good fetch, 5/10/20/30 min backoff after an error, the next minute after a per-minute 429 |
| `lastResponse` | Evidence from the last RailRadar response: trigger, fetchedAt, httpStatus, providerUpdatedAt, cacheStatus (NEW / UNCHANGED / ERROR), errorCode, rate-limit headers, calls, and a request id or cache header only if the response carried one (RailRadar's docs name neither) |

The refresh claim is one conditional `UpdateItem`: no live lease, `nextRefreshAllowedAt <= now`, and `lastSuccessAt <= now - 30 min`. It sets the lease (45 s), `lastAttemptAt` and `lastRefreshAttemptAt`. `completeFetch` releases the lease only for the holder (`leaseId = :id`).
