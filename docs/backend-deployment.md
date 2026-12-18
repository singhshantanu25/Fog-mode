# Deploying the backend (AWS CDK, ap-south-1)

**Nothing in this repo has been deployed.** This page is the runbook for
when the owner approves it.

## Where each piece stands

| Piece | Implemented | Deployed | Connected | Verified |
| --- | --- | --- | --- | --- |
| Journey API (10 routes) | yes, unit-tested | no | no | no |
| Monitoring pipeline (dispatch → fetch → evaluate) | yes, end-to-end tests with in-memory doubles | no | no | no |
| DynamoDB tables and indexes | yes, in CDK; synth passes | no | no | no |
| RailRadar client | yes, tested against responses shaped from its docs | no | no | **no live call yet** |
| Gemini assistant | yes, tested with a fake model | no | no | **no live call yet**; model id not chosen |
| SNS email alerts | yes, off by default | no | no | no |
| CDK stack | yes; `cdk synth` passes; 12 assertion tests | no | — | — |

"Connected" and "verified" only change after `npm run test:integration`
passes against the real services (see step 7).

## What the stack creates

Six Lambda functions (Node 22, arm64, 256 MB), one HTTP API, four DynamoDB
tables, one EventBridge bus with three rules, one EventBridge Scheduler
schedule, one SQS dead-letter queue, seven CloudWatch alarms, six log groups
(kept 2 weeks) and the IAM roles. Details: [database-schema.md](database-schema.md),
[event-flows.md](event-flows.md).

It **does not create** the two secrets or the SNS topic. You create those by
hand, and the stack only refers to them by name:

| Created by you | Name | Used by |
| --- | --- | --- |
| Secrets Manager secret, JSON `{"apiKey": "…"}` | `fog-mode/railradar/api-key` | fetch-train-status only |
| Secrets Manager secret, JSON `{"apiKey": "…"}` | `fog-mode/gemini/api-key` | ai-chat only |
| SNS Standard topic | `FogModeAlerts` | send-notification only, and only when email is turned on |

No key ever goes in code, CDK context, Lambda environment variables or
`NEXT_PUBLIC_` variables. Lambdas read keys from Secrets Manager at run time.

## Expected cost (estimate, ap-south-1, hackathon scale)

| Service | Why | Roughly |
| --- | --- | --- |
| Secrets Manager | 2 secrets × $0.40 | $0.80 / month (first 30 days free per secret) |
| Lambda | dispatcher every 2 min ≈ 21,600 runs/month plus pipeline runs | $0 inside the always-free 1M requests / 400,000 GB-s |
| EventBridge Scheduler | 21,600 invocations/month | $0 inside the 14M/month free tier |
| DynamoDB on-demand | a few hundred thousand small reads/writes | a few cents |
| EventBridge custom events | $1 per million | cents |
| API Gateway HTTP API | $1 per million requests after any free tier | cents |
| CloudWatch | 7 alarms, small logs | $0 inside 10 free alarms and 5 GB logs |
| SQS, SNS email | tiny volume | $0 (first 1,000 emails free) |
| **Total** | | **about $1–2 a month** |

Outside AWS: RailRadar's free plan allows **500 requests a month, 30 a
minute**. One monitored journey uses very roughly 40–60 calls (train 1 is
polled every 15 minutes from 4 hours out, then every 5 minutes; train 2 only in
its last 90 minutes). Two journeys on the same train and day share calls.
So the free plan covers about 10 monitored journeys a month. Gemini's cost
depends on the model chosen and the AI Studio plan.

To stop all charges: `npx -w @fog-mode/infrastructure cdk destroy` (tables are
set to be deleted with the stack), then delete the two secrets and the topic.

## Steps

Run from the repo root, with the AWS profile from your checklist
(`aws sts get-caller-identity --profile fog-mode` should show your account).

1. **Install and test**
   ```bash
   npm ci
   npm test && npm run typecheck && npm run synth
   ```
2. **Create the secrets and topic** (console, ap-south-1) as in the table
   above. Confirm the email subscription on the topic from your inbox.
3. **Bootstrap CDK once per account and region.** This creates the S3 bucket
   and roles CDK deploys through. It needs IAM and CloudFormation rights, so
   run it once with your SSO admin session:
   ```bash
   npx -w @fog-mode/infrastructure cdk bootstrap aws://<ACCOUNT_ID>/ap-south-1 --profile fog-mode
   ```
   After bootstrap, day-to-day deploys only need permission to assume the
   `cdk-hnb659fds-*` roles; you don't need AdministratorAccess on your user.
4. **Review the change set**
   ```bash
   npx -w @fog-mode/infrastructure cdk diff --profile fog-mode \
     -c geminiModel=<model id> \
     -c allowedOrigins=https://main.<amplify-app-id>.amplifyapp.com,http://localhost:3000
   ```
5. **Deploy** (only after approval):
   ```bash
   npx -w @fog-mode/infrastructure cdk deploy --profile fog-mode \
     -c geminiModel=<model id> \
     -c allowedOrigins=https://main.<amplify-app-id>.amplifyapp.com,http://localhost:3000
   ```
   Note the `ApiUrl` output. Email stays **off** (`notificationsMode=disabled`).
6. **Point the frontend at it** (Amplify environment variables, then redeploy):
   `NEXT_PUBLIC_API_BASE_URL=<ApiUrl>` and `NEXT_PUBLIC_USE_MOCKS=false`.
7. **Verify against the real services.** Each check is opt-in and must pass;
   a missing setting fails, it is never skipped:
   ```bash
   export AWS_PROFILE=fog-mode AWS_REGION=ap-south-1
   npm run test:integration -w @fog-mode/backend -- --secrets
   npm run test:integration -w @fog-mode/backend -- --rail <train> --station <code> --at <time with +05:30>
   GEMINI_MODEL=<model id> npm run test:integration -w @fog-mode/backend -- --gemini
   npm run test:integration -w @fog-mode/backend -- --api <ApiUrl>
   ```
8. **Turn on email, only after approval**, to the controlled inbox subscribed
   to the topic:
   ```bash
   ALERTS_TOPIC_ARN=arn:aws:sns:ap-south-1:<ACCOUNT_ID>:FogModeAlerts \
     npm run test:integration -w @fog-mode/backend -- --sns --confirm-send
   npx -w @fog-mode/infrastructure cdk deploy --profile fog-mode -c notificationsMode=sns -c geminiModel=<model id> -c allowedOrigins=<…>
   ```
   SNS email goes to every confirmed subscriber of `FogModeAlerts`. SMS is
   not built (India requires DLT registration).

## Stack settings (`infrastructure/cdk/cdk.json` context)

| Key | Default | Meaning |
| --- | --- | --- |
| `notificationsMode` | `disabled` | `sns` publishes alert emails to the topic |
| `railProvider` | `railradar` | the mock provider is refused at synth |
| `railApiBaseUrl` | `https://api.railradar.in` | must be https |
| `railApiKeySecretName` | `fog-mode/railradar/api-key` | |
| `geminiApiKeySecretName` | `fog-mode/gemini/api-key` | |
| `geminiModel` | *(unset)* | the assistant answers 502 until set |
| `alertsTopicName` | `FogModeAlerts` | imported, never created |
| `allowedOrigins` | `http://localhost:3000` | comma list; `*` is refused |
| `monitorShards` | `4` | buckets in the `dueForCheck` index |
