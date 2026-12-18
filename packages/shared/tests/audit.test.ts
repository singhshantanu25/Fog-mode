/**
 * Audit tests: boundary checks, regression tests for defects found in the
 * December 2026 readiness audit, and property-style invariants run over
 * seeded random inputs (no extra dependency; the seed makes failures
 * reproducible).
 */
import { describe, expect, it } from "vitest";
import {
  addMinutes,
  assessRisk,
  classifyRisk,
  DEFAULT_ENGINE_CONFIG,
  emptyAlertMemory,
  estimateTransfer,
  evaluateAlerts,
  findStation,
  invalidObservationReason,
  isNewer,
  latestObservation,
  normaliseObservation,
  RISK_ORDER,
  validateLayout,
  type AlertMemory,
  type Journey,
  type RiskState,
  type StationLayout,
  type TrainObservation,
} from "../src";

const NOW = "2026-12-18T06:00:00.000Z";
const PRYJ = findStation("PRYJ")!;

function journey(overrides: Partial<Journey> = {}): Journey {
  return {
    id: "jrn_audit",
    firstTrain: {
      number: "12417",
      name: "Prayagraj Express",
      boardingStation: { code: "NDLS", name: "New Delhi" },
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
    isDemo: false,
    ...overrides,
  };
}

let seq = 0;
function obs(delay: number, observedMinutesAgo: number, extra: Partial<TrainObservation> = {}, now = NOW): TrainObservation {
  seq += 1;
  const at = addMinutes(now, -observedMinutesAgo);
  return {
    observationId: `obs_a${seq}`,
    journeyId: "jrn_audit",
    kind: "ARRIVAL_STATUS",
    trainNumber: "12417",
    stationCode: "PRYJ",
    delayMinutes: delay,
    observedAt: at,
    receivedAt: at,
    dataSource: "LIVE_PROVIDER",
    ...extra,
  };
}

/** Deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

const CONF = { HIGH: 2, MEDIUM: 1, LOW: 0 } as const;

function assess(j: Journey, observations: TrainObservation[], now = NOW, previousState: RiskState | null = null, layout: StationLayout | undefined = PRYJ) {
  return assessRisk({ journey: j, observations, layout, now, previousState });
}

describe("risk boundaries (defaults: CLEAR >= 15, WATCH >= 6, AT_RISK >= 0)", () => {
  it.each([
    [15, "CLEAR"],
    [14, "WATCH"],
    [6, "WATCH"],
    [5, "AT_RISK"],
    [0, "AT_RISK"],
    [-1, "CRITICAL"],
  ] as const)("buffer %i -> %s", (buffer, state) => {
    expect(classifyRisk(buffer, null)).toBe(state);
  });

  it("needs threshold + hysteresis to step down, and escalates at once", () => {
    expect(classifyRisk(8, "AT_RISK")).toBe("AT_RISK"); // 6 + 3 not reached
    expect(classifyRisk(9, "AT_RISK")).toBe("WATCH");
    expect(classifyRisk(17, "WATCH")).toBe("WATCH"); // 15 + 3 not reached
    expect(classifyRisk(18, "WATCH")).toBe("CLEAR");
    expect(classifyRisk(-1, "CLEAR")).toBe("CRITICAL");
  });
});

describe("observation validation (regression)", () => {
  it("rejects an invalid timestamp with a reason instead of throwing", () => {
    const bad = obs(10, 0, { observedAt: "not-a-date" });
    expect(invalidObservationReason(bad)).toMatch(/Invalid observedAt/);
    expect(() => normaliseObservation(bad, [])).not.toThrow();
    expect(normaliseObservation(bad, []).accepted).toBe(false);
  });

  it("rejects an observation dated in the future, which would otherwise block newer ones", () => {
    const future = obs(10, 0, { observedAt: addMinutes(NOW, 30), receivedAt: NOW });
    expect(normaliseObservation(future, []).accepted).toBe(false);
    // allows a small clock skew
    const skew = obs(10, 0, { observedAt: addMinutes(NOW, 1), receivedAt: NOW });
    expect(normaliseObservation(skew, []).accepted).toBe(true);
  });

  it("ignores invalid stored observations when picking the latest", () => {
    const good = obs(5, 3);
    const bad = obs(40, 0, { observedAt: "garbage" });
    expect(latestObservation([good, bad], "ARRIVAL_STATUS")?.observationId).toBe(good.observationId);
  });
});

describe("arrival window (regression: missing data must never imply arrival)", () => {
  it("never lets the latest likely arrival fall before now without a confirmed arrival", () => {
    const j = journey();
    // Last update 2 h ago said 0 min late; scheduled arrival was 30 min ago.
    const late = addMinutes(NOW, 108); // past the old late edge (arrival + 45), before departure
    const a = assess(j, [obs(0, 30, {}, NOW)], late);
    expect(Date.parse(a.arrival.latest)).toBeGreaterThanOrEqual(Date.parse(late));
    expect(a.uncertain).toBe(true);
    expect(a.confidence).toBe("LOW");
  });

  it("treats a provider-confirmed arrival as fact", () => {
    const j = journey();
    const arrivedAt = addMinutes(NOW, 70);
    const now = addMinutes(NOW, 75);
    const a = assess(j, [obs(10, 0, { arrivedAt, observedAt: arrivedAt, receivedAt: arrivedAt })], now);
    expect(a.arrivalConfirmed).toBe(true);
    expect(a.arrival.expected).toBe(arrivedAt);
    expect(a.planningArrival).toBe("expected");
  });

  it("keeps earliest <= expected <= latest for random inputs", () => {
    const r = rng(11);
    for (let i = 0; i < 400; i++) {
      const now = addMinutes(NOW, int(r, -30, 105));
      const age = int(r, 0, 120);
      const list = r() < 0.15 ? [] : [obs(int(r, -10, 180), age, {}, now)];
      const a = assess(journey(), list, now);
      const [e, x, l] = [a.arrival.earliest, a.arrival.expected, a.arrival.latest].map(Date.parse);
      expect(e).toBeLessThanOrEqual(x!);
      expect(x).toBeLessThanOrEqual(l!);
    }
  });
});

describe("stale data is never presented as confidently safe (regression)", () => {
  it("a CLEAR result on stale data says updates are missing", () => {
    const j = journey({ secondTrain: { ...journey().secondTrain, scheduledDeparture: addMinutes(NOW, 200) } });
    const a = assess(j, [obs(0, 60)]);
    expect(a.freshness).toBe("STALE");
    expect(a.state).toBe("CLEAR");
    expect(a.confidence).toBe("LOW");
    expect(a.headline).toMatch(/updates are missing/);
  });

  it("no observation at all is LOW confidence and uncertain", () => {
    const a = assess(journey(), []);
    expect(a.confidence).toBe("LOW");
    expect(a.uncertain).toBe(true);
    expect(a.arrival.basis).toBe("schedule-only");
  });
});

describe("station graph validation (regression)", () => {
  const withEdge = (edge: Partial<StationLayout["edges"][number]>): StationLayout => ({
    ...PRYJ,
    edges: [...PRYJ.edges, { from: PRYJ.edges[0]!.from, to: PRYJ.edges[0]!.to, minutes: 1, kind: "walkway", stepFree: true, ...edge }],
  });

  it("accepts the bundled layouts", () => {
    expect(validateLayout(PRYJ)).toEqual([]);
  });

  it.each([
    ["negative", { minutes: -5 }],
    ["not a number", { minutes: Number.NaN }],
    ["unknown node", { to: "NOPE" }],
  ] as const)("rejects a %s edge and falls back to the conservative default", (_n, edge) => {
    const bad = withEdge(edge);
    expect(validateLayout(bad).length).toBeGreaterThan(0);
    const t = estimateTransfer({ layout: bad, arrivalPlatform: "4", departurePlatform: "7", stepFree: false, walkingPace: "normal" });
    expect(t.basis).toBe("station-default");
    expect(t.uncertain).toBe(true);
    expect(t.layoutRejected).toBeTruthy();
    expect(t.minutes).toBeGreaterThanOrEqual(DEFAULT_ENGINE_CONFIG.transfer.defaultStationTransferMinutes);
  });

  it("an unknown platform is never quicker than any known pair", () => {
    const unknown = estimateTransfer({ layout: PRYJ, arrivalPlatform: undefined, departurePlatform: "7", stepFree: false, walkingPace: "normal" });
    for (const p of PRYJ.nodes.filter((n) => n.isPlatform)) {
      const known = estimateTransfer({ layout: PRYJ, arrivalPlatform: p.id, departurePlatform: "7", stepFree: false, walkingPace: "normal" });
      expect(unknown.minutes).toBeGreaterThanOrEqual(known.minutes);
    }
  });
});

/** Run a sequence of buffers through the alert engine by varying train 1's delay. */
function runDelays(delays: number[], stepMinutes = 2) {
  const j = journey();
  let memory: AlertMemory = emptyAlertMemory();
  let previous: RiskState | null = null;
  const sent: string[] = [];
  delays.forEach((d, i) => {
    const now = addMinutes(NOW, i * stepMinutes);
    const a = assessRisk({ journey: j, observations: [obs(d, 0, {}, now)], layout: PRYJ, now, previousState: previous });
    const r = evaluateAlerts({ journey: j, assessment: a, memory, now, trigger: "observation" });
    for (const d2 of r.decisions) if (d2.notify) sent.push(`${d2.alertType}:${a.state}`);
    memory = r.memory;
    previous = a.state;
  });
  return { sent, memory };
}

describe("alert flapping (regression)", () => {
  it("going stale while the risk rises sends one message, not two", () => {
    const j = journey();
    const first = assess(j, [obs(0, 0)]);
    const r0 = evaluateAlerts({ journey: j, assessment: first, memory: emptyAlertMemory(), now: NOW, trigger: "observation" });
    const later = addMinutes(NOW, 40);
    const a = assess(j, [obs(0, 0)], later, first.state);
    expect(a.freshness).toBe("STALE");
    const r = evaluateAlerts({ journey: j, assessment: a, memory: r0.memory, now: later, trigger: "monitoring-tick" });
    expect(r.decisions.filter((d) => d.notify).length).toBeLessThanOrEqual(1);
    expect(r.memory.staleWarningActive).toBe(true);
  });

  it("a buffer oscillating across WATCH/AT_RISK does not send alternating alerts", () => {
    // Find delays that give AT_RISK and a WATCH clear of hysteresis.
    const j = journey();
    const stateFor = (d: number) => assessRisk({ journey: j, observations: [obs(d, 0)], layout: PRYJ, now: NOW, previousState: null });
    let atRisk = -1;
    let watch = -1;
    for (let d = 0; d < 60; d++) {
      const a = stateFor(d);
      if (watch < 0 && a.state === "WATCH" && a.bufferMinutes >= 9) watch = d;
      if (a.state === "AT_RISK") { atRisk = d; break; }
    }
    expect(atRisk).toBeGreaterThan(0);
    expect(watch).toBeGreaterThanOrEqual(0);
    const { sent } = runDelays([watch, atRisk, watch, atRisk, watch, atRisk, watch, atRisk]);
    const escalations = sent.filter((s) => s.startsWith("RISK_ESCALATED"));
    const recoveries = sent.filter((s) => s.startsWith("CONNECTION_RECOVERED"));
    expect(escalations.length).toBe(1);
    expect(recoveries.length).toBe(0);
  });

  it("a recovery that holds is announced once", () => {
    const j = journey();
    let atRisk = -1;
    let clear = -1;
    for (let d = 0; d < 60; d++) {
      const a = assessRisk({ journey: j, observations: [obs(d, 0)], layout: PRYJ, now: NOW, previousState: null });
      if (clear < 0 && a.state === "CLEAR" && a.bufferMinutes >= 18) clear = d;
      if (a.state === "AT_RISK") { atRisk = d; break; }
    }
    const { sent } = runDelays([clear, atRisk, clear, clear, clear, clear]);
    expect(sent.filter((s) => s.startsWith("CONNECTION_RECOVERED"))).toEqual(["CONNECTION_RECOVERED:CLEAR"]);
  });

  it("the stale-data alert key does not depend on how old the data is", () => {
    // A wide connection, so the risk doesn't rise and the stale notice is sent on its own.
    const j = journey({ secondTrain: { ...journey().secondTrain, scheduledDeparture: addMinutes(NOW, 260) } });
    j.firstTrain.scheduledArrival = addMinutes(NOW, 150);
    const o = obs(0, 5);
    const first = assess(j, [o]);
    const r0 = evaluateAlerts({ journey: j, assessment: first, memory: emptyAlertMemory(), now: NOW, trigger: "observation" });
    const keys = [40, 41].map((m) => {
      const now = addMinutes(NOW, m);
      const a = assess(j, [o], now, first.state);
      return evaluateAlerts({ journey: j, assessment: a, memory: r0.memory, now, trigger: "monitoring-tick" })
        .decisions.find((d) => d.alertType === "DATA_STALE")?.deduplicationKey;
    });
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toBe(keys[1]);
  });
});

describe("invariants over seeded random inputs", () => {
  it("1. more delay never improves the buffer or lowers the risk", () => {
    const r = rng(1);
    for (let i = 0; i < 300; i++) {
      const age = int(r, 0, 40);
      const d = int(r, -5, 120);
      const k = int(r, 1, 60);
      const a = assess(journey(), [obs(d, age)]);
      const b = assess(journey(), [obs(d + k, age)]);
      expect(b.bufferMinutes).toBeLessThanOrEqual(a.bufferMinutes);
      expect(b.bufferAtExpectedMinutes).toBeLessThanOrEqual(a.bufferAtExpectedMinutes);
      expect(RISK_ORDER[b.state]).toBeGreaterThanOrEqual(RISK_ORDER[a.state]);
    }
  });

  it("2. more transfer time never improves feasibility", () => {
    const r = rng(2);
    for (let i = 0; i < 300; i++) {
      const d = int(r, 0, 80);
      const extra = int(r, 0, 20);
      const more = int(r, 1, 20);
      const a = assess(journey({ transferDelayMinutes: extra }), [obs(d, 1)]);
      const b = assess(journey({ transferDelayMinutes: extra + more }), [obs(d, 1)]);
      expect(b.transfer.minutes).toBeGreaterThan(a.transfer.minutes);
      expect(b.bufferMinutes).toBeLessThanOrEqual(a.bufferMinutes);
      expect(RISK_ORDER[b.state]).toBeGreaterThanOrEqual(RISK_ORDER[a.state]);
    }
  });

  it("3. older observations never replace newer ones, in any delivery order", () => {
    const r = rng(3);
    for (let i = 0; i < 200; i++) {
      const n = int(r, 2, 8);
      const all = Array.from({ length: n }, () => obs(int(r, 0, 90), int(r, 0, 60)));
      // shuffle, and deliver some twice
      const delivery = [...all, ...all.filter(() => r() < 0.3)].sort(() => r() - 0.5);
      const stored: TrainObservation[] = [];
      for (const o of delivery) if (normaliseObservation(o, stored).accepted) stored.push(o);
      const newest = all.reduce((best, o) => (isNewer(o, best) ? o : best));
      expect(latestObservation(stored, "ARRIVAL_STATUS")?.observedAt).toBe(newest.observedAt);
      expect(new Set(stored.map((o) => o.observationId)).size).toBe(stored.length);
    }
  });

  it("4. evaluating the same state again never repeats an alert, and keys are stable", () => {
    const r = rng(4);
    for (let i = 0; i < 200; i++) {
      const j = journey();
      const a = assess(j, [obs(int(r, 0, 90), int(r, 0, 30))]);
      const m0 = emptyAlertMemory();
      const first = evaluateAlerts({ journey: j, assessment: a, memory: m0, now: NOW, trigger: "observation" });
      const again = evaluateAlerts({ journey: j, assessment: a, memory: first.memory, now: NOW, trigger: "observation" });
      expect(again.decisions.filter((d) => d.notify)).toEqual([]);
      const replay = evaluateAlerts({ journey: j, assessment: a, memory: m0, now: NOW, trigger: "observation" });
      expect(replay.decisions.map((d) => d.deduplicationKey)).toEqual(first.decisions.map((d) => d.deduplicationKey));
    }
  });

  it("5. older data never raises confidence or improves the planning buffer", () => {
    const r = rng(5);
    for (let i = 0; i < 300; i++) {
      const d = int(r, 0, 80);
      const age = int(r, 0, 50);
      const older = age + int(r, 1, 40);
      const a = assess(journey(), [obs(d, age)]);
      const b = assess(journey(), [obs(d, older)]);
      expect(CONF[b.confidence]).toBeLessThanOrEqual(CONF[a.confidence]);
      expect(b.bufferMinutes).toBeLessThanOrEqual(a.bufferMinutes);
    }
  });

  it("6. a platform change recalculates the transfer and raises a notice", () => {
    const j = journey();
    const a = assess(j, [obs(5, 1)]);
    const first = evaluateAlerts({ journey: j, assessment: a, memory: emptyAlertMemory(), now: NOW, trigger: "observation" });
    for (const p of PRYJ.nodes.filter((n) => n.isPlatform && n.id !== "4")) {
      const b = assess(j, [obs(5, 1), obs(5, 0, { platform: p.id })], NOW, a.state);
      expect(b.currentArrivalPlatform).toBe(p.id);
      expect(b.transfer.fromPlatform).toBe(p.id);
      const r2 = evaluateAlerts({ journey: j, assessment: b, memory: first.memory, now: NOW, trigger: "observation" });
      expect(r2.decisions.some((d) => d.alertType === "PLATFORM_CHANGED" && d.notify)).toBe(true);
    }
  });

  it("8. the numbers in the passenger text are the engine's numbers", () => {
    const r = rng(8);
    for (let i = 0; i < 200; i++) {
      const a = assess(journey(), [obs(int(r, 0, 90), int(r, 0, 30))]);
      const last = a.reasons[a.reasons.length - 1]!;
      expect(last).toContain(`${Math.abs(a.bufferMinutes)} min`);
      if (a.transfer.basis === "platforms") {
        expect(a.reasons.join(" ")).toContain(`takes about ${a.transfer.minutes} min`);
      }
    }
  });
});
