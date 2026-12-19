import { IST_OFFSET, MINUTE_MS, istDate, toMs } from "./time";

/**
 * A train's timetable, normalised from the railway provider's schedule
 * endpoint. Static data: it says when the train is meant to run, never where
 * it is. Live running status is a separate thing (TrainObservation).
 */
export interface ScheduleStop {
  sequence: number;
  code: string;
  name: string;
  /** Timetable arrival, local IST "HH:MM". Absent at the origin. */
  arrival?: string;
  /** Timetable departure, local IST "HH:MM". Absent at the destination. */
  departure?: string;
  /** Days after the origin departure (origin = 0). */
  arrivalDayOffset?: number;
  departureDayOffset?: number;
  /** Usual platform from the timetable, if the provider gives one. */
  platform?: string;
  distanceKm?: number;
}

export interface TrainSchedule {
  number: string;
  name: string;
  type?: string;
  source?: { code: string; name: string };
  destination?: { code: string; name: string };
  /**
   * Weekdays the train leaves its origin, as 0 = Sunday ... 6 = Saturday.
   * Undefined when the provider's run days couldn't be read; then run days
   * are not checked (and the UI says so).
   */
  runDays?: number[];
  /** Halts only, in route order. */
  stops: ScheduleStop[];
  provider: string;
  fetchedAt: string;
}

const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** Read provider run-day strings ("Mon", "MONDAY", "Daily") leniently. Undefined if any value is unreadable. */
export function parseRunDays(values: unknown): number[] | undefined {
  if (!Array.isArray(values) || values.length === 0) return undefined;
  const out = new Set<number>();
  for (const v of values) {
    if (typeof v !== "string") return undefined;
    const s = v.trim().toLowerCase();
    if (s === "daily" || s === "all") return [0, 1, 2, 3, 4, 5, 6];
    const i = DAY_NAMES.indexOf(s.slice(0, 3));
    if (i < 0) return undefined;
    out.add(i);
  }
  return [...out].sort();
}

/** Add whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** ISO instant for an IST date + "HH:MM". */
export function istInstant(date: string, hhmm: string): string {
  return new Date(toMs(`${date}T${hhmm}:00${IST_OFFSET}`)).toISOString();
}

export function findStop(schedule: TrainSchedule, code: string): ScheduleStop | undefined {
  const c = code.trim().toUpperCase();
  return schedule.stops.find((s) => s.code === c);
}

/** Stops a passenger can board at: every halt that has a departure. */
export function boardingStops(schedule: TrainSchedule): ScheduleStop[] {
  return schedule.stops.filter((s) => s.departure);
}

/** Stops after `fromCode` where the train arrives (to change, or to get off). */
export function stopsAfter(schedule: TrainSchedule, fromCode: string): ScheduleStop[] {
  const i = schedule.stops.findIndex((s) => s.code === fromCode.toUpperCase());
  if (i < 0) return [];
  return schedule.stops.slice(i + 1).filter((s) => s.arrival);
}

export interface InterchangeOption {
  code: string;
  name: string;
  /** First train's timetable arrival here ("HH:MM") and day offset from its origin. */
  firstArrival: string;
  firstArrivalDayOffset: number;
  /** Second train's timetable departure here. */
  secondDeparture: string;
  secondDepartureDayOffset: number;
  /**
   * Minutes from the first train's arrival to the second train's next
   * departure, by the clock alone (0 to 1439). The real gap on a given date
   * also depends on run days; planConnection works that out.
   */
  clockGapMinutes: number;
}

function clockMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/**
 * Stations where the first train stops (after `boardingCode`, if given) and
 * the second train departs from. Matched by station code only: two stations
 * with similar names (e.g. "Prayagraj Jn" PRYJ and "Prayagraj Rambag" PRRB)
 * are different stations.
 */
export function findInterchanges(first: TrainSchedule, second: TrainSchedule, boardingCode?: string): InterchangeOption[] {
  const candidates = boardingCode ? stopsAfter(first, boardingCode) : first.stops.filter((s) => s.arrival);
  const out: InterchangeOption[] = [];
  for (const a of candidates) {
    const b = second.stops.find((s) => s.code === a.code);
    if (!b?.departure || !a.arrival) continue;
    const gap = (clockMinutes(b.departure) - clockMinutes(a.arrival) + 1440) % 1440;
    out.push({
      code: a.code,
      name: a.name,
      firstArrival: a.arrival,
      firstArrivalDayOffset: a.arrivalDayOffset ?? 0,
      secondDeparture: b.departure,
      secondDepartureDayOffset: b.departureDayOffset ?? 0,
      clockGapMinutes: gap,
    });
  }
  return out;
}

export type PlanIssueCode =
  | "BOARDING_NOT_ON_ROUTE"
  | "TRANSFER_NOT_ON_FIRST_ROUTE"
  | "TRANSFER_BEFORE_BOARDING"
  | "TRANSFER_NOT_ON_SECOND_ROUTE"
  | "DESTINATION_NOT_AFTER_TRANSFER"
  | "FIRST_NOT_RUNNING_THAT_DAY"
  | "SECOND_NOT_RUNNING"
  | "TIMES_MISSING"
  | "GAP_TOO_LONG";

export interface PlanIssue {
  code: PlanIssueCode;
  field: "boardingStationCode" | "transferStationCode" | "destinationStationCode" | "journeyDate" | "secondTrainNumber";
  message: string;
}

export interface ConnectionPlan {
  firstStartDate: string;
  secondStartDate: string;
  boarding: ScheduleStop;
  transfer: { code: string; name: string };
  destination?: ScheduleStop;
  /** First train's timetable departure from the boarding station. */
  firstDeparture: string;
  /** First train's timetable arrival at the change station. */
  firstArrival: string;
  /** Second train's timetable departure from the change station. */
  secondDeparture: string;
  secondArrival?: string;
  /** Timetable minutes between arrival and departure at the change station. */
  gapMinutes: number;
  /** False when the provider's run days couldn't be read. */
  runDaysChecked: boolean;
}

export const MAX_CONNECTION_GAP_MINUTES = 12 * 60;

/**
 * Work out the exact timetable times of one connection: the first train
 * leaving `boardingCode` on `journeyDate` (IST), and the first run of the
 * second train that leaves the change station after it arrives. Pure: the
 * same schedules and inputs always give the same plan.
 */
export function planConnection(input: {
  first: TrainSchedule;
  second: TrainSchedule;
  boardingCode: string;
  transferCode: string;
  destinationCode?: string;
  /** Date the first train leaves the boarding station, IST (YYYY-MM-DD). */
  journeyDate: string;
}): { plan?: ConnectionPlan; issues: PlanIssue[] } {
  const { first, second, journeyDate } = input;
  const issues: PlanIssue[] = [];
  const boarding = findStop(first, input.boardingCode);
  const t1 = findStop(first, input.transferCode);
  const t2 = findStop(second, input.transferCode);
  if (!boarding?.departure) {
    issues.push({ code: "BOARDING_NOT_ON_ROUTE", field: "boardingStationCode", message: `Train ${first.number} doesn't leave from ${input.boardingCode} on its timetable.` });
  }
  if (!t1?.arrival) {
    issues.push({ code: "TRANSFER_NOT_ON_FIRST_ROUTE", field: "transferStationCode", message: `Train ${first.number} doesn't stop at ${input.transferCode}.` });
  } else if (boarding && t1.sequence <= boarding.sequence) {
    issues.push({ code: "TRANSFER_BEFORE_BOARDING", field: "transferStationCode", message: `Train ${first.number} reaches ${t1.name} before ${boarding.name}, so you can't change there.` });
  }
  if (!t2?.departure) {
    issues.push({ code: "TRANSFER_NOT_ON_SECOND_ROUTE", field: "transferStationCode", message: `Train ${second.number} doesn't leave from ${input.transferCode}.` });
  }
  let destination: ScheduleStop | undefined;
  if (input.destinationCode) {
    destination = findStop(second, input.destinationCode);
    if (!destination?.arrival || (t2 && destination.sequence <= t2.sequence)) {
      issues.push({ code: "DESTINATION_NOT_AFTER_TRANSFER", field: "destinationStationCode", message: `Train ${second.number} doesn't stop at ${input.destinationCode} after ${input.transferCode}.` });
      destination = undefined;
    }
  }
  if (issues.length || !boarding?.departure || !t1?.arrival || !t2?.departure) return { issues };

  const boardOffset = boarding.departureDayOffset ?? 0;
  const firstStartDate = addDays(journeyDate, -boardOffset);
  const runDaysChecked = Boolean(first.runDays && second.runDays);
  if (first.runDays && !first.runDays.includes(weekday(firstStartDate))) {
    issues.push({
      code: "FIRST_NOT_RUNNING_THAT_DAY",
      field: "journeyDate",
      message: `Train ${first.number} doesn't run from ${boarding.name} on that date by its timetable.`,
    });
    return { issues };
  }
  const firstDeparture = istInstant(addDays(firstStartDate, boardOffset), boarding.departure);
  const firstArrival = istInstant(addDays(firstStartDate, t1.arrivalDayOffset ?? 0), t1.arrival);
  const arrMs = toMs(firstArrival);

  // The second train's run: try start dates around the arrival date and take
  // the earliest departure after the arrival on a day it runs.
  const depOffset = t2.departureDayOffset ?? 0;
  const arrivalDate = istDate(firstArrival);
  let best: { start: string; dep: string } | undefined;
  for (let k = -1; k <= 2; k++) {
    const start = addDays(arrivalDate, k - depOffset);
    if (second.runDays && !second.runDays.includes(weekday(start))) continue;
    const dep = istInstant(addDays(start, depOffset), t2.departure);
    if (toMs(dep) <= arrMs) continue;
    if (!best || toMs(dep) < toMs(best.dep)) best = { start, dep };
  }
  if (!best) {
    issues.push({ code: "SECOND_NOT_RUNNING", field: "secondTrainNumber", message: `No run of train ${second.number} leaves ${t2.name} after you arrive, by its timetable.` });
    return { issues };
  }
  const gapMinutes = Math.round((toMs(best.dep) - arrMs) / MINUTE_MS);
  if (gapMinutes > MAX_CONNECTION_GAP_MINUTES) {
    issues.push({
      code: "GAP_TOO_LONG",
      field: "transferStationCode",
      message: `The next train ${second.number} leaves ${t2.name} ${Math.floor(gapMinutes / 60)} h after you arrive. Fog Mode watches connections up to 12 hours apart.`,
    });
    return { issues };
  }
  const secondArrival =
    destination?.arrival ? istInstant(addDays(best.start, destination.arrivalDayOffset ?? 0), destination.arrival) : undefined;
  return {
    issues,
    plan: {
      firstStartDate,
      secondStartDate: best.start,
      boarding,
      transfer: { code: t1.code, name: t1.name },
      destination,
      firstDeparture,
      firstArrival,
      secondDeparture: best.dep,
      secondArrival,
      gapMinutes,
      runDaysChecked,
    },
  };
}
