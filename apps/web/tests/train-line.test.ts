import { describe, expect, it } from "vitest";
import type { TrainDataStatus } from "@fog-mode/shared";
import { shortAge, staleConsequence, trainStatusLine } from "../lib/train-line";

const base = (over: Partial<TrainDataStatus>): TrainDataStatus => ({
  role: "FIRST",
  trainNumber: "15030",
  ageMinutes: 6,
  freshness: "FRESH",
  monitoringStatus: "ACTIVE",
  providerUpdatedAt: "2026-12-19T21:48:00Z",
  ...over,
});

describe("trainStatusLine", () => {
  it("gives delay and update age for a live train", () => {
    expect(trainStatusLine(base({ delayMinutes: 18 }), "LIVE")).toBe("18 min late · updated 6 min ago");
  });
  it("says a stale connecting train uses its timetable time", () => {
    expect(trainStatusLine(base({ role: "SECOND", trainNumber: "22490", ageMinutes: 1247, delayMinutes: 0 }), "STALE")).toBe(
      "last real update 20 h ago, so its timetable time is used",
    );
  });
  it("says a stale first train gets extra time", () => {
    expect(trainStatusLine(base({ ageMinutes: 95, delayMinutes: 18 }), "STALE")).toBe("18 min late at its last real update 1 h 35 min ago, so extra time is allowed");
  });
  it("handles no update yet", () => {
    expect(trainStatusLine(base({ role: "SECOND", providerUpdatedAt: undefined, ageMinutes: null }), "TIMETABLE")).toBe(
      "no running update yet, so its timetable time is used",
    );
  });
  it("says on time and early", () => {
    expect(trainStatusLine(base({ delayMinutes: 0 }), "LIVE")).toBe("on time · updated 6 min ago");
    expect(trainStatusLine(base({ delayMinutes: -4, ageMinutes: 0 }), "LIVE")).toBe("4 min early · updated just now");
  });
  it("ends quietly once the first train has arrived", () => {
    expect(trainStatusLine(base({ monitoringStatus: "ENDED" }), "LIVE", { arrived: true })).toBe("monitoring ended");
  });
});

describe("shortAge and staleConsequence", () => {
  it("rounds long ages to hours", () => {
    expect(shortAge(1247)).toBe("20 h ago");
    expect(shortAge(60)).toBe("1 h ago");
    expect(shortAge(75)).toBe("1 h 15 min ago");
  });
  it("is empty for current data", () => {
    expect(staleConsequence(base({}), "LIVE")).toBe("");
    expect(staleConsequence(base({ role: "SECOND" }), "STALE")).toContain("timetable departure");
  });
});
