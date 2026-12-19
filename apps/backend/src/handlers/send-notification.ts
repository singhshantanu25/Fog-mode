import type { EventBridgeEvent } from "aws-lambda";
import { createEvent, parseEvent } from "@fog-mode/event-contracts";
import { CATEGORY_TEXT, alertCategory } from "@fog-mode/shared";
import { MAX_DELIVERY_ATTEMPTS } from "../domain/evaluate";
import { newId } from "../lib/ids";
import { TEST_EMAIL, emailBody, emailSubject } from "../notifications/notifier";
import type { UserRecord } from "../repositories/users";
import { DEFAULT_OWNER_ID, awsDeps, type Deps } from "../services/deps";

type Route = { ok: true; user: UserRecord } | { ok: false; reason: string };

/**
 * Checks, against live SNS state, that a user can be emailed: they have a
 * subscription, its confirmation link was clicked, and its filter policy
 * admits only their own messages. Cognito's email verification is not
 * enough on its own: SNS confirmation is a separate step.
 */
async function routeFor(deps: Deps, userId: string): Promise<Route> {
  if (!userId || userId === DEFAULT_OWNER_ID) return { ok: false, reason: "This journey was made before sign-in, so it has no account to email." };
  const user = await deps.users.get(userId);
  if (!user) return { ok: false, reason: "No account profile for this journey's owner." };
  const sub = user.emailAlerts;
  if (!sub.subscriptionArn || sub.status === "OFF") return { ok: false, reason: "Email alerts are off for this account." };
  if (sub.status === "EMAIL_CHANGED") return { ok: false, reason: "The account email changed; email alerts wait until they're turned on again." };
  const live = await deps.subscriptions!.status(sub.subscriptionArn);
  if (live.state === "PENDING") return { ok: false, reason: "The email subscription hasn't been confirmed yet." };
  if (live.state === "MISSING") {
    await deps.users.saveEmailAlerts(userId, { ...sub, status: "EXPIRED_OR_REMOVED" }, deps.clock());
    return { ok: false, reason: "The email subscription no longer exists (unsubscribed, or never confirmed)." };
  }
  if (live.filterUserId !== userId) {
    // Without a filter for exactly this user, SNS could deliver to others.
    return { ok: false, reason: "The email subscription isn't filtered to this account, so nothing was sent." };
  }
  if (sub.status !== "CONFIRMED") await deps.users.saveEmailAlerts(userId, { ...sub, status: "CONFIRMED" }, deps.clock());
  return { ok: true, user };
}

/**
 * sendNotification. For a journey alert: finds the journey's owner, checks
 * their preferences and their confirmed, filtered SNS subscription, claims
 * the alert (PENDING -> SENDING) with a conditional write so a redelivered
 * event can't send twice, publishes with the owner's userId as a message
 * attribute, and marks the alert SENT with the MessageId only after AWS
 * accepts it. With notifications disabled the alert is marked DISABLED.
 *
 * For a test from the account page it does the same checks and publishes
 * the labelled test message.
 */
export function makeSendNotificationHandler(deps: Deps) {
  async function sendTest(event: EventBridgeEvent<string, unknown>) {
    const { userId } = parseEvent("TestNotificationRequested", event.detail).payload;
    const log = deps.log.child({ userId });
    const at = deps.clock();
    if (!deps.notifier || !deps.subscriptions) {
      await deps.users.setLastTest(userId, { at, status: "SKIPPED", detail: "Email alerts are switched off on the server." });
      return "disabled";
    }
    const route = await routeFor(deps, userId);
    if (!route.ok) {
      await deps.users.setLastTest(userId, { at, status: "SKIPPED", detail: route.reason });
      log.info("Test email not sent", { reason: route.reason });
      return "skipped";
    }
    try {
      const { messageId } = await deps.notifier.sendToUser(userId, { ...TEST_EMAIL, attributes: { kind: "TEST" } });
      await deps.users.setLastTest(userId, { at: deps.clock(), status: "PUBLISHED", messageId });
      log.info("Test email published to SNS", { snsMessageId: messageId });
      return "sent";
    } catch (err) {
      await deps.users.setLastTest(userId, { at: deps.clock(), status: "FAILED", detail: (err as Error).message.slice(0, 200) });
      log.error("Test email publish failed", { error: err });
      throw err;
    }
  }

  async function sendAlert(event: EventBridgeEvent<string, unknown>) {
    const e = parseEvent("NotificationRequested", event.detail);
    const { journeyId, deduplicationKey, channels } = e.payload;
    const log = deps.log.child({ journeyId, alertId: e.payload.alertId });
    const now = deps.clock();

    if (!deps.notifier || !deps.subscriptions) {
      await deps.alerts.transitionDelivery(journeyId, deduplicationKey, "PENDING", "DISABLED");
      log.info("Notification not sent: NOTIFICATIONS_MODE is disabled");
      return "disabled";
    }
    if (!channels.includes("EMAIL")) {
      // SMS needs DLT registration in India; it is never sent from this build.
      await deps.alerts.transitionDelivery(journeyId, deduplicationKey, "PENDING", "NOT_REQUIRED", { deliveryError: "Only SMS was requested; SMS is not enabled" });
      return "no-email-channel";
    }
    const [record, alert] = await Promise.all([deps.journeys.get(journeyId), deps.alerts.get(journeyId, deduplicationKey)]);
    if (!record || !alert) {
      log.warn("Notification skipped: journey or alert no longer exists");
      return "missing";
    }
    if (record.journey.isDemo) {
      await deps.alerts.transitionDelivery(journeyId, deduplicationKey, "PENDING", "NOT_REQUIRED", { deliveryError: "Demo journeys never send" });
      return "demo";
    }
    // Only PENDING alerts are checked against preferences; a FAILED one was
    // already allowed and is being retried.
    if (alert.deliveryStatus === "PENDING") {
      const route = await routeFor(deps, record.ownerId);
      const category = alertCategory(alert);
      const reason = !route.ok
        ? route.reason
        : !route.user.preferences[category]
          ? `"${CATEGORY_TEXT[category].label}" emails are turned off in the account's notification settings.`
          : null;
      if (reason) {
        await deps.alerts.transitionDelivery(journeyId, deduplicationKey, "PENDING", "NOT_REQUIRED", { deliveryError: reason });
        log.info("Notification not sent", { reason, category });
        return "not-sent";
      }
    } else {
      const route = await routeFor(deps, record.ownerId);
      if (!route.ok) {
        await deps.alerts.transitionDelivery(journeyId, deduplicationKey, alert.deliveryStatus, "NOT_REQUIRED", { deliveryError: route.reason });
        return "not-sent";
      }
    }
    // Claim it. PENDING is the first attempt; FAILED is a retry, allowed up
    // to MAX_DELIVERY_ATTEMPTS. SENDING and SENT are never claimed again, so
    // a redelivered event can't send twice.
    const attempts = alert.deliveryAttempts ?? 0;
    const from = alert.deliveryStatus === "FAILED" ? "FAILED" : "PENDING";
    if (from === "FAILED" && attempts >= MAX_DELIVERY_ATTEMPTS) {
      log.error("Notification not retried: attempt limit reached", { attempts });
      return "gave-up";
    }
    if (!(await deps.alerts.transitionDelivery(journeyId, deduplicationKey, from, "SENDING", { deliveryAttempts: attempts + 1 }))) {
      log.info("Notification already claimed by another delivery attempt", { deliveryStatus: alert.deliveryStatus });
      return "duplicate";
    }
    try {
      const { messageId } = await deps.notifier.sendToUser(record.ownerId, {
        subject: emailSubject(alert, record.journey),
        body: emailBody(alert, record.journey),
        attributes: { alertType: alert.alertType, riskState: alert.riskState, journeyId: record.journey.id, alertId: alert.alertId },
      });
      await deps.alerts.transitionDelivery(journeyId, deduplicationKey, "SENDING", "SENT", { providerMessageId: messageId, deliveredAt: deps.clock() });
      await deps.events.publish([
        createEvent("NotificationSent", "fog-mode.notifications", { journeyId, alertId: alert.alertId, channel: "EMAIL", providerMessageId: messageId }, { eventId: newId("evt"), occurredAt: now }),
      ]);
      log.info("Notification published to SNS", { snsMessageId: messageId, alertType: alert.alertType });
      return "sent";
    } catch (err) {
      await deps.alerts.transitionDelivery(journeyId, deduplicationKey, "SENDING", "FAILED", { deliveryError: (err as Error).message.slice(0, 300) });
      log.error("SNS publish failed", { error: err });
      throw err; // retried by Lambda, then the DLQ
    }
  }

  return async function send(event: EventBridgeEvent<string, unknown>) {
    return event["detail-type"] === "TestNotificationRequested" ? sendTest(event) : sendAlert(event);
  };
}

export const handler = (event: EventBridgeEvent<string, unknown>) => makeSendNotificationHandler(awsDeps("send-notification"))(event);
