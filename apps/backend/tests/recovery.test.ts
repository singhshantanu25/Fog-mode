import { describe, expect, it } from "vitest";
import {
  addMinutes,
  assessRisk,
  checkCandidate,
  earliestAlternativeDeparture,
  evaluateCandidates,
  recoveryTriggerFor,
  type RecoveryCandidate,
  type RecoveryLeg,
  type RiskAssessment,
} from "@fog-mode/shared";
import { makeApiHandler } from "../src/handlers/api";
import { candidatesFromBetween, candidatesFromPlan, betweenResponseSchema, planResponseSchema, RailRadarRouteClient, type PlanRequest, type RouteSource } from "../src/providers/railradar-routes";
import { ProviderError, type ProviderResponseInfo } from "../src/providers/types";
import { MemoryRecoveryStore } from "../src/repositories/recovery";
import { searchAlternatives, boardingWindow } from "../src/services/recovery";
import { LIVE_ENGINE_CONFIG } from "../src/domain/live-config";
import { DEFAULT_QUOTA_CONFIG, QuotaManager } from "../src/services/quota";
import { MemoryQuotaStore } from "../src/repositories/monitoring";
import { MemoryProviderCache } from "../src/repositories/memory";
import { apiEvent, formInput, testDeps, USER_A } from "./helpers";

/**
 * FAKE route source for tests: answers with candidates the test gives it and
 * records each call as RailRadar would count it. Not RailRadar.
 */
class FakeRoutes implements RouteSource {
  readonly name = "FAKE";
  planCalls: PlanRequest[] = [];
  betweenCalls: string[] = [];
  planAnswer: RecoveryCandidate[] | ProviderError = [];
  betweenAnswer: RecoveryCandidate[] | ProviderError = [];
  private responses: ProviderResponseInfo[] = [];
  constructor(private readonly clock: () => string) {}
  drainResponses() {
    return this.responses.splice(0, this.responses.length);
  }
  async plan(req: PlanRequest) {
    this.planCalls.push(req);
    this.responses.push({ status: this.planAnswer instanceof ProviderError ? 500 : 200, at: this.clock(), rateLimit: {} });
    if (this.planAnswer instanceof ProviderError) throw this.planAnswer;
    return structuredClone(this.planAnswer);
  }
  async between(from: string, to: string, date: string) {
    this.betweenCalls.push(`${from}-${to}-${date}`);
    this.responses.push({ status: 200, at: this.clock(), rateLimit: {} });
    if (this.betweenAnswer instanceof ProviderError) throw this.betweenAnswer;
    return structuredClone(this.betweenAnswer);
  }
}

function leg(train: string, from: string, to: string, dep: string, arr: string, extra: Partial<RecoveryLeg> = {}): RecoveryLeg {
  return { trainNumber: train, trainName: `Train ${train}`, from: { code: from, name: from }, to: { code: to, name: to }, departure: dep, arrival: arr, ...extra };
}
const direct = (train: string, dep: string, arr: string, from = "PRYJ", to = "BSB"): RecoveryCandidate => ({
  id: `plan:${train}:${dep}`, source: "JOURNEY_PLAN", legs: [leg(train, from, to, dep, arr)], transfers: [],
});

/** A journey created through the API (mock provider: hand-entered times), and an assessment where train 1 runs late. */
async function setup(delayMinutes = 60) {
  const t = testDeps();
  const routes = new FakeRoutes(t.clock.fn);
  t.deps.routes = routes;
  const api = makeApiHandler(t.deps);
  const res = await api(apiEvent("POST /journeys", { body: formInput({ destinationCode: "BSB" }) }));
  expect(res.statusCode).toBe(201);
  const [record] = await t.deps.journeys.listByOwner(USER_A.sub);
  record!.journey.secondTrain.destination = { code: "BSB", name: "Varanasi Jn" };
  record!.journey.status = "MONITORING";
  await t.deps.journeys.save(record!);
  const fresh = (await t.deps.journeys.get(record!.journey.id))!;
  const base = assessRisk({ journey: fresh.journey, observations: [], now: t.clock.now, previousState: null, config: LIVE_ENGINE_CONFIG });
  const expected = addMinutes(fresh.journey.firstTrain.scheduledArrival, delayMinutes);
  const assessment: RiskAssessment = {
    ...base, state: "CRITICAL", bufferMinutes: -20, planningArrival: "expected",
    arrival: { ...base.arrival, expected, earliest: expected, latest: addMinutes(expected, 10), delayMinutes },
  };
  return { ...t, routes, api, record: fresh, assessment };
}

describe("feasibility rules (deterministic)", () => {
  const now = "2026-12-20T03:00:00.000Z";
  const rules = { now, earliestDeparture: "2026-12-20T07:00:00.000Z", interchangeCode: "PRYJ", destinationCode: "BSB", laterChangeMinutes: 30 };

  it("1. earliest alternative departure = predicted arrival + transfer + safety buffer", async () => {
    const { assessment } = await setup(60);
    const e = earliestAlternativeDeparture(assessment);
    expect(e.at).toBe(addMinutes(assessment.arrival.expected, assessment.transfer.minutes + assessment.safetyBufferMinutes));
    expect(e.predictedArrivalBasis).toBe("expected");
    expect(earliestAlternativeDeparture({ ...assessment, planningArrival: "latest" }).at).toBe(addMinutes(assessment.arrival.latest, assessment.transfer.minutes + assessment.safetyBufferMinutes));
  });

  it("2. a train leaving before the passenger can be on the platform is not feasible", () => {
    const c = checkCandidate(direct("11111", "2026-12-20T06:50:00.000Z", "2026-12-20T09:00:00.000Z"), rules);
    expect(c.status).toBe("NOT_FEASIBLE");
    expect(c.reasons[0]).toMatch(/10 min before/);
  });

  it("3. a margin under 10 minutes is TIGHT, over it FEASIBLE", () => {
    expect(checkCandidate(direct("11111", "2026-12-20T07:05:00.000Z", "2026-12-20T09:00:00.000Z"), rules).status).toBe("TIGHT");
    expect(checkCandidate(direct("11111", "2026-12-20T07:30:00.000Z", "2026-12-20T09:00:00.000Z"), rules).status).toBe("FEASIBLE");
  });

  it("4. an option starting at another station in the city is rejected (no invented transfer time)", () => {
    const c = checkCandidate(direct("11111", "2026-12-20T08:00:00.000Z", "2026-12-20T10:00:00.000Z", "PCOI"), rules);
    expect(c.status).toBe("NOT_FEASIBLE");
    expect(c.reasons[0]).toMatch(/no transfer time/);
  });

  it("5. an option that doesn't reach the destination is rejected", () => {
    expect(checkCandidate(direct("11111", "2026-12-20T08:00:00.000Z", "2026-12-20T10:00:00.000Z", "PRYJ", "MGS"), rules).status).toBe("NOT_FEASIBLE");
  });

  it("6. a later change too short once the provider's reported delay is counted is rejected", () => {
    const c: RecoveryCandidate = {
      id: "x", source: "JOURNEY_PLAN", transfers: [],
      legs: [
        leg("11111", "PRYJ", "MZP", "2026-12-20T08:00:00.000Z", "2026-12-20T09:00:00.000Z", { provider: { expectedDelayMinutes: 40, delayKnown: true } }),
        leg("22222", "MZP", "BSB", "2026-12-20T10:00:00.000Z", "2026-12-20T11:00:00.000Z"),
      ],
    };
    const check = checkCandidate(c, rules);
    expect(check.status).toBe("NOT_FEASIBLE");
    expect(check.laterChangeMarginMinutes).toBe(-10); // 60 min gap - 40 reported delay - 30 change allowance
  });

  it("7. a train RailRadar reports cancelled is rejected", () => {
    const c = direct("11111", "2026-12-20T08:00:00.000Z", "2026-12-20T10:00:00.000Z");
    c.legs[0]!.live = { checkedAt: now, status: "CANCELLED" };
    expect(checkCandidate(c, rules).status).toBe("NOT_FEASIBLE");
  });

  it("8. ranking: catchable first, then earliest arrival, then fewer changes", () => {
    const slow = direct("11111", "2026-12-20T07:30:00.000Z", "2026-12-20T12:00:00.000Z");
    const fast = direct("22222", "2026-12-20T08:00:00.000Z", "2026-12-20T10:00:00.000Z");
    const missed = direct("33333", "2026-12-20T06:00:00.000Z", "2026-12-20T08:00:00.000Z");
    const ranked = evaluateCandidates([slow, missed, fast], rules);
    expect(ranked.map((c) => c.candidateId)).toEqual([fast.id, slow.id, missed.id]);
  });

  it("9. CLEAR and WATCH never trigger a search; AT_RISK, CRITICAL and disruptions do", () => {
    expect(recoveryTriggerFor({ state: "CLEAR", bufferMinutes: 30 })).toBeNull();
    expect(recoveryTriggerFor({ state: "WATCH", bufferMinutes: 5 })).toBeNull();
    expect(recoveryTriggerFor({ state: "AT_RISK", bufferMinutes: 2 })).toBe("AT_RISK");
    expect(recoveryTriggerFor({ state: "CRITICAL", bufferMinutes: -5 })).toBe("INFEASIBLE");
    expect(recoveryTriggerFor({ state: "CRITICAL", bufferMinutes: 0, disruption: { kind: "SECOND_CANCELLED", train: "1", message: "", reportedAt: now } })).toBe("DISRUPTION");
  });
});

describe("RailRadar route responses (documented shapes)", () => {
  it("10. journeys/plan: direct trains and itineraries become candidates with IST times; provider labels pass through unchanged", () => {
    const body = planResponseSchema.parse({
      success: true,
      data: {
        segments: [{
          from: { code: "PRYJ" }, to: { code: "BSB" }, date: "2026-12-20",
          plan: {
            direct: [{ train: { number: "12559", name: "Shiv Ganga Exp" }, from: { code: "PRYJ", name: "Prayagraj Jn", departure: "13:05", date: "2026-12-20" }, to: { code: "BSB", name: "Varanasi Jn", arrival: "15:40", date: "2026-12-20" }, durationMinutes: 155, expectedDelayMinutes: 12, delayKnown: true, reliability: "solid" }],
            itineraries: [{
              legs: [
                { train: { number: 14227, name: "A" }, from: { code: "PRYJ", departure: "13:30", date: "2026-12-20" }, to: { code: "MZP", arrival: "14:40", date: "2026-12-20" } },
                { train: { number: "15017", name: "B" }, from: { code: "MZP", departure: "15:50", date: "2026-12-20" }, to: { code: "BSB", arrival: "17:30", date: "2026-12-20" } },
              ],
              transfers: [{ station: { code: "MZP", name: "Mirzapur" }, waitMinutes: 70, risk: "safe", connectionProbability: 89 }],
              overallRisk: "safe",
            }],
          },
        }],
      },
      meta: { traceId: "x" },
    });
    const c = candidatesFromPlan(body);
    expect(c).toHaveLength(2);
    expect(c[0]!.legs[0]!.departure).toBe("2026-12-20T07:35:00.000Z");
    expect(c[0]!.legs[0]!.provider).toEqual({ expectedDelayMinutes: 12, delayKnown: true, reliability: "solid" });
    expect(c[1]!.legs.map((l) => l.trainNumber)).toEqual(["14227", "15017"]);
    expect(c[1]!.transfers[0]!.provider?.connectionProbability).toBe(89);
  });

  it("11. trains/between: arrival date from the day numbers; trains without times are left out, not guessed", () => {
    const body = betweenResponseSchema.parse({
      success: true,
      data: { trains: [
        { train: { number: "12333", name: "Vibhuti Exp" }, from: { code: "PRYJ", departure: "23:30", day: 1 }, to: { code: "BSB", arrival: "02:10", day: 2 } },
        { train: { number: "99999" }, from: { code: "PRYJ", day: 1 }, to: { code: "BSB", arrival: "02:10", day: 2 } },
      ], count: 2 },
    });
    const c = candidatesFromBetween(body, "2026-12-20");
    expect(c).toHaveLength(1);
    expect(c[0]!.legs[0]!.arrival).toBe("2026-12-20T20:40:00.000Z");
    expect(c[0]!.source).toBe("TRAINS_BETWEEN");
  });

  it("12. the client POSTs only documented fields to /v1/journeys/plan with the key in the Authorization header", async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const client = new RailRadarRouteClient({
      baseUrl: "https://api.railradar.in", apiKey: async () => "k",
      fetchImpl: (async (url: URL, init: RequestInit) => {
        seen.push({ url: String(url), init });
        return new Response(JSON.stringify({ success: true, data: { segments: [] } }), { status: 200, headers: { "x-ratelimit-remaining-month": "300" } });
      }) as typeof fetch,
    });
    await client.plan({ from: "PRYJ", to: "BSB", date: "2026-12-20", departAfter: "12:30", windowHours: 12, maxTransfers: 1, minTransferMinutes: 30, maxItineraries: 10 });
    expect(seen[0]!.url).toBe("https://api.railradar.in/v1/journeys/plan");
    expect(Object.keys(JSON.parse(String(seen[0]!.init.body))).sort()).toEqual(["byCity", "date", "departAfter", "maxItineraries", "maxTransfers", "minTransferMinutes", "stops", "windowHours"]);
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer k");
    expect(client.drainResponses()[0]!.rateLimit.remainingMonth).toBe(300);
  });
});

describe("recovery search (event-triggered, cached, quota-approved)", () => {
  it("13. one planner call, then the stored result is reused (no call) for the same boarding window", async () => {
    const s = await setup();
    const e = earliestAlternativeDeparture(s.assessment);
    s.routes.planAnswer = [direct("12559", addMinutes(e.at, 40), addMinutes(e.at, 200))];
    const first = await searchAlternatives(s.deps, { record: s.record, assessment: s.assessment, trigger: "CRITICAL" });
    expect(first.outcome).toBe("FOUND");
    expect(first.sources[0]).toBe("JOURNEY_PLAN");
    expect(s.routes.planCalls[0]).toMatchObject({ from: "PRYJ", to: "BSB", ...boardingWindow(e.at), maxTransfers: 1 });
    s.clock.advance(5);
    const again = await searchAlternatives(s.deps, { record: s.record, assessment: s.assessment, trigger: "AT_RISK" });
    expect(again.searchId).toBe(first.searchId);
    expect(s.routes.planCalls).toHaveLength(1);
  });

  it("14. a second journey on the same change, destination and window shares the cached route list", async () => {
    const s = await setup();
    const e = earliestAlternativeDeparture(s.assessment);
    s.routes.planAnswer = [direct("12559", addMinutes(e.at, 40), addMinutes(e.at, 200))];
    await searchAlternatives(s.deps, { record: s.record, assessment: s.assessment, trigger: "CRITICAL" });
    const other = { ...s.record, journey: { ...s.record.journey, id: "jrn_other" } };
    const r = await searchAlternatives(s.deps, { record: other, assessment: { ...s.assessment, journeyId: "jrn_other" }, trigger: "CRITICAL" });
    expect(r.fromCache).toBe(true);
    expect(s.routes.planCalls).toHaveLength(1);
  });

  it("15. the quota manager can refuse: no call is made and the result says why", async () => {
    const s = await setup();
    const cache = new MemoryProviderCache();
    await cache.countCalls(new Date(Date.parse(s.clock.now) + 330 * 60_000).toISOString().slice(0, 7), "live", 480);
    s.deps.quota = new QuotaManager(new MemoryQuotaStore(), cache, DEFAULT_QUOTA_CONFIG);
    const r = await searchAlternatives(s.deps, { record: s.record, assessment: s.assessment, trigger: "AT_RISK" });
    expect(r.outcome).toBe("QUOTA_BLOCKED");
    expect(r.providerCalls).toBe(0);
    expect(s.routes.planCalls).toHaveLength(0);
  });

  it("16. an empty planner answer falls back to trains-between once; an auth failure does not", async () => {
    const s = await setup();
    const e = earliestAlternativeDeparture(s.assessment);
    s.routes.planAnswer = [];
    s.routes.betweenAnswer = [{ ...direct("12333", addMinutes(e.at, 60), addMinutes(e.at, 240)), source: "TRAINS_BETWEEN" }];
    const r = await searchAlternatives(s.deps, { record: s.record, assessment: s.assessment, trigger: "CRITICAL" });
    expect(r.sources.slice(0, 2)).toEqual(["JOURNEY_PLAN", "TRAINS_BETWEEN"]);
    expect(r.outcome).toBe("FOUND");

    const t = await setup();
    t.routes.planAnswer = new ProviderError("AUTH_FAILED", "RailRadar 401");
    const r2 = await searchAlternatives(t.deps, { record: t.record, assessment: t.assessment, trigger: "CRITICAL" });
    expect(t.routes.betweenCalls).toHaveLength(0);
    expect(r2.outcome).toBe("PROVIDER_ERROR");
  });

  it("17. live checks only for the best options leaving within 3 hours, at most 2, each counted", async () => {
    const s = await setup();
    s.clock.advance(120); // the alternatives now leave within 3 hours
    const e = earliestAlternativeDeparture(s.assessment);
    s.routes.planAnswer = [
      direct("11111", addMinutes(e.at, 20), addMinutes(e.at, 150)),
      direct("22222", addMinutes(e.at, 30), addMinutes(e.at, 160)),
      direct("33333", addMinutes(e.at, 40), addMinutes(e.at, 170)),
      direct("44444", addMinutes(s.clock.now, 600), addMinutes(s.clock.now, 700)),
    ];
    const mock = s.provider as unknown as { calls: Array<{ trainNumber: string }>; setDelay(t: string, m: number): void };
    mock.setDelay("11111", 15);
    const before = mock.calls.length;
    const r = await searchAlternatives(s.deps, { record: s.record, assessment: s.assessment, trigger: "CRITICAL" });
    const checked = mock.calls.slice(before).map((c) => c.trainNumber);
    expect(checked).toEqual(["11111", "22222"]);
    expect(r.providerCalls).toBe(3);
    expect(r.sources).toContain("LIVE_STATUS");
    const best = r.checks[0]!;
    expect(best.dataKind).toBe("LIVE_VERIFIED");
    expect(r.candidates.find((c) => c.id === best.candidateId)!.legs[0]!.live?.status).toBe("RUNNING");
  });

  it("18. one alert per new best option, through the normal per-user email path; demo journeys never search", async () => {
    const s = await setup();
    const e = earliestAlternativeDeparture(s.assessment);
    s.routes.planAnswer = [direct("12559", addMinutes(e.at, 40), addMinutes(e.at, 200))];
    await searchAlternatives(s.deps, { record: s.record, assessment: s.assessment, trigger: "CRITICAL" });
    const alerts = (await s.deps.alerts.listByJourney(s.record.journey.id)).filter((a) => a.alertType === "ALTERNATIVE_AVAILABLE");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.message).toMatch(/12559/);
    expect(alerts[0]!.message).toMatch(/hasn't checked seats or tickets/);
    expect(s.events.published.filter((x) => x.eventType === "NotificationRequested")).toHaveLength(1);
    // Same option again (cache expired): no second alert.
    s.clock.advance(31);
    await searchAlternatives(s.deps, { record: s.record, assessment: s.assessment, trigger: "CRITICAL" });
    expect((await s.deps.alerts.listByJourney(s.record.journey.id)).filter((a) => a.alertType === "ALTERNATIVE_AVAILABLE")).toHaveLength(1);

    const demo = await searchAlternatives(s.deps, { record: { ...s.record, journey: { ...s.record.journey, id: "jrn_demo", isDemo: true } }, assessment: s.assessment, trigger: "CRITICAL" });
    expect(demo.outcome).toBe("UNAVAILABLE");
  });

  it("19. concurrent searches for one journey make one set of calls", async () => {
    const s = await setup();
    const e = earliestAlternativeDeparture(s.assessment);
    s.routes.planAnswer = [direct("12559", addMinutes(e.at, 40), addMinutes(e.at, 200))];
    const store = s.deps.recovery as MemoryRecoveryStore;
    await store.lock(s.record.journey.id, s.clock.now, addMinutes(s.clock.now, 2));
    const r = await searchAlternatives(s.deps, { record: s.record, assessment: s.assessment, trigger: "CRITICAL" });
    expect(s.routes.planCalls).toHaveLength(0);
    expect(r.providerCalls).toBe(0);
  });

  it("20. API: GET alternatives never calls RailRadar; POST runs a passenger search; another user gets 404", async () => {
    const s = await setup();
    const e = earliestAlternativeDeparture(s.assessment);
    s.routes.planAnswer = [direct("12559", addMinutes(e.at, 40), addMinutes(e.at, 200))];
    const id = s.record.journey.id;
    const empty = await s.api(apiEvent("GET /journeys/{journeyId}/alternatives", { journeyId: id }));
    expect(JSON.parse(empty.body!).data.result).toBeNull();
    expect(s.routes.planCalls).toHaveLength(0);
    const posted = await s.api(apiEvent("POST /journeys/{journeyId}/alternatives", { journeyId: id }));
    expect(posted.statusCode).toBe(200);
    expect(JSON.parse(posted.body!).data.result.trigger).toBe("PASSENGER_REQUEST");
    expect(s.routes.planCalls).toHaveLength(1);
    const other = await s.api(apiEvent("GET /journeys/{journeyId}/alternatives", { journeyId: id, user: { sub: "user-b", email: "b@example.com" } }));
    expect(other.statusCode).toBe(404);
  });
});

describe("alternative-connection email (existing per-user SNS path)", () => {
  it("21. goes only to the journey owner's confirmed, filtered subscription, and respects the Critical setting", async () => {
    const { makeSendNotificationHandler } = await import("../src/handlers/send-notification");
    const { FakeNotifier, ebEvent } = await import("./helpers");
    const notifier = new FakeNotifier();
    const t = testDeps({ notifier });
    const routes = new FakeRoutes(t.clock.fn);
    t.deps.routes = routes;
    const api = makeApiHandler(t.deps);
    await api(apiEvent("POST /journeys", { body: formInput() }));
    const [record] = await t.deps.journeys.listByOwner(USER_A.sub);
    record!.journey.secondTrain.destination = { code: "BSB", name: "Varanasi Jn" };
    record!.journey.status = "MONITORING";
    await t.deps.journeys.save(record!);
    const fresh = (await t.deps.journeys.get(record!.journey.id))!;
    const base = assessRisk({ journey: fresh.journey, observations: [], now: t.clock.now, previousState: null, config: LIVE_ENGINE_CONFIG });
    const assessment = { ...base, state: "CRITICAL" as const, bufferMinutes: -10 };
    const e = earliestAlternativeDeparture(assessment);
    routes.planAnswer = [direct("12559", addMinutes(e.at, 40), addMinutes(e.at, 200))];
    await searchAlternatives(t.deps, { record: fresh, assessment, trigger: "INFEASIBLE" });
    const req = t.events.published.find((x) => x.eventType === "NotificationRequested")!;
    const send = makeSendNotificationHandler(t.deps);
    expect(await send(ebEvent(req))).toBe("sent");
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0]!.userId).toBe(USER_A.sub);
    expect(notifier.recipientsOf(0)).toEqual([USER_A.email]);
    expect(notifier.sent[0]!.subject).toMatch(/later train/);
    // A redelivered event can't send twice.
    expect(await send(ebEvent(req))).toBe("duplicate");
  });
});

describe("reuse when the arrival estimate moves", () => {
  it("22. a later predicted arrival inside the stored window re-checks the same trains with no new call", async () => {
    const s = await setup(60);
    const e = earliestAlternativeDeparture(s.assessment);
    s.routes.planAnswer = [direct("12559", addMinutes(e.at, 20), addMinutes(e.at, 200)), direct("12333", addMinutes(e.at, 90), addMinutes(e.at, 260))];
    const first = await searchAlternatives(s.deps, { record: s.record, assessment: s.assessment, trigger: "CRITICAL" });
    expect(first.checks[0]!.candidateId).toContain("12559");
    // Train 1 loses another 40 minutes: 12559 can no longer be caught.
    const later = { ...s.assessment, arrival: { ...s.assessment.arrival, expected: addMinutes(s.assessment.arrival.expected, 40), latest: addMinutes(s.assessment.arrival.latest, 40) } };
    const r = await searchAlternatives(s.deps, { record: s.record, assessment: later, trigger: "CRITICAL" });
    expect(s.routes.planCalls).toHaveLength(1);
    expect(r.checks[0]!.candidateId).toContain("12333");
    expect(r.checks.find((c) => c.candidateId.includes("12559"))!.status).toBe("NOT_FEASIBLE");
  });

  it("23. an earlier predicted arrival before the stored window starts a new search", async () => {
    const s = await setup(90);
    const e = earliestAlternativeDeparture(s.assessment);
    s.routes.planAnswer = [direct("12559", addMinutes(e.at, 20), addMinutes(e.at, 200))];
    await searchAlternatives(s.deps, { record: s.record, assessment: s.assessment, trigger: "CRITICAL" });
    const earlier = { ...s.assessment, arrival: { ...s.assessment.arrival, expected: addMinutes(s.assessment.arrival.expected, -60), latest: addMinutes(s.assessment.arrival.latest, -60) } };
    await searchAlternatives(s.deps, { record: s.record, assessment: earlier, trigger: "CRITICAL" });
    expect(s.routes.planCalls).toHaveLength(2);
  });
});
