/**
 * Regression tests for defects found in the December 2026 readiness audit:
 * concurrency, redelivery, notification failure and recovery, bad provider
 * timestamps, live layouts and configurable thresholds. In-memory doubles
 * and the MOCK provider only; nothing here touches AWS.
 */
import { describe, expect, it } from "vitest";
import type { DomainEvent } from "@fog-mode/event-contracts";
import { DEFAULT_ENGINE_CONFIG } from "@fog-mode/shared";
import { engineConfigWithOverrides } from "../src/domain/live-config";
import { makeApiHandler } from "../src/handlers/api";
import { makeDispatchHandler } from "../src/handlers/dispatch";
import { makeEvaluateConnectionHandler } from "../src/handlers/evaluate-connection";
import { makeFetchTrainStatusHandler } from "../src/handlers/fetch-train-status";
import { makeSendNotificationHandler } from "../src/handlers/send-notification";
import { snapshotToObservations } from "../src/providers/normalise";
import { DynamoLayoutRepository } from "../src/repositories/dynamo";
import type { MemoryAlertRepository, MemoryEvaluationStore } from "../src/repositories/memory";
import { evaluateJourney } from "../src/services/connection";
import { FakeNotifier, apiEvent, ebEvent, formInput, testDeps } from "./helpers";

function harness(notifier: FakeNotifier | null = null) {
  const t = testDeps({ notifier });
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
  const skip = () => { cursor = t.events.published.length; };
  return { ...t, api, dispatch, fetch, evaluate, send, drain, skip, alerts: t.deps.alerts as MemoryAlertRepository };
}

async function createJourney(h: ReturnType<typeof harness>) {
  const res = await h.api(apiEvent("POST /journeys", { body: formInput() }));
  expect(res.statusCode).toBe(201);
  return JSON.parse(res.body!).data.id as string;
}

describe("notification failure is observable and recoverable (invariant 7)", () => {
  it("retries a FAILED delivery on redelivery and sends exactly once", async () => {
    const notifier = new FakeNotifier();
    notifier.fail = true;
    const h = harness(notifier);
    const id = await createJourney(h);
    await expect(h.drain()).rejects.toThrow(/SNS unavailable/);
    const [failed] = await h.alerts.listByJourney(id);
    expect(failed!.deliveryStatus).toBe("FAILED");
    expect(failed!.deliveryError).toMatch(/SNS unavailable/);
    expect(failed!.deliveryAttempts).toBe(1);

    // Lambda's async retry delivers the same event again; SNS is back.
    notifier.fail = false;
    const request = h.events.published.find((e) => e.eventType === "NotificationRequested")!;
    expect(await h.send(ebEvent(request))).toBe("sent");
    expect(await h.send(ebEvent(request))).toBe("duplicate");
    const [sent] = await h.alerts.listByJourney(id);
    expect(sent!.deliveryStatus).toBe("SENT");
    expect(sent!.deliveryAttempts).toBe(2);
    expect(notifier.sent).toHaveLength(1);
  });

  it("stops retrying after three attempts and leaves the alert FAILED", async () => {
    const notifier = new FakeNotifier();
    notifier.fail = true;
    const h = harness(notifier);
    const id = await createJourney(h);
    await expect(h.drain()).rejects.toThrow();
    const request = h.events.published.find((e) => e.eventType === "NotificationRequested")!;
    await expect(h.send(ebEvent(request))).rejects.toThrow();
    await expect(h.send(ebEvent(request))).rejects.toThrow();
    expect(await h.send(ebEvent(request))).toBe("gave-up");
    const [a] = await h.alerts.listByJourney(id);
    expect(a!.deliveryStatus).toBe("FAILED");
    expect(a!.deliveryAttempts).toBe(3);
  });

  it("requests a PENDING alert again if an earlier run stopped before publishing", async () => {
    const notifier = new FakeNotifier();
    const h = harness(notifier);
    const id = await createJourney(h);
    // Evaluate, but lose the published events (simulates a crash after the commit).
    await h.evaluate(ebEvent(h.events.published[0]!));
    h.skip();
    const [pending] = await h.alerts.listByJourney(id);
    expect(pending!.deliveryStatus).toBe("PENDING");
    h.clock.advance(3);
    await evaluateJourney(h.deps, id, { trigger: "monitoring-tick" });
    await h.drain();
    expect(notifier.sent.map((s) => s.alertId)).toEqual([pending!.alertId]);
  });
});

describe("evaluation writes are atomic", () => {
  it("a failed commit leaves neither alerts nor memory behind", async () => {
    const h = harness();
    const id = await createJourney(h);
    (h.deps.evaluations as MemoryEvaluationStore).failNextCommit = true;
    await expect(h.evaluate(ebEvent(h.events.published[0]!))).rejects.toThrow(/Simulated/);
    expect(await h.alerts.listByJourney(id)).toEqual([]);
    expect((await h.deps.journeys.get(id))!.alertMemory?.notifiedState ?? null).toBeNull();
  });

  it("two evaluations racing on one journey produce one MONITORING_STARTED", async () => {
    const notifier = new FakeNotifier();
    const h = harness(notifier);
    const id = await createJourney(h);
    await Promise.all([
      evaluateJourney(h.deps, id, { trigger: "observation" }),
      evaluateJourney(h.deps, id, { trigger: "observation" }),
    ]);
    await h.drain();
    const started = (await h.alerts.listByJourney(id)).filter((a) => a.alertType === "MONITORING_STARTED");
    expect(started).toHaveLength(1);
    expect(notifier.sent).toHaveLength(1);
  });

  it("a redelivered evaluation event sends nothing new", async () => {
    const notifier = new FakeNotifier();
    const h = harness(notifier);
    await createJourney(h);
    await h.drain();
    await h.evaluate(ebEvent(h.events.published[0]!));
    await h.drain();
    expect(notifier.sent).toHaveLength(1);
  });
});

describe("provider data validation", () => {
  it("rejects a provider update dated in the future without crashing the run", async () => {
    const h = harness();
    await createJourney(h);
    await h.drain();
    h.clock.advance(1);
    h.provider.patchNext("12417", { providerUpdatedAt: "2026-12-20T09:00:00.000Z" });
    await h.dispatch();
    await expect(h.drain()).resolves.toBeUndefined();
    expect(h.lines.some((l) => l.includes("Observation rejected"))).toBe(true);
  });

  it("rejects an unparseable provider timestamp without crashing the run", async () => {
    const h = harness();
    await createJourney(h);
    await h.drain();
    h.clock.advance(1);
    h.provider.patchNext("12417", { providerUpdatedAt: "yesterday-ish" });
    await h.dispatch();
    await expect(h.drain()).resolves.toBeUndefined();
  });

  it("carries the provider's actual arrival into the observation", () => {
    const [o] = snapshotToObservations({
      provider: "RAILRADAR", trainNumber: "12417", startDate: "2026-12-19", providerUpdatedAt: "2026-12-20T05:40:00.000Z",
      fetchedAt: "2026-12-20T05:41:00.000Z", isLive: true, delayMinutes: 10,
      stops: [{ stationCode: "PRYJ", scheduledArrival: "2026-12-20T05:30:00.000Z", actualArrival: "2026-12-20T05:38:00.000Z" }],
    }, [{ stationCode: "PRYJ", role: "FIRST_TRAIN_ARRIVAL" }]);
    expect(o!.arrivedAt).toBe("2026-12-20T05:38:00.000Z");
    expect(o!.delayMinutes).toBe(8);
  });
});

describe("live configuration", () => {
  const fakeDoc = (item?: unknown) => ({ send: async () => ({ Item: item }) }) as never;

  it("does not use illustrative layouts in live mode unless explicitly allowed", async () => {
    expect(await new DynamoLayoutRepository(fakeDoc(), "t").get("PRYJ")).toBeUndefined();
    expect((await new DynamoLayoutRepository(fakeDoc(), "t", true).get("PRYJ"))?.isDemoLayout).toBe(true);
  });

  it("applies valid threshold overrides and refuses invalid ones", () => {
    const c = engineConfigWithOverrides(DEFAULT_ENGINE_CONFIG, '{"risk":{"clearMinBuffer":20},"alerts":{"cooldownMinutes":10}}');
    expect(c.risk.clearMinBuffer).toBe(20);
    expect(c.alerts.cooldownMinutes).toBe(10);
    expect(DEFAULT_ENGINE_CONFIG.risk.clearMinBuffer).toBe(15);
    expect(() => engineConfigWithOverrides(DEFAULT_ENGINE_CONFIG, '{"risk":{"clearMinBuffer":3}}')).toThrow(/clear > watch/);
    expect(() => engineConfigWithOverrides(DEFAULT_ENGINE_CONFIG, '{"risk":{"typo":3}}')).toThrow(/unknown setting/);
    expect(() => engineConfigWithOverrides(DEFAULT_ENGINE_CONFIG, "{bad")).toThrow(/not valid JSON/);
    expect(engineConfigWithOverrides(DEFAULT_ENGINE_CONFIG, undefined)).toBe(DEFAULT_ENGINE_CONFIG);
  });
});
