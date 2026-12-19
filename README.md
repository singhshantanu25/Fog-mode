# Fog Mode

**Never miss a connection because of uncertainty.**

Fog Mode watches a two-train journey, estimates whether you'll make the change
at the interchange station, and alerts you while there's still time to act,
even when railway updates are patchy, platforms change and the walk between
platforms varies.

> **Status (20 Dec 2026): deployed and running on AWS (ap-south-1).** The
> website is on Amplify Hosting; sign-in, journeys, automatic monitoring,
> the risk engine, the later-train search, the Gemini assistant and email
> alerts run on the serverless backend shown below.
>
> **Where the data comes from.** Live running updates come from RailRadar, an
> independent service, not Indian Railways. The demo journey (trains 00001 and
> 00002) is simulated and labelled as such on every screen. The "See it in
> action" page (`/replay/`) replays real data Fog Mode recorded for one journey
> on 20 Dec 2026; it is saved in the website and makes no live calls.

## Architecture

![Fog Mode architecture on AWS](docs/images/architecture.png)

Every 2 minutes EventBridge Scheduler starts a dispatcher that picks only the
journeys due for a check. Each step (fetch the RailRadar update, run the risk
engine and, when a connection is at risk, the later-train search, then send
the alert) is its own Lambda, joined by an EventBridge bus. Failed events land
in an SQS dead-letter queue with a CloudWatch alarm. API keys live in SSM
Parameter Store. Gemini only words explanations; it never predicts trains or
risk. The diagram is also in [docs/images/architecture.svg](docs/images/architecture.svg).

## What's in Phase 1

| Page | Route | What it does |
| --- | --- | --- |
| Landing | `/` | Problem, how it works, risk states, and a live demo of the engine (sliders for delay and data age) |
| Overview | `/dashboard/` | Expandable journey cards on the left; the selected journey on a live stage: route strip map with a moving train, risk gauge, buffer bar, arrival window, monitoring panel and recent railway events |
| Plan a journey | `/journeys/new/` | Five-step form with train and station autocomplete, station cards, platform chips, a margin slider and a live preview with gauge |
| Journey details | `/journeys/detail/?id=…` | Everything on the stage plus train cards, arrival estimate, step-by-step transfer route, reasons, alerts, update log, activity history and the demo simulator |
| Edit journey | `/journeys/edit/?id=…` | Same steps, prefilled; saving recalculates risk |
| Alert centre | `/alerts/` | Filter by type, journey and unread; open an alert to see the journey's event history and jump to it; mark read |
| Assistant | `/assistant/` | Full-page chat. The same assistant floats on every page (`.`) |

Across the app: collapsible sidebar, command palette (Ctrl/Cmd K), keyboard
shortcuts (`?` lists them), alert drawer with unread count, floating
assistant with streamed, labelled mock answers and figure cards, toasts for
new alerts, animated numbers and risk transitions (Motion for React), loading
skeletons, empty and error states, and a phone layout with a bottom tab bar.

### Passenger-first view and train animation

Journey screens now lead with one answer: "Will I catch my connecting
train?" Status, expected arrival, next departure, a plain sentence and three
reasons come first; the full calculation is under "Why is my connection at
risk?". Routes show start, change and destination with an animated train
that stops at stations; "View all stops" shows the rest. "Find another
connection" points to NTES, the assistant, or watching a backup train.

### Demo simulator

Every journey has a simulator (side panel on the overview, sticky column on
the details page) covering: train approaches, arrives at and departs a station, delay up, delay down, confirmed update, Watch,
At risk, Critical, recovery, connecting or arrival platform change, crowding
that lengthens the walk, a quiet feed (stale data), an out-of-order update and
a duplicate event. Each runs through the same pipeline the backend will use,
then updates the dashboard, gauge, timeline, alerts and activity history
together, and explains any risk change in plain words.

A **demo feed** (on by default, `F` to pause) sends a small simulated delay
update to one monitored journey every 20 seconds so the overview stays alive.
It only ever touches demo data in your browser.

The demo runs the **real** risk engine in the browser. A monitoring ticker
re-evaluates every journey every 30 seconds (standing in for EventBridge
Scheduler), so data ages, goes stale and triggers warnings on its own.

## Quick start

```bash
npm install            # from the repo root (npm workspaces)
npm run dev            # http://localhost:3000
npm run test           # engine unit tests (Vitest)
npm run typecheck      # strict TypeScript across workspaces
npm run build          # static export to apps/web/out
```

Requires Node.js 20.9 or newer. Demo state lives in `localStorage`; use
**Reset demo** in the sidebar to reseed journeys with times relative to now.
Demo data also reseeds automatically when it is more than 6 hours old.

## Repository layout

```
fog-mode/
├── apps/
│   ├── web/                     Next.js 16 App Router (static export)
│   │   ├── app/                 Routes: landing + (app) group with the shell
│   │   ├── components/          ui/ (shadcn-style), viz/ (route map, gauge, buffer bar), signal/, journey/, alerts/, assistant/, layout/, landing/
│   │   ├── hooks/               React Query hooks + demo monitoring ticker
│   │   ├── services/            api.ts seam, http-api.ts (API Gateway), mock/ (demo pipeline + seed)
│   │   ├── lib/                 Zod schema, IST formatting, utils
│   │   └── types/               View models
│   └── backend/                 Phase 3 (not started)
├── packages/
│   ├── shared/                  Domain types + deterministic engine (risk, freshness, transfer graph, alerts), tested
│   └── event-contracts/         Domain event envelope (Phase 5)
├── infrastructure/cdk/          Phase 3+ (not started)
├── docs/                        Architecture, API contract, risk engine, deployment
├── amplify.yml                  Amplify Hosting build spec
├── DESIGN.md                    Visual system
└── PRODUCT.md                   Product truth
```

## Swapping demo data for the real API

Components only talk to `services/api.ts` (`FogModeApi`). The demo layer
(`services/mock`) and the API Gateway client (`services/http-api.ts`) both
implement it. To switch once the backend exists:

```bash
NEXT_PUBLIC_API_BASE_URL=https://<api-id>.execute-api.ap-south-1.amazonaws.com
NEXT_PUBLIC_USE_MOCKS=false
```

No UI component changes. See [docs/api.md](docs/api.md) for the contract.

## Deployment

See [docs/deployment.md](docs/deployment.md) for the exact Amplify Hosting
steps (Mumbai, ap-south-1).

## Docs

- [Risk engine](docs/risk-engine.md): freshness, arrival window, transfer graph, risk states, alert decisions
- [Architecture](docs/architecture.md): what runs today and the planned AWS design
- [API contract](docs/api.md)
- [Deployment](docs/deployment.md): frontend on Amplify
- [Backend deployment](docs/backend-deployment.md): CDK stack, what is and isn't deployed, costs
- [Database schema](docs/database-schema.md)
- [Event flows](docs/event-flows.md)
