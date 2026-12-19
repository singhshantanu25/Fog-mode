/**
 * Phase 3 audit cases D (station graph), E (buffer arithmetic) and F
 * (configurable thresholds), written as the audit request lists them.
 *
 * The station graph here is a SYNTHETIC TEST FIXTURE, not a real station.
 * Its minutes are chosen so the arithmetic is easy to check by hand; they
 * are not claims about any real station's transfer times.
 */
import { describe, expect, it } from "vitest";
import {
  addMinutes,
  assessRisk,
  classifyFreshness,
  DEFAULT_ENGINE_CONFIG,
  estimateTransfer,
  type EngineConfig,
  type Journey,
  type StationLayout,
  type TrainObservation,
  whatIfExtraDelay,
  emptyAlertMemory,
  evaluateAlerts,
} from "../src";

const PLATFORMS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

/** Synthetic: every platform joins one footbridge; platform n is n minutes from it.
 *  Only platforms 1 and 2 have a lift, so step-free routes exist only between them. */
const SYNTHETIC: StationLayout = {
  code: "TEST",
  name: "Synthetic test station",
  isDemoLayout: true,
  nodes: [
    ...PLATFORMS.map((p) => ({ id: p, label: `Platform ${p}`, isPlatform: true })),
    { id: "FOB", label: "Footbridge", isPlatform: false },
  ],
  edges: [
    ...PLATFORMS.map((p) => ({ from: p, to: "FOB", minutes: Number(p), kind: "footbridge" as const, stepFree: false })),
    { from: "1", to: "FOB", minutes: 2, kind: "lift" as const, stepFree: true },
    { from: "2", to: "FOB", minutes: 3, kind: "lift" as const, stepFree: true },
  ],
};

const CROWD = DEFAULT_ENGINE_CONFIG.transfer.crowdBufferMinutes; // 2
const DEFAULT_STATION = DEFAULT_ENGINE_CONFIG.transfer.defaultStationTransferMinutes; // 12

const t = (from?: string, to?: string, stepFree = false, layout: StationLayout | undefined = SYNTHETIC) =>
  estimateTransfer({ layout, arrivalPlatform: from, departurePlatform: to, stepFree, walkingPace: "normal" });

describe("Phase 3D: platform transfer graph (synthetic fixture)", () => {
  it("P1 -> P2 takes the shortest path over the footbridge", () => {
    const r = t("1", "2");
    expect(r.walkingMinutes).toBe(3); // 1 + 2
    expect(r.minutes).toBe(3 + CROWD);
    expect(r.basis).toBe("platforms");
    expect(r.uncertain).toBe(false);
  });

  it("P1 -> P9 is longer than P1 -> P2", () => {
    const r = t("1", "9");
    expect(r.walkingMinutes).toBe(10); // 1 + 9
    expect(r.minutes).toBeGreaterThan(t("1", "2").minutes);
  });

  it("same platform needs no walking, only the crowd allowance", () => {
    const r = t("4", "4");
    expect(r.walkingMinutes).toBe(0);
    expect(r.minutes).toBe(CROWD);
  });

  it("unknown destination platform takes the worst case and is marked uncertain", () => {
    const r = t("1", undefined);
    expect(r.walkingMinutes).toBe(10); // worst is platform 9
    expect(r.basis).toBe("station-worst-case");
    expect(r.uncertain).toBe(true);
  });

  it("a platform number the graph doesn't have is treated as unknown, not as quick", () => {
    const r = t("1", "14");
    expect(r.uncertain).toBe(true);
    expect(r.walkingMinutes).toBe(10);
  });

  it("missing graph uses the conservative station default and says so", () => {
    const r = estimateTransfer({ layout: undefined, arrivalPlatform: "1", departurePlatform: "2", stepFree: false, walkingPace: "normal" });
    expect(r.walkingMinutes).toBe(DEFAULT_STATION);
    expect(r.basis).toBe("station-default");
    expect(r.uncertain).toBe(true);
  });

  it("no feasible step-free path falls back to twice the station default, never a quick route", () => {
    const r = t("1", "9", true);
    expect(r.walkingMinutes).toBe(DEFAULT_STATION * 2);
    expect(r.uncertain).toBe(true);
  });

  it("a step-free path that exists is used (P1 -> P2 by lifts)", () => {
    const r = t("1", "2", true);
    expect(r.walkingMinutes).toBe(5); // 2 + 3
    expect(r.uncertain).toBe(false);
  });

  it("a platform change to a farther platform raises the transfer and lowers the buffer", () => {
    const now = "2026-12-20T03:00:00.000Z";
    const before = assessAt(now, { arrival: 60, departure: 110, from: "1", to: "2" }, [fresh(now, 0)]);
    const after = assessAt(now, { arrival: 60, departure: 110, from: "1", to: "9" }, [fresh(now, 0)]);
    expect(after.transfer.minutes - before.transfer.minutes).toBe(7);
    expect(before.bufferMinutes - after.bufferMinutes).toBe(7);
  });
});

function journeyAt(now: string, p: { arrival: number; departure: number; from?: string; to?: string; safety?: number }): Journey {
  return {
    id: "jrn_phase3",
    firstTrain: { number: "12417", name: "Train A", boardingStation: { code: "NDLS", name: "New Delhi" }, scheduledArrival: addMinutes(now, p.arrival) },
    transferStation: { code: "TEST", name: "Synthetic test station" },
    secondTrain: { number: "15159", name: "Train B", destination: { code: "BSB", name: "Varanasi Jn" }, scheduledDeparture: addMinutes(now, p.departure) },
    expectedArrivalPlatform: p.from ?? "1",
    expectedDeparturePlatform: p.to ?? "2",
    preferences: {
      stepFree: false,
      walkingPace: "normal",
      safetyBufferMinutes: p.safety ?? 5,
      notifications: { emailEnabled: false, smsEnabled: false, smsConsent: false },
    },
    status: "MONITORING",
    createdAt: now,
    updatedAt: now,
    isDemo: false,
  } as Journey;
}

function fresh(now: string, delay: number): TrainObservation {
  return {
    observationId: `obs_p3_${delay}_${now}`,
    journeyId: "jrn_phase3",
    kind: "ARRIVAL_STATUS",
    trainNumber: "12417",
    stationCode: "TEST",
    delayMinutes: delay,
    observedAt: now,
    receivedAt: now,
    dataSource: "LIVE_PROVIDER",
  };
}

function assessAt(now: string, p: Parameters<typeof journeyAt>[1], observations: TrainObservation[], config?: EngineConfig) {
  return assessRisk({ journey: journeyAt(now, p), observations, layout: SYNTHETIC, now, previousState: null, config });
}

describe("Phase 3E: buffer = departure - predicted arrival - transfer - safety", () => {
  const now = "2026-12-20T03:00:00.000Z";
  // P1 -> P2 transfer is 3 walking + 2 crowd = 5 min; safety is 5 min. So the
  // gap between arrival and departure is buffer + 10.
  it.each([
    [30, "CLEAR"],
    [15, "CLEAR"],
    [5, "AT_RISK"],
    [0, "AT_RISK"],
    [-7, "CRITICAL"],
  ] as const)("buffer %i min -> %s", (buffer, state) => {
    const a = assessAt(now, { arrival: 60, departure: 60 + 10 + buffer }, [fresh(now, 0)]);
    expect(a.transfer.minutes).toBe(5);
    expect(a.bufferMinutes).toBe(buffer);
    expect(a.state).toBe(state);
  });

  it("arrival after the connecting departure is CRITICAL with a negative buffer", () => {
    const a = assessAt(now, { arrival: 60, departure: 70 }, [fresh(now, 30)]); // arrives at +90, leaves at +70
    expect(a.bufferMinutes).toBe(70 - 90 - 10);
    expect(a.state).toBe("CRITICAL");
  });

  it("works on UTC instants, so the result doesn't depend on the host time zone", () => {
    // 08:30 IST is 03:00 UTC; the same instant written with an offset gives the same answer.
    const utc = assessAt("2026-12-20T03:00:00.000Z", { arrival: 60, departure: 100 }, [fresh("2026-12-20T03:00:00.000Z", 0)]);
    const ist = assessAt(new Date("2026-12-20T08:30:00+05:30").toISOString(), { arrival: 60, departure: 100 }, [fresh("2026-12-20T03:00:00.000Z", 0)]);
    expect(ist.bufferMinutes).toBe(utc.bufferMinutes);
    expect(utc.bufferMinutes).toBe(30);
  });

  it("handles a connection that crosses midnight IST", () => {
    // 23:30 IST on 20 Dec; arrival 23:50 IST, departure 00:40 IST on 21 Dec.
    const late = "2026-12-20T18:00:00.000Z";
    const a = assessAt(late, { arrival: 20, departure: 70 }, [fresh(late, 0)]);
    expect(a.bufferMinutes).toBe(40);
    expect(a.state).toBe("CLEAR");
  });
});

describe("Phase 3F: thresholds are configuration, not constants", () => {
  const now = "2026-12-20T03:00:00.000Z";
  it("the same 18 min buffer is CLEAR by default and WATCH when CLEAR needs 20", () => {
    const strict: EngineConfig = { ...DEFAULT_ENGINE_CONFIG, risk: { ...DEFAULT_ENGINE_CONFIG.risk, clearMinBuffer: 20 } };
    const p = { arrival: 60, departure: 60 + 10 + 18 };
    expect(assessAt(now, p, [fresh(now, 0)]).state).toBe("CLEAR");
    expect(assessAt(now, p, [fresh(now, 0)], strict).state).toBe("WATCH");
  });

  it("freshness limits are configurable too (floored at the polling interval + 3 min)", () => {
    // The limits never go below interval + 3 (fresh) and 2 x interval + 3 (aging),
    // so data is not called stale before the next poll was even due.
    const tight: EngineConfig = {
      ...DEFAULT_ENGINE_CONFIG,
      freshness: { freshMaxMinutes: 1, agingMaxMinutes: 2 },
      monitoring: { schedule: [[Number.NEGATIVE_INFINITY, 1]], liveChecksStartMinutes: 240 },
    };
    const old = { ...fresh(addMinutes(now, -10), 0) };
    expect(assessAt(now, { arrival: 300, departure: 400 }, [old], tight).freshness).toBe("STALE");
  });
});

describe("Phase 3A: observation freshness at the ages the audit names", () => {
  it.each([
    // age, polling interval, expected
    [0, 5, "FRESH"],
    [10, 5, "AGING"], // final hour, 5-min polls: fresh < 8, aging < 18
    [20, 5, "STALE"],
    [10, 15, "FRESH"], // 15-min polls: fresh < 18, aging < 33
    [20, 15, "AGING"],
    [40, 15, "STALE"],
  ] as const)("%i min old with %i-min polling -> %s", (age, interval, expected) => {
    expect(classifyFreshness(age, DEFAULT_ENGINE_CONFIG, interval)).toBe(expected);
  });

  it("no observation at all is STALE", () => {
    expect(classifyFreshness(null)).toBe("STALE");
  });
});

describe("what-if delay for the assistant (engine-computed)", () => {
  const now = "2026-12-20T03:00:00.000Z";
  it("30 more minutes takes exactly 30 off the buffer and reclassifies", () => {
    const a = assessAt(now, { arrival: 60, departure: 60 + 10 + 25 }, [fresh(now, 0)]);
    expect(a.bufferMinutes).toBe(25);
    const w = whatIfExtraDelay(a, 30)!;
    expect(w.spareMinutes).toBe(-5);
    expect(w.riskState).toBe("CRITICAL");
  });
});

describe("check-schedule wording (live test on 19 Dec found a false promise)", () => {
  it("doesn't promise 15-minute checks for a journey days away", () => {
    const now = "2026-12-20T03:00:00.000Z";
    const far = assessAt(now, { arrival: 3 * 24 * 60, departure: 3 * 24 * 60 + 50 }, []);
    expect(far.recommendedAction).toMatch(/Live checks start 4 hours before your connecting train leaves/);
    const soon = assessAt(now, { arrival: 60, departure: 110 }, []);
    expect(soon.recommendedAction).not.toMatch(/Live checks start/);
  });
});

describe("connecting train's own delay (decided 19 Dec after the live test)", () => {
  const now = "2026-12-20T03:00:00.000Z";
  const dep = (delay: number, minutesAgo = 0, platform?: string): TrainObservation => ({
    observationId: `obs_dep_${delay}_${minutesAgo}_${platform ?? "-"}`,
    journeyId: "jrn_phase3",
    kind: "DEPARTURE_PLATFORM",
    trainNumber: "15159",
    stationCode: "TEST",
    delayMinutes: delay,
    platform,
    observedAt: addMinutes(now, -minutesAgo),
    receivedAt: addMinutes(now, -minutesAgo),
    dataSource: "LIVE_PROVIDER",
  });
  // The live case: first train 81 min late, connection timetabled 70 min after its
  // arrival, connecting train reported 115 min late.
  const live = { arrival: 120, departure: 190 };

  it("without the connecting train's delay the live case looks lost", () => {
    const a = assessAt(now, live, [fresh(now, 81)]);
    expect(a.state).toBe("CRITICAL");
    expect(a.departure?.basis).toBe("timetable");
  });

  it("with a fresh report it counts the delay beyond 15 min, capped at 60, and says so", () => {
    const a = assessAt(now, live, [fresh(now, 81), dep(115)]);
    expect(a.departure).toMatchObject({ reportedDelayMinutes: 115, creditedDelayMinutes: 60, basis: "live-delay" });
    expect(a.departure!.planned).toBe(addMinutes(now, 190 + 60));
    expect(a.state).not.toBe("CRITICAL");
    expect(a.reasons.join(" ")).toMatch(/reported 115 min late\. We count 60 min/);
    expect(a.recommendedAction).toMatch(/counts on train 15159 leaving about 60 min late/);
  });

  it("a small reported delay is not counted (the train may make it up)", () => {
    const a = assessAt(now, live, [fresh(now, 81), dep(12)]);
    expect(a.departure).toMatchObject({ creditedDelayMinutes: 0, basis: "timetable" });
    expect(a.departure!.planned).toBe(addMinutes(now, 190));
  });

  it("an old report is not counted", () => {
    const a = assessAt(now, live, [fresh(now, 81), dep(115, 60)]);
    expect(a.departure?.basis).toBe("timetable");
    expect(a.state).toBe("CRITICAL");
  });

  it("never plans a departure before the timetable, and more delay never shrinks the buffer", () => {
    let last = -Infinity;
    for (const d of [0, 10, 15, 16, 40, 75, 200]) {
      const a = assessAt(now, live, [fresh(now, 30), dep(d)]);
      expect(Date.parse(a.departure!.planned)).toBeGreaterThanOrEqual(Date.parse(a.departure!.scheduled));
      expect(a.bufferMinutes).toBeGreaterThanOrEqual(last);
      last = a.bufferMinutes;
    }
  });

  it("keeps the platform from an earlier report when a later one only has a delay", () => {
    const a = assessAt(now, live, [fresh(now, 0), dep(0, 5, "9"), dep(40, 0)]);
    expect(a.currentDeparturePlatform).toBe("9");
  });

  it("alerts based on the connecting train's delay say they depend on it", () => {
    const first = assessAt(now, live, [fresh(now, 0)]);
    const { memory } = evaluateAlerts({ journey: journeyAt(now, live), assessment: first, memory: emptyAlertMemory(), now, trigger: "observation" });
    const later = assessAt(now, live, [fresh(now, 81), dep(115)]);
    const out = evaluateAlerts({ journey: journeyAt(now, live), assessment: later, memory, now, trigger: "observation" });
    const sent = out.decisions.filter((d) => d.notify);
    expect(sent.length).toBeGreaterThan(0);
    for (const d of sent) expect(d.message).toMatch(/counts on train 15159/);
  });
});

describe("same platform needs no station map (live test, 19 Dec afternoon)", () => {
  it("both trains at platform 5 with no layout: no crossing, only the crowd allowance", () => {
    const r = estimateTransfer({ layout: undefined, arrivalPlatform: "5", departurePlatform: "5", stepFree: true, walkingPace: "relaxed" });
    expect(r.walkingMinutes).toBe(0);
    expect(r.minutes).toBe(CROWD);
    expect(r.basis).toBe("platforms");
    expect(r.uncertain).toBe(false);
  });
  it("different platforms with no layout still use the conservative default", () => {
    const r = estimateTransfer({ layout: undefined, arrivalPlatform: "5", departurePlatform: "6", stepFree: false, walkingPace: "normal" });
    expect(r.walkingMinutes).toBe(DEFAULT_STATION);
    expect(r.uncertain).toBe(true);
  });
  it("the reason says there's no platform to cross", () => {
    const now = "2026-12-20T03:00:00.000Z";
    const a = assessAt(now, { arrival: 60, departure: 110, from: "5", to: "5" }, [fresh(now, 0)]);
    expect(a.reasons.join(" ")).toMatch(/Both trains use platform 5/);
  });
});
