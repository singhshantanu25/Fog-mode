import { describe, expect, it } from "vitest";
import type { DomainEvent } from "@fog-mode/event-contracts";
import { DEFAULT_POLLING_POLICY, dataFreshness, pollDecision } from "@fog-mode/shared";
import { makeApiHandler } from "../src/handlers/api";
import { makeDispatchHandler } from "../src/handlers/dispatch";
import { makeEvaluateConnectionHandler } from "../src/handlers/evaluate-connection";
import { makeFetchTrainStatusHandler } from "../src/handlers/fetch-train-status";
import { planJourney } from "../src/domain/run-plan";
import { ProviderError } from "../src/providers/types";
import { MemoryQuotaStore } from "../src/repositories/monitoring";
import { MemoryProviderCache } from "../src/repositories/memory";
import { DEFAULT_QUOTA_CONFIG, QuotaManager } from "../src/services/quota";
import { journeyMonitoring } from "../src/services/runs";
import { USER_A, USER_B, apiEvent, ebEvent, formInput, testDeps } from "./helpers";

/**
 * Central train-run monitoring, quota manager and adaptive polling.
 * MOCK provider and in-memory tables; a tiny router plays EventBridge.
 */
function harness() {
  const t = testDeps();
  const api = makeApiHandler(t.deps);
  const dispatch = makeDispatchHandler(t.deps);
  const fetch = makeFetchTrainStatusHandler(t.deps);
  const evaluate = makeEvaluateConnectionHandler(t.deps);
  let cursor = 0;
  async function drain() {
    while (cursor < t.events.published.length) {
      const e = t.events.published[cursor++] as DomainEvent;
      if (e.eventType === "TrainStatusCheckRequested") await fetch(ebEvent(e));
      else if (["JourneyCreated", "JourneyUpdated", "TrainStatusUpdated", "TrainStatusUnavailable"].includes(e.eventType)) await evaluate(ebEvent(e));
    }
  }
  const published = <T>(type: string) => t.events.published.filter((e) => e.eventType === type).map((e) => e.payload as T);
  return { ...t, api, dispatch, fetch, evaluate, drain, published };
}

async function create(h: ReturnType<typeof harness>, over: Record<string, unknown> = {}, user = USER_A) {
  const res = await h.api(apiEvent("POST /journeys", { body: formInput(over), user }));
  expect(res.statusCode).toBe(201);
  return JSON.parse(res.body!).data.id as string;
}

type Check = { trainNumber: string; watches: Array<{ journeyId: string; role: string }>; priority?: string; authoritative?: boolean };
type Updated = { trainNumber: string; journeyIds: string[] };

describe("1-2. one observation per train run, shared by every journey on it", () => {
  it("two users watching the same two trains cost one call per train, not one per journey", async () => {
    const h = harness();
    const a = await create(h, {}, USER_A);
    const b = await create(h, {}, USER_B);
    await h.drain();
    h.clock.advance(1);
    const r = await h.dispatch();
    expect(r.checks).toBe(2); // 12417 and 15159, once each
    await h.drain();
    expect(h.provider.calls.map((c) => c.trainNumber).sort()).toEqual(["12417", "15159"]);
    const checks = h.published<Check>("TrainStatusCheckRequested");
    expect(checks.find((c) => c.trainNumber === "12417")!.watches.map((w) => w.journeyId).sort()).toEqual([a, b].sort());
    // Both journeys were re-evaluated from the one fetch.
    for (const u of h.published<Updated>("TrainStatusUpdated")) expect(u.journeyIds.sort()).toEqual([a, b].sort());
    for (const id of [a, b]) expect((await h.deps.journeys.get(id))!.lastAssessment?.arrival.basis).toBe("observed");
  });

  it("two journeys sharing only the first train share that train's call", async () => {
    const h = harness();
    await create(h);
    await create(h, { secondTrainNumber: "12559", secondTrainName: "Shiv Ganga Express", secondTrainDeparture: "2026-12-20T12:10" });
    await h.drain();
    h.clock.advance(1);
    expect((await h.dispatch()).checks).toBe(3); // 12417 once, 15159, 12559
    await h.drain();
    expect(h.provider.calls.filter((c) => c.trainNumber === "12417")).toHaveLength(1);
  });
});

describe("3. both trains are monitored independently", () => {
  const base = { minutesToSecondDeparture: 100, riskState: "WATCH" as const, bufferMinutes: 10 };
  it("each train gets its own interval from its own event time", () => {
    const first = pollDecision({ ...base, role: "FIRST", minutesToEvent: 25 });
    const second = pollDecision({ ...base, role: "SECOND", minutesToEvent: 100 });
    expect(first).toMatchObject({ poll: true, tier: "imminent", priority: "CRITICAL", everyMinutes: 2 });
    expect(second).toMatchObject({ poll: true, tier: "near", everyMinutes: 10 });
  });
  it("the first train stops being polled once it is confirmed at the change station; the connecting train carries on", () => {
    expect(pollDecision({ ...base, role: "FIRST", minutesToEvent: -5, arrived: true }).poll).toBe(false);
    expect(pollDecision({ ...base, role: "SECOND", minutesToEvent: 20 }).poll).toBe(true);
  });
  it("adapts to risk, comfort, an unchanged feed and quota pressure", () => {
    const p = DEFAULT_POLLING_POLICY;
    expect(pollDecision({ role: "FIRST", minutesToEvent: 90, minutesToSecondDeparture: 100, riskState: "AT_RISK", bufferMinutes: 2 }).everyMinutes).toBe(p.highRisk.everyMinutes);
    expect(pollDecision({ role: "FIRST", minutesToEvent: 90, minutesToSecondDeparture: 100, riskState: "CLEAR", bufferMinutes: 120 }).everyMinutes).toBe(p.firstTrain.mid);
    expect(pollDecision({ role: "FIRST", minutesToEvent: 200, minutesToSecondDeparture: 220, riskState: "WATCH", unchangedRepeats: 3 }).everyMinutes).toBe(30);
    expect(pollDecision({ role: "FIRST", minutesToEvent: 200, minutesToSecondDeparture: 220, riskState: "WATCH", quotaFactor: 3 }).everyMinutes).toBe(45);
    // Imminent polls are never stretched by quota pressure.
    expect(pollDecision({ role: "FIRST", minutesToEvent: 10, minutesToSecondDeparture: 30, riskState: "WATCH", quotaFactor: 3 }).everyMinutes).toBe(2);
  });
});

describe("4-5. duplicate polling prevention", () => {
  it("a journey added a minute after another on the same trains uses the shared observation, with no new call", async () => {
    const h = harness();
    await create(h);
    await h.drain();
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    const calls = h.provider.calls.length;
    const run = await h.deps.runs.get("12417", "2026-12-20");
    const b = await create(h, {}, USER_B);
    await h.drain();
    // Assessed at once from the stored observation of the shared run, and scheduled with that run.
    const rb = await h.deps.journeys.get(b);
    expect(rb!.lastAssessment!.arrival.basis).toBe("observed");
    expect(Date.parse(rb!.nextCheckAt!)).toBeGreaterThan(Date.parse(run!.lastAttemptAt!) + 60_000);
    h.clock.advance(1);
    expect(await h.dispatch()).toMatchObject({ due: 0, checks: 0 });
    expect(h.provider.calls.length).toBe(calls);
  });

  it("a due journey whose run was fetched recently enough reuses it", async () => {
    const h = harness();
    const a = await create(h);
    await h.drain();
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    const calls = h.provider.calls.length;
    // Force the journey due again straight away (as if another of its trains were due).
    const rec = (await h.deps.journeys.get(a))!;
    await h.deps.journeys.save({ ...rec, nextCheckAt: h.clock.now });
    h.clock.advance(1);
    const r = await h.dispatch();
    expect(r).toMatchObject({ checks: 0, reused: 2 });
    await h.drain();
    expect(h.provider.calls.length).toBe(calls);
  });

  it("concurrent fetch invocations for one run make one RailRadar call", async () => {
    const h = harness();
    await create(h);
    await h.drain();
    h.clock.advance(1);
    await h.dispatch();
    const check = h.events.published.find((e) => e.eventType === "TrainStatusCheckRequested")!;
    h.provider.latencyMs = 20;
    const results = await Promise.all([h.fetch(ebEvent(check)), h.fetch(ebEvent(check)), h.fetch(ebEvent(check))]);
    expect(results.filter((r) => "skipped" in r && r.skipped === "lease")).toHaveLength(2);
    expect(h.provider.calls.filter((c) => c.trainNumber === (check.payload as Check).trainNumber)).toHaveLength(1);
  });
});

describe("6-8. quota manager", () => {
  const quota = (state = new MemoryQuotaStore()) => new QuotaManager(state, new MemoryProviderCache(), DEFAULT_QUOTA_CONFIG);

  it("6. with the monthly quota nearly used, only imminent connections may call", async () => {
    const q = quota();
    await q.afterResponses([{ status: 200, at: "2026-12-20T02:00:00.000Z", rateLimit: { limitMonth: 500, remainingMonth: 20, limitMin: 30, remainingMin: 29 } }]);
    const now = "2026-12-20T03:00:00.000Z";
    expect((await q.permit("LOW", now)).allowed).toBe(false);
    expect((await q.permit("NORMAL", now)).allowed).toBe(false);
    expect((await q.permit("HIGH", now)).allowed).toBe(false);
    expect((await q.permit("MANUAL", now)).allowed).toBe(false);
    expect(await q.permit("CRITICAL", now)).toMatchObject({ allowed: true, remaining: 20, basis: "headers" });
  });

  it("6. the dispatcher holds a journey hours away and tells it why", async () => {
    const h = harness();
    const id = await create(h);
    await h.drain();
    await h.deps.quota.afterResponses([{ status: 200, at: "2026-12-20T02:59:00.000Z", rateLimit: { limitMonth: 500, remainingMonth: 60 } }]);
    h.clock.advance(1);
    const r = await h.dispatch();
    expect(r).toMatchObject({ checks: 0, held: 2 });
    expect(h.provider.calls).toHaveLength(0);
    await h.drain();
    expect(h.published<{ reason: string }>("TrainStatusUnavailable").map((p) => p.reason)).toEqual(["MONTHLY_QUOTA", "MONTHLY_QUOTA"]);
    const m = await journeyMonitoring(h.deps, (await h.deps.journeys.get(id))!.journey, undefined, h.clock.now);
    expect(m.trains.map((t) => t.monitoringStatus)).toEqual(["PAUSED_MONTHLY_QUOTA", "PAUSED_MONTHLY_QUOTA"]);
    expect(m.trains[0]!.note).toMatch(/kept for connections|saved for connections/);
  });

  it("7. the shared per-minute budget stops calls before RailRadar's limit", async () => {
    const h = harness();
    await create(h);
    await h.drain();
    const now = "2026-12-20T03:01:00.000Z";
    for (let i = 0; i < DEFAULT_QUOTA_CONFIG.minuteLimit - DEFAULT_QUOTA_CONFIG.minuteSafety; i++) expect(await h.deps.quota.takeSlot(now)).toBe(true);
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    expect(h.provider.calls).toHaveLength(0);
    expect(h.published<{ reason: string; retryAfterSeconds?: number }>("TrainStatusUnavailable")[0]).toMatchObject({ reason: "MINUTE_LIMIT" });
    expect((await h.deps.runs.get("12417", "2026-12-20"))!.monitoringStatus).toBe("PAUSED_MINUTE_LIMIT");
  });

  it("8. a 429 for the minute pauses one minute; a 429 with no monthly calls left pauses until reset; neither is retried", async () => {
    const q = quota();
    const minute = await q.afterResponses([{ status: 429, at: "2026-12-20T03:00:20.000Z", rateLimit: { limitMonth: 500, remainingMonth: 300, limitMin: 30, remainingMin: 0 } }]);
    expect(minute).toMatchObject({ minute: true, monthly: false, retryAt: "2026-12-20T03:01:05.000Z" });
    expect((await q.permit("CRITICAL", "2026-12-20T03:00:40.000Z")).reason).toBe("MINUTE_LIMIT");
    expect((await q.permit("CRITICAL", "2026-12-20T03:01:10.000Z")).allowed).toBe(true);

    const monthly = await q.afterResponses([{ status: 429, at: "2026-12-20T03:02:00.000Z", rateLimit: { limitMonth: 500, remainingMonth: 0, limitMin: 30, remainingMin: 28 } }]);
    expect(monthly.monthly).toBe(true);
    expect(await q.permit("CRITICAL", "2026-12-20T05:00:00.000Z")).toMatchObject({ allowed: false, reason: "MONTHLY_QUOTA" });
    // One probe a day, so monitoring resumes by itself when the billing period turns over.
    expect((await q.permit("CRITICAL", "2026-12-21T03:03:00.000Z")).allowed).toBe(true);
    // A bigger plan configured by the owner lifts the pause at once.
    const upgraded = new QuotaManager((q as unknown as { store: MemoryQuotaStore }).store, new MemoryProviderCache(), { ...DEFAULT_QUOTA_CONFIG, monthlyLimit: 30_000 });
    expect((await upgraded.permit("LOW", "2026-12-20T05:00:00.000Z")).reason).not.toBe("MONTHLY_QUOTA");
  });

  it("8. a 429 inside the pipeline makes exactly one call and marks the run paused for the minute", async () => {
    const h = harness();
    await create(h);
    await h.drain();
    h.provider.failNext("12417", new ProviderError("RATE_LIMITED", "RailRadar 429 TOO_MANY_REQUESTS"), {
      status: 429, rateLimit: { limitMonth: 500, remainingMonth: 412, limitMin: 30, remainingMin: 0 },
    });
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    expect(h.provider.calls.filter((c) => c.trainNumber === "12417")).toHaveLength(1);
    expect((await h.deps.runs.get("12417", "2026-12-20"))!.monitoringStatus).toBe("PAUSED_MINUTE_LIMIT");
    expect((await h.deps.quota.snapshot(h.clock.now)).remaining).toBe(412);
  });
});

describe("9-10, 14. failures and staleness stay honest", () => {
  it("9. a provider timeout keeps the last good observation and retries later", async () => {
    const h = harness();
    await create(h);
    await h.drain();
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    const good = await h.deps.runs.get("12417", "2026-12-20");
    h.provider.failNext("12417", new ProviderError("TIMEOUT", "RailRadar request failed: timeout"));
    h.clock.advance(20);
    await h.dispatch();
    await h.drain();
    const after = await h.deps.runs.get("12417", "2026-12-20");
    expect(after).toMatchObject({ monitoringStatus: "RETRYING", consecutiveFailures: 1, providerUpdatedAt: good!.providerUpdatedAt, latest: good!.latest });
    expect(after!.lastError).toMatch(/TIMEOUT/);
  });

  it("10/14. old data stays stale however recently we asked", async () => {
    const h = harness();
    const id = await create(h);
    await h.drain();
    h.provider.setProviderUpdatedAt("12417", "2026-12-20T02:15:00.000Z"); // 45 min before the fetch
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    let m = await journeyMonitoring(h.deps, (await h.deps.journeys.get(id))!.journey, undefined, h.clock.now);
    expect(m.trains[0]).toMatchObject({ freshness: "STALE", ageMinutes: 46, providerUpdatedAt: "2026-12-20T02:15:00.000Z", lastFetchedAt: h.clock.now });
    // Asking again 20 minutes later gets the same update: it is older now, not fresher.
    h.clock.advance(20);
    await h.dispatch();
    await h.drain();
    m = await journeyMonitoring(h.deps, (await h.deps.journeys.get(id))!.journey, undefined, h.clock.now);
    expect(m.trains[0]).toMatchObject({ freshness: "STALE", ageMinutes: 66 });
    const rec = await h.deps.journeys.get(id);
    expect(rec!.lastAssessment!.state).not.toBe("CLEAR"); // never CLEAR just because nothing new came in
    expect(rec!.lastAssessment!.uncertain).toBe(true);
    expect(dataFreshness(undefined, h.clock.now)).toEqual({ category: "UNAVAILABLE", ageMinutes: null });
  });
});

describe("11-13. fan-out, the connecting train, and the end of monitoring", () => {
  it("11. an update reaches a journey on the run that wasn't due itself, at its own change station", async () => {
    const h = harness();
    const a = await create(h);
    await h.drain();
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    // B changes at a different station on the same first train; it registers when first dispatched.
    h.provider.addStop("12417", "MGS", "2026-12-20T07:00:00.000Z");
    const b = await create(h, { transferStationCode: "MGS", firstTrainArrival: "2026-12-20T12:30", secondTrainNumber: "12560", secondTrainName: "Shiv Ganga Express", secondTrainDeparture: "2026-12-20T13:20" }, USER_B);
    await h.drain();
    h.clock.advance(1);
    await h.dispatch(); // B registers on 12417
    await h.drain();
    h.provider.setDelay("12417", 25);
    h.clock.advance(20);
    await h.dispatch();
    await h.drain();
    const upd = h.published<Updated>("TrainStatusUpdated").filter((u) => u.trainNumber === "12417").at(-1)!;
    expect(upd.journeyIds.sort()).toEqual([a, b].sort());
    const ra = await h.deps.journeys.get(a);
    const rb = await h.deps.journeys.get(b);
    expect(ra!.lastAssessment!.arrival.delayMinutes).toBe(25);
    expect(rb!.lastAssessment!.arrival.delayMinutes).toBe(25);
    expect(rb!.journey.transferStation.code).toBe("MGS");
  });

  it("12. a change in the connecting train alone recalculates the risk", async () => {
    const h = harness();
    const id = await create(h);
    await h.drain();
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    const before = (await h.deps.journeys.get(id))!.lastAssessment!;
    h.provider.setDelay("15159", 25);
    h.clock.advance(40);
    await h.dispatch();
    await h.drain();
    const after = (await h.deps.journeys.get(id))!.lastAssessment!;
    expect(after.departure?.basis).toBe("live-delay");
    expect(after.departure?.reportedDelayMinutes).toBe(25);
    expect(after.bufferMinutes).toBeGreaterThan(before.bufferMinutes);
  });

  it("12. a missing connecting-train update is never treated as 'on time'", () => {
    const plans = planJourney({
      journey: {
        id: "j", status: "MONITORING", createdAt: "", updatedAt: "",
        firstTrain: { number: "12417", name: "", boardingStation: { code: "NDLS", name: "" }, scheduledArrival: "2026-12-20T05:30:00.000Z" },
        transferStation: { code: "PRYJ", name: "Prayagraj Jn" },
        secondTrain: { number: "15159", name: "", destination: { code: "BSB", name: "" }, scheduledDeparture: "2026-12-20T06:20:00.000Z" },
        preferences: { stepFree: false, walkingPace: "normal", safetyBufferMinutes: 5 }, contact: {},
      } as never,
      runs: {}, now: "2026-12-20T03:00:00.000Z", policy: DEFAULT_POLLING_POLICY,
    });
    expect(plans.map((p) => p.decision.poll)).toEqual([true, true]); // both are fetched, neither is assumed
  });

  it("13. a finished journey leaves its train runs and stops costing calls", async () => {
    const h = harness();
    const id = await create(h);
    await h.drain();
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    expect(await h.deps.runs.watchers("12417", "2026-12-20")).toHaveLength(1);
    h.clock.now = "2026-12-20T06:55:00.000Z"; // 35 min after the connecting train's departure
    const r = await h.dispatch();
    expect(r.completed).toBe(1);
    expect((await h.deps.journeys.get(id))!.journey.status).toBe("COMPLETED");
    expect(await h.deps.runs.watchers("12417", "2026-12-20")).toHaveLength(0);
    expect(await h.deps.runs.watchers("15159", "2026-12-20")).toHaveLength(0);
    const calls = h.provider.calls.length;
    h.clock.advance(30);
    expect((await h.dispatch()).due).toBe(0);
    expect(h.provider.calls.length).toBe(calls);
  });
});

describe("manual refresh (POST /journeys/{id}/refresh)", () => {
  it("asks once per run, shares the 3-minute gap with everyone, and refuses when the quota is kept back", async () => {
    const h = harness();
    const id = await create(h);
    await h.drain();
    const one = await h.api(apiEvent("POST /journeys/{journeyId}/refresh", { journeyId: id }));
    expect(one.statusCode).toBe(202);
    expect(JSON.parse(one.body!).data.requested.sort()).toEqual(["12417", "15159"]);
    await h.drain();
    expect(h.provider.calls).toHaveLength(2);
    h.clock.advance(1);
    const two = JSON.parse((await h.api(apiEvent("POST /journeys/{journeyId}/refresh", { journeyId: id }))).body!).data;
    expect(two).toMatchObject({ requested: [], recent: ["12417", "15159"] });
    // Another user's journey can't be refreshed by this one.
    expect((await h.api(apiEvent("POST /journeys/{journeyId}/refresh", { journeyId: id, user: USER_B }))).statusCode).toBe(404);
    await h.deps.quota.afterResponses([{ status: 200, at: h.clock.now, rateLimit: { limitMonth: 500, remainingMonth: 40 } }]);
    h.clock.advance(5);
    const held = await h.api(apiEvent("POST /journeys/{journeyId}/refresh", { journeyId: id }));
    expect(held.statusCode).toBe(429);
    expect(JSON.parse(held.body!).error?.message ?? JSON.parse(held.body!).message).toMatch(/left this month/);
  });

  it("the journey page shows each train's data age, RailRadar's time and Fog Mode's last fetch separately", async () => {
    const h = harness();
    const id = await create(h);
    await h.drain();
    h.provider.setProviderUpdatedAt("12417", "2026-12-20T02:40:00.000Z");
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    const page = JSON.parse((await h.api(apiEvent("GET /journeys/{journeyId}", { journeyId: id }))).body!).data;
    expect(page.dataStatus[0]).toMatchObject({
      role: "FIRST", trainNumber: "12417", providerUpdatedAt: "2026-12-20T02:40:00.000Z", lastFetchedAt: "2026-12-20T03:01:00.000Z",
      ageMinutes: 21, freshness: "RECENT", monitoringStatus: "ACTIVE",
    });
    expect(page.dataStatus[0].nextCheckAt).toBeDefined();
  });
});
