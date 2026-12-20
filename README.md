# Fog Mode

**Never miss a connection because of uncertainty.**

Fog Mode watches a two-train journey, estimates whether you'll make the change at the interchange station, and alerts you while there's still time to act, even when railway updates are patchy, platforms change and the walk between platforms varies.

> **Built for Winter Hacks 2026 — WeMakeDevs × AWS Builder Center.**
>
> **Where the data comes from.** Live railway running information comes from RailRadar, an independent railway-data service, not Indian Railways. The demo journey (trains 00001 and 00002) uses simulated data and is labelled as DEMO throughout the application. The "See it in action" page (`/replay/`) presents a recorded journey replay and does not make live railway API calls.

## Architecture

![Fog Mode architecture on AWS](docs/images/architecture.png)

Fog Mode uses AWS serverless infrastructure to manage journeys and monitor train connections.

EventBridge Scheduler periodically invokes a dispatcher that selects train runs due for monitoring. Lambda functions handle train-status fetching, connection-risk evaluation, alternative-route searches and notifications. Events move through an EventBridge bus, while failed asynchronous processing is routed to an SQS dead-letter queue with CloudWatch monitoring.

DynamoDB stores journeys, train observations, monitoring state, notification history and user preferences. API credentials are retrieved from AWS Systems Manager Parameter Store. Cognito handles user authentication, SNS handles email notifications, and Gemini helps passengers understand their connection status.

The application uses a deterministic TypeScript risk engine. Gemini explains the engine's findings; it does not independently predict train positions or determine connection feasibility.

The architecture is also available in [SVG format](docs/images/architecture.svg).

## What's in the application

| Page | Route | What it does |
| --- | --- | --- |
| Landing | `/` | Explains the problem, solution and risk states, with an interactive demonstration of the risk engine. |
| Overview | `/dashboard/` | Displays monitored journeys, connection status, route visualisation, risk gauge, buffer bar and recent railway updates. |
| Plan a journey | `/journeys/new/` | Five-step journey creation with train lookup, station autocomplete, route validation, transfer preferences and connection preview. |
| Journey details | `/journeys/detail/?id=…` | Shows both trains, arrival estimates, transfer route, risk explanation, alerts, observations and journey history. |
| Edit journey | `/journeys/edit/?id=…` | Allows passengers to update their journey details and recalculate connection risk. |
| Alert centre | `/alerts/` | Displays notifications with filters for alert type, journey and read status. |
| Assistant | `/assistant/` | Provides a full-page Gemini-powered travel assistant, also accessible through the floating assistant interface. |

Across the application: collapsible navigation, command palette (Ctrl/Cmd K), keyboard shortcuts (`?`), alert drawer, unread notification count, animated numbers and risk transitions using Motion for React, loading skeletons, empty and error states, and responsive mobile navigation.

## Passenger-first experience

Journey screens lead with one question:

**"Will I catch my connecting train?"**

Passengers see the current risk status, predicted arrival, connecting-train departure, available buffer and the reasons behind the assessment.

The full calculation is available under "Why is my connection at risk?".

The route visualisation shows the starting station, interchange and destination, with an animated train moving along the railway line. The train animation is a visual representation of journey progress; it is not presented as a live location unless supported by actual railway observations.

## Two-train monitoring

Fog Mode monitors both trains independently.

For the first train, it tracks available running information and estimates arrival at the interchange station.

For the connecting train, it considers available running status, delay, departure information, cancellation and diversion updates.

The system uses a centralised train-run registry so that journeys sharing the same train run can reuse observations instead of making duplicate provider requests.

The monitoring policy adapts to the time remaining, connection risk, observation freshness and available API quota.

## Connection-risk engine

The connection-risk engine is implemented in the shared TypeScript package.

Its core calculation is:

```text
Available Buffer =
    Predicted departure of connecting train
  - Predicted arrival of first train
  - Transfer time
  - Safety buffer
```

The engine classifies connections into four states:

| Status | Meaning |
| --- | --- |
| CLEAR | Sufficient time is available for the transfer. |
| WATCH | The connection is becoming tight. |
| AT RISK | The passenger may miss the connecting train. |
| CRITICAL | The current connection is unlikely to be feasible. |

The calculation also considers prediction uncertainty, data freshness, train disruptions and platform-transfer information.

Missing railway information is not treated as confirmation that a train is running on time.

## Connection recovery

When a connection becomes risky or infeasible, Fog Mode can search for alternative services from the interchange station to the passenger's final destination.

The backend uses RailRadar's route-planning and trains-between-stations integrations, subject to availability and API quota.

Alternative itineraries are evaluated against the earliest time the passenger can realistically reach the alternative boarding station.

Candidates are checked for departure time, arrival time, transfers and connection feasibility. Where possible, selected alternatives are also checked against live running information.

Timetable-only alternatives are distinguished from live-verified alternatives.

Fog Mode does not book tickets or guarantee seat availability.

## AI travel assistant

Fog Mode uses Google Gemini to help passengers understand their journeys.

Passengers can ask questions such as:

- Will I catch my connecting train?
- Why is my connection at risk?
- How much time do I have?
- What happens if my first train is delayed further?
- What alternative trains can I consider?

The assistant receives structured journey information from the backend and can use read-only tools to retrieve the current journey assessment, data freshness and stored alternative options.

The deterministic risk engine remains authoritative. Gemini explains the results in natural language and never invents train information or overrides the engine's decision.

## Notifications

Fog Mode integrates Amazon SNS for email notifications.

Passengers can enable email alerts using their verified account email. Each SNS subscription is associated with a user-specific message filter so that personal journey alerts are not delivered to other subscribers.

Cognito email verification and SNS subscription confirmation are separate steps. Email notifications become active only after the SNS subscription is confirmed.

SMS notifications are not enabled in the current implementation.

## Demo simulator

The application includes an isolated demo journey and simulator to demonstrate the risk engine without consuming live railway API requests.

The simulator covers:

- Train approaching, arriving at and departing a station.
- Increasing and decreasing delays.
- CLEAR, WATCH, AT RISK and CRITICAL states.
- Connection recovery.
- Platform changes.
- Crowding that increases transfer time.
- Stale observations.
- Out-of-order updates.
- Duplicate events.

The demo feed can simulate small updates to the demo journey. It runs in the browser and does not update real passenger journeys or trigger real notifications.

The demo uses the same deterministic risk-engine logic as the backend, allowing the main decision logic to be explored without a live railway connection.

## Technology stack

**Frontend**

- Next.js 16
- React 19
- TypeScript
- Tailwind CSS
- Motion for React
- TanStack Query
- React Hook Form
- Zod

**Backend and cloud**

- AWS Lambda
- Amazon API Gateway
- Amazon DynamoDB
- Amazon EventBridge
- Amazon EventBridge Scheduler
- Amazon SQS
- Amazon SNS
- Amazon Cognito
- AWS Systems Manager Parameter Store
- Amazon CloudWatch
- AWS CDK

**External services**

- RailRadar API — railway schedules, running information and route search.
- Google Gemini — passenger-facing explanations and function calling.

## Quick start

Requires Node.js 20.9 or newer and npm.

Clone the repository:

```bash
git clone https://github.com/singhshantanu25/Fog-mode.git
cd Fog-mode
```

Install dependencies from the repository root:

```bash
npm ci
```

Start the frontend:

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

Run the tests:

```bash
npm run test
```

Run TypeScript checks:

```bash
npm run typecheck
```

Build the frontend:

```bash
npm run build
```

Synthesise the AWS CDK infrastructure:

```bash
npm run synth
```

These commands run the local application and validate the repository. They do not deploy AWS resources or independently verify external API availability.

## Live configuration

The frontend supports both an isolated demo API and a live API Gateway client.

To build the frontend in live mode, configure:

```env
NEXT_PUBLIC_API_BASE_URL=https://YOUR_API_ID.execute-api.ap-south-1.amazonaws.com
NEXT_PUBLIC_USE_MOCKS=false
```

Backend credentials are retrieved from AWS Systems Manager Parameter Store SecureString parameters.

The CDK configuration defines the RailRadar provider, Gemini model, notification mode, allowed frontend origins and adaptive monitoring policy.

Never commit API keys, passwords, AWS credentials or `.env` files to the repository.

## Repository structure

```text
Fog-mode/
├── apps/
│   ├── web/
│   │   ├── app/                 Next.js application routes
│   │   ├── components/          UI, journey, alerts and assistant components
│   │   ├── hooks/               React hooks and data-fetching logic
│   │   ├── services/            API clients and isolated demo services
│   │   ├── lib/                 Authentication, validation and utilities
│   │   └── tests/               Frontend tests
│   │
│   └── backend/
│       ├── src/
│       │   ├── ai/              Gemini integration and assistant tools
│       │   ├── audit/           Risk and monitoring audit scenarios
│       │   ├── domain/          Journey and monitoring configuration
│       │   ├── handlers/        AWS Lambda handlers
│       │   ├── lib/             Shared backend utilities
│       │   ├── notifications/   SNS notification implementation
│       │   ├── providers/       RailRadar and mock providers
│       │   ├── repositories/    DynamoDB repositories
│       │   └── services/        Monitoring, quota, refresh and recovery
│       ├── scripts/             Diagnostic and integration scripts
│       └── tests/               Backend tests
│
├── packages/
│   ├── shared/                  Risk engine and shared domain logic
│   └── event-contracts/         Event definitions and contracts
│
├── infrastructure/
│   └── cdk/                     AWS infrastructure as code
│
├── docs/
│   └── images/
│       ├── architecture.png
│       └── architecture.svg
│
├── scripts/
├── amplify.yml
├── package.json
└── package-lock.json
```

## Deployment

The frontend deployment is configured for AWS Amplify Hosting.

The backend infrastructure is defined using AWS CDK and targets the Mumbai region (`ap-south-1`).

Deployment requires the appropriate AWS account, configured provider credentials, Cognito settings, CDK context and environment-specific configuration.

Review the CDK changes and target AWS account before deploying. Local tests and infrastructure synthesis do not, by themselves, establish successful production deployment.

## Data sources and limitations

Live running information comes from RailRadar, an independent service and not an official Indian Railways or CRIS integration.

The availability and freshness of train information depend on the provider's observations, API quota and service availability.

Fog Mode distinguishes provider observation timestamps from backend fetch timestamps. A successful response does not automatically mean that the underlying railway information is new.

Station-transfer calculations use available station-layout information where configured. Where actual platform-to-platform information is unavailable, a conservative estimate is used and its uncertainty is communicated.

Passengers should verify important travel decisions using NTES, IRCTC or station information displays.

## Acknowledgements

Built using AWS, Google Gemini, RailRadar and open-source libraries.

RailRadar is an independent railway-data provider. Fog Mode is not affiliated with or endorsed by Indian Railways, CRIS, NTES or RailRadar.

Third-party libraries and assets retain their respective licences.

## Project information

**Project:** Fog Mode

**Tagline:** Never miss a connection because of uncertainty.

**Event:** Winter Hacks 2026 — WeMakeDevs × AWS Builder Center

**GitHub:** https://github.com/singhshantanu25/Fog-mode

**Live application:** [Add deployed application URL]

**Demo video:** [Add YouTube URL]

**Team:** [Add team and member names]

---

*Fog Mode — Helping passengers make better decisions when railway journeys become uncertain.*
