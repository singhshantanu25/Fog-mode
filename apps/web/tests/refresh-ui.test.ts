import { describe, expect, it } from "vitest";
import { trainDisplayState, type TrainDataStatus } from "@fog-mode/shared";
import { describeRefresh } from "@/components/journey/data-freshness";
import { answer } from "@/services/mock/assistant";
import { createSeedState } from "@/services/mock/seed";
import { assess, observationsFor } from "@/services/mock/pipeline";
import type { JourneyDetail, RefreshResult, TrainRefresh } from "@/types/api";

const NOW = Date.parse("2026-12-20T03:10:00.000Z");
const train = (over: Partial<TrainRefresh>): TrainRefresh => ({
  role: "FIRST", trainNumber: "12424", serviceDate: "2026-12-20", action: "COOLDOWN", railRadarCalls: 0, message: "", ...over,
});
const result = (trains: TrainRefresh[], message = ""): RefreshResult => ({
  checkedAt: new Date(NOW).toISOString(), trains, railRadarCalls: trains.reduce((n, t) => n + t.railRadarCalls, 0), updated: false, recalculated: true, message,
});

describe("refresh button outcomes in words", () => {
  it("success names the trains that got a new update", () => {
    const v = describeRefresh(result([train({ action: "FETCHED", railRadarCalls: 1 }), train({ role: "SECOND", trainNumber: "14006", action: "FETCHED", railRadarCalls: 1 })]), NOW);
    expect(v).toMatchObject({ tone: "ok", text: "New railway update for 12424 and 14006. Connection risk recalculated." });
  });
  it("recently refreshed says when the next refresh is available", () => {
    const m = "Last railway update: 10 minutes ago. Next refresh available in 20 minutes.";
    const v = describeRefresh(result([train({ message: m, nextRefreshAllowedAt: "2026-12-20T03:30:00.000Z" }), train({ role: "SECOND", trainNumber: "14006", message: m, nextRefreshAllowedAt: "2026-12-20T03:30:00.000Z" })]), NOW);
    expect(v).toMatchObject({ tone: "info", text: m, nextAt: "2026-12-20T03:30:00.000Z" });
  });
  it("a quota pause and a provider error are shown, never hidden", () => {
    expect(describeRefresh(result([train({ action: "QUOTA", message: "This month's RailRadar quota is used up, so refreshes are paused." })]), NOW).tone).toBe("warn");
    const e = describeRefresh(result([train({ action: "ERROR", message: "RailRadar didn't answer in time. Showing the last saved data. You can try again in 5 minutes." })]), NOW);
    expect(e).toMatchObject({ tone: "error" });
    expect(e.text).toMatch(/^12424: RailRadar didn't answer in time/);
  });
});

describe("data states: timetable is never shown as live", () => {
  const base: Pick<TrainDataStatus, "freshness" | "providerUpdatedAt" | "monitoringStatus" | "lastFetchedAt" | "isLive"> = {
    freshness: "UNAVAILABLE", monitoringStatus: "ACTIVE",
  };
  it("maps the five states", () => {
    expect(trainDisplayState(base)).toBe("TIMETABLE");
    expect(trainDisplayState({ ...base, lastFetchedAt: "x", monitoringStatus: "RETRYING" })).toBe("UNAVAILABLE");
    expect(trainDisplayState({ ...base, providerUpdatedAt: "x", freshness: "FRESH", isLive: true })).toBe("LIVE");
    expect(trainDisplayState({ ...base, providerUpdatedAt: "x", freshness: "FRESH", isLive: false })).toBe("RECENT");
    expect(trainDisplayState({ ...base, providerUpdatedAt: "x", freshness: "RECENT" })).toBe("RECENT");
    expect(trainDisplayState({ ...base, providerUpdatedAt: "x", freshness: "STALE", monitoringStatus: "RETRYING" })).toBe("STALE");
  });
});

describe("demo assistant: 'Will I catch my next train?' gets a direct answer", () => {
  function detail(buffer: number, state: "CLEAR" | "WATCH" | "AT_RISK" | "CRITICAL"): JourneyDetail {
    const s = createSeedState(new Date().toISOString());
    const journey = s.journeys[0]!;
    const now = new Date().toISOString();
    const assessment = { ...assess(s, journey, now), bufferMinutes: buffer, state };
    return { journey, assessment, dataStatus: [], observations: observationsFor(s, journey.id), alerts: [], activity: [] };
  }
  it("opens with Yes when there is spare time", () => {
    const r = answer("Will I catch my next train?", detail(18, "CLEAR"));
    expect(r.content).toMatch(/^Yes\. .* 18 min spare/);
    expect(r.content).not.toMatch(/backup/i);
  });
  it("says it's tight when it is", () => {
    expect(answer("Will I catch my next train?", detail(6, "WATCH")).content).toMatch(/^Yes, but it's tighter than planned\./);
  });
  it("opens with No when the estimate is short", () => {
    const r = answer("Will I catch my next train?", detail(-7, "CRITICAL"));
    expect(r.content).toMatch(/^No, not on the current estimate\. .* 7 min short/);
  });
  it("still answers 'what if I miss it' with backup advice", () => {
    expect(answer("What if I miss my next train?", detail(-7, "CRITICAL")).content).toMatch(/won't guess one/);
  });
});
