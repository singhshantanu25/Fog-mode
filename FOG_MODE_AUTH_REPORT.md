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
- Evidence (19 Dec, your test account): the verification email "Your Fog Mode verification code" from `no-reply@verificationemail.com` arrived in your Gmail inbox at 20:31 IST, and the account then signed in with the email shown as Verified on the Account page.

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

- **Bug found on the first live try (20:57 IST) and fixed in v15b.** "Turn on email alerts" answered "Something went wrong on our side". SNS had already sent the confirmation email (three, one per press). The API log showed the cause: `AuthorizationErrorException ... not authorized to perform: SNS:GetSubscriptionAttributes on resource: arn:aws:sns:ap-south-1:<your-account-id>:FogMode-UserAlerts`. IAM checks that action, and `Unsubscribe`, against the **topic** ARN (the only SNS resource type), but the stack granted only `<topic>:*`. The request failed before the Users record was saved, so nothing linked the subscription and each press sent another email. SendNotification had the same grant, so real alert emails would also have failed.
- Fix (commit 172d1a2, deployed 21:41 IST, diff showed only the two policy statements and code updates): both roles now get the topic ARN and `<topic>:*`; `subscribe()` saves a new subscription as pending if its state can't be read, so the page can't fail after SNS has emailed. New tests: a stack test for the grant, and 3 notifier tests (state read refused, already confirmed, user filter).
- You clicked Confirm in the AWS email (AWS showed "Subscription confirmed!", subscription `FogMode-UserAlerts:14d8366f-7349-43bb-8300-264e8155139e`). After the fix, pressing "Turn on email alerts" again linked that confirmed subscription without a new email, and the test email below was allowed, which the API only does for a CONFIRMED subscription.

## 9. Actual email test

The account page has "Send a test email" (once confirmed; one per 2 minutes). It goes API → EventBridge → **SendNotification Lambda** → SNS, with subject "Fog Mode - Email Notification Test" and the body from the spec. The page shows "handed to AWS" with the MessageId; that is publication, not delivery. Delivery is confirmed only by the email arriving, and by SNS's `NumberOfNotificationsDelivered` metric.

**Verified 19 Dec, 21:43 IST:** "Fog Mode - Email Notification Test" from Fog Mode <no-reply@sns.amazonaws.com> arrived in your Gmail **inbox** (not spam), with the expected body ("Your Fog Mode email notifications are successfully configured...", "This is a test you asked for from your Fog Mode account. No journey is affected.") and SNS's unsubscribe link for subscription 14d8366f-7349-43bb-8300-264e8155139e.

## 10. CloudWatch evidence

- API log, 19 Dec 15:27:37-40 UTC: three `Unhandled API error` lines on `POST /me/email-alerts` with the AuthorizationErrorException quoted in section 8 (the bug, before v15b).
- Still to collect: SendNotification logs (`Test email published to SNS` with the MessageId), and the topic's `NumberOfNotificationsDelivered` / `NumberOfNotificationsFailed` metrics.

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

287 tests pass after v15b (shared 117, backend 119, web 28, contracts 5, infrastructure 18). Typecheck clean. Production web build passes with all 15 pages.

New tests cover: no token → 401; unverified email → 403; access token refused; journey request emails ignored; user B can't list, read, edit, delete or ask about user A's journey; profile from the token; consent required; subscription made with the user's filter and starts pending; no test while pending; confirmation detected; test email through the handler to the right recipient only, rate limited; unsubscribe; email change pauses alerts and resubscribes; a confirmed second user doesn't receive the first user's alert; pending subscription, a turned-off category, a wrong filter and a removed subscription all send nothing and record why; Cognito pool is Lite, email-only, no SMS role; every route has the JWT authorizer.

## 15. Implemented vs deployed vs verified

| Feature | Implemented | Deployed | Verified |
| --- | --- | --- | --- |
| Cognito sign-up and email verification | Yes | Yes (19 Dec 20:28 IST) | Yes: code email arrived 20:31 IST, account signed in |
| Login redirect, login, sign-up and reset pages | Yes | Yes | Pages checked live without an account; reset not run with a real code |
| Protected API (JWT authorizer) | Yes (tests) | Yes | Yes: GET /journeys without a token answers Unauthorized |
| Ownership checks between two users | Yes (tests) | Yes | Tests only (one real account so far) |
| Account page, preferences | Yes | Yes | Account page loads your profile; preference changes not yet checked live |
| Per-user SNS subscription and confirmation | Yes (tests with a labelled fake SNS) | Yes (v15b fix 21:41 IST) | Yes: confirmed subscription linked after the fix |
| Test email through SendNotification | Yes (tests) | Yes | Yes: delivered to inbox 21:43 IST |
| Real journey alert to the right user | Yes (tests) | Yes | Pending: journey jrn_e3163c88adf74a25, live checks from about 23:20 IST |
| Phone stored, unverified | Yes | Yes | Shown masked as Not verified on the Account page |
| SMS | Not built (by decision) | n/a | n/a |

## 16. Outstanding AWS configuration and limits

- Deployed: v15 on 19 Dec at 20:28 IST (`cdk deploy`, `deploy-web.sh` Amplify job 5) and the v15b permission fix at 21:41 IST. The v15 diff showed: a Cognito user pool and client, the FogMode-Users table, the FogMode-UserAlerts topic and its policy, a JWT authorizer on every API route, five new routes, IAM changes (API: SNS Subscribe/Unsubscribe/GetSubscriptionAttributes; SendNotification: Publish/GetSubscriptionAttributes; both: Users table), env and code updates, and the SendNotification rule also matching TestNotificationRequested. Nothing should be replaced or removed.
- Expected cost **$0**: Cognito Lite 10,000 MAU free with no end date; SNS 1,000 email deliveries a month free on the Free plan; DynamoDB stays at 18 of the 25 free units; no SMS. The zero-spend budget stays on.
- Cognito's own email sender is limited to **50 emails a day** for the whole account (verification and reset codes). Enough for the hackathon; more needs SES.
- Once the backend is deployed, the current website can't call the API until `deploy-web.sh` runs, so run them back to back.
