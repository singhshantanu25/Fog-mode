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
| GET | `/journeys/{journeyId}/alerts` | | `AlertRecord[]` |
| GET | `/journeys/{journeyId}/history` | | `TrainObservation[]` |
| POST | `/alerts/read` | `{ alertIds: string[] \| "ALL" }` | 204 |
| POST | `/ai/chat` | `{ journeyId, message }` | `ChatMessage` (with optional `cards`) |

`JourneyDetail` also carries `activity: ActivityEntry[]` (simulator and feed
events in demo mode; operator events later). `AlertRecord.readAt` is set when
the passenger marks an alert as read. `Journey.transferDelayMinutes` is extra
time reported at the change station (crowding, a closed footbridge) and is
added to the platform-change estimate by the engine.

Status codes: 400 malformed, 404 unknown journey, 409 invalid state change,
422 validation errors (with `fieldErrors` keyed by field name), 5xx upstream.

Types: `packages/shared/src/types.ts` and `apps/web/types/api.ts`.

Third-pass additions: `TrainObservation.kind` can be `LOCATION` with
`locationStatus` (`APPROACHING`, `ARRIVED`, `DEPARTED`) and `stationName`, for
position reports; the risk engine ignores them. `AlertType` adds
`TRAIN_DELAYED`, sent when the first train's delay has grown by 10+ minutes
since the last notice without a risk change. `JourneySummary.latestLocation`
carries the latest position report.
