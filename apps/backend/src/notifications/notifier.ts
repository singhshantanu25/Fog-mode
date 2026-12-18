import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import type { Journey } from "@fog-mode/shared";
import type { StoredAlert } from "../domain/evaluate";

export interface Notifier {
  readonly mode: "sns" | "disabled";
  /** Returns the provider's message id once AWS confirms the publish. */
  sendEmail(alert: StoredAlert, journey: Journey): Promise<{ messageId: string }>;
}

/**
 * Email through the SNS topic FogModeAlerts. SNS email goes to every
 * confirmed subscriber of the topic, so for the hackathon the topic has one
 * subscriber the account owner confirmed. Per-passenger delivery needs SES
 * (or one confirmed subscription per address); that's a later decision.
 * SMS is never sent from here: India requires DLT registration first.
 */
export class SnsNotifier implements Notifier {
  readonly mode = "sns" as const;
  constructor(
    private readonly topicArn: string,
    private readonly client = new SNSClient({}),
  ) {}

  async sendEmail(alert: StoredAlert, journey: Journey) {
    const res = await this.client.send(
      new PublishCommand({
        TopicArn: this.topicArn,
        Subject: emailSubject(alert, journey),
        Message: emailBody(alert, journey),
        MessageAttributes: {
          alertType: { DataType: "String", StringValue: alert.alertType },
          riskState: { DataType: "String", StringValue: alert.riskState },
          journeyId: { DataType: "String", StringValue: journey.id },
        },
      }),
    );
    if (!res.MessageId) throw new Error("SNS returned no MessageId, so delivery is not confirmed");
    return { messageId: res.MessageId };
  }
}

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
