import { describe, expect, it } from "vitest";
import { DOMAIN_EVENT_TYPES, FORBIDDEN_PAYLOAD_KEYS, createEvent, parseEvent, payloadSchemas } from "../src";

const opts = { eventId: "evt_0123456789", occurredAt: "2026-12-18T06:00:00.000Z" };

describe("event contracts", () => {
  it("has a payload schema for every event type", () => {
    for (const t of DOMAIN_EVENT_TYPES) expect(payloadSchemas[t]).toBeDefined();
  });

  it("round-trips a valid event", () => {
    const e = createEvent("RiskRecalculated", "fog-mode.risk", {
      journeyId: "jrn_1", state: "AT_RISK", bufferMinutes: 3, freshness: "FRESH", confidence: "HIGH",
      nextCheckAt: "2026-12-18T06:05:00.000Z",
    }, opts);
    expect(e.journeyId).toBe("jrn_1");
    expect(parseEvent("RiskRecalculated", JSON.parse(JSON.stringify(e))).payload.state).toBe("AT_RISK");
  });

  it("rejects a malformed payload at the producer", () => {
    expect(() => createEvent("ConnectionRiskChanged", "fog-mode.risk",
      // @ts-expect-error wrong state on purpose
      { journeyId: "j", previousState: null, state: "RED", riskVersion: 1 }, opts)).toThrow();
  });

  it("rejects an event of the wrong type at the consumer", () => {
    const e = createEvent("JourneyCreated", "fog-mode.api", { journeyId: "j" }, opts);
    expect(() => parseEvent("NotificationRequested", e)).toThrow(/Unexpected event type/);
  });

  it("strips contact details smuggled into a payload", () => {
    const e = createEvent("JourneyCreated", "fog-mode.api", { journeyId: "j", email: "a@b.c" } as never, opts);
    for (const k of FORBIDDEN_PAYLOAD_KEYS) expect(k in (e.payload as object)).toBe(false);
  });
});
