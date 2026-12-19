import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_POLLING_POLICY, pollDecision, pollingPolicyWithOverrides } from "@fog-mode/shared";

// The policy the deployed stack uses: cdk.json passes it to every Lambda as RAIL_POLLING_POLICY.
const cdk = JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "infrastructure", "cdk", "cdk.json"), "utf8"));
const policy = pollingPolicyWithOverrides(DEFAULT_POLLING_POLICY, JSON.stringify(cdk.context.railPollingPolicy));

const at = (role: "FIRST" | "SECOND", minutes: number, extra: Partial<Parameters<typeof pollDecision>[0]> = {}) =>
  pollDecision({ role, minutesToEvent: minutes, minutesToSecondDeparture: minutes, riskState: "CLEAR", bufferMinutes: 200, ...extra }, policy);

describe("adaptive automatic polling (deployed policy)", () => {
  it.each(["FIRST", "SECOND"] as const)("%s train: 30 min beyond 6 h, 15 within 6 h, 5 within 2 h, 2 in the last 30 min", (role) => {
    expect(at(role, 600).everyMinutes).toBe(30);
    expect(at(role, 300).everyMinutes).toBe(15);
    expect(at(role, 90).everyMinutes).toBe(5);
    expect(at(role, 20).everyMinutes).toBe(2);
  });

  it("starts 12 hours before the connecting train and stops when it has left", () => {
    expect(at("SECOND", 800).poll).toBe(false);
    expect(at("SECOND", 700).poll).toBe(true);
    expect(at("SECOND", -1).poll).toBe(false);
  });

  it("a comfortable connection is not slowed below her intervals", () => {
    expect(at("SECOND", 90, { bufferMinutes: 200 }).everyMinutes).toBe(5);
  });

  it("an at-risk connection inside 2 hours is checked every 2 minutes", () => {
    expect(at("FIRST", 100, { riskState: "AT_RISK", bufferMinutes: 4 }).everyMinutes).toBe(2);
  });

  it("the first train stops once it is confirmed at the change station; the connecting train keeps its own clock", () => {
    expect(at("FIRST", 90, { arrived: true }).poll).toBe(false);
    expect(at("SECOND", 90).poll).toBe(true);
  });

  it("quota pressure still stretches far-off checks but never the last half hour", () => {
    expect(at("SECOND", 600, { quotaFactor: 3 }).everyMinutes).toBe(90);
    expect(at("SECOND", 20, { quotaFactor: 3 }).everyMinutes).toBe(2);
  });

  it("never asks the dispatcher for less than its 2-minute tick", () => {
    expect(policy.minEveryMinutes).toBe(2);
  });
});
