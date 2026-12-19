import { describe, expect, it } from "vitest";
import type { Journey, RiskAssessment } from "@fog-mode/shared";
import { clockDuration, feedLabel, firstTrainStatus, secondTrainStatus } from "@/lib/home-status";

const journey = (over: Partial<Journey> = {}) => ({ isDemo: false, status: "MONITORING", ...over }) as Journey;
const assess = (over: Record<string, unknown> = {}) =>
  ({
    freshness: "FRESH",
    arrival: { basis: "observed", delayMinutes: 0 },
    departure: { basis: "timetable", reportedDelayMinutes: 0 },
    ...over,
  }) as unknown as RiskAssessment;

describe("departure-board durations", () => {
  it("writes hours and minutes with leading zeros, keeping a minus for a missed connection", () => {
    expect(clockDuration(34)).toBe("00:34");
    expect(clockDuration(242)).toBe("04:02");
    expect(clockDuration(8)).toBe("00:08");
    expect(clockDuration(-7)).toBe("−00:07");
  });
});

describe("the status panel only says LIVE for live data", () => {
  it("says LIVE for a monitored journey with a fresh running update", () => {
    expect(feedLabel(journey(), assess())).toEqual({ text: "LIVE", live: true });
  });
  it("says TIMETABLE before any running status, and DATA STALE when updates went quiet", () => {
    expect(feedLabel(journey(), assess({ arrival: { basis: "schedule-only", delayMinutes: 0 } })).text).toBe("TIMETABLE");
    expect(feedLabel(journey(), assess({ freshness: "STALE" })).text).toBe("DATA STALE");
  });
  it("labels the demo journey and finished journeys, never as live", () => {
    expect(feedLabel(journey({ isDemo: true }), assess())).toEqual({ text: "DEMO", live: false });
    expect(feedLabel(journey({ status: "COMPLETED" }), assess()).live).toBe(false);
  });
});

describe("train status pills come from the engine, not invented", () => {
  it("first train: on time within 2 min, late with the minutes, timetable without a running update", () => {
    expect(firstTrainStatus(journey(), assess()).label).toBe("On Time");
    expect(firstTrainStatus(journey(), assess({ arrival: { basis: "observed", delayMinutes: 12 } }))).toEqual({ label: "12 min late", tone: "watch" });
    expect(firstTrainStatus(journey(), assess({ arrival: { basis: "observed", delayMinutes: 45 } })).tone).toBe("risk");
    expect(firstTrainStatus(journey(), assess({ arrival: { basis: "schedule-only", delayMinutes: 0 } })).label).toBe("Timetable");
  });
  it("connecting train: only a reported live delay changes it", () => {
    expect(secondTrainStatus(journey(), assess()).label).toBe("Timetable");
    expect(secondTrainStatus(journey(), assess({ departure: { basis: "live-delay", reportedDelayMinutes: 20 } })).label).toBe("20 min late");
  });
});

describe("the status chip goes by RailRadar's own update time", () => {
  const status = (over: Record<string, unknown>) => [{ role: "FIRST", trainNumber: "12424", freshness: "FRESH", ageMinutes: 3, providerUpdatedAt: "2026-12-20T03:00:00.000Z", monitoringStatus: "ACTIVE", ...over }] as never;
  it("says LIVE only for data updated in the last few minutes", () => {
    expect(feedLabel(journey(), assess(), status({})).text).toBe("LIVE");
    expect(feedLabel(journey(), assess(), status({ freshness: "RECENT", ageMinutes: 18 }))).toEqual({ text: "UPDATED 18 MIN AGO", live: false });
  });
  it("says so when old data is the reason, or automatic updates are paused for the quota", () => {
    expect(feedLabel(journey(), assess(), status({ freshness: "STALE", ageMinutes: 45 })).text).toBe("DATA STALE");
    expect(feedLabel(journey(), assess(), status({ monitoringStatus: "PAUSED_MONTHLY_QUOTA" })).text).toBe("UPDATES PAUSED");
  });
});
