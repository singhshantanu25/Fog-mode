import { describe, expect, it } from "vitest";
import { boardDuration, durationText } from "../lib/home-status";
import { demoRanOut } from "../services/mock/mock-api";
import { createSeedState } from "../services/mock/seed";

describe("boardDuration", () => {
  it("shows minutes under an hour", () => {
    expect(boardDuration(2)).toEqual({ value: "2", unit: "min" });
    expect(boardDuration(-12)).toEqual({ value: "−12", unit: "min" });
    expect(durationText(9)).toBe("9 min");
  });
  it("shows hours and minutes from an hour", () => {
    expect(boardDuration(60)).toEqual({ value: "1:00", unit: "h" });
    expect(boardDuration(-257)).toEqual({ value: "−4:17", unit: "h" });
  });
});

describe("demoRanOut", () => {
  it("keeps a fresh demo", () => {
    const s = createSeedState();
    expect(demoRanOut(s, Date.now())).toBe(false);
  });
  it("restarts once the connecting train has left", () => {
    const s = createSeedState();
    const demo = s.journeys.find((j) => j.isDemo)!;
    expect(demoRanOut(s, Date.parse(demo.secondTrain.scheduledDeparture) + 60_000)).toBe(true);
  });
  it("restarts a finished demo", () => {
    const s = createSeedState();
    s.journeys = s.journeys.map((j) => ({ ...j, status: "COMPLETED" as const }));
    expect(demoRanOut(s, Date.now())).toBe(true);
  });
});
