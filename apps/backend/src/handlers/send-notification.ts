import type { EventBridgeEvent } from "aws-lambda";
import { createEvent, parseEvent } from "@fog-mode/event-contracts";
import { MAX_DELIVERY_ATTEMPTS } from "../domain/evaluate";
import { newId } from "../lib/ids";
import { awsDeps, type Deps } from "../services/deps";

/**
 * sendNotification. Claims the alert (PENDING -> SENDING) with a conditional
 * write so a redelivered event can't send twice, publishes to SNS, and only
 * marks the alert SENT, with the MessageId SNS returned, after AWS confirms.
 * With notifications disabled (the default until the owner approves a test)
 * the alert is marked DISABLED and nothing is sent.
 */
export function makeSendNotificationHandler(deps: Deps) {
  return async function send(event: EventBridgeEvent<string, unknown>) {
    const e = parseEvent("NotificationRequested", event.detail);
    const { journeyId, deduplicationKey, channels } = e.payload;
    const log = deps.log.child({ journeyId, alertId: e.payload.alertId });
    const now = deps.clock();

    if (!deps.notifier) {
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
      const { messageId } = await deps.notifier.sendEmail(alert, record.journey);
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
  };
}

export const handler = (event: EventBridgeEvent<string, unknown>) => makeSendNotificationHandler(awsDeps("send-notification"))(event);
