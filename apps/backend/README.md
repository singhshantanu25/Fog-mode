# @fog-mode/backend

TypeScript Lambda handlers for Fog Mode. Implemented and unit-tested;
**not deployed, and not yet run against live RailRadar, Gemini or SNS.**

| Handler (`src/handlers`) | Trigger | Does |
| --- | --- | --- |
| `api.ts` | HTTP API, 9 routes | journeys CRUD, risk, alerts, history, mark read |
| `ai-chat.ts` | `POST /ai/chat` | grounded Gemini answer; never changes the risk |
| `dispatch.ts` | Scheduler, every 2 min | queries the `dueForCheck` index, claims due journeys, requests train checks |
| `fetch-train-status.ts` | TrainStatusCheckRequested | RailRadar call, stores new observations |
| `evaluate-connection.ts` | JourneyCreated/Updated, TrainStatusUpdated/Unavailable | runs the shared risk engine, stores alerts exactly once |
| `send-notification.ts` | NotificationRequested | SNS email when enabled; records the MessageId |

- `src/providers/railradar.ts` is the only live railway client. RailRadar is
  a third-party service and is **not** affiliated with Indian Railways, CRIS
  or NTES. Endpoint and fields follow its public docs (read 18 Dec 2026).
- `src/providers/mock.ts`, `src/repositories/memory.ts` and the fakes in
  `tests/helpers.ts` are **mocks for tests only**. The CDK stack refuses to
  deploy the mock provider.
- Keys come from Parameter Store SecureString parameters at run time (`src/lib/secrets.ts`). Logs
  redact email, phone and anything that looks like a key or token.

```bash
npm test -w @fog-mode/backend                 # unit + pipeline tests (no network)
npm run typecheck -w @fog-mode/backend
npm run test:integration -w @fog-mode/backend -- --secrets  # live checks are opt-in; see scripts/integration-check.ts
```

Schema: [docs/database-schema.md](../../docs/database-schema.md).
Events: [docs/event-flows.md](../../docs/event-flows.md).
