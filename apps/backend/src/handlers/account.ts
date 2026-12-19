import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { z } from "zod";
import { createEvent } from "@fog-mode/event-contracts";
import { NOTIFICATION_CATEGORIES, maskEmail, type AccountProfile, type NotificationCategoryPrefs } from "@fog-mode/shared";
import { HttpError, jsonBody, ok, zodFieldErrors } from "../lib/http";
import { newId } from "../lib/ids";
import type { Identity } from "../lib/identity";
import { emailHash, type EmailAlerts, type UserRecord } from "../repositories/users";
import type { Deps } from "../services/deps";

const SOURCE = "fog-mode.api" as const;
/** One test email per user every 2 minutes. */
export const TEST_GAP_MS = 2 * 60_000;
/** A new SNS confirmation email at most every 2 minutes. */
export const RESUBSCRIBE_GAP_MS = 2 * 60_000;

const prefsSchema = z.object(Object.fromEntries(NOTIFICATION_CATEGORIES.map((c) => [c, z.boolean()])) as Record<(typeof NOTIFICATION_CATEGORIES)[number], z.ZodBoolean>).strict();
const consentSchema = z.object({ consent: z.literal(true, { message: "Tick the box to agree to Fog Mode emails" }) }).strict();

/**
 * Brings the stored subscription state in line with SNS and the account:
 * a confirmation the user clicked, a subscription that expired or was
 * unsubscribed from the email footer, or an email change since subscribing.
 */
async function reconcile(deps: Deps, me: Identity, user: UserRecord): Promise<UserRecord> {
  const a = user.emailAlerts;
  if (!a.subscriptionArn || a.status === "OFF" || a.status === "EXPIRED_OR_REMOVED") return user;
  let next: EmailAlerts = a;
  if (a.subscribedEmailHash && a.subscribedEmailHash !== emailHash(me.email)) {
    next = { ...a, status: "EMAIL_CHANGED" };
  } else if (deps.subscriptions) {
    const live = await deps.subscriptions.status(a.subscriptionArn);
    const status = live.state === "CONFIRMED" ? "CONFIRMED" : live.state === "PENDING" ? "PENDING_CONFIRMATION" : "EXPIRED_OR_REMOVED";
    if (status !== a.status && a.status !== "EMAIL_CHANGED") next = { ...a, status };
  }
  if (next !== a) {
    await deps.users.saveEmailAlerts(me.userId, next, deps.clock());
    return { ...user, emailAlerts: next };
  }
  return user;
}

export function profileView(me: Identity, user: UserRecord, emailAlertsAvailable: boolean): AccountProfile & { emailAlertsAvailable: boolean } {
  const { status, sentTo, consentAt, lastTest } = user.emailAlerts;
  return {
    userId: me.userId,
    fullName: me.name || user.fullName,
    email: me.email,
    emailVerified: me.emailVerified,
    phone: me.phone,
    phoneVerified: me.phoneVerified,
    preferences: user.preferences,
    emailAlerts: { status, sentTo, consentAt, lastTest },
    createdAt: user.createdAt,
    emailAlertsAvailable,
  };
}

export async function handleAccount(deps: Deps, me: Identity, event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2 | null> {
  const now = deps.clock();
  const available = Boolean(deps.subscriptions && deps.notifier);
  switch (event.routeKey) {
    case "GET /me": {
      const user = await reconcile(deps, me, await deps.users.ensure(me, now));
      return ok(profileView(me, user, available));
    }
    case "PUT /me/preferences": {
      const parsed = prefsSchema.safeParse(jsonBody(event));
      if (!parsed.success) throw new HttpError(422, "Send each notification setting as true or false.", zodFieldErrors(parsed.error.issues));
      const user = await deps.users.ensure(me, now);
      await deps.users.savePreferences(me.userId, parsed.data as NotificationCategoryPrefs, now);
      return ok(profileView(me, { ...user, preferences: parsed.data as NotificationCategoryPrefs }, available));
    }
    case "POST /me/email-alerts": {
      const parsed = consentSchema.safeParse(jsonBody(event));
      if (!parsed.success) throw new HttpError(422, "Agree to receive journey alert emails first.", zodFieldErrors(parsed.error.issues));
      if (!deps.subscriptions) throw new HttpError(503, "Email alerts are switched off on the server right now.");
      if (!me.emailVerified) throw new HttpError(403, "Verify your email address before turning on email alerts.");
      const user = await reconcile(deps, me, await deps.users.ensure(me, now));
      const cur = user.emailAlerts;
      if (cur.status === "CONFIRMED") return ok(profileView(me, user, available));
      if (cur.status === "PENDING_CONFIRMATION" && cur.consentAt && Date.parse(now) - Date.parse(cur.consentAt) < RESUBSCRIBE_GAP_MS) {
        throw new HttpError(429, "We just sent the confirmation email. Give it a couple of minutes, and check spam, before asking again.");
      }
      // A subscription for an old address goes before the new one is made.
      if (cur.subscriptionArn && cur.status === "EMAIL_CHANGED") await deps.subscriptions.unsubscribe(cur.subscriptionArn);
      const { subscriptionArn, state } = await deps.subscriptions.subscribe(me.email, me.userId);
      const next: EmailAlerts = {
        status: state === "CONFIRMED" ? "CONFIRMED" : "PENDING_CONFIRMATION",
        subscriptionArn,
        subscribedEmailHash: emailHash(me.email),
        sentTo: maskEmail(me.email),
        consentAt: now,
        lastTest: cur.lastTest,
        lastTestRequestedAt: cur.lastTestRequestedAt,
      };
      await deps.users.saveEmailAlerts(me.userId, next, now);
      deps.log.info("Email alerts subscription requested", { userId: me.userId, state });
      return ok(profileView(me, { ...user, emailAlerts: next }, available));
    }
    case "DELETE /me/email-alerts": {
      const user = await deps.users.ensure(me, now);
      const cur = user.emailAlerts;
      if (cur.subscriptionArn && deps.subscriptions) await deps.subscriptions.unsubscribe(cur.subscriptionArn);
      const next: EmailAlerts = { status: "OFF", lastTest: cur.lastTest, lastTestRequestedAt: cur.lastTestRequestedAt };
      await deps.users.saveEmailAlerts(me.userId, next, now);
      return ok(profileView(me, { ...user, emailAlerts: next }, available));
    }
    case "POST /me/email-alerts/test": {
      if (!deps.subscriptions) throw new HttpError(503, "Email alerts are switched off on the server right now.");
      const user = await reconcile(deps, me, await deps.users.ensure(me, now));
      if (user.emailAlerts.status !== "CONFIRMED") {
        throw new HttpError(409, "Confirm your email alerts first: open the email from AWS Notifications and click Confirm subscription.");
      }
      if (!(await deps.users.claimTestSlot(me.userId, now, TEST_GAP_MS))) {
        throw new HttpError(429, "You can send one test email every 2 minutes.");
      }
      await deps.users.setLastTest(me.userId, { at: now, status: "QUEUED" });
      await deps.events.publish([createEvent("TestNotificationRequested", SOURCE, { userId: me.userId }, { eventId: newId("evt"), occurredAt: now })]);
      return ok({ queued: true }, 202);
    }
    default:
      return null;
  }
}
