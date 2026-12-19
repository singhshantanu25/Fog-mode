# Fog Mode: sign-in, verified contact details and per-user email alerts (v15)

v15 includes the v14 UI fixes. Nothing here is deployed yet, and nothing is verified against AWS yet. Section 15 separates what is built, deployed and verified, and it will be updated with real evidence after the deploy.

## 0. Audit before changes

| Area | What was there |
| --- | --- |
| Authentication | None. Every journey belonged to one placeholder owner, `"public"`, set by an environment variable. The `byOwner` index on FogMode-Journeys already existed. |
| Journey contacts | The form asked for an email and an optional phone per journey, stored on the journey. |
| SNS | `notificationsMode` was `disabled`. In `sns` mode the stack *imported* a hand-made topic `FogModeAlerts` and published every alert to it. Every subscriber of that topic would get every alert: no per-user routing. |
| SendNotification | Claims the alert with a conditional write, publishes, marks SENT only with SNS's MessageId, retries FAILED up to 3 times. Kept. |
| SMS | Never sent: the code refuses SMS (India needs DLT registration). Kept. |

## 1. Authentication provider

Amazon Cognito user pool `fog-mode-users`, **Lite** tier (free for 10,000 monthly active users, with no end date). One public app client `fog-mode-web` with no secret. No custom password storage: passwords go only to Cognito.

## 2. Sign-up and login

- Pages (light "Swiss Precision" palette as specified): `/signup`, `/verify-email`, `/login`, `/forgot-password`, `/reset-password`. The rest of the app keeps its dark theme; the new `/account` page uses the app's theme.
- Sign-up collects full name, email, password (with show/hide and live rules) and mobile number with a country code, +91 preselected.
- Login uses Cognito `USER_PASSWORD_AUTH` over HTTPS. Sessions persist (ID and access tokens 1 hour, refresh token 30 days, refreshed automatically). Sign-out revokes the refresh token at Cognito.
- Every journey page, alerts, the assistant and the account page need a session; without one the visitor goes to `/login?next=…` and comes back after signing in (only same-site paths are accepted). The landing page and the demo journey stay public.
- Errors are in plain words: wrong password, unverified account (with a "send a new code" button), expired or wrong codes, too many attempts.

## 3. Email verification

- Cognito emails a 6-digit code at sign-up (from `no-reply@verificationemail.com`, subject "Your Fog Mode verification code"). The account can't sign in until it's verified.
- Resend is on the page (60-second wait between sends). Expired and wrong codes get their own messages. The design uses codes, not links, so there are no link states to handle.
- Evidence: after deploy.

## 4. Phone verification

Not implemented, on purpose. Cognito verifies phones by SMS, which costs money and needs DLT registration in India. The number is validated as E.164, stored on the Cognito account, editable, and shown as **Not verified**. Nothing is texted.

## 5. How the email is obtained

API Gateway's JWT authorizer verifies the Cognito **ID token** (signature, issuer, audience = the web client, expiry) before any Lambda runs and passes the claims. `apps/backend/src/lib/identity.ts` reads `sub`, `email`, `email_verified`, `name` and `phone_number` only from those claims, refuses access tokens, and personal routes refuse unverified emails (403). The request body is never used for identity. The journey form no longer asks for an email; any email sent in a request is ignored.

## 6. How the phone number is obtained

From the same verified token (`phone_number`). It is shown masked on the account page, with a Show button for the owner. It is not written to logs or to DynamoDB.

## 7. SNS topic and subscriptions

- The stack creates **one new topic, `FogMode-UserAlerts`** (display name "Fog Mode", HTTPS-only policy). The old `FogModeAlerts` topic is no longer used: any subscription on it would receive everyone's alerts.
- When a user turns email alerts on (with a consent box), the API subscribes their **verified account email** with the filter policy `{"userId": ["<their sub>"]}`. Every message is published with a `userId` attribute, so SNS delivers each alert only to its owner's subscription.
- Before every publish, SendNotification checks the subscription live with SNS: it must exist, be confirmed (`PendingConfirmation` = false), and its filter must be exactly this user. If not, nothing is sent and the alert records why.
- Cognito email verification and SNS confirmation are tracked separately: OFF, PENDING_CONFIRMATION, CONFIRMED, EXPIRED_OR_REMOVED (unsubscribed from the email footer, or not confirmed in 3 days), EMAIL_CHANGED (the account email changed; alerts pause until turned on again).

## 8. SNS confirmation status

After deploy, from your test account.

## 9. Actual email test

The account page has "Send a test email" (once confirmed; one per 2 minutes). It goes API → EventBridge → **SendNotification Lambda** → SNS, with subject "Fog Mode - Email Notification Test" and the body from the spec. The page shows "handed to AWS" with the MessageId; that is publication, not delivery. Delivery is confirmed only by the email arriving, and by SNS's `NumberOfNotificationsDelivered` metric. Evidence after deploy.

## 10. CloudWatch evidence

After deploy: SendNotification logs (`Test email published to SNS` with the MessageId), and the topic's `NumberOfNotificationsDelivered` / `NumberOfNotificationsFailed` metrics.

## 11. SendNotification changes

- Finds the journey's owner, checks the alert's category against their preferences, checks the live SNS subscription (confirmed and filtered to them), then claims, publishes with `userId`, and records the MessageId. Cooldown, deduplication, retries and recovery logic are unchanged.
- Journeys from before sign-in (owner `public`) and demo journeys never email.
- Handles the new `TestNotificationRequested` event.

## 12. Database changes

- New table **FogMode-Users** (PK `userId` = Cognito sub; 2 read and 2 write units, inside the free 25). It holds preferences, the SNS subscription ARN and status, a masked copy and a SHA-256 hash of the subscribed address, consent time and the last test. Email, phone and passwords are not stored there; they live in Cognito.
- Journeys keep `ownerId`, now the Cognito sub. `notifications` becomes `{ emailEnabled, toAccount: true, smsEnabled: false }` with no address.
- Journeys from before sign-in stay under `public`, invisible in the app. `scripts/legacy-journeys.ts` lists them and can move them to your account.

## 13. Security

- Server-side identity from verified tokens; every journey, alert, history and assistant call checks ownership (another user's id answers 404).
- No secrets in the browser: the pool id and client id are public identifiers. `deploy-web.sh` still refuses to upload anything that looks like a key.
- Account enumeration: login and reset answer the same whether or not an account exists. Sign-up does say an email is already registered (Cognito always does on sign-up).
- Rate limits: Cognito's own limits and lockout on sign-in and codes; API Gateway throttle 10 requests/s; one test email per 2 minutes; one SNS confirmation email per 2 minutes.
- Logs carry user ids and MessageIds, never emails, phone numbers or tokens.
- Not used: Cognito threat protection (needs the paid Plus tier); SRP sign-in (USER_PASSWORD_AUTH over HTTPS is used instead).

## 14. Build and tests

284 tests pass (shared 117, backend 116, web 28, contracts 5, infrastructure 18). Typecheck clean. Production web build passes with all 15 pages.

New tests cover: no token → 401; unverified email → 403; access token refused; journey request emails ignored; user B can't list, read, edit, delete or ask about user A's journey; profile from the token; consent required; subscription made with the user's filter and starts pending; no test while pending; confirmation detected; test email through the handler to the right recipient only, rate limited; unsubscribe; email change pauses alerts and resubscribes; a confirmed second user doesn't receive the first user's alert; pending subscription, a turned-off category, a wrong filter and a removed subscription all send nothing and record why; Cognito pool is Lite, email-only, no SMS role; every route has the JWT authorizer.

## 15. Implemented vs deployed vs verified

| Feature | Implemented | Deployed | Verified |
| --- | --- | --- | --- |
| Cognito sign-up, verify, login, reset, logout | Yes | No | No |
| Protected API (JWT authorizer) and ownership checks | Yes (tests) | No | No |
| Account page, preferences | Yes | No | No |
| Per-user SNS subscription and confirmation | Yes (tests with a labelled fake SNS) | No | No |
| Test email through SendNotification | Yes (tests) | No | No |
| Real journey alert to the right user | Yes (tests) | No | No |
| Phone stored, unverified | Yes | No | No |
| SMS | Not built (by decision) | n/a | n/a |

## 16. Outstanding AWS configuration and limits

- Needs your `cdk deploy` and `deploy-web.sh`. The CDK diff should show: a Cognito user pool and client, the FogMode-Users table, the FogMode-UserAlerts topic and its policy, a JWT authorizer on every API route, five new routes, IAM changes (API: SNS Subscribe/Unsubscribe/GetSubscriptionAttributes; SendNotification: Publish/GetSubscriptionAttributes; both: Users table), env and code updates, and the SendNotification rule also matching TestNotificationRequested. Nothing should be replaced or removed.
- Expected cost **$0**: Cognito Lite 10,000 MAU free with no end date; SNS 1,000 email deliveries a month free on the Free plan; DynamoDB stays at 18 of the 25 free units; no SMS. The zero-spend budget stays on.
- Cognito's own email sender is limited to **50 emails a day** for the whole account (verification and reset codes). Enough for the hackathon; more needs SES.
- Once the backend is deployed, the current website can't call the API until `deploy-web.sh` runs, so run them back to back.
