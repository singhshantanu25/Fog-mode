import { describe, expect, it } from "vitest";
import {
  addMinutes,
  assessRisk,
  classifyFreshness,
  classifyRisk,
  emptyAlertMemory,
  estimateTransfer,
  evaluateAlerts,
  findStation,
  normaliseObservation,
  shortestTransferPath,
  buildRoute,
  locateTrain,
  type Journey,
  type TrainObservation,
} from "../src";

const NOW = "2026-12-18T06:00:00.000Z";

function journey(overrides: Partial<Journey> = {}): Journey {
  return {
    id: "jrn_test",
    firstTrain: {
      number: "12417",
      name: "Prayagraj Express",
      boardingStation: { code: "NDLS", name: "New Delhi" },
      scheduledDeparture: addMinutes(NOW, -480),
      scheduledArrival: addMinutes(NOW, 60),
    },
    transferStation: { code: "PRYJ", name: "Prayagraj Jn" },
    secondTrain: {
      number: "15159",
      name: "Sarnath Express",
      destination: { code: "BSB", name: "Varanasi Jn" },
      scheduledDeparture: addMinutes(NOW, 110),
    },
    expectedArrivalPlatform: "4",
    expectedDeparturePlatform: "7",
    preferences: {
      stepFree: false,
      walkingPace: "normal",
      safetyBufferMinutes: 5,
      notifications: { emailEnabled: true, email: "a@example.com", smsEnabled: false, smsConsent: false },
    },
    status: "MONITORING",
    createdAt: NOW,
    updatedAt: NOW,
    isDemo: true,
    ...overrides,
  };
}

let seq = 0;
function obs(delay: number, observedMinutesAgo: number, extra: Partial<TrainObservation> = {}): TrainObservation {
  seq += 1;
  const at = addMinutes(NOW, -observedMinutesAgo);
  return {
    observationId: `obs_${seq}`,
    journeyId: "jrn_test",
    kind: "ARRIVAL_STATUS",
    trainNumber: "12417",
    stationCode: "PRYJ",
    delayMinutes: delay,
    observedAt: at,
    receivedAt: at,
    dataSource: "DEMO_SIMULATOR",
    ...extra,
  };
}

const PRYJ = findStation("PRYJ")!;

describe("freshness", () => {
  it("classifies by data age", () => {
    expect(classifyFreshness(2)).toBe("FRESH");
    expect(classifyFreshness(12)).toBe("AGING");
    expect(classifyFreshness(25)).toBe("STALE");
    expect(classifyFreshness(null)).toBe("STALE");
  });

  it("rejects an old update that arrives after a newer one", () => {
    const newer = obs(30, 2);
    const older = obs(10, 9, { receivedAt: NOW });
    expect(normaliseObservation(older, [newer]).accepted).toBe(false);
  });

  it("rejects a duplicate delivery of the same observation", () => {
    const o = obs(20, 1);
    expect(normaliseObservation({ ...o }, [o]).accepted).toBe(false);
  });
});

describe("transfer engine", () => {
  it("finds the island crossing as the shortest path", () => {
    const r = shortestTransferPath(PRYJ, "2", "3", { stepFree: false });
    expect(r?.minutes).toBe(1);
  });

  it("avoids stairs when step-free is required", () => {
    const stairs = shortestTransferPath(PRYJ, "1", "6", { stepFree: false })!;
    const stepFree = shortestTransferPath(PRYJ, "1", "6", { stepFree: true })!;
    expect(stepFree.steps.every((s) => s.kind !== "footbridge")).toBe(true);
    expect(stepFree.minutes).toBeGreaterThanOrEqual(stairs.minutes);
  });

  it("uses the worst case and marks uncertainty when a platform is unknown", () => {
    const known = estimateTransfer({ layout: PRYJ, arrivalPlatform: "2", departurePlatform: "3", stepFree: false, walkingPace: "normal" });
    const unknown = estimateTransfer({ layout: PRYJ, arrivalPlatform: "2", stepFree: false, walkingPace: "normal" });
    expect(known.uncertain).toBe(false);
    expect(unknown.uncertain).toBe(true);
    expect(unknown.minutes).toBeGreaterThan(known.minutes);
  });
});

describe("risk classification", () => {
  it("escalates immediately but needs margin to de-escalate", () => {
    expect(classifyRisk(14, "CLEAR")).toBe("WATCH");
    expect(classifyRisk(16, "WATCH")).toBe("WATCH"); // 15 + 3 hysteresis not reached
    expect(classifyRisk(18, "WATCH")).toBe("CLEAR");
  });

  it("does not judge risk from delay alone: a longer walk raises risk", () => {
    const near = assessRisk({ journey: journey({ expectedDeparturePlatform: "5" }), observations: [obs(20, 2)], layout: PRYJ, now: NOW, previousState: null });
    const far = assessRisk({ journey: journey({ expectedDeparturePlatform: "8", preferences: { ...journey().preferences, stepFree: true } }), observations: [obs(20, 2)], layout: PRYJ, now: NOW, previousState: null });
    expect(far.transfer.minutes).toBeGreaterThan(near.transfer.minutes);
    expect(far.bufferMinutes).toBeLessThan(near.bufferMinutes);
  });

  it("plans on the latest arrival and never claims a missed train from stale data alone", () => {
    const fresh = assessRisk({ journey: journey(), observations: [obs(30, 2)], layout: PRYJ, now: NOW, previousState: null });
    const stale = assessRisk({ journey: journey(), observations: [obs(30, 40)], layout: PRYJ, now: NOW, previousState: null });
    expect(stale.freshness).toBe("STALE");
    expect(stale.planningArrival).toBe("latest");
    expect(stale.confidence).toBe("LOW");
    expect(stale.uncertain).toBe(true);
    expect(stale.bufferMinutes).toBeLessThan(fresh.bufferMinutes);
    if (stale.bufferAtExpectedMinutes >= 0) expect(stale.state).not.toBe("CRITICAL");
  });
});

describe("alert decisions", () => {
  function run(delays: number[]) {
    let memory = emptyAlertMemory();
    const sent: string[] = [];
    const observations: TrainObservation[] = [];
    delays.forEach((d, i) => {
      observations.push(obs(d, 0, { observationId: `seqobs_${i}`, sequence: i }));
      const now = addMinutes(NOW, i * 6);
      const a = assessRisk({ journey: journey(), observations, layout: PRYJ, now, previousState: memory.lastState });
      const r = evaluateAlerts({ journey: journey(), assessment: a, memory, now, trigger: "observation" });
      memory = r.memory;
      r.decisions.filter((x) => x.notify).forEach((x) => sent.push(x.alertType));
    });
    return sent;
  }

  it("alerts on transitions, not on every update", () => {
    const sent = run([5, 6, 7, 30, 31, 32]);
    expect(sent.filter((t) => t === "RISK_ESCALATED").length).toBeLessThanOrEqual(2);
    expect(sent[0]).toBe("MONITORING_STARTED");
  });

  it("sends an urgent alert when the connection becomes infeasible", () => {
    expect(run([5, 80])).toContain("CONNECTION_INFEASIBLE");
  });

  it("produces the same dedup key when the same state is evaluated twice", () => {
    const j = journey();
    const a = assessRisk({ journey: j, observations: [obs(30, 1)], layout: PRYJ, now: NOW, previousState: null });
    const first = evaluateAlerts({ journey: j, assessment: a, memory: emptyAlertMemory(), now: NOW, trigger: "observation" });
    const again = evaluateAlerts({ journey: j, assessment: a, memory: first.memory, now: NOW, trigger: "observation" });
    expect(again.decisions.filter((d) => d.notify)).toHaveLength(0);
  });

  it("recalculates and notifies when the departure platform changes", () => {
    const j = journey();
    const a1 = assessRisk({ journey: j, observations: [obs(10, 1)], layout: PRYJ, now: NOW, previousState: null });
    const m1 = evaluateAlerts({ journey: j, assessment: a1, memory: emptyAlertMemory(), now: NOW, trigger: "observation" }).memory;
    const platformObs: TrainObservation = { ...obs(0, 0), kind: "DEPARTURE_PLATFORM", platform: "1", trainNumber: "15159" };
    const a2 = assessRisk({ journey: j, observations: [obs(10, 1), platformObs], layout: PRYJ, now: NOW, previousState: m1.lastState });
    const r = evaluateAlerts({ journey: j, assessment: a2, memory: m1, now: NOW, trigger: "observation" });
    expect(r.decisions.some((d) => d.alertType === "PLATFORM_CHANGED" && d.notify)).toBe(true);
  });
});

describe("station delay and demo routes", () => {
  it("adds reported station delay to the transfer and says so", () => {
    const a = assessRisk({ journey: journey({ transferDelayMinutes: 3 }), observations: [obs(0, 1)], layout: PRYJ, now: NOW, previousState: null });
    expect(a.reasons.some((r) => r.includes("3 min reported extra"))).toBe(true);
    const base = estimateTransfer({ layout: findStation("PRYJ"), arrivalPlatform: "4", departurePlatform: "7", stepFree: false, walkingPace: "normal" });
    const crowded = estimateTransfer({ layout: findStation("PRYJ"), arrivalPlatform: "4", departurePlatform: "7", stepFree: false, walkingPace: "normal", stationDelayMinutes: 4 });
    expect(crowded.minutes).toBe(base.minutes + 4);
    expect(crowded.stationDelayMinutes).toBe(4);
  });

  it("builds a strip map with the transfer between both legs", () => {
    const j = journey();
    const route = buildRoute(j, 20);
    expect(route.stops[0]?.role).toBe("origin");
    expect(route.stops.at(-1)?.role).toBe("destination");
    const transfer = route.stops.find((s) => s.role === "transfer");
    expect(transfer?.position).toBe(route.transferAt);
    expect(transfer?.expected).toBe(addMinutes(NOW, 80));
    const positions = route.stops.map((s) => s.position);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });
});

describe("train location and delay notices", () => {
  it("stops at intermediate stations and moves between them", () => {
    const j = journey();
    const route = buildRoute(j, 0);
    const exp = j.firstTrain.scheduledArrival;
    const samples = Array.from({ length: 200 }, (_, i) => locateTrain(route, exp, Date.parse(addMinutes(NOW, -480 + i * 2.7))));
    expect(samples.some((s) => s.phase === "at-station")).toBe(true);
    expect(samples.some((s) => s.phase === "running")).toBe(true);
    const progress = samples.map((s) => s.progress);
    expect([...progress].sort((a, b) => a - b)).toEqual(progress);
    expect(locateTrain(route, exp, Date.parse(addMinutes(NOW, 61))).phase).toBe("arrived");
  });

  it("re-anchors on a reported arrival at a station", () => {
    const j = journey();
    const route = buildRoute(j, 0);
    const cnb = route.stops.find((s) => s.code === "CNB")!;
    const at = locateTrain(route, j.firstTrain.scheduledArrival, Date.parse(NOW), { stationCode: "CNB", locationStatus: "ARRIVED", observedAt: NOW });
    expect(at.phase).toBe("at-station");
    expect(at.progress).toBe(cnb.position);
    expect(at.source).toBe("reported");
  });

  it("sends a train-delayed notice when the delay grows without a risk change", () => {
    const j = journey({ secondTrain: { ...journey().secondTrain, scheduledDeparture: addMinutes(NOW, 200) } });
    const first = assessRisk({ journey: j, observations: [obs(5, 1)], layout: PRYJ, now: NOW, previousState: null });
    let { memory } = evaluateAlerts({ journey: j, assessment: first, memory: emptyAlertMemory(), now: NOW, trigger: "observation" });
    const later = assessRisk({ journey: j, observations: [obs(5, 10), obs(18, 1)], layout: PRYJ, now: NOW, previousState: memory.lastState });
    expect(later.state).toBe("CLEAR");
    const r = evaluateAlerts({ journey: j, assessment: later, memory, now: NOW, trigger: "observation" });
    expect(r.decisions.map((d) => d.alertType)).toContain("TRAIN_DELAYED");
    expect(r.memory.lastNotifiedDelay).toBe(18);
    memory = r.memory;
    const again = evaluateAlerts({ journey: j, assessment: later, memory, now: addMinutes(NOW, 1), trigger: "observation" });
    expect(again.decisions.some((d) => d.alertType === "TRAIN_DELAYED")).toBe(false);
  });
});
