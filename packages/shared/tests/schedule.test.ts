/**
 * Timetable planning. The two schedules below are SYNTHETIC TEST FIXTURES
 * (train numbers 90001/90002, invented station codes XA..XF). They are not
 * real trains or stations and are never shown in the product.
 */
import { describe, expect, it } from "vitest";
import { buildRoute, findInterchanges, parseRunDays, planConnection, type TrainSchedule } from "../src";

const first: TrainSchedule = {
  number: "90001",
  name: "Fixture Express One",
  provider: "TEST",
  fetchedAt: "2026-12-19T00:00:00Z",
  runDays: [0, 1, 2, 3, 4, 5, 6],
  stops: [
    { sequence: 1, code: "XA", name: "Alpha Jn", departure: "20:00", departureDayOffset: 0 },
    { sequence: 2, code: "XB", name: "Bravo", arrival: "23:10", arrivalDayOffset: 0, departure: "23:15", departureDayOffset: 0 },
    { sequence: 3, code: "XC", name: "Charlie Jn", arrival: "02:30", arrivalDayOffset: 1, departure: "02:40", departureDayOffset: 1 },
    { sequence: 4, code: "XD", name: "Delta", arrival: "06:00", arrivalDayOffset: 1 },
  ],
};

const second: TrainSchedule = {
  number: "90002",
  name: "Fixture Express Two",
  provider: "TEST",
  fetchedAt: "2026-12-19T00:00:00Z",
  runDays: [1, 3, 5], // Mon, Wed, Fri
  stops: [
    { sequence: 1, code: "XE", name: "Echo", departure: "22:00", departureDayOffset: 0 },
    { sequence: 2, code: "XC", name: "Charlie Jn", arrival: "03:05", arrivalDayOffset: 1, departure: "03:15", departureDayOffset: 1 },
    // Same name stem as Charlie Jn but a different station code: not an interchange.
    { sequence: 3, code: "XCR", name: "Charlie Road", arrival: "03:40", arrivalDayOffset: 1, departure: "03:42", departureDayOffset: 1 },
    { sequence: 4, code: "XF", name: "Foxtrot", arrival: "09:00", arrivalDayOffset: 1 },
  ],
};

describe("parseRunDays", () => {
  it("reads day names leniently and refuses what it can't read", () => {
    expect(parseRunDays(["Mon", "WED", "friday"])).toEqual([1, 3, 5]);
    expect(parseRunDays(["Daily"])).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(parseRunDays(["Mon", "Funday"])).toBeUndefined();
    expect(parseRunDays([])).toBeUndefined();
    expect(parseRunDays(undefined)).toBeUndefined();
  });
});

describe("findInterchanges", () => {
  it("matches by station code only, after the boarding station", () => {
    const options = findInterchanges(first, second, "XA");
    expect(options.map((o) => o.code)).toEqual(["XC"]);
    expect(options[0]).toMatchObject({ firstArrival: "02:30", secondDeparture: "03:15", clockGapMinutes: 45 });
  });

  it("finds nothing when the routes share no station", () => {
    const other: TrainSchedule = { ...second, stops: second.stops.filter((s) => s.code !== "XC") };
    expect(findInterchanges(first, other, "XA")).toEqual([]);
  });

  it("drops stations the first train reaches before the boarding station", () => {
    expect(findInterchanges(first, second, "XD")).toEqual([]);
  });
});

describe("planConnection", () => {
  it("works out both trains' runs across midnight", () => {
    // Board XA on Sun 20 Dec 2026 at 20:00; arrive XC Mon 21 Dec 02:30.
    // 90002 runs Mon/Wed/Fri by origin date, so its first run after the
    // arrival starts Mon 21 Dec and leaves XC Tue 22 Dec 03:15: over 12 h.
    const r = planConnection({ first, second, boardingCode: "XA", transferCode: "XC", journeyDate: "2026-12-20" });
    expect(r.plan).toBeUndefined();
    expect(r.issues[0]?.code).toBe("GAP_TOO_LONG");
  });

  it("picks the second train's run that leaves after the arrival", () => {
    // Board Wed 23 Dec: arrive XC Thu 24 Dec 02:30. The 90002 run that left
    // Echo on Wed 23 Dec (a run day) leaves XC Thu 24 Dec 03:15.
    const r = planConnection({ first, second, boardingCode: "XA", transferCode: "XC", destinationCode: "XF", journeyDate: "2026-12-23" });
    expect(r.issues).toEqual([]);
    expect(r.plan).toMatchObject({
      firstStartDate: "2026-12-23",
      secondStartDate: "2026-12-23",
      firstDeparture: "2026-12-23T14:30:00.000Z", // 20:00 IST
      firstArrival: "2026-12-23T21:00:00.000Z", // 02:30 IST on the 24th
      secondDeparture: "2026-12-23T21:45:00.000Z", // 03:15 IST on the 24th
      secondArrival: "2026-12-24T03:30:00.000Z", // 09:00 IST on the 24th
      gapMinutes: 45,
      runDaysChecked: true,
    });
  });

  it("works out the first train's start date from a later boarding station", () => {
    // Board at XC (day 1) on Thu 24 Dec: the run left Alpha on Wed 23 Dec.
    const r = planConnection({ first, second: { ...second, stops: [...second.stops, { sequence: 5, code: "XD", name: "Delta", departure: "07:00", departureDayOffset: 1 }] }, boardingCode: "XC", transferCode: "XD", journeyDate: "2026-12-24" });
    expect(r.plan?.firstStartDate).toBe("2026-12-23");
    expect(r.plan?.firstArrival).toBe("2026-12-24T00:30:00.000Z"); // 06:00 IST on the 24th
  });

  it("refuses stations that aren't on the routes", () => {
    const r = planConnection({ first, second, boardingCode: "ZZ", transferCode: "XCR", destinationCode: "XE", journeyDate: "2026-12-23" });
    expect(r.issues.map((i) => i.code)).toEqual(["BOARDING_NOT_ON_ROUTE", "TRANSFER_NOT_ON_FIRST_ROUTE", "DESTINATION_NOT_AFTER_TRANSFER"]);
    expect(r.plan).toBeUndefined();
  });

  it("refuses a change station the first train reaches before boarding", () => {
    const r = planConnection({ first, second, boardingCode: "XC", transferCode: "XB", journeyDate: "2026-12-23" });
    expect(r.issues.map((i) => i.code)).toContain("TRANSFER_BEFORE_BOARDING");
  });

  it("refuses a date the first train doesn't run", () => {
    const r = planConnection({ first: { ...first, runDays: [1] }, second, boardingCode: "XA", transferCode: "XC", journeyDate: "2026-12-23" });
    expect(r.issues[0]?.code).toBe("FIRST_NOT_RUNNING_THAT_DAY");
  });

  it("says when run days couldn't be checked", () => {
    const r = planConnection({ first, second: { ...second, runDays: undefined }, boardingCode: "XA", transferCode: "XC", journeyDate: "2026-12-23" });
    expect(r.plan?.runDaysChecked).toBe(false);
    expect(r.plan?.gapMinutes).toBe(45);
  });

  it("refuses instead of guessing when a schedule lacks times", () => {
    const noTimes: TrainSchedule = { ...second, stops: second.stops.map((s) => ({ ...s, departure: undefined })) };
    const r = planConnection({ first, second: noTimes, boardingCode: "XA", transferCode: "XC", journeyDate: "2026-12-23" });
    expect(r.issues.map((i) => i.code)).toContain("TRANSFER_NOT_ON_SECOND_ROUTE");
  });
});

describe("buildRoute from timetables", () => {
  const journey = {
    id: "j", status: "MONITORING", isDemo: false, createdAt: "", updatedAt: "",
    firstTrain: { number: "90001", name: "One", boardingStation: { code: "XA", name: "Alpha Jn" }, scheduledArrival: "2026-12-23T21:00:00.000Z", startDate: "2026-12-23" },
    transferStation: { code: "XC", name: "Charlie Jn" },
    secondTrain: { number: "90002", name: "Two", destination: { code: "XF", name: "Foxtrot" }, scheduledDeparture: "2026-12-23T21:45:00.000Z", startDate: "2026-12-23" },
    preferences: { stepFree: false, walkingPace: "normal", safetyBufferMinutes: 5, notifications: { emailEnabled: false, smsEnabled: false, smsConsent: false } },
  } as const;

  it("draws every timetable halt with its real time, and no demo stops", () => {
    const r = buildRoute(structuredClone(journey) as never, 0, { first, second });
    expect(r.basis).toBe("timetable");
    expect(r.stops.map((s) => [s.code, s.role])).toEqual([
      ["XA", "origin"], ["XB", "intermediate"], ["XC", "transfer"], ["XCR", "intermediate"], ["XF", "destination"],
    ]);
    expect(r.firstDeparture).toBe("2026-12-23T14:30:00.000Z"); // 20:00 IST
    expect(r.stops[1]!.scheduled).toBe("2026-12-23T17:40:00.000Z"); // Bravo 23:10 IST
    expect(r.secondArrival).toBe("2026-12-24T03:30:00.000Z"); // Foxtrot 09:00 IST
  });

  it("a live journey with no timetable shows only its own stations", () => {
    const r = buildRoute({ ...structuredClone(journey), firstTrain: { ...journey.firstTrain, boardingStation: { code: "NDLS", name: "New Delhi" } }, transferStation: { code: "PRYJ", name: "Prayagraj Jn" } } as never);
    expect(r.basis).toBe("unknown");
    expect(r.stops.filter((s) => s.role === "intermediate")).toEqual([]);
  });
});
