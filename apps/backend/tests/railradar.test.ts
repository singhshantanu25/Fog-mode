import { describe, expect, it } from "vitest";
import { RailRadarProvider } from "../src/providers/railradar";
import { snapshotToObservations } from "../src/providers/normalise";
import { ProviderError } from "../src/providers/types";

/**
 * FIXTURE, shaped after the example response in RailRadar's public docs
 * (train 12919, read 18 Dec 2026), trimmed and moved to our test station.
 * It is not a captured live response: there's no API key here yet.
 */
function liveBody(over: { startDate?: string; delay?: number; pryjPlatform?: string; actualArrival?: string; day?: number; pryjStatus?: string; pryjScheduled?: string } = {}) {
  const start = over.startDate ?? "2026-12-19";
  const day = over.day ?? 2;
  const date = new Date(`${start}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + day - 1);
  const d = date.toISOString().slice(0, 10);
  return {
    success: true,
    data: {
      trainNumber: "12417", trainName: "Prayagraj Express", startDate: start,
      lastUpdatedAt: `${d}T09:58:00+05:30`, status: "running", isLive: true, trackingMode: "real-time",
      delayMinutes: over.delay ?? 18,
      currentLocation: { stationCode: "FTP", stationName: "Fatehpur", sequence: 9, status: "departed", isHalt: true, delayMinutes: over.delay ?? 18 },
      route: [
        { sequence: 1, stationCode: "NDLS", stationName: "New Delhi", isHalt: true, status: "departed", scheduledDeparture: `${start}T22:10:00+05:30`, departureDay: 1, actualDeparture: `${start}T22:14:00+05:30`, delayDeparture: 4, platform: "9", provenance: "observed" },
        { sequence: 12, stationCode: "PRYJ", stationName: "Prayagraj Jn", isHalt: true, status: over.pryjStatus ?? "upcoming", scheduledArrival: over.pryjScheduled ?? `${d}T11:00:00+05:30`, arrivalDay: day, scheduledDeparture: `${d}T11:05:00+05:30`, departureDay: day, ...(over.pryjPlatform ? { platform: over.pryjPlatform } : {}), ...(over.actualArrival ? { actualArrival: over.actualArrival } : {}) },
      ],
      exceptions: [],
    },
    meta: { traceId: "t", timestamp: `${d}T09:58:30+05:30`, executionTime: 12, source: "hybrid" },
  };
}

function fakeFetch(responses: Array<{ status: number; body: unknown; headers?: Record<string, string> }>) {
  const calls: Array<{ url: string; auth: string | null }> = [];
  const impl = (async (url: URL | string, init?: RequestInit) => {
    calls.push({ url: String(url), auth: new Headers(init?.headers).get("authorization") });
    const r = responses.shift();
    if (!r) throw new Error("no more fake responses");
    return new Response(JSON.stringify(r.body), { status: r.status, headers: r.headers });
  }) as typeof fetch;
  return { impl, calls };
}

const provider = (impl: typeof fetch) =>
  new RailRadarProvider({ baseUrl: "https://api.railradar.in", apiKey: async () => "rg_test_key_123", fetchImpl: impl, clock: () => "2026-12-20T04:30:00.000Z" });

const req = { trainNumber: "12417", stationCode: "PRYJ", scheduledAt: "2026-12-20T05:30:00.000Z" };

describe("RailRadarProvider (fake HTTP, documented schema)", () => {
  it("calls the documented endpoint with a bearer key and parses the run", async () => {
    const f = fakeFetch([{ status: 200, body: liveBody({ pryjPlatform: "4" }), headers: { "X-RateLimit-Limit-Month": "500", "X-RateLimit-Remaining-Month": "481", "X-RateLimit-Limit-Min": "30", "X-RateLimit-Remaining-Min": "29" } }]);
    const p = provider(f.impl);
    const snap = await p.getRun(req);
    expect(f.calls[0]!.url).toBe("https://api.railradar.in/v1/trains/12417/live");
    expect(f.calls[0]!.auth).toBe("Bearer rg_test_key_123");
    expect(snap.provider).toBe("RAILRADAR");
    expect(snap.delayMinutes).toBe(18);
    expect(snap.providerUpdatedAt).toBe("2026-12-20T04:28:00.000Z");
    expect(snap.stops.find((s) => s.stationCode === "PRYJ")?.platform).toBe("4");
    // RailRadar's documented header names (docs/rate-limits), read case-insensitively.
    expect(p.lastRateLimit).toEqual({ limitMonth: 500, remainingMonth: 481, limitMin: 30, remainingMin: 29 });
    expect(p.drainResponses()).toEqual([{ status: 200, at: "2026-12-20T04:30:00.000Z", rateLimit: { limitMonth: 500, remainingMonth: 481, limitMin: 30, remainingMin: 29 } }]);
    // Routine polls never bypass RailRadar's cache.
    expect(f.calls[0]!.url).not.toContain("authoritative");
  });

  it("asks for the right run by date when the current run doesn't call near the journey's time", async () => {
    const f = fakeFetch([
      { status: 200, body: liveBody({ startDate: "2026-12-17" }) }, // current run reaches PRYJ on the 18th
      { status: 200, body: liveBody({ startDate: "2026-12-19" }) },
    ]);
    const snap = await provider(f.impl).getRun(req);
    expect(f.calls).toHaveLength(2);
    expect(f.calls[1]!.url).toBe("https://api.railradar.in/v1/trains/12417/live?date=2026-12-19");
    expect(snap.startDate).toBe("2026-12-19");
  });

  it("caches the resolved run, so the next poll is one call", async () => {
    const f = fakeFetch([
      { status: 200, body: liveBody({ startDate: "2026-12-17" }) },
      { status: 200, body: liveBody({ startDate: "2026-12-19" }) },
      { status: 200, body: liveBody({ startDate: "2026-12-19" }) },
    ]);
    const p = provider(f.impl);
    await p.getRun(req);
    await p.getRun(req);
    expect(f.calls).toHaveLength(3);
    expect(f.calls[2]!.url).toContain("?date=2026-12-19");
  });

  it.each([
    [429, { success: false, error: { code: "TOO_MANY_REQUESTS" } }, "RATE_LIMITED", { "retry-after": "120" }],
    [401, { success: false, error: { code: "UNAUTHORIZED" } }, "AUTH_FAILED", {}],
    [404, { success: false, error: { code: "TRAIN_NOT_FOUND" } }, "NOT_FOUND", {}],
    [422, { success: false, error: { code: "TRAIN_NOT_RUNNING" } }, "NOT_RUNNING", {}],
    [503, {}, "UPSTREAM_ERROR", {}],
  ] as const)("maps HTTP %s to %s", async (status, body, code, headers) => {
    const f = fakeFetch([{ status, body, headers }]);
    const err = await provider(f.impl).getRun(req).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.code).toBe(code);
    if (status === 429) expect(err.retryAfterSeconds).toBe(120);
    expect(String(err.message)).not.toContain("rg_test_key_123");
  });

  it("rejects a response that doesn't match the documented schema", async () => {
    const f = fakeFetch([{ status: 200, body: { success: true, data: { trainNumber: "12417" } } }]);
    await expect(provider(f.impl).getRun(req)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("reports a station that isn't on the route", async () => {
    const f = fakeFetch([{ status: 200, body: liveBody() }]);
    await expect(provider(f.impl).getRun({ ...req, stationCode: "CNB" })).rejects.toMatchObject({ code: "STATION_NOT_ON_ROUTE" });
  });

  it("refuses a non-https base URL", () => {
    expect(() => new RailRadarProvider({ baseUrl: "http://api.railradar.in", apiKey: async () => "k" })).toThrow(/https/);
  });
});

describe("snapshotToObservations (normalizeTrainUpdate)", () => {
  it("carries the running delay forward and keeps the platform", async () => {
    const f = fakeFetch([{ status: 200, body: liveBody({ delay: 22, pryjPlatform: "4" }) }]);
    const snap = await provider(f.impl).getRun(req);
    const obs = snapshotToObservations(snap, [{ stationCode: "PRYJ", role: "FIRST_TRAIN_ARRIVAL" }]);
    const arrival = obs.find((o) => o.kind === "ARRIVAL_STATUS")!;
    expect(arrival.delayMinutes).toBe(22);
    expect(arrival.platform).toBe("4");
    expect(arrival.dataSource).toBe("LIVE_PROVIDER");
    expect(obs.find((o) => o.kind === "LOCATION")?.locationStatus).toBe("DEPARTED");
  });

  it("uses the actual arrival once the train has reached the station", async () => {
    // Clock is 10:00 IST; the train reached PRYJ at 09:58 against a 09:27 timetable.
    const f = fakeFetch([{ status: 200, body: liveBody({ delay: 22, actualArrival: "2026-12-20T09:58:00+05:30", pryjStatus: "arrived", pryjScheduled: "2026-12-20T09:27:00+05:30" }) }]);
    const snap = await provider(f.impl).getRun(req);
    const [o] = snapshotToObservations(snap, [{ stationCode: "PRYJ", role: "FIRST_TRAIN_ARRIVAL" }]);
    expect(o!.delayMinutes).toBe(31);
    expect(o!.arrivedAt).toBe("2026-12-20T04:28:00.000Z");
  });

  it("ignores an 'actual' arrival that is still in the future or on an upcoming stop (seen live, 19 Dec)", async () => {
    // Live case: 12418 running 81 min late, RailRadar's PRYJ row said upcoming with
    // actualArrival 40 min BEFORE the timetable and 60 min after the fetch.
    const f = fakeFetch([{ status: 200, body: liveBody({ delay: 81, actualArrival: "2026-12-20T10:20:00+05:30" }) }]);
    const snap = await provider(f.impl).getRun(req);
    const [o] = snapshotToObservations(snap, [{ stationCode: "PRYJ", role: "FIRST_TRAIN_ARRIVAL" }]);
    expect(o!.arrivedAt).toBeUndefined();
    expect(o!.delayMinutes).toBe(81); // the running delay, not -40
  });

  it("gives the same update the same id", async () => {
    const f = fakeFetch([{ status: 200, body: liveBody() }, { status: 200, body: liveBody() }]);
    const p = provider(f.impl);
    const a = snapshotToObservations(await p.getRun(req), [{ stationCode: "PRYJ", role: "FIRST_TRAIN_ARRIVAL" }]);
    const b = snapshotToObservations(await p.getRun(req), [{ stationCode: "PRYJ", role: "FIRST_TRAIN_ARRIVAL" }]);
    expect(a.map((o) => o.observationId)).toEqual(b.map((o) => o.observationId));
  });

  it("reports nothing for the connecting train when it has no platform and no delay", async () => {
    const f = fakeFetch([{ status: 200, body: liveBody({ delay: 0 }) }]);
    const snap = await provider(f.impl).getRun(req);
    const obs = snapshotToObservations(snap, [{ stationCode: "PRYJ", role: "SECOND_TRAIN_DEPARTURE" }]);
    expect(obs.filter((o) => o.kind === "DEPARTURE_PLATFORM")).toHaveLength(0);
    // Only the run status: it is running and calls at PRYJ.
    expect(obs.map((o) => [o.kind, o.runStatus])).toEqual([["RUN_STATUS", "RUNNING"]]);
  });

  it("carries the connecting train's running delay even before a platform is known", async () => {
    const f = fakeFetch([{ status: 200, body: liveBody({ delay: 115 }) }]);
    const snap = await provider(f.impl).getRun(req);
    const [o] = snapshotToObservations(snap, [{ stationCode: "PRYJ", role: "SECOND_TRAIN_DEPARTURE" }]);
    expect(o!.kind).toBe("DEPARTURE_PLATFORM");
    expect(o!.delayMinutes).toBe(115);
    expect(o!.platform).toBeUndefined();
  });
});

describe("RailRadarProvider timeouts (Phase 4: API timeout)", () => {
  it("turns a request that doesn't answer in time into a TIMEOUT ProviderError", async () => {
    const hang = ((_url: URL | string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      })) as typeof fetch;
    const p = new RailRadarProvider({
      baseUrl: "https://api.railradar.in",
      apiKey: async () => "rg_test_key_123",
      fetchImpl: hang,
      clock: () => "2026-12-20T04:30:00.000Z",
      timeoutMs: 50,
    });
    const err = await p.getRun(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).code).toBe("TIMEOUT");
  });
});

describe("run status: cancelled, diverted, departed (fixture shaped after the documented fields)", () => {
  it("passes the timetable's start date straight to RailRadar and counts the call", async () => {
    const f = fakeFetch([{ status: 200, body: liveBody({ startDate: "2026-12-19" }) }]);
    const p = provider(f.impl);
    await p.getRun({ ...req, startDate: "2026-12-19" });
    expect(f.calls[0]!.url).toBe("https://api.railradar.in/v1/trains/12417/live?date=2026-12-19");
    expect(p.callsMade).toBe(1);
  });

  it("reports a cancelled run as RUN_STATUS CANCELLED", async () => {
    const body = liveBody();
    Object.assign(body.data, { status: "cancelled", exceptions: [{ type: "CANCELLED", message: "This train service has been cancelled." }] });
    const snap = await provider(fakeFetch([{ status: 200, body }]).impl).getRun(req);
    const run = snapshotToObservations(snap, [{ stationCode: "PRYJ", role: "SECOND_TRAIN_DEPARTURE" }]).find((o) => o.kind === "RUN_STATUS");
    expect(run?.runStatus).toBe("CANCELLED");
  });

  it("a diverted run that no longer calls at the station is news, not an error, when the run is known", async () => {
    const body = liveBody();
    body.data.route = body.data.route.filter((s) => s.stationCode !== "PRYJ");
    Object.assign(body.data, { exceptions: [{ type: "DIVERTED", message: "Diverted via another route." }] });
    const snap = await provider(fakeFetch([{ status: 200, body }]).impl).getRun({ ...req, startDate: "2026-12-19" });
    const obs = snapshotToObservations(snap, [{ stationCode: "PRYJ", role: "FIRST_TRAIN_ARRIVAL" }]);
    expect(obs.map((o) => [o.kind, o.runStatus])).toEqual([["RUN_STATUS", "STATION_SKIPPED"]]);
  });

  it("without a known run, a missing station is still an error (it may be another day's run)", async () => {
    const body = liveBody();
    body.data.route = body.data.route.filter((s) => s.stationCode !== "PRYJ");
    Object.assign(body.data, { exceptions: [{ type: "DIVERTED" }] });
    await expect(provider(fakeFetch([{ status: 200, body }]).impl).getRun(req)).rejects.toMatchObject({ code: "STATION_NOT_ON_ROUTE" });
  });

  it("the connecting train counts as departed only with a past departure on a departed stop", async () => {
    const past = liveBody({ pryjStatus: "departed" });
    Object.assign(past.data.route[1]!, { actualDeparture: "2026-12-20T09:50:00+05:30" });
    const snap = await provider(fakeFetch([{ status: 200, body: past }]).impl).getRun(req);
    const run = snapshotToObservations(snap, [{ stationCode: "PRYJ", role: "SECOND_TRAIN_DEPARTURE" }]).find((o) => o.kind === "RUN_STATUS");
    expect(run).toMatchObject({ runStatus: "DEPARTED", departedAt: "2026-12-20T04:20:00.000Z" });

    const future = liveBody({ pryjStatus: "upcoming" });
    Object.assign(future.data.route[1]!, { actualDeparture: "2026-12-20T11:30:00+05:30" });
    const snap2 = await provider(fakeFetch([{ status: 200, body: future }]).impl).getRun(req);
    const run2 = snapshotToObservations(snap2, [{ stationCode: "PRYJ", role: "SECOND_TRAIN_DEPARTURE" }]).find((o) => o.kind === "RUN_STATUS");
    expect(run2?.runStatus).toBe("RUNNING");
  });
});
