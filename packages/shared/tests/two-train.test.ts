/**
 * Two-train risk: both trains' live reports feed the verdict.
 *
 * SYNTHETIC TEST FIXTURE: invented trains 90001/90002 and station XC.
 * No station map is used, so the change takes the cautious default
 * (12 min walk + 2 min crowd = 14 min); safety margin 5 min.
 * Timetable: 90001 arrives XC 10:00 IST, 90002 leaves 10:40 IST (40 min gap),
 * so on time: 40 - 14 - 5 = 21 min spare.
 */
import { describe, expect, it } from "vitest";
import {
  addMinutes,
  assessRisk,
  emptyAlertMemory,
  evaluateAlerts,
  normaliseObservation,
  type Journey,
  type RunStatus,
  type TrainObservation,
} from "../src";

const ARR = "2026-12-23T04:30:00.000Z"; // 10:00 IST
const DEP = "2026-12-23T05:10:00.000Z"; // 10:40 IST

const journey: Journey = {
  id: "jrn_two",
  firstTrain: { number: "90001", name: "Fixture One", boardingStation: { code: "XA", name: "Alpha" }, scheduledArrival: ARR },
  transferStation: { code: "XC", name: "Charlie Jn" },
  secondTrain: { number: "90002", name: "Fixture Two", destination: { code: "XF", name: "Foxtrot" }, scheduledDeparture: DEP },
  preferences: { stepFree: false, walkingPace: "normal", safetyBufferMinutes: 5, notifications: { emailEnabled: false, smsEnabled: false, smsConsent: false } },
  status: "MONITORING",
  createdAt: "2026-12-22T00:00:00.000Z",
  updatedAt: "2026-12-22T00:00:00.000Z",
  isDemo: false,
};

let n = 0;
const base = (at: string): Pick<TrainObservation, "observedAt" | "receivedAt" | "dataSource" | "journeyId"> => ({
  observedAt: at,
  receivedAt: at,
  dataSource: "LIVE_PROVIDER",
  journeyId: journey.id,
});
const arrival = (delay: number, at: string, extra: Partial<TrainObservation> = {}): TrainObservation => ({
  observationId: `a${n++}`, kind: "ARRIVAL_STATUS", trainNumber: "90001", stationCode: "XC", delayMinutes: delay, ...base(at), ...extra,
});
const departure = (delay: number, at: string, platform?: string): TrainObservation => ({
  observationId: `d${n++}`, kind: "DEPARTURE_PLATFORM", trainNumber: "90002", stationCode: "XC", delayMinutes: delay, platform, ...base(at),
});
const run = (train: "90001" | "90002", status: RunStatus, at: string, departedAt?: string): TrainObservation => ({
  observationId: `r${n++}`, kind: "RUN_STATUS", trainNumber: train, stationCode: "XC", delayMinutes: 0, runStatus: status, departedAt, ...base(at),
});

const NOW = "2026-12-23T03:30:00.000Z"; // 09:00 IST, an hour before arrival
const assess = (observations: TrainObservation[], now = NOW) => assessRisk({ journey, observations, now, previousState: null });

describe("two-train risk", () => {
  it("both on time: clear, with the spare time from the timetable", () => {
    const a = assess([arrival(0, NOW), run("90001", "RUNNING", NOW), run("90002", "RUNNING", NOW)]);
    expect(a.state).toBe("CLEAR");
    expect(a.bufferMinutes).toBe(21);
    expect(a.disruption).toBeUndefined();
  });

  it("first train delayed: the spare time shrinks by the delay", () => {
    const a = assess([arrival(15, NOW)]);
    expect(a.bufferMinutes).toBe(6);
    expect(a.state).toBe("WATCH");
  });

  it("second train delayed: only the delay beyond the make-up allowance is counted", () => {
    // 15 min late first train; second reported 25 late -> credit 25 - 15 = 10.
    const a = assess([arrival(15, NOW), departure(25, NOW)]);
    expect(a.departure?.creditedDelayMinutes).toBe(10);
    expect(a.bufferMinutes).toBe(16);
  });

  it("both delayed by the same amount is not treated as safe: the credit is partial", () => {
    const a = assess([arrival(30, NOW), departure(30, NOW)]);
    // 40 + 15 credited - 30 - 14 - 5 = 6: tighter than on time, not equal to it.
    expect(a.bufferMinutes).toBe(6);
    expect(a.state).toBe("WATCH");
  });

  it("second train cancelled: critical, said plainly", () => {
    const a = assess([arrival(0, NOW), run("90002", "CANCELLED", NOW)]);
    expect(a.state).toBe("CRITICAL");
    expect(a.uncertain).toBe(false);
    expect(a.disruption?.kind).toBe("SECOND_CANCELLED");
    expect(a.reasons[0]).toMatch(/90002 as cancelled/);
    expect(a.headline).toMatch(/connecting train is reported cancelled/);
  });

  it("second train diverted away from the change station: critical", () => {
    const a = assess([arrival(0, NOW), run("90002", "STATION_SKIPPED", NOW)]);
    expect(a.disruption?.kind).toBe("SECOND_SKIPS_STATION");
    expect(a.state).toBe("CRITICAL");
  });

  it("first train cancelled: critical", () => {
    expect(assess([run("90001", "CANCELLED", NOW)]).disruption?.kind).toBe("FIRST_CANCELLED");
  });

  it("second train already left before the first was expected: critical", () => {
    const now = "2026-12-23T05:15:00.000Z"; // 10:45 IST
    const a = assess([arrival(40, now), run("90002", "DEPARTED", now, DEP)], now);
    expect(a.disruption?.kind).toBe("SECOND_DEPARTED");
    expect(a.disruption?.message).toMatch(/left Charlie Jn at 10:40/);
  });

  it("second train left after the first arrived: not a missed connection", () => {
    const now = "2026-12-23T05:15:00.000Z";
    const a = assess([arrival(0, now, { arrivedAt: ARR }), run("90002", "DEPARTED", now, DEP)], now);
    expect(a.disruption).toBeUndefined();
  });

  it("a later RUNNING report withdraws a cancellation", () => {
    const later = addMinutes(NOW, 15);
    const a = assess([arrival(0, later), run("90002", "CANCELLED", NOW), run("90002", "RUNNING", later)], later);
    expect(a.disruption).toBeUndefined();
    expect(a.state).toBe("CLEAR");
  });

  it("stale second-train delay: back to the timetable departure, and says why", () => {
    const old = addMinutes(NOW, -40);
    const a = assess([arrival(15, NOW), departure(25, old)]);
    expect(a.departure?.basis).toBe("timetable");
    expect(a.reasons.join(" ")).toMatch(/update is old/);
  });

  it("missing observations: uncertain, never called safe or lost on the timetable alone", () => {
    const a = assess([]);
    expect(a.arrival.basis).toBe("schedule-only");
    expect(a.uncertain).toBe(true);
    expect(a.reasons.join(" ")).toMatch(/No status update for train 90001 yet/);
    expect(a.reasons.join(" ")).toMatch(/No live update for train 90002 yet/);
  });

  it("out-of-order and duplicate reports can't replace a newer one", () => {
    const newer = arrival(20, NOW);
    const older = arrival(5, addMinutes(NOW, -10));
    expect(normaliseObservation(older, [newer]).accepted).toBe(false);
    expect(normaliseObservation(newer, [newer]).accepted).toBe(false);
  });

  it("conflicting reports at the same time: the later-received one wins", () => {
    const first = arrival(10, NOW);
    const second = { ...arrival(25, NOW), receivedAt: addMinutes(NOW, 1) };
    expect(assess([first, second]).arrival.delayMinutes).toBe(25);
  });

  it("a cancellation is told once, urgently, and not repeated on the next check", () => {
    const told = evaluateAlerts({ journey, assessment: assess([arrival(0, NOW)]), memory: emptyAlertMemory(), now: NOW, trigger: "observation" });
    const a = assess([arrival(0, NOW), run("90002", "CANCELLED", NOW)]);
    const first = evaluateAlerts({ journey, assessment: a, memory: told.memory, now: NOW, trigger: "observation" });
    expect(first.decisions.map((d) => [d.alertType, d.title, d.urgent, d.notify])).toEqual([["CONNECTION_INFEASIBLE", "Connecting train cancelled", true, true]]);
    const again = evaluateAlerts({ journey, assessment: a, memory: first.memory, now: addMinutes(NOW, 15), trigger: "observation" });
    expect(again.decisions.filter((d) => d.alertType === "CONNECTION_INFEASIBLE")).toHaveLength(0);
  });

  it("a connecting train that left is told even after its timetable time", () => {
    const now = "2026-12-23T05:15:00.000Z";
    const told = evaluateAlerts({ journey, assessment: assess([arrival(40, NOW)]), memory: emptyAlertMemory(), now: NOW, trigger: "observation" });
    const a = assess([arrival(40, now), run("90002", "DEPARTED", now, DEP)], now);
    const r = evaluateAlerts({ journey, assessment: a, memory: told.memory, now, trigger: "observation" });
    expect(r.decisions.map((d) => d.title)).toContain("Connecting train has left");
  });
});
