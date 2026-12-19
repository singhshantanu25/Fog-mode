import { describe, expect, it } from "vitest";
import type { DomainEvent } from "@fog-mode/event-contracts";
import { makeApiHandler } from "../src/handlers/api";
import { makeDispatchHandler } from "../src/handlers/dispatch";
import { makeEvaluateConnectionHandler } from "../src/handlers/evaluate-connection";
import { makeFetchTrainStatusHandler } from "../src/handlers/fetch-train-status";
import { makeSendNotificationHandler } from "../src/handlers/send-notification";
import { ProviderError } from "../src/providers/types";
import type { MemoryAlertRepository } from "../src/repositories/memory";
import { FakeNotifier, apiEvent, ebEvent, formInput, testDeps } from "./helpers";

/**
 * End-to-end through every handler with in-memory doubles and the MOCK
 * train provider. A tiny router plays EventBridge: it delivers each
 * published event to the handler the CDK rule would target.
 */
function harness(opts: { notifier?: FakeNotifier } = {}) {
  const t = testDeps({ notifier: opts.notifier ?? null });
  const api = makeApiHandler(t.deps);
  const dispatch = makeDispatchHandler(t.deps);
  const fetch = makeFetchTrainStatusHandler(t.deps);
  const evaluate = makeEvaluateConnectionHandler(t.deps);
  const send = makeSendNotificationHandler(t.deps);
  let cursor = 0;
  async function drain() {
    while (cursor < t.events.published.length) {
      const e = t.events.published[cursor++] as DomainEvent;
      switch (e.eventType) {
        case "TrainStatusCheckRequested": await fetch(ebEvent(e)); break;
        case "JourneyCreated": case "JourneyUpdated": case "TrainStatusUpdated": case "TrainStatusUnavailable": await evaluate(ebEvent(e)); break;
        case "NotificationRequested": await send(ebEvent(e)); break;
      }
    }
  }
  const types = () => t.events.published.map((e) => e.eventType);
  return { ...t, api, dispatch, fetch, evaluate, send, drain, types, alerts: t.deps.alerts as MemoryAlertRepository };
}

async function createJourney(h: ReturnType<typeof harness>) {
  const res = await h.api(apiEvent("POST /journeys", { body: formInput() }));
  expect(res.statusCode).toBe(201);
  return JSON.parse(res.body!).data.id as string;
}

describe("live pipeline (mock provider, in-memory tables)", () => {
  it("creates, evaluates and confirms monitoring has started", async () => {
    const h = harness();
    const id = await createJourney(h);
    await h.drain();
    expect(h.types()).toEqual(["JourneyCreated", "RiskRecalculated", "ConnectionRiskChanged", "NotificationRequested"]);
    const alerts = await h.alerts.listByJourney(id);
    expect(alerts.map((a) => a.alertType)).toEqual(["MONITORING_STARTED"]);
    expect(alerts[0]!.deliveryStatus).toBe("DISABLED"); // notifications are off by default
  });

  it("polls, escalates on a real delay and requests one notification", async () => {
    const notifier = new FakeNotifier();
    const h = harness({ notifier });
    const id = await createJourney(h);
    await h.drain();
    h.provider.setDelay("12417", 30);
    h.clock.advance(1); // 08:31 IST
    expect((await h.dispatch()).checks).toBe(2); // first train, plus the connecting train's delay
    await h.drain();
    const alerts = await h.alerts.listByJourney(id);
    const escalation = alerts.find((a) => a.alertType === "RISK_ESCALATED" || a.alertType === "CONNECTION_INFEASIBLE");
    expect(escalation?.alertStatus).toBe("SENT");
    expect(escalation?.deliveryStatus).toBe("SENT");
    expect(escalation?.providerMessageId).toMatch(/^fake-msg-/);
    expect(h.types()).toContain("NotificationSent");
    expect(notifier.sent).toHaveLength(2); // monitoring started + escalation
  });

  it("never sends the same alert twice when EventBridge redelivers", async () => {
    const notifier = new FakeNotifier();
    const h = harness({ notifier });
    await createJourney(h);
    await h.drain();
    const request = h.events.published.find((e) => e.eventType === "NotificationRequested")!;
    expect(await h.send(ebEvent(request))).toBe("duplicate");
    expect(notifier.sent).toHaveLength(1);
  });

  it("marks a failed SNS publish as FAILED and throws so Lambda retries", async () => {
    const notifier = new FakeNotifier();
    notifier.fail = true;
    const h = harness({ notifier });
    const id = await createJourney(h);
    await expect(h.drain()).rejects.toThrow(/SNS unavailable/);
    expect((await h.alerts.listByJourney(id))[0]!.deliveryStatus).toBe("FAILED");
    expect(h.types()).not.toContain("NotificationSent");
  });

  it("stores the same provider update once", async () => {
    const h = harness();
    await createJourney(h);
    await h.drain();
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    const check = h.events.published.find((e) => e.eventType === "TrainStatusCheckRequested")!;
    const again = await h.fetch(ebEvent(check));
    expect(again).toEqual({ stored: 0, ignored: 2 }); // the arrival and its run status, both already stored (the mock reports no position)
  });

  it("turns a provider outage into TrainStatusUnavailable and backs off", async () => {
    const h = harness();
    const id = await createJourney(h);
    await h.drain();
    h.provider.failNext("12417", new ProviderError("RATE_LIMITED", "429", 1800));
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    expect(h.types()).toContain("TrainStatusUnavailable");
    const rec = await h.deps.journeys.get(id);
    expect(rec!.nextCheckAt).toBe("2026-12-20T03:31:00.000Z"); // 30 min later, as RailRadar asked
  });

  it("doesn't dispatch a journey again while its check is in flight", async () => {
    const h = harness();
    await createJourney(h);
    await h.drain();
    h.clock.advance(1);
    expect((await h.dispatch()).checks).toBe(2);
    expect((await h.dispatch()).due).toBe(0);
  });

  it("completes the journey after the connecting train has left", async () => {
    const h = harness();
    const id = await createJourney(h);
    await h.drain();
    h.clock.advance(240); // 12:30 IST, 40 min after the 11:50 departure
    await h.dispatch();
    expect((await h.deps.journeys.get(id))!.journey.status).toBe("COMPLETED");
    expect(h.types()).toContain("JourneyCompleted");
  });

  it("re-evaluates after a platform change is reported", async () => {
    const h = harness();
    const id = await createJourney(h);
    await h.drain();
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    h.provider.setPlatform("12417", "PRYJ", "6");
    h.clock.advance(15);
    await h.dispatch();
    await h.drain();
    expect((await h.alerts.listByJourney(id)).some((a) => a.alertType === "PLATFORM_CHANGED")).toBe(true);
    expect(h.types()).toContain("PlatformChanged");
  });
});
