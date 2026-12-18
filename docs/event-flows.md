# Event flows

All backend events go through one custom EventBridge bus, **FogModeEventBus**.
Every event is checked against its zod schema in `packages/event-contracts`
when it is created and again when it is read, so a malformed event fails at
the producer. Events carry ids and times, never email addresses, phone
numbers or keys.

`source` is `fog-mode.<service>` and `detail-type` is the event type. Three
rules route them:

| Rule | Event types | Target Lambda |
| --- | --- | --- |
| `fog-mode-fetch-train-status` | TrainStatusCheckRequested | `fog-mode-fetch-train-status` |
| `fog-mode-evaluate-connection` | JourneyCreated, JourneyUpdated, TrainStatusUpdated, TrainStatusUnavailable | `fog-mode-evaluate-connection` |
| `fog-mode-send-notification` | NotificationRequested | `fog-mode-send-notification` |

The other types (RiskRecalculated, ConnectionRiskChanged, PlatformChanged,
TrainDataBecameStale, JourneyCompleted, NotificationSent) are published for
the record and for future consumers; no rule targets them yet, so they cost
nothing beyond the publish.

## How the services talk to each other

```mermaid
flowchart LR
  Web[Next.js on Amplify] -->|HTTPS| API[API Gateway HTTP API]
  API --> JA[fog-mode-api]
  API --> AI[fog-mode-ai-chat]
  JA <--> J[(Journeys)]
  JA --> A[(AlertLedger)]
  JA -->|JourneyCreated / JourneyUpdated| Bus{{FogModeEventBus}}
  Sch[EventBridge Scheduler, every 2 min] --> D[fog-mode-dispatch]
  D -->|query dueForCheck, claim| J
  D -->|TrainStatusCheckRequested, one per train run| Bus
  Bus --> F[fog-mode-fetch-train-status]
  F -->|key from| SM1[[Parameter Store: railradar key]]
  F -->|GET /v1/trains/n/live| RR[(RailRadar API)]
  F --> O[(TrainObservations)]
  F -->|TrainStatusUpdated or TrainStatusUnavailable| Bus
  Bus --> E[fog-mode-evaluate-connection]
  E --> J
  E --> A
  E -->|NotificationRequested per pending alert| Bus
  Bus --> N[fog-mode-send-notification]
  N -->|only if NOTIFICATIONS_MODE=sns| SNS[[SNS FogModeAlerts]] --> Mail[confirmed email subscribers]
  AI -->|key from| SM2[[Parameter Store: gemini key]]
  AI --> G[(Gemini API)]
```

## 1. A passenger saves a journey

1. `POST /journeys` → **fog-mode-api** validates the form with the same zod
   schema the web form uses, converts IST times to UTC, stores the journey
   with `nextCheckAt` set to when monitoring should start (4 hours before
   train 2 leaves), and publishes **JourneyCreated**.
2. **fog-mode-evaluate-connection** runs the risk engine right away on
   whatever data exists (usually none yet), stores a MONITORING_STARTED alert
   and publishes **NotificationRequested** for it.

## 2. Monitoring, every 2 minutes

1. The Scheduler invokes **fog-mode-dispatch**.
2. It queries `dueForCheck` in each bucket for journeys whose `nextCheckAt` has
   passed, and claims each by moving `nextCheckAt` 4 minutes ahead with a
   versioned write, so a second dispatcher run can't take the same journey.
3. It groups the claimed journeys by train run and publishes one
   **TrainStatusCheckRequested** per run (train 1 for its arrival at the
   change station; train 2 only in its last 90 minutes, for the platform).
4. **fog-mode-fetch-train-status** reads the RailRadar key from Parameter Store
   (cached 5 minutes), calls RailRadar, stores any new facts in
   TrainObservations and publishes **TrainStatusUpdated**. On a RailRadar
   error it publishes **TrainStatusUnavailable** with the reason (rate
   limited, not running, auth failed, timeout…) and any retry-after time.
5. **fog-mode-evaluate-connection** reloads the journey and its observations,
   recomputes the risk with the deterministic engine in `packages/shared`,
   stores new alerts (exactly once each), sets the next check time from the
   engine's schedule (every 15 minutes until the last hour, then every 5) and
   publishes RiskRecalculated, plus ConnectionRiskChanged, PlatformChanged or
   TrainDataBecameStale when those happen, plus NotificationRequested for each
   alert still waiting to be delivered.
6. 30 minutes after train 2 leaves, the journey is marked COMPLETED and drops
   out of `dueForCheck`.

## 3. Notifications

**fog-mode-send-notification** handles NotificationRequested:

- `NOTIFICATIONS_MODE=disabled` (the default): marks the alert `DISABLED`.
  Nothing is sent.
- The passenger turned email off: marks it `NOT_REQUIRED`.
- `NOTIFICATIONS_MODE=sns`: claims the alert (`PENDING` → `SENDING`),
  publishes to the **FogModeAlerts** topic, and only marks it `SENT` once SNS
  returns a `MessageId`, which it stores. A failure marks it `FAILED` and the
  Lambda retries; the claim stops a retry from sending twice.

SNS email goes to **every confirmed subscriber of the topic**, not to the
email typed on the journey. That's fine for a demo with your own inbox
subscribed. Sending to each passenger's own address needs Amazon SES later.
SMS is never sent.

## 4. The assistant

`POST /ai/chat` → **fog-mode-ai-chat** recomputes the risk, builds a short
list of facts (times, delay, risk state, data freshness; no email, phone or
ids), and asks Gemini for a JSON answer under a system prompt that forbids
inventing facts or changing the risk. Gemini never decides the risk. If Gemini
fails or no model is configured, the API returns 502 with no made-up answer.

## Failures

Async invocations (dispatcher, fetch, evaluate, notify) are retried 2 times by
Lambda and up to 4 times by EventBridge; anything that still fails lands in
the **FogMode-DeadLetters** SQS queue. CloudWatch alarms fire on any Lambda
error and on any message in that queue.
