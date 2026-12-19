/**
 * Train lookup, the timetable cache, the monthly budget and timetable checks
 * on journey creation.
 *
 * FIXTURES: the timetable bodies below follow the field names in RailRadar's
 * public schedule docs (GET /v1/trains/{number}, read 19 Dec 2026). They use
 * invented train numbers (90001/90002) and station codes (XA..XF), so they
 * can't be mistaken for real trains. They are test data, never product data.
 */
import { describe, expect, it } from "vitest";
import type { TrainSchedule } from "@fog-mode/shared";
import { makeApiHandler } from "../src/handlers/api";
import { RailRadarScheduleClient, normaliseSchedule, scheduleResponseSchema, type ScheduleSource } from "../src/providers/railradar-schedule";
import { ProviderError } from "../src/providers/types";
import { MemoryProviderCache } from "../src/repositories/memory";
import { istMonth, lookupTrain } from "../src/services/train-lookup";
import { formInput, testDeps } from "./helpers";

function scheduleBody(number = "90001") {
  const one = number === "90001";
  return {
    success: true,
    data: {
      train: {
        number,
        name: one ? "Fixture Express One" : "Fixture Express Two",
        type: "Express",
        source: { code: one ? "XA" : "XE", name: one ? "Alpha Jn" : "Echo", lat: 0, lng: 0 },
        destination: { code: one ? "XD" : "XF", name: one ? "Delta" : "Foxtrot", lat: 0, lng: 0 },
        runDays: one ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : ["Mon", "Wed", "Fri"],
      },
      route: one
        ? [
            { sequence: 1, station: { code: "XA", name: "Alpha Jn" }, isHalt: true, departure: "20:00", departureDay: 1, platform: "3" },
            { sequence: 2, station: { code: "XB", name: "Bravo" }, isHalt: true, arrival: "23:10", arrivalDay: 1, departure: "23:15", departureDay: 1 },
            { sequence: 3, station: { code: "XC", name: "Charlie Jn" }, isHalt: true, arrival: "02:30", arrivalDay: 2, departure: "02:40", departureDay: 2 },
            { sequence: 4, station: { code: "XD", name: "Delta" }, isHalt: true, arrival: "06:00", arrivalDay: 2 },
          ]
        : [
            { sequence: 1, station: { code: "XE", name: "Echo" }, isHalt: true, departure: "22:00", departureDay: 1 },
            { sequence: 2, station: { code: "XC", name: "Charlie Jn" }, isHalt: true, arrival: "03:05", arrivalDay: 2, departure: "03:15", departureDay: 2 },
            { sequence: 3, station: { code: "XCR", name: "Charlie Road" }, isHalt: true, arrival: "03:40", arrivalDay: 2, departure: "03:42", departureDay: 2 },
            { sequence: 4, station: { code: "XF", name: "Foxtrot" }, isHalt: true, arrival: "09:00", arrivalDay: 2 },
          ],
    },
    meta: { traceId: "t", timestamp: "2026-12-19T10:00:00+05:30", executionTime: 3, source: "database" },
  };
}

function fixtureSchedule(number: "90001" | "90002"): TrainSchedule {
  return normaliseSchedule(scheduleResponseSchema.parse(scheduleBody(number)), "2026-12-19T04:30:00.000Z", "TEST");
}

class CountingSource implements ScheduleSource {
  readonly name = "TEST";
  calls = 0;
  constructor(private readonly behaviour: (n: string) => Promise<TrainSchedule>) {}
  async getSchedule(n: string) {
    this.calls++;
    return this.behaviour(n);
  }
}

const NOW = "2026-12-19T04:30:00.000Z";
const fixtures = new CountingSource(async (n) => {
  if (n === "90001" || n === "90002") return fixtureSchedule(n);
  throw new ProviderError("NOT_FOUND", "RailRadar 404 TRAIN_NOT_FOUND");
});

describe("RailRadar schedule client (fake HTTP, documented schema)", () => {
  it("calls the documented endpoint and normalises day numbers to offsets", async () => {
    const calls: string[] = [];
    const impl = (async (url: URL | string) => {
      calls.push(String(url));
      return new Response(JSON.stringify(scheduleBody()), { status: 200 });
    }) as typeof fetch;
    const client = new RailRadarScheduleClient({ baseUrl: "https://api.railradar.in", apiKey: async () => "rg_test", fetchImpl: impl, clock: () => NOW });
    const s = await client.getSchedule("90001");
    expect(calls).toEqual(["https://api.railradar.in/v1/trains/90001?haltsOnly=true"]);
    expect(s.name).toBe("Fixture Express One");
    expect(s.runDays).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(s.stops.map((x) => [x.code, x.arrivalDayOffset, x.departureDayOffset])).toEqual([
      ["XA", undefined, 0],
      ["XB", 0, 0],
      ["XC", 1, 1],
      ["XD", 1, undefined],
    ]);
    expect(s.stops[0]!.platform).toBe("3");
  });

  it("infers midnight crossings when day numbers are missing", () => {
    const body = scheduleBody();
    for (const stop of body.data.route as Array<Record<string, unknown>>) {
      delete stop.arrivalDay;
      delete stop.departureDay;
    }
    const s = normaliseSchedule(scheduleResponseSchema.parse(body), NOW);
    expect(s.stops.map((x) => x.arrivalDayOffset ?? x.departureDayOffset)).toEqual([0, 0, 1, 1]);
  });

  it("maps an unknown train, a rate limit and a malformed body to typed errors", async () => {
    const client = (status: number, body: unknown) =>
      new RailRadarScheduleClient({
        baseUrl: "https://api.railradar.in",
        apiKey: async () => "k",
        fetchImpl: (async () => new Response(JSON.stringify(body), { status })) as typeof fetch,
      });
    await expect(client(404, { success: false, error: { code: "TRAIN_NOT_FOUND" } }).getSchedule("99999")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(client(429, { success: false }).getSchedule("90001")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(client(200, { success: true, data: { train: { number: "90001" } } }).getSchedule("90001")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(client(200, { ...scheduleBody(), data: { ...scheduleBody().data, route: [] } }).getSchedule("90001")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("times out instead of hanging", async () => {
    const client = new RailRadarScheduleClient({
      baseUrl: "https://api.railradar.in",
      apiKey: async () => "k",
      timeoutMs: 20,
      fetchImpl: ((_u: unknown, init?: RequestInit) =>
        new Promise((_r, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "TimeoutError" }))))) as typeof fetch,
    });
    await expect(client.getSchedule("90001")).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});

describe("lookupTrain: cache and monthly budget", () => {
  it("rejects an invalid number without calling the provider", async () => {
    const source = new CountingSource(async () => fixtureSchedule("90001"));
    await expect(lookupTrain({ cache: new MemoryProviderCache(), source, now: NOW }, "12a45")).rejects.toMatchObject({ status: 422 });
    expect(source.calls).toBe(0);
  });

  it("calls the provider once, then serves the cache for a week", async () => {
    const cache = new MemoryProviderCache();
    const source = new CountingSource(async () => fixtureSchedule("90001"));
    const a = await lookupTrain({ cache, source, now: NOW }, "90001");
    const b = await lookupTrain({ cache, source, now: "2026-12-25T04:30:00.000Z" }, "90001");
    expect([a.cached, b.cached]).toEqual([false, true]);
    expect(source.calls).toBe(1);
    expect(await cache.usage(istMonth(NOW))).toEqual({ schedule: 1, live: 0 });
    await lookupTrain({ cache, source, now: "2026-12-27T04:30:00.000Z" }, "90001");
    expect(source.calls).toBe(2);
  });

  it("shares one provider call between simultaneous requests", async () => {
    const cache = new MemoryProviderCache();
    const source = new CountingSource(async () => new Promise((r) => setTimeout(() => r(fixtureSchedule("90001")), 10)));
    await Promise.all([lookupTrain({ cache, source, now: NOW }, "90001"), lookupTrain({ cache, source, now: NOW }, "90001")]);
    expect(source.calls).toBe(1);
  });

  it("remembers an unknown train for a day", async () => {
    const cache = new MemoryProviderCache();
    const source = new CountingSource(async () => {
      throw new ProviderError("NOT_FOUND", "404");
    });
    await expect(lookupTrain({ cache, source, now: NOW }, "99999")).rejects.toMatchObject({ status: 404 });
    await expect(lookupTrain({ cache, source, now: NOW }, "99999")).rejects.toMatchObject({ status: 404 });
    expect(source.calls).toBe(1);
  });

  it("stops looking up new trains at the monthly cap, keeping calls for monitoring", async () => {
    const cache = new MemoryProviderCache();
    const month = istMonth(NOW);
    await cache.countCalls(month, "live", 350); // 500 allowed, 150 kept for monitoring
    const source = new CountingSource(async () => fixtureSchedule("90001"));
    const err = await lookupTrain({ cache, source, now: NOW }, "90001").catch((e) => e);
    expect(err).toMatchObject({ status: 429 });
    expect(String(err.message)).toMatch(/this month's train lookups/);
    expect(source.calls).toBe(0);
  });

  it("serves an older timetable rather than fail when the provider is down, and says how old it is", async () => {
    const cache = new MemoryProviderCache();
    await cache.putTimetable({ trainNumber: "90001", schedule: fixtureSchedule("90001"), cachedAt: "2026-12-01T00:00:00.000Z", freshUntil: "2026-12-08T00:00:00.000Z" });
    const source = new CountingSource(async () => {
      throw new ProviderError("TIMEOUT", "slow");
    });
    const r = await lookupTrain({ cache, source, now: NOW }, "90001");
    expect(r).toMatchObject({ cached: true, fetchedAt: "2026-12-01T00:00:00.000Z" });
  });

  it("never invents a timetable when the provider fails and nothing is cached", async () => {
    const source = new CountingSource(async () => {
      throw new ProviderError("RATE_LIMITED", "429", 60);
    });
    await expect(lookupTrain({ cache: new MemoryProviderCache(), source, now: NOW }, "90001")).rejects.toMatchObject({ status: 429 });
  });
});

function route(routeKey: string, opts: { trainNumber?: string; query?: Record<string, string>; body?: unknown; journeyId?: string } = {}) {
  return {
    routeKey, rawPath: "/", rawQueryString: "", headers: {}, isBase64Encoded: false, version: "2.0",
    pathParameters: { ...(opts.trainNumber ? { trainNumber: opts.trainNumber } : {}), ...(opts.journeyId ? { journeyId: opts.journeyId } : {}) },
    queryStringParameters: opts.query,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    requestContext: { requestId: "req-1", authorizer: { jwt: { claims: { sub: "user-a", email: "asha@example.com", email_verified: "true", name: "Asha Verma", token_use: "id" } } } },
  } as never;
}

const body = (r: { body?: string }) => JSON.parse(r.body ?? "{}");

/** Board XA on Wed 23 Dec 2026, change at XC, get off at XF. */
const timetableInput = (over: Record<string, unknown> = {}) =>
  formInput({
    firstTrainNumber: "90001", secondTrainNumber: "90002",
    boardingStationCode: "XA", transferStationCode: "XC", destinationStationCode: "XF", destinationName: "Foxtrot",
    journeyDate: "2026-12-23",
    // Deliberately wrong hand-entered times: the server must ignore them.
    firstTrainArrival: "2026-12-23T10:00", secondTrainDeparture: "2026-12-23T11:00",
    expectedArrivalPlatform: undefined, expectedDeparturePlatform: undefined,
    ...over,
  });

describe("API: train lookup, interchanges and checked journeys", () => {
  const deps = () => testDeps({ schedules: fixtures, cache: new MemoryProviderCache() }).deps;

  it("GET /trains/{n} returns the real timetable fields", async () => {
    const res = await makeApiHandler(deps())(route("GET /trains/{trainNumber}", { trainNumber: "90001" }));
    expect(res.statusCode).toBe(200);
    expect(body(res).data.schedule).toMatchObject({ number: "90001", name: "Fixture Express One" });
  });

  it("GET /trains/{n} says plainly when a train is unknown", async () => {
    const res = await makeApiHandler(deps())(route("GET /trains/{trainNumber}", { trainNumber: "99999" }));
    expect(res.statusCode).toBe(404);
    expect(body(res).error.message).toMatch(/no train 99999/);
  });

  it("GET /connections suggests only stations both routes share, by code", async () => {
    const res = await makeApiHandler(deps())(route("GET /connections", { query: { first: "90001", second: "90002", boarding: "XA" } }));
    expect(body(res).data.interchanges.map((i: { code: string }) => i.code)).toEqual(["XC"]);
  });

  it("GET /connections with a date returns the exact plan", async () => {
    const res = await makeApiHandler(deps())(route("GET /connections", { query: { first: "90001", second: "90002", boarding: "XA", transfer: "XC", destination: "XF", date: "2026-12-23" } }));
    expect(body(res).data.plan).toMatchObject({ gapMinutes: 45, secondStartDate: "2026-12-23" });
  });

  it("POST /journeys takes names and times from the timetables, not the form", async () => {
    const res = await makeApiHandler(deps())(route("POST /journeys", { body: timetableInput() }));
    expect(res.statusCode).toBe(201);
    const j = body(res).data;
    expect(j.firstTrain).toMatchObject({ name: "Fixture Express One", startDate: "2026-12-23", scheduledArrival: "2026-12-23T21:00:00.000Z" });
    expect(j.transferStation).toEqual({ code: "XC", name: "Charlie Jn" });
    expect(j.secondTrain).toMatchObject({ scheduledDeparture: "2026-12-23T21:45:00.000Z", destination: { code: "XF", name: "Foxtrot" }, startDate: "2026-12-23" });
    expect(j.timetable).toMatchObject({ provider: "TEST", runDaysChecked: true });
  });

  it("POST /journeys never stores a demo journey, whatever the request says", async () => {
    const res = await makeApiHandler(deps())(route("POST /journeys", { body: { ...timetableInput(), isDemo: true, id: "jrn_demo" } }));
    const j = body(res).data;
    expect(j.isDemo).toBe(false);
    expect(j.id).not.toBe("jrn_demo");
  });

  it("POST /journeys refuses a station that isn't on the route, naming the field", async () => {
    const res = await makeApiHandler(deps())(route("POST /journeys", { body: timetableInput({ transferStationCode: "XCR" }) }));
    expect(res.statusCode).toBe(422);
    expect(body(res).error.fieldErrors.transferStationCode).toMatch(/doesn't stop at XCR/);
  });

  it("POST /journeys needs a travel date when timetables are available", async () => {
    const res = await makeApiHandler(deps())(route("POST /journeys", { body: timetableInput({ journeyDate: undefined }) }));
    expect(res.statusCode).toBe(422);
    expect(body(res).error.fieldErrors.journeyDate).toBeDefined();
  });

  it("POST /journeys refuses a connection that has already left", async () => {
    // 7 Jan 2026 was a Wednesday, a 90002 run day, so only the date is wrong.
    const res = await makeApiHandler(deps())(route("POST /journeys", { body: timetableInput({ journeyDate: "2026-01-07" }) }));
    expect(res.statusCode).toBe(422);
    expect(body(res).error.fieldErrors.journeyDate).toMatch(/already left/);
  });

  it("POST /journeys names the train field when a train is unknown", async () => {
    const res = await makeApiHandler(deps())(route("POST /journeys", { body: timetableInput({ secondTrainNumber: "99999" }) }));
    expect(res.statusCode).toBe(422);
    expect(body(res).error.fieldErrors.secondTrainNumber).toMatch(/99999/);
  });
});
