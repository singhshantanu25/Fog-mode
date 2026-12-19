import { describe, expect, it } from "vitest";
import type { TrainDataStatus } from "@fog-mode/shared";
import { answer } from "@/services/mock/assistant";
import { createSeedState } from "@/services/mock/seed";
import { assess, observationsFor } from "@/services/mock/pipeline";
import { demoDataStatus } from "@/services/mock/mock-api";
import type { JourneyDetail } from "@/types/api";

/** The demo's mock assistant follows the same disclosure policy as the live one. */
function detail(stale: boolean): JourneyDetail {
  const state = createSeedState(new Date().toISOString());
  const journey = state.journeys[0]!;
  const now = new Date().toISOString();
  const assessment = assess(state, journey, now);
  const dataStatus: TrainDataStatus[] = demoDataStatus(journey, observationsFor(state, journey.id), assessment, now).map((s) =>
    stale && s.role === "FIRST" ? { ...s, freshness: "STALE", ageMinutes: 50, providerUpdatedAt: new Date(Date.now() - 50 * 60_000).toISOString(), observationVersion: "v1" } : s,
  );
  return { journey, assessment, dataStatus, observations: observationsFor(state, journey.id), alerts: [], activity: [] };
}

describe("demo assistant freshness disclosure", () => {
  it("answers 'what does connection buffer mean?' with no data warning", () => {
    const r = answer("What does connection buffer mean?", detail(true));
    expect(r.questionKind).toBe("GENERAL");
    expect(r.freshnessDisclosure).toBeNull();
    expect(r.content).not.toMatch(/stale|caveat|old/i);
  });
  it("mentions old data once for 'where is my train?', then briefly", () => {
    const d = detail(true);
    const first = answer("Where is my train?", d);
    expect(first.freshnessDisclosure).toMatch(/The last update for train .* came at/);
    const again = answer("Where is my train now?", d, first.context);
    expect(again.freshnessDisclosure).toMatch(/^Still nothing newer than/);
    const general = answer("How do I change my journey?", d, again.context);
    expect(general.freshnessDisclosure).toBeNull();
  });
});
