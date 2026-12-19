import { GetSubscriptionAttributesCommand, PublishCommand, SNSClient, SubscribeCommand, UnsubscribeCommand } from "@aws-sdk/client-sns";
import type { Journey } from "@fog-mode/shared";
import type { StoredAlert } from "../domain/evaluate";

export interface Notifier {
  readonly mode: "sns" | "disabled";
  /**
   * Publishes one email to one person. The message carries a `userId`
   * attribute, and each subscription on the topic has a filter policy for its
   * own user, so SNS delivers it to that person's confirmed address only.
   * Returns the MessageId once AWS accepts the publish (accepted, not yet
   * delivered).
   */
  sendToUser(userId: string, email: { subject: string; body: string; attributes?: Record<string, string> }): Promise<{ messageId: string }>;
}

export type SubscriptionState = "PENDING" | "CONFIRMED" | "MISSING";

/** Per-user email subscriptions on the alerts topic. */
export interface AlertSubscriptions {
  /** Subscribes an address with a filter policy that admits only this user's messages. SNS emails a confirmation link. */
  subscribe(email: string, userId: string): Promise<{ subscriptionArn: string; state: SubscriptionState }>;
  /** Live state from SNS, and the user id the subscription's filter admits. */
  status(subscriptionArn: string): Promise<{ state: SubscriptionState; filterUserId?: string }>;
  unsubscribe(subscriptionArn: string): Promise<void>;
}

export function filterPolicyFor(userId: string): string {
  return JSON.stringify({ userId: [userId] });
}

function filterUser(policy: string | undefined): string | undefined {
  if (!policy) return undefined;
  try {
    const p = JSON.parse(policy) as { userId?: unknown };
    return Array.isArray(p.userId) && p.userId.length === 1 && typeof p.userId[0] === "string" ? p.userId[0] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Email through the Fog Mode alerts topic, one filtered subscription per
 * signed-in user. A subscription without exactly one userId in its filter
 * would receive everyone's alerts, so status() reports the filter and the
 * sender refuses to publish to a user whose subscription isn't filtered to
 * them. SMS is never sent from here: India requires DLT registration first.
 */
export class SnsNotifier implements Notifier, AlertSubscriptions {
  readonly mode = "sns" as const;
  constructor(
    private readonly topicArn: string,
    private readonly client = new SNSClient({}),
  ) {}

  async sendToUser(userId: string, email: { subject: string; body: string; attributes?: Record<string, string> }) {
    const res = await this.client.send(
      new PublishCommand({
        TopicArn: this.topicArn,
        Subject: email.subject,
        Message: email.body,
        MessageAttributes: {
          userId: { DataType: "String", StringValue: userId },
          ...Object.fromEntries(Object.entries(email.attributes ?? {}).map(([k, v]) => [k, { DataType: "String", StringValue: v }])),
        },
      }),
    );
    if (!res.MessageId) throw new Error("SNS returned no MessageId, so the publish is not confirmed");
    return { messageId: res.MessageId };
  }

  async subscribe(email: string, userId: string) {
    const res = await this.client.send(
      new SubscribeCommand({
        TopicArn: this.topicArn,
        Protocol: "email",
        Endpoint: email,
        ReturnSubscriptionArn: true,
        Attributes: { FilterPolicy: filterPolicyFor(userId), FilterPolicyScope: "MessageAttributes" },
      }),
    );
    if (!res.SubscriptionArn) throw new Error("SNS returned no subscription ARN");
    // SNS has already emailed the confirmation link at this point. If reading
    // the state back fails, record it as pending rather than failing the whole
    // request (a failure here made the user press again and get extra emails).
    // GET /me reconciles the real state on the next load.
    let state: "PENDING" | "CONFIRMED" | "MISSING" = "PENDING";
    try {
      ({ state } = await this.status(res.SubscriptionArn));
    } catch (e) {
      console.warn("Could not read the new subscription's state; treating it as pending", { error: (e as { name?: string }).name });
    }
    return { subscriptionArn: res.SubscriptionArn, state: state === "MISSING" ? ("PENDING" as const) : state };
  }

  async status(subscriptionArn: string) {
    try {
      const res = await this.client.send(new GetSubscriptionAttributesCommand({ SubscriptionArn: subscriptionArn }));
      const a = res.Attributes ?? {};
      return { state: a.PendingConfirmation === "true" ? ("PENDING" as const) : ("CONFIRMED" as const), filterUserId: filterUser(a.FilterPolicy) };
    } catch (e) {
      const name = (e as { name?: string }).name;
      if (name === "NotFoundException" || name === "NotFound") return { state: "MISSING" as const };
      throw e;
    }
  }

  async unsubscribe(subscriptionArn: string) {
    try {
      await this.client.send(new UnsubscribeCommand({ SubscriptionArn: subscriptionArn }));
    } catch (e) {
      const name = (e as { name?: string }).name;
      // Already gone, or still pending (SNS deletes those after 3 days).
      if (name === "NotFoundException" || name === "NotFound" || name === "InvalidParameterException" || name === "InvalidParameter") return;
      throw e;
    }
  }
}

export const TEST_EMAIL = {
  subject: "Fog Mode - Email Notification Test",
  body: [
    "Your Fog Mode email notifications are successfully configured. You will receive journey alerts at this verified email address.",
    "",
    "This is a test you asked for from your Fog Mode account. No journey is affected.",
  ].join("\n"),
};

/** Email subjects must be ASCII, under 100 characters, with no line breaks. */
export function emailSubject(alert: StoredAlert, journey: Journey): string {
  const raw = `Fog Mode: ${alert.title} (${journey.firstTrain.number} to ${journey.secondTrain.number})`;
  return raw.replace(/[^\x20-\x7E]/g, "").slice(0, 99);
}

export function emailBody(alert: StoredAlert, journey: Journey): string {
  return [
    alert.message,
    "",
    `Journey: ${journey.label ?? `${journey.firstTrain.boardingStation.name} to ${journey.secondTrain.destination.name}`}`,
    `Change at: ${journey.transferStation.name}`,
    `Connection status: ${alert.riskState.replace("_", " ").toLowerCase()}`,
    "",
    "Train running data comes from RailRadar, an independent service, not Indian Railways. Check NTES or the station display before acting.",
  ].join("\n");
}
