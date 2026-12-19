import { describe, expect, it, vi } from "vitest";
import { GetSubscriptionAttributesCommand, SubscribeCommand, type SNSClient } from "@aws-sdk/client-sns";
import { SnsNotifier } from "../src/notifications/notifier";

const TOPIC = "arn:aws:sns:ap-south-1:111111111111:FogMode-UserAlerts";
const SUB = `${TOPIC}:00000000-0000-0000-0000-000000000001`;

/** A stand-in for the SNS client: answers Subscribe, and fails or answers GetSubscriptionAttributes. */
function fakeClient(attrs: (() => Record<string, string>) | Error) {
  const send = vi.fn(async (cmd: unknown) => {
    if (cmd instanceof SubscribeCommand) return { SubscriptionArn: SUB };
    if (cmd instanceof GetSubscriptionAttributesCommand) {
      if (attrs instanceof Error) throw attrs;
      return { Attributes: attrs() };
    }
    throw new Error("unexpected command");
  });
  return { send } as unknown as SNSClient & { send: typeof send };
}

describe("SnsNotifier.subscribe", () => {
  it("still returns the new subscription as pending when reading its state is refused", async () => {
    const denied = Object.assign(new Error("not authorized to perform: SNS:GetSubscriptionAttributes"), { name: "AuthorizationErrorException" });
    const client = fakeClient(denied);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await new SnsNotifier(TOPIC, client).subscribe("a@example.com", "user-a");
    expect(res).toEqual({ subscriptionArn: SUB, state: "PENDING" });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("reports an already-confirmed subscription as confirmed (subscribing again after clicking Confirm)", async () => {
    const client = fakeClient(() => ({ PendingConfirmation: "false", FilterPolicy: JSON.stringify({ userId: ["user-a"] }) }));
    const res = await new SnsNotifier(TOPIC, client).subscribe("a@example.com", "user-a");
    expect(res).toEqual({ subscriptionArn: SUB, state: "CONFIRMED" });
  });

  it("subscribes with this user's filter only", async () => {
    const client = fakeClient(() => ({ PendingConfirmation: "true" }));
    await new SnsNotifier(TOPIC, client).subscribe("a@example.com", "user-a");
    const sub = client.send.mock.calls.map((c) => c[0]).find((c) => c instanceof SubscribeCommand) as SubscribeCommand;
    expect(JSON.parse(sub.input.Attributes!.FilterPolicy!)).toEqual({ userId: ["user-a"] });
    expect(sub.input.ReturnSubscriptionArn).toBe(true);
  });
});
