# Deploying the backend (AWS CDK, ap-south-1)

Stack `FogMode` is deployed (18 Dec 2026). The fixes from the readiness
audit (see `FOG_MODE_PRODUCTION_READINESS_REPORT.md`) are in the code but
**not deployed** until the owner approves a redeploy.

## Where each piece stands

Status on 18 Dec 2026 (stack `FogMode` deployed to Mumbai, ap-south-1):

| Piece | Implemented | Deployed | Connected | Verified live |
| --- | --- | --- | --- | --- |
| Journey API (10 routes) | yes, unit-tested | yes | yes (API Gateway → Lambda → DynamoDB) | `GET /journeys` answered HTTP 200 |
| Monitoring pipeline (dispatch → fetch → evaluate) | yes, end-to-end tests with in-memory doubles | yes | not checked yet | no |
| DynamoDB tables and indexes | yes, in CDK | yes | yes (read through the API) | partly: an empty journey list |
| API keys in Parameter Store | yes | created by hand | yes | both readable as SecureString |
| RailRadar client | yes, tested against responses shaped from its docs | yes | key readable | **no live call yet** |
| Gemini assistant | yes, tested with a fake model | yes, with `gemini-3.1-flash-lite,gemini-3.5-flash-lite` | key readable | integration check passed from a laptop on `gemini-3.1-flash-lite` (1.9 s); the deployed `POST /ai/chat` route not called yet |
| SNS email alerts | yes, off by default | no | no | no |
| CDK stack | yes; 14 assertion tests | yes | — | deploy finished |

"Connected" and "verified" only change after `npm run test:integration`
passes against the real services (see step 7).

## What the stack creates

Six Lambda functions (Node 22, arm64, 256 MB), one HTTP API, four DynamoDB
tables, one EventBridge bus with three rules, one EventBridge Scheduler
schedule, one SQS dead-letter queue, seven CloudWatch alarms, six log groups
(kept 2 weeks) and the IAM roles. Details: [database-schema.md](database-schema.md),
[event-flows.md](event-flows.md).

It **does not create** the two API-key parameters or the SNS topic. You
create those by hand, and the stack only refers to them by name:

| Created by you | Name | Used by |
| --- | --- | --- |
| Parameter Store **SecureString**, standard tier, default `aws/ssm` key; value is the bare key | `/fog-mode/railradar/api-key` | fetch-train-status only |
| Parameter Store **SecureString**, same settings | `/fog-mode/gemini/api-key` | ai-chat only |
| SNS Standard topic | `FogModeAlerts` | send-notification only, and only when email is turned on |

Parameter Store standard parameters are free; Secrets Manager charges
$0.40 per secret per month, so it isn't used. No key ever goes in code, CDK
context, Lambda environment variables or `NEXT_PUBLIC_` variables. Lambdas
read keys at run time, and refuse a parameter that isn't a SecureString.

## Cost: built to stay at $0

The competition page says new AWS accounts get up to $200 in credits, and
that participants can ask WeMakeDevs for more through its credits request form.
The stack is also designed so that, at hackathon scale, it fits inside AWS's
always-free limits without touching those credits:

| Service | Fog Mode's use | Free limit | Cost |
| --- | --- | --- | --- |
| DynamoDB | 16 read + 16 write provisioned units, under 1 GB | 25 + 25 units, 25 GB, always free | $0 |
| Lambda | dispatcher every 2 min ≈ 21,600 runs/month, plus pipeline runs | 1M requests and 400,000 GB-seconds a month, always free | $0 |
| EventBridge Scheduler | 21,600 invocations/month | 14M a month | $0 |
| Parameter Store | 2 standard SecureString parameters | standard tier is free | $0 |
| CloudWatch | 7 alarms, small logs kept 2 weeks | 10 alarms and 5 GB of logs, always free | $0 |
| SQS | dead-letter queue, near-empty | 1M requests a month | $0 |
| SNS | email alerts, only once turned on | 1,000 emails a month | $0 |
| EventBridge custom events | a few thousand a month | none: $1.00 per million | well under $0.01 |
| API Gateway HTTP API | a few thousand demo requests | none on the new free plan: about $1 per million | well under $0.01 |

The last two rows are the only ones with no free allowance; at demo volume
they come to fractions of a cent, which the sign-up credits cover.

**How to make sure nothing is ever charged:**

1. Check your plan: AWS console → *Billing and Cost Management* home. If it
   shows the **Free plan**, AWS doesn't charge the account at all; it stops
   when the credits are used up or after 6 months. Don't join AWS
   Organizations or Control Tower, because that switches the account to a
   paid plan.
2. Create a **zero-spend budget**: *Billing and Cost Management* → *Budgets* →
   *Create budget* → *Use a template* → *Zero spend budget*, with your email.
   AWS emails you as soon as anything is charged. Budgets themselves are free.
3. Keep email on SNS only (no SMS), keep `monitorShards` at 4, and don't turn
   on DynamoDB auto scaling or more alarms.
4. When the hackathon is over and you no longer need it, delete the stack
   (below).

Outside AWS, both providers are used on their free plans:

- **RailRadar** free plan: **500 requests a month, 30 a minute**, shared by
  two uses (counted in DynamoDB, see database-schema.md):
  - *Timetable lookups* (journey form, checks on save): one call per train
    per week at most, thanks to the cache. Capped at 150 a month, and they
    stop early if the month's total would leave fewer than 150 calls for
    monitoring. Change with `LOOKUP_MONTHLY_CAP`, `RAIL_MONTHLY_LIMIT` and
    `RAIL_MONITORING_RESERVE` on the journey API.
  - *Live monitoring*: both trains are polled every 15 minutes from 4 hours
    before the connection, then every 5 minutes in the last hour: roughly
    24 calls per train, about 50 per journey. Journeys on the same train and
    day share calls.
  So the free plan covers about 7 monitored journeys a month plus the
  lookups for them; save them for testing and the demo.
- **Gemini** the default list is `gemini-3.1-flash-lite,gemini-3.5-flash-lite`.
  On 18 Dec, from this key: `gemini-3.8-flash` answered 503 "high demand",
  `gemini-3.6-flash` and `gemini-3.5-flash` gave no answer in 30 s, and
  `gemini-2.5-flash` answered 404 "no longer available to new users",
  `gemini-3.5-flash-lite` answered 503, and `gemini-3.1-flash-lite` answered
  in 1.2 s (diagnostic run from her Mac).
  Run `npm run diagnose:gemini` to see what answers before changing the list. On the free tier Google
  may use prompts to improve its products. The assistant only sends train
  times, delays and the risk state, never names, emails or phone numbers.

To stop all charges: `npx -w @fog-mode/infrastructure cdk destroy` (tables are
set to be deleted with the stack), then delete the two parameters and the topic.

## Steps

Run from the repo root on your own computer. You need AWS CLI v2.32.0 or
later (`aws --version`), installed from AWS's official installer.

**Signing in without access keys.** `aws login` signs the CLI in through your
browser with your console sign-in (root included) and keeps short-lived
credentials that last up to 12 hours. CDK and the integration script then read
them through a second profile that asks the CLI for fresh credentials:

```bash
aws login --profile fog-mode            # answer the region prompt with ap-south-1
aws sts get-caller-identity --profile fog-mode
aws configure set credential_process "aws configure export-credentials --profile fog-mode --format process" --profile fog-mode-tools
aws configure set region ap-south-1 --profile fog-mode-tools
export AWS_PROFILE=fog-mode-tools AWS_REGION=ap-south-1
aws sts get-caller-identity             # same account, through the tools profile
```

Run `aws login --profile fog-mode` again when the session ends. With
`AWS_PROFILE` set, the commands below need no `--profile`.

1. **Install and test**
   ```bash
   npm ci
   npm test && npm run typecheck && npm run synth
   ```
2. **Create the two parameters and the topic** (console, ap-south-1) as in
   the table above: *Systems Manager* → *Parameter Store* → *Create
   parameter* → Standard tier, type SecureString, KMS key `alias/aws/ssm`,
   paste only the key as the value. Confirm the email subscription on the
   topic from your inbox.
3. **Bootstrap CDK once per account and region.** This creates the S3 bucket
   and roles CDK deploys through. It needs IAM and CloudFormation rights:
   ```bash
   npx -w @fog-mode/infrastructure cdk bootstrap aws://<ACCOUNT_ID>/ap-south-1
   ```
   After bootstrap, day-to-day deploys only need permission to assume the
   `cdk-hnb659fds-*` roles; you don't need AdministratorAccess on your user.
4. **Review the change set**
   ```bash
   npx -w @fog-mode/infrastructure cdk diff
   ```
5. **Deploy** (only after approval):
   ```bash
   npx -w @fog-mode/infrastructure cdk deploy
   ```
   Note the `ApiUrl` output. Email stays **off** (`notificationsMode=disabled`).
   The API accepts browser calls only from `http://localhost:3000` until the
   site is on Amplify; then add its address and deploy again:
   `-c allowedOrigins=https://main.<amplify-app-id>.amplifyapp.com,http://localhost:3000`
6. **Point the frontend at it** (Amplify environment variables, then redeploy):
   `NEXT_PUBLIC_API_BASE_URL=<ApiUrl>` and `NEXT_PUBLIC_USE_MOCKS=false`.
7. **Verify against the real services.** Each check is opt-in and must pass;
   a missing setting fails, it is never skipped:
   ```bash
   export AWS_PROFILE=fog-mode-tools AWS_REGION=ap-south-1
   npm run test:integration -w @fog-mode/backend -- --secrets   # reads both Parameter Store keys
   npm run test:integration -w @fog-mode/backend -- --rail <train> --station <code> --at <time with +05:30>
   GEMINI_MODEL=gemini-3.1-flash-lite,gemini-3.5-flash-lite npm run test:integration -w @fog-mode/backend -- --gemini
   npm run test:integration -w @fog-mode/backend -- --api <ApiUrl>
   ```

   If the Gemini check fails, this prints the time, Google's status and the thinking tokens for each model (2 or 3 requests, key never printed):

   ```bash
   GEMINI_MODEL=gemini-3.1-flash-lite,gemini-3.5-flash-lite npm run diagnose:gemini -w @fog-mode/backend
   ```
8. **Turn on email, only after approval**, to the controlled inbox subscribed
   to the topic:
   ```bash
   ALERTS_TOPIC_ARN=arn:aws:sns:ap-south-1:<ACCOUNT_ID>:FogModeAlerts \
     npm run test:integration -w @fog-mode/backend -- --sns --confirm-send
   npx -w @fog-mode/infrastructure cdk deploy -c notificationsMode=sns
   ```
   SNS email goes to every confirmed subscriber of `FogModeAlerts`. SMS is
   not built (India requires DLT registration).

## Stack settings (`infrastructure/cdk/cdk.json` context)

| Key | Default | Meaning |
| --- | --- | --- |
| `notificationsMode` | `disabled` | `sns` publishes alert emails to the topic |
| `railProvider` | `railradar` | the mock provider is refused at synth |
| `railApiBaseUrl` | `https://api.railradar.in` | must be https |
| `railApiKeyParameterName` | `/fog-mode/railradar/api-key` | SecureString parameter name |
| `geminiApiKeyParameterName` | `/fog-mode/gemini/api-key` | SecureString parameter name |
| `geminiModel` | `gemini-3.1-flash-lite,gemini-3.5-flash-lite` | Gemini model ids, tried in order when Google says a model is busy or one is slow (called with a free-tier key; Google has no bill without billing turned on); unset means the assistant answers 502. Each call asks for thinking level `low` (env `GEMINI_THINKING_LEVEL`), because the default `medium` was too slow for our 20 s limit |
| `alertsTopicName` | `FogModeAlerts` | imported, never created |
| `allowedOrigins` | `http://localhost:3000` | comma list; `*` is refused |
| `monitorShards` | `4` | buckets in the `dueForCheck` index |
| `allowIllustrativeLayouts` | `false` | `true` lets live journeys use the bundled demo station graphs (not surveyed). Off by default, so a live journey falls back to the conservative station default and says the platforms aren't confirmed |
| `engineConfigOverrides` | unset | JSON of numeric engine thresholds, for example `{"risk":{"clearMinBuffer":20}}`. Checked at synth and again at cold start: unknown keys, values outside -60 to 240, or an out-of-order set (clear > watch > atRisk, 0 < fresh < aging) are refused |

To print the engine's behaviour for the ten audit scenarios without any AWS
call: `npm run scenarios -w apps/backend`.
