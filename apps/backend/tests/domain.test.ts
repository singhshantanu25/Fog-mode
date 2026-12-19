import { describe, expect, it } from "vitest";
import { istDate, istLocalToIso, journeyInputSchema } from "@fog-mode/shared";
import { assertEditable, buildJourney, changedFields, shouldComplete } from "../src/domain/journey";
import { initialNextCheckAt, planTrainChecks, shardFor } from "../src/domain/monitoring";
import { evaluateConnection, nextCheckAfter } from "../src/domain/evaluate";
import { LIVE_ENGINE_CONFIG } from "../src/domain/live-config";
import { formInput, T0 } from "./helpers";

const journey = (over = {}, id = "jrn_a") => buildJourney(journeyInputSchema.parse(formInput(over)), { id, now: T0 });

describe("IST handling", () => {
  it("reads form times as India Standard Time, independent of the host zone", () => {
    expect(istLocalToIso("2026-12-20T11:00")).toBe("2026-12-20T05:30:00.000Z");
    expect(istLocalToIso("2026-12-20T11:00:00Z")).toBe("2026-12-20T11:00:00.000Z");
    expect(istDate("2026-12-19T19:00:00.000Z")).toBe("2026-12-20"); // 00:30 IST next day
  });
});

describe("buildJourney", () => {
  it("marks live journeys as not demo and stores UTC instants", () => {
    const j = journey();
    expect(j.isDemo).toBe(false);
    expect(j.firstTrain.scheduledArrival).toBe("2026-12-20T05:30:00.000Z");
    expect(j.secondTrain.scheduledDeparture).toBe("2026-12-20T06:20:00.000Z");
    // Without a timetable (mock provider only) the code is shown; no name is made up.
    expect(j.transferStation).toEqual({ code: "PRYJ", name: "PRYJ" });
    expect(j.status).toBe("MONITORING");
  });
  it("accepts a plain 10-digit mobile number (fixed regex)", () => {
    for (const phone of ["9876543210", "+919876543210", "919876543210", "98765-43210"]) {
      expect(journeyInputSchema.safeParse(formInput({ smsEnabled: true, phone, smsConsent: true })).success).toBe(true);
    }
    expect(journeyInputSchema.safeParse(formInput({ smsEnabled: true, phone: "5876543210", smsConsent: true })).success).toBe(false);
  });
  it("drops contact details for channels that are off", () => {
    const j = journey({ emailEnabled: false, email: "x@example.com", smsEnabled: true, phone: "98765 43210", smsConsent: true });
    expect(j.preferences.notifications.email).toBeUndefined();
    expect(j.preferences.notifications.phone).toBe("9876543210");
  });
  it("blocks edits to finished journeys and lists what changed", () => {
    expect(() => assertEditable("CANCELLED")).toThrow(/cancelled/);
    expect(() => assertEditable("MONITORING")).not.toThrow();
    expect(changedFields(journey(), journey({ expectedDeparturePlatform: "7" }))).toEqual(["expectedDeparturePlatform"]);
  });
  it("completes 30 minutes after the connecting train's departure", () => {
    const j = journey();
    expect(shouldComplete(j, "2026-12-20T06:49:00.000Z")).toBe(false);
    expect(shouldComplete(j, "2026-12-20T06:51:00.000Z")).toBe(true);
  });
});

describe("monitoring plan", () => {
  it("waits for the 4-hour window before polling", () => {
    expect(initialNextCheckAt(journey(), T0)).toBe(T0); // window (from 02:20Z) is already open
    expect(initialNextCheckAt(journey(), "2026-12-19T20:00:00.000Z")).toBe("2026-12-20T02:20:00.000Z");
  });
  it("shares one provider call per train run across journeys", () => {
    const a = journey({}, "jrn_a");
    const b = journey({ label: "Second" }, "jrn_b");
    const checks = planTrainChecks([a, b], T0); // 200 min to departure: both trains, one call each
    expect(checks.map((c) => c.trainNumber)).toEqual(["12417", "15159"]);
    expect(checks[0]!.serviceDate).toBe("2026-12-20");
    expect(checks[0]!.watches.map((w) => w.journeyId)).toEqual(["jrn_a", "jrn_b"]);
    expect(checks[1]!.watches.map((w) => w.journeyId)).toEqual(["jrn_a", "jrn_b"]);
  });
  it("watches the connecting train (platform and delay) through the whole window", () => {
    const checks = planTrainChecks([journey()], "2026-12-20T05:00:00.000Z");
    expect(checks.map((c) => c.trainNumber).sort()).toEqual(["12417", "15159"]);
  });
  it("skips journeys outside the window or already departed", () => {
    expect(planTrainChecks([journey()], "2026-12-19T12:00:00.000Z")).toHaveLength(0);
    expect(planTrainChecks([journey()], "2026-12-20T06:30:00.000Z")).toHaveLength(0);
  });
  it("spreads journeys over shards deterministically", () => {
    expect(shardFor("jrn_abc", 4)).toBe(shardFor("jrn_abc", 4));
    const shards = new Set(Array.from({ length: 40 }, (_, i) => shardFor(`jrn_${i}`, 4)));
    expect(shards.size).toBe(4);
  });
});

describe("evaluateConnection", () => {
  it("starts monitoring with one notifiable alert pending email delivery", () => {
    const r = evaluateConnection({ journey: journey(), observations: [], now: T0, trigger: "journey-change" });
    expect(r.alerts).toHaveLength(1);
    expect(r.alerts[0]!.alertType).toBe("MONITORING_STARTED");
    expect(r.alerts[0]!.deliveryStatus).toBe("PENDING");
    expect(r.alerts[0]!.notificationChannels).toEqual(["EMAIL"]);
    expect(r.alerts[0]!.isDemo).toBe(false);
    expect(r.stateChanged).toBe(true);
  });
  it("gives the same alert the same id, so a retry can't duplicate it", () => {
    const a = evaluateConnection({ journey: journey(), observations: [], now: T0, trigger: "journey-change" });
    const b = evaluateConnection({ journey: journey(), observations: [], now: T0, trigger: "journey-change" });
    expect(a.alerts[0]!.alertId).toBe(b.alerts[0]!.alertId);
  });
  it("uses the real 5-minute final-hour cadence for freshness", () => {
    const r = evaluateConnection({ journey: journey(), observations: [], now: "2026-12-20T05:40:00.000Z", trigger: "monitoring-tick", config: LIVE_ENGINE_CONFIG });
    expect(r.assessment.checkIntervalMinutes).toBe(5);
  });
  it("backs off when the provider asks", () => {
    const r = evaluateConnection({ journey: journey(), observations: [], now: T0, trigger: "monitoring-tick" });
    expect(nextCheckAfter(r.assessment, T0)).toBe("2026-12-20T03:15:00.000Z"); // engine: every 15 min
    expect(nextCheckAfter(r.assessment, T0, 1800)).toBe("2026-12-20T03:30:00.000Z"); // provider: wait 30 min
  });
});
