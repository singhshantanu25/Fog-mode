/**
 * Dummy-data rules for the web app: exactly one demo journey, kept apart from
 * the live product, and no invented suggestions in the real journey planner.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createSeedState } from "@/services/mock/seed";
import { MockApi } from "@/services/mock/mock-api";
import { DEMO_JOURNEY_ID } from "@/services/demo/demo-journey";

const root = path.resolve(__dirname, "..");
const read = (f: string) => readFileSync(path.join(root, f), "utf8");

function files(dir: string): string[] {
  return readdirSync(path.join(root, dir)).flatMap((name) => {
    const rel = path.join(dir, name);
    return statSync(path.join(root, rel)).isDirectory() ? files(rel) : /\.(ts|tsx)$/.test(name) ? [rel] : [];
  });
}

describe("the single demo journey", () => {
  const state = createSeedState("2026-12-19T10:00:00.000Z");

  it("is the only journey in the demo, labelled and with trains that don't exist", () => {
    expect(state.journeys).toHaveLength(1);
    const j = state.journeys[0]!;
    expect(j.id).toBe(DEMO_JOURNEY_ID);
    expect(j.isDemo).toBe(true);
    expect(j.label).toMatch(/DEMO/);
    expect([j.firstTrain.number, j.secondTrain.number]).toEqual(["00001", "00002"]);
  });

  it("only ever carries simulated observations", () => {
    expect(state.observations.length).toBeGreaterThan(0);
    expect(new Set(state.observations.map((o) => o.dataSource))).toEqual(new Set(["DEMO_SIMULATOR"]));
  });

  it("has nowhere to send an alert", () => {
    const n = state.journeys[0]!.preferences.notifications;
    expect([n.emailEnabled, n.smsEnabled, n.email, n.phone]).toEqual([false, false, undefined, undefined]);
    for (const a of state.alerts) expect(a.notificationChannels).toEqual([]);
  });

  it("can't grow: the demo API refuses new or edited journeys", async () => {
    const api = new MockApi();
    await expect(api.createJourney()).rejects.toThrow(/one invented journey/);
    await expect(api.updateJourney()).rejects.toThrow(/can't be edited/);
  });

  it("never invents a train when asked to look one up", async () => {
    await expect(new MockApi().lookupTrain()).rejects.toThrow(/only available in the live app/);
  });
});

describe("the live product", () => {
  it("never falls back to demo data when a live call fails", () => {
    const http = read("services/http-api.ts");
    expect(http).not.toMatch(/mock|seed|demo-journey/i);
  });

  it("the journey planner offers no built-in trains or stations", () => {
    for (const f of ["components/journey/journey-form.tsx", "components/journey/train-picker.tsx", "app/(app)/journeys/new/page.tsx"]) {
      const src = read(f);
      expect(src, f).not.toMatch(/DEMO_|services\/mock|findStation\(/);
      expect(src, f).not.toMatch(/"NDLS"|"PRYJ"|"12417"|"15159"/);
    }
  });

  it("demo journeys and invented trains appear in only the demo module and the demo layer", () => {
    const allowed = new Set(["services/demo/demo-journey.ts"]);
    for (const f of [...files("app"), ...files("components"), ...files("lib"), ...files("hooks"), ...files("services")]) {
      if (allowed.has(f) || f.startsWith("services/mock/")) continue;
      expect(read(f), f).not.toMatch(/"0000[12]"|"12417"|"15159"|"12034"|"12381"|"12553"|"15707"/);
    }
  });

  it("only the demo route switches the app to the browser-only demo API", () => {
    expect(read("services/api.ts")).toMatch(/if \(isDemoRoute\(\)\)/);
    expect(read("services/demo/demo-journey.ts")).toMatch(/pathname\.startsWith\("\/demo"\)/);
  });
});
