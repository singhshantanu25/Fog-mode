# Architecture

## Today (Phase 1)

```mermaid
flowchart LR
  UI[Next.js pages] --> Hooks[React Query hooks]
  Hooks --> Seam[services/api.ts<br/>FogModeApi]
  Seam -->|NEXT_PUBLIC_USE_MOCKS=true| Mock[services/mock<br/>demo pipeline + localStorage]
  Seam -.->|Phase 3| Http[services/http-api.ts<br/>API Gateway client]
  Mock --> Engine[packages/shared<br/>risk · freshness · transfer · alerts]
  Ticker[Monitoring ticker<br/>every 30 s] --> Mock
```

The demo pipeline mirrors the planned backend flow
(normalise → calculate risk → evaluate alert → record notification) using the
shared engine, so behaviour carries over unchanged.

## Planned (Phases 3 to 8, not built yet)

```mermaid
flowchart LR
  Web[Amplify Hosting] --> APIGW[API Gateway]
  APIGW --> L1[Journey Lambdas]
  L1 --> DDB[(DynamoDB)]
  L1 --> EB{{FogModeEventBus}}
  Sched[EventBridge Scheduler] --> Disp[dispatchMonitoringJobs]
  Disp --> EB
  EB --> Fetch[fetchTrainStatus] --> Norm[normalizeTrainUpdate] --> DDB
  Norm --> EB
  EB --> Risk[calculateRisk] --> EB
  EB --> Eval[evaluateAlert] --> EB
  EB --> Send[sendNotification] --> SNS[[SNS FogModeAlerts]]
  APIGW --> AI[aiTravelAssistant] --> Gemini[(Gemini API)]
  AI --> DDB
```

Event and data-model docs (`event-flows.md`, `database-schema.md`) are written
in Phases 4 and 5 alongside the implementation.
