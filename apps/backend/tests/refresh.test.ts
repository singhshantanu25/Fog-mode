import { describe, expect, it } from "vitest";
import type { DomainEvent } from "@fog-mode/event-contracts";
import { makeApiHandler } from "../src/handlers/api";
import { makeDispatchHandler } from "../src/handlers/dispatch";
import { makeEvaluateConnectionHandler } from "../src/handlers/evaluate-connection";
import { makeFetchTrainStatusHandler } from "../src/handlers/fetch-train-status";
import { ProviderError } from "../src/providers/types";
import { USER_A, USER_B, apiEvent, ebEvent, formInput, testDeps } from "./helpers";

/**
 * The refresh button, end to end, against the MOCK provider (it never calls
 * a railway service) and in-memory tables. "RailRadar requests" below are
 * the calls the mock provider received, counted exactly.
 */
function harness() {
  const t = testDeps();
  const api = makeApiHandler(t.deps);
  const fetch = makeFetchTrainStatusHandler(t.deps);
  const evaluate = makeEvaluateConnectionHandler(t.deps);
  const dispatch = makeDispatchHandler(t.deps);
  let cursor = 0;
  /** Plays EventBridge: runs whatever was published since the last drain. */
  async function drain() {
    while (cursor < t.events.published.length) {
      const e = t.events.published[cursor++] as DomainEvent;
      if (e.eventType === "TrainStatusCheckRequested") await fetch(ebEvent(e));
      else if (["JourneyCreated", "JourneyUpdated", "TrainStatusUpdated", "TrainStatusUnavailable"].includes(e.eventType)) await evaluate(ebEvent(e));
    }
  }
  const calls = (train?: string) => t.provider.calls.filter((c) => !train || c.trainNumber === train).length;
  const refresh = async (id: string, user = USER_A) => {
    const res = await api(apiEvent("POST /journeys/{journeyId}/refresh", { journeyId: id, user }));
    return { status: res.statusCode, data: JSON.parse(res.body!).data };
  };
  const page = async (id: string, user = USER_A) => JSON.parse((await api(apiEvent("GET /journeys/{journeyId}", { journeyId: id, user }))).body!).data;
  return { ...t, api, fetch, evaluate, dispatch, drain, calls, refresh, page };
}

async function create(h: ReturnType<typeof harness>, over: Record<string, unknown> = {}, user = USER_A) {
  const res = await h.api(apiEvent("POST /journeys", { body: formInput(over), user }));
  expect(res.statusCode).toBe(201);
  const id = JSON.parse(res.body!).data.id as string;
  await h.drain();
  return id;
}

const action = (data: { trains: Array<{ trainNumber: string; action: string }> }, train: string) => data.trains.find((t) => t.trainNumber === train)!.action;

describe("refresh button: RailRadar calls, cooldown, both trains", () => {
  it("1. first refresh with no stored observation calls RailRadar once per train, stores the update and returns the new data", async () => {
    const h = harness();
    const id = await create(h);
    expect(h.calls()).toBe(0);
    const before = await h.page(id);
    expect(before.dataStatus.map((t: { display: string }) => t.display)).toEqual(["TIMETABLE", "TIMETABLE"]);
    const r = await h.refresh(id);
    expect(r.status).toBe(200);
    expect(r.data.railRadarCalls).toBe(2);
    expect(h.calls("12417")).toBe(1);
    expect(h.calls("15159")).toBe(1);
    expect(r.data.trains.map((t: { action: string }) => t.action)).toEqual(["FETCHED", "FETCHED"]);
    expect(r.data.recalculated).toBe(true);
    // The response carries the stored result: provider time, fetch time, display state.
    for (const t of r.data.summary.dataStatus) {
      expect(t.providerUpdatedAt).toBe(h.clock.now);
      expect(t.lastSuccessfulFetchAt).toBe(h.clock.now);
      expect(t.display).toBe("LIVE");
      expect(t.nextRefreshAllowedAt).toBe("2026-12-20T03:30:00.000Z");
    }
    expect(r.data.summary.assessment.arrival.basis).toBe("observed");
  });

  it("2. a refresh less than 30 minutes after the last fetch returns cached data and makes no call", async () => {
    const h = harness();
    const id = await create(h);
    await h.refresh(id);
    h.clock.advance(10);
    const r = await h.refresh(id);
    expect(r.data.railRadarCalls).toBe(0);
    expect(h.calls()).toBe(2);
    expect(r.data.trains.map((t: { action: string }) => t.action)).toEqual(["COOLDOWN", "COOLDOWN"]);
    expect(r.data.trains[0].message).toBe("Last railway update: 10 minutes ago. Next refresh available in 20 minutes.");
    expect(r.data.trains[0].nextRefreshAllowedAt).toBe("2026-12-20T03:30:00.000Z");
  });

  it("3. a refresh 30 minutes after the last fetch calls RailRadar again", async () => {
    const h = harness();
    const id = await create(h);
    await h.refresh(id);
    h.clock.advance(30);
    const r = await h.refresh(id);
    expect(r.data.railRadarCalls).toBe(2);
    expect(h.calls()).toBe(4);
  });

  it("4. the two trains keep separate timestamps and cooldowns", async () => {
    const h = harness();
    const id = await create(h);
    // Only the first train's run is fetched now (an automatic check, say), then 20 minutes pass.
    h.provider.failNext("15159", new ProviderError("TIMEOUT", "simulated timeout"));
    await h.refresh(id);
    h.clock.advance(20);
    const r = await h.refresh(id);
    expect(action(r.data, "12417")).toBe("COOLDOWN"); // fetched 20 min ago
    expect(action(r.data, "15159")).toBe("FETCHED"); // its 5-min error backoff has passed
    const [first, second] = r.data.summary.dataStatus;
    expect(first.providerUpdatedAt).toBe("2026-12-20T03:00:00.000Z");
    expect(second.providerUpdatedAt).toBe("2026-12-20T03:20:00.000Z");
    expect(first.nextRefreshAllowedAt).toBe("2026-12-20T03:30:00.000Z");
    expect(second.nextRefreshAllowedAt).toBe("2026-12-20T03:50:00.000Z");
    expect(h.calls("12417")).toBe(1);
    expect(h.calls("15159")).toBe(2);
  });

  it("5. rapid clicks make one call per train", async () => {
    const h = harness();
    const id = await create(h);
    for (let i = 0; i < 10; i++) await h.refresh(id);
    expect(h.calls()).toBe(2);
  });

  it("6. two users on the same trains share one call per train run", async () => {
    const h = harness();
    const a = await create(h, {}, USER_A);
    const b = await create(h, {}, USER_B);
    const ra = await h.refresh(a, USER_A);
    const rb = await h.refresh(b, USER_B);
    expect(ra.data.railRadarCalls).toBe(2);
    expect(rb.data.railRadarCalls).toBe(0);
    expect(rb.data.trains.map((t: { action: string }) => t.action)).toEqual(["COOLDOWN", "COOLDOWN"]);
    expect(h.calls()).toBe(2);
    // B's journey was recalculated from the shared observation too (via TrainStatusUpdated).
    await h.drain();
    expect((await h.deps.journeys.get(b))!.lastAssessment!.arrival.basis).toBe("observed");
    // And B can't refresh A's journey.
    expect((await h.refresh(a, USER_B)).status).toBe(404);
  });

  it("7. concurrent Lambda invocations (and a scheduled fetch at the same moment) make one call per run", async () => {
    const h = harness();
    const a = await create(h, {}, USER_A);
    const b = await create(h, {}, USER_B);
    h.provider.latencyMs = 20;
    const results = await Promise.all([h.refresh(a, USER_A), h.refresh(b, USER_B), h.refresh(a, USER_A), h.refresh(b, USER_B)]);
    expect(h.calls("12417")).toBe(1);
    expect(h.calls("15159")).toBe(1);
    const actions = results.flatMap((r) => r.data.trains.map((t: { action: string }) => t.action));
    expect(actions.filter((x: string) => x === "FETCHED")).toHaveLength(2);
    expect(actions.every((x: string) => ["FETCHED", "IN_PROGRESS", "COOLDOWN"].includes(x))).toBe(true);
    // The dispatcher's lease respects the refresh just made: no extra call.
    h.clock.advance(1);
    await h.dispatch();
    await h.drain();
    expect(h.calls()).toBe(2);
  });

  it("8. a RailRadar timeout keeps the saved data, reports the error and backs off 5 minutes", async () => {
    const h = harness();
    const id = await create(h);
    await h.refresh(id);
    h.clock.advance(30);
    h.provider.failNext("12417", new ProviderError("TIMEOUT", "simulated timeout"));
    const r = await h.refresh(id);
    const t = r.data.trains.find((x: { trainNumber: string }) => x.trainNumber === "12417");
    expect(t).toMatchObject({ action: "ERROR", errorCode: "TIMEOUT", railRadarCalls: 1, providerUpdatedAt: "2026-12-20T03:00:00.000Z" });
    expect(t.message).toMatch(/didn't answer in time\. Showing the last saved data\. You can try again in 5 minutes\./);
    expect(r.data.summary.dataStatus[0].providerUpdatedAt).toBe("2026-12-20T03:00:00.000Z"); // not erased
    h.clock.advance(1);
    expect(action((await h.refresh(id)).data, "12417")).toBe("COOLDOWN");
    h.clock.advance(4);
    expect(action((await h.refresh(id)).data, "12417")).toBe("FETCHED");
  });

  it("9. a 429 is not retried, is recorded with its headers, and waits for the next minute", async () => {
    const h = harness();
    const id = await create(h);
    h.provider.failNext("12417", new ProviderError("RATE_LIMITED", "RailRadar 429", 30), { status: 429, rateLimit: { limitMin: 30, remainingMin: 0, limitMonth: 500, remainingMonth: 300 } });
    const r = await h.refresh(id);
    expect(h.calls("12417")).toBe(1); // no retry within the request
    const t = r.data.trains.find((x: { trainNumber: string }) => x.trainNumber === "12417");
    expect(t).toMatchObject({ action: "ERROR", errorCode: "MINUTE_LIMIT", httpStatus: 429 });
    const run = await h.deps.runs.get("12417", "2026-12-20");
    expect(run!.lastResponse).toMatchObject({ httpStatus: 429, cacheStatus: "ERROR", rateLimit: { remainingMin: 0 } });
    // The quota manager now pauses calls; a click straight away makes none.
    await h.refresh(id);
    expect(h.calls("12417")).toBe(1);
  });

  it("10. when the monthly quota is used up, refresh pauses and says so, with no call", async () => {
    const h = harness();
    const id = await create(h);
    await h.deps.quota.afterResponses([{ status: 200, at: h.clock.now, rateLimit: { limitMonth: 500, remainingMonth: 0 } }]);
    const r = await h.refresh(id);
    expect(r.data.railRadarCalls).toBe(0);
    expect(h.calls()).toBe(0);
    expect(r.data.trains.map((t: { action: string }) => t.action)).toEqual(["QUOTA", "QUOTA"]);
    expect(r.data.message).toMatch(/quota is used up/);
    // Low but not empty: the reserve is kept for imminent connections.
    const h2 = harness();
    const id2 = await create(h2);
    await h2.deps.quota.afterResponses([{ status: 200, at: h2.clock.now, rateLimit: { limitMonth: 500, remainingMonth: 40 } }]);
    const r2 = await h2.refresh(id2);
    expect(r2.data.trains[0]).toMatchObject({ action: "QUOTA" });
    expect(r2.data.trains[0].message).toMatch(/left this month/);
    expect(h2.calls()).toBe(0);
  });

  it("11. an old update from RailRadar is stored as old: shown STALE, never as live, and never a confident CLEAR", async () => {
    const h = harness();
    const id = await create(h);
    h.provider.setProviderUpdatedAt("12417", "2026-12-20T02:10:00.000Z"); // 50 min before the fetch
    const r = await h.refresh(id);
    const first = r.data.summary.dataStatus[0];
    expect(first).toMatchObject({ providerUpdatedAt: "2026-12-20T02:10:00.000Z", lastSuccessfulFetchAt: "2026-12-20T03:00:00.000Z", freshness: "STALE", display: "STALE" });
    const a = r.data.summary.assessment;
    expect(a.uncertain || a.state !== "CLEAR").toBe(true);
    // A later fetch that returns the same old update doesn't make it look newer.
    h.clock.advance(30);
    const again = await h.refresh(id);
    expect(action(again.data, "12417")).toBe("UNCHANGED");
    expect(again.data.summary.dataStatus[0].providerUpdatedAt).toBe("2026-12-20T02:10:00.000Z");
  });

  it("12. a new observation updates DynamoDB: run state, observation and the journey's stored assessment", async () => {
    const h = harness();
    const id = await create(h);
    h.provider.setDelay("12417", 35);
    await h.refresh(id);
    const run = await h.deps.runs.get("12417", "2026-12-20");
    expect(run).toMatchObject({
      providerUpdatedAt: "2026-12-20T03:00:00.000Z", lastSuccessfulFetchAt: "2026-12-20T03:00:00.000Z", lastRefreshAttemptAt: "2026-12-20T03:00:00.000Z",
      nextRefreshAllowedAt: "2026-12-20T03:30:00.000Z", latest: { delayMinutes: 35, cacheStatus: "NEW" },
      lastResponse: { trigger: "REFRESH", httpStatus: 200, cacheStatus: "NEW", calls: 1, providerUpdatedAt: "2026-12-20T03:00:00.000Z", fetchedAt: "2026-12-20T03:00:00.000Z" },
    });
    expect(run!.leaseId).toBeUndefined(); // lease released
    const stored = await h.deps.journeys.get(id);
    expect(stored!.lastAssessment!.arrival.basis).toBe("observed");
    expect((await h.deps.observations.forJourney(stored!.journey)).some((o) => o.trainNumber === "12417" && o.delayMinutes === 35)).toBe(true);
  });

  it("13. both trains feed the risk: the first train's delay cuts the buffer, the connecting train's delay restores it", async () => {
    const h = harness();
    const id = await create(h);
    const base = (await h.page(id)).assessment.bufferMinutes;
    h.provider.setDelay("12417", 40);
    h.provider.failNext("15159", new ProviderError("TIMEOUT", "simulated timeout"));
    const late = (await h.refresh(id)).data.summary.assessment;
    expect(late.bufferMinutes).toBeLessThanOrEqual(base - 30);
    expect(late.state).not.toBe("CLEAR");
    h.clock.advance(5); // the connecting train's backoff ends; the first train is still cooling down
    h.provider.setDelay("15159", 30);
    const r = await h.refresh(id);
    expect(action(r.data, "12417")).toBe("COOLDOWN");
    expect(action(r.data, "15159")).toBe("FETCHED");
    const both = r.data.summary.assessment;
    expect(both.departure.basis).toBe("live-delay");
    expect(both.departure.reportedDelayMinutes).toBe(30);
    // The engine credits only part of a connecting train's reported delay (it may make time up).
    expect(both.departure.creditedDelayMinutes).toBeGreaterThan(0);
    expect(both.bufferMinutes).toBe(late.bufferMinutes + both.departure.creditedDelayMinutes);
  });

  it("14. reading the journey (a browser reload) never calls RailRadar", async () => {
    const h = harness();
    const id = await create(h);
    for (let i = 0; i < 5; i++) {
      await h.api(apiEvent("GET /journeys"));
      await h.page(id);
      await h.api(apiEvent("GET /journeys/{journeyId}/risk", { journeyId: id }));
    }
    expect(h.calls()).toBe(0);
    await h.refresh(id);
    for (let i = 0; i < 5; i++) await h.page(id);
    expect(h.calls()).toBe(2);
  });

  it("15. after an internal error the run is released, so the button works again after the backoff", async () => {
    const h = harness();
    const id = await create(h);
    const original = h.provider.getRun.bind(h.provider);
    let broken = true;
    h.provider.getRun = async (req) => {
      if (broken && req.trainNumber === "12417") {
        h.provider.calls.push(req);
        throw new Error("simulated crash");
      }
      return original(req);
    };
    const r = await h.refresh(id);
    expect(r.status).toBe(200);
    expect(action(r.data, "12417")).toBe("ERROR");
    const run = await h.deps.runs.get("12417", "2026-12-20");
    expect(run!.leaseId).toBeUndefined();
    broken = false;
    h.clock.advance(5);
    expect(action((await h.refresh(id)).data, "12417")).toBe("FETCHED");
  });

  it("16. a journey too far off makes no call and says when refresh opens", async () => {
    const h = harness();
    const id = await create(h, { firstTrainArrival: "2026-12-21T11:00", secondTrainDeparture: "2026-12-21T11:50" });
    const r = await h.refresh(id);
    expect(r.data.railRadarCalls).toBe(0);
    expect(r.data.trains.map((t: { action: string }) => t.action)).toEqual(["TOO_EARLY", "TOO_EARLY"]);
    expect(r.data.trains[0].nextRefreshAllowedAt).toBe("2026-12-20T17:30:00.000Z");
  });
});
