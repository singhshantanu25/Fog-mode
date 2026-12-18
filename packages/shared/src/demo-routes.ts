import { addMinutes, toMs } from "./time";
import type { Journey, LocationStatus } from "./types";

/**
 * DEMO route geometry for the strip map. Station names are real places on
 * these lines, but the run times and the order shown are illustrative: they
 * are not timetable data and the UI labels them as demo data. A real
 * timetable provider replaces this table in a later phase.
 */

export interface DemoLeg {
  from: string;
  to: string;
  /** Typical run time for the leg, in minutes (illustrative). */
  minutes: number;
  /** Intermediate stops with their share of the run, 0 to 1. */
  stops: Array<{ code: string; name: string; at: number }>;
}

const LEGS: DemoLeg[] = [
  {
    from: "NDLS",
    to: "PRYJ",
    minutes: 400,
    stops: [
      { code: "GZB", name: "Ghaziabad", at: 0.06 },
      { code: "ALJN", name: "Aligarh Jn", at: 0.24 },
      { code: "TDL", name: "Tundla Jn", at: 0.38 },
      { code: "ETW", name: "Etawah", at: 0.52 },
      { code: "CNB", name: "Kanpur Central", at: 0.74 },
      { code: "FTP", name: "Fatehpur", at: 0.86 },
    ],
  },
  {
    from: "PRYJ",
    to: "BSB",
    minutes: 150,
    stops: [
      { code: "JNH", name: "Janghai Jn", at: 0.38 },
      { code: "BOY", name: "Bhadohi", at: 0.62 },
    ],
  },
  {
    from: "NDLS",
    to: "CNB",
    minutes: 290,
    stops: [
      { code: "GZB", name: "Ghaziabad", at: 0.08 },
      { code: "ALJN", name: "Aligarh Jn", at: 0.36 },
      { code: "TDL", name: "Tundla Jn", at: 0.55 },
      { code: "ETW", name: "Etawah", at: 0.74 },
    ],
  },
  {
    from: "CNB",
    to: "GKP",
    minutes: 360,
    stops: [
      { code: "LKO", name: "Lucknow Charbagh", at: 0.22 },
      { code: "BBK", name: "Barabanki Jn", at: 0.34 },
      { code: "GD", name: "Gonda Jn", at: 0.6 },
      { code: "BST", name: "Basti", at: 0.82 },
    ],
  },
  {
    from: "HWH",
    to: "DDU",
    minutes: 620,
    stops: [
      { code: "BWN", name: "Barddhaman Jn", at: 0.12 },
      { code: "ASN", name: "Asansol Jn", at: 0.32 },
      { code: "DHN", name: "Dhanbad Jn", at: 0.44 },
      { code: "GAYA", name: "Gaya Jn", at: 0.72 },
      { code: "SSM", name: "Sasaram", at: 0.88 },
    ],
  },
  {
    from: "DDU",
    to: "DDN",
    minutes: 980,
    stops: [
      { code: "BSB", name: "Varanasi Jn", at: 0.04 },
      { code: "LKO", name: "Lucknow Charbagh", at: 0.32 },
      { code: "BE", name: "Bareilly", at: 0.55 },
      { code: "MB", name: "Moradabad", at: 0.66 },
      { code: "HW", name: "Haridwar Jn", at: 0.9 },
    ],
  },
  {
    from: "GKP",
    to: "LKO",
    minutes: 290,
    stops: [
      { code: "BST", name: "Basti", at: 0.2 },
      { code: "GD", name: "Gonda Jn", at: 0.46 },
      { code: "BBK", name: "Barabanki Jn", at: 0.86 },
    ],
  },
  {
    from: "LKO",
    to: "NDLS",
    minutes: 560,
    stops: [
      { code: "HRI", name: "Hardoi", at: 0.18 },
      { code: "BE", name: "Bareilly", at: 0.4 },
      { code: "MB", name: "Moradabad", at: 0.62 },
      { code: "GZB", name: "Ghaziabad", at: 0.94 },
    ],
  },
  {
    from: "MFP",
    to: "LKO",
    minutes: 560,
    stops: [
      { code: "HJP", name: "Hajipur Jn", at: 0.08 },
      { code: "CPR", name: "Chhapra", at: 0.24 },
      { code: "SV", name: "Siwan Jn", at: 0.38 },
      { code: "GKP", name: "Gorakhpur Jn", at: 0.58 },
      { code: "GD", name: "Gonda Jn", at: 0.8 },
    ],
  },
  {
    from: "LKO",
    to: "ANVT",
    minutes: 510,
    stops: [
      { code: "BE", name: "Bareilly", at: 0.42 },
      { code: "MB", name: "Moradabad", at: 0.64 },
    ],
  },
];

/** Default run time when the leg is not in the demo table. */
const DEFAULT_LEG_MINUTES = 300;

export function findDemoLeg(from: string, to: string): DemoLeg | undefined {
  const a = from.toUpperCase();
  const b = to.toUpperCase();
  return LEGS.find((l) => l.from === a && l.to === b) ?? reverse(LEGS.find((l) => l.from === b && l.to === a));
}

function reverse(leg: DemoLeg | undefined): DemoLeg | undefined {
  if (!leg) return undefined;
  return {
    from: leg.to,
    to: leg.from,
    minutes: leg.minutes,
    stops: [...leg.stops].reverse().map((s) => ({ ...s, at: Number((1 - s.at).toFixed(3)) })),
  };
}

export type RouteStopRole = "origin" | "intermediate" | "transfer" | "destination";

export interface RouteStop {
  code: string;
  name: string;
  role: RouteStopRole;
  /** Which train serves the stop: 1 before the change, 2 after. */
  leg: 1 | 2;
  /** Position along the whole drawn route, 0 to 1. */
  position: number;
  /** Timetable time at the stop (illustrative for intermediate stops). */
  scheduled: string;
  /** Expected time with the current first-train delay applied (leg 1 only). */
  expected?: string;
}

export interface RouteModel {
  stops: RouteStop[];
  /** Position of the transfer station, 0 to 1. */
  transferAt: number;
  /** True when no demo geometry exists for a leg and stops are omitted. */
  approximate: boolean;
  firstDeparture: string;
  secondArrival: string;
}

/**
 * Build the strip-map model for a journey. Leg 1 takes 62% of the drawing so
 * the part being monitored gets the room. Times for intermediate stops are
 * interpolated from the demo run time, so they are illustrative only.
 */
export function buildRoute(journey: Journey, delayMinutes = 0): RouteModel {
  const t1 = journey.firstTrain;
  const t2 = journey.secondTrain;
  const leg1 = findDemoLeg(t1.boardingStation.code, journey.transferStation.code);
  const leg2 = findDemoLeg(journey.transferStation.code, t2.destination.code);
  const leg1Minutes = leg1?.minutes ?? DEFAULT_LEG_MINUTES;
  const leg2Minutes = leg2?.minutes ?? DEFAULT_LEG_MINUTES;
  const firstDeparture = t1.scheduledDeparture ?? addMinutes(t1.scheduledArrival, -leg1Minutes);
  const secondArrival = addMinutes(t2.scheduledDeparture, leg2Minutes);
  const split = 0.62;

  const at1 = (share: number) => share * split;
  const at2 = (share: number) => split + share * (1 - split);
  const legTime = (start: string, end: string, share: number) =>
    new Date(toMs(start) + (toMs(end) - toMs(start)) * share).toISOString();

  const stops: RouteStop[] = [
    {
      code: t1.boardingStation.code,
      name: t1.boardingStation.name,
      role: "origin",
      leg: 1,
      position: 0,
      scheduled: firstDeparture,
    },
    ...(leg1?.stops ?? []).map<RouteStop>((s) => {
      const scheduled = legTime(firstDeparture, t1.scheduledArrival, s.at);
      return {
        code: s.code,
        name: s.name,
        role: "intermediate",
        leg: 1,
        position: at1(s.at),
        scheduled,
        expected: addMinutes(scheduled, Math.round(delayMinutes * s.at)),
      };
    }),
    {
      code: journey.transferStation.code,
      name: journey.transferStation.name,
      role: "transfer",
      leg: 1,
      position: split,
      scheduled: t1.scheduledArrival,
      expected: addMinutes(t1.scheduledArrival, delayMinutes),
    },
    ...(leg2?.stops ?? []).map<RouteStop>((s) => ({
      code: s.code,
      name: s.name,
      role: "intermediate",
      leg: 2,
      position: at2(s.at),
      scheduled: legTime(t2.scheduledDeparture, secondArrival, s.at),
    })),
    {
      code: t2.destination.code,
      name: t2.destination.name,
      role: "destination",
      leg: 2,
      position: 1,
      scheduled: secondArrival,
    },
  ];

  return { stops, transferAt: split, approximate: !leg1 || !leg2, firstDeparture, secondArrival };
}

/**
 * Where the first train is on the drawn route, 0 to transferAt. The delay
 * stretches the run evenly; this is a visual estimate for the demo, not a
 * reported position.
 */
export function trainProgress(route: RouteModel, expectedArrival: string, now: number): number {
  const start = toMs(route.firstDeparture);
  const end = toMs(expectedArrival);
  if (now <= start) return 0;
  if (now >= end) return route.transferAt;
  return ((now - start) / (end - start)) * route.transferAt;
}

/* ------------------------------------------------------------------ */
/* Where is the first train?                                           */
/* ------------------------------------------------------------------ */

export type TrainPhase = "not-started" | "running" | "approaching" | "at-station" | "arrived";

export interface TrainLocation {
  /** Position on the drawn route, 0 to transferAt. */
  progress: number;
  phase: TrainPhase;
  /** Station the train is at, or last left. */
  lastStop?: RouteStop;
  /** Next station the train will reach. */
  nextStop?: RouteStop;
  minutesToNext?: number;
  /** "reported" when a location update anchors the estimate. */
  source: "timetable" | "reported";
  /** Estimated arrival time at each first-train stop, keyed by station code. */
  etas: Record<string, string>;
}

/** Minutes a train stands at an intermediate stop (illustrative). */
export const DWELL_MINUTES = 2;
/** Within this many minutes of a stop, the train is "approaching" it. */
export const APPROACH_MINUTES = 4;

/**
 * Estimate where the first train is. Without a location update, the run from
 * departure to the expected arrival is spread over the stops, with a short
 * stand at each one, so the marker stops at stations and moves between them.
 * A location update (approaching, arrived, departed) re-anchors the estimate
 * at that station. This is a demo estimate, never presented as tracking.
 */
export function locateTrain(
  route: RouteModel,
  expectedArrival: string,
  now: number,
  location?: { stationCode: string; locationStatus?: LocationStatus; observedAt: string },
): TrainLocation {
  const stops = route.stops.filter((s) => s.leg === 1);
  const n = stops.length;
  const start = toMs(route.firstDeparture);
  const end = toMs(expectedArrival);
  const intermediates = stops.filter((s) => s.role === "intermediate").length;
  const total = Math.max(1, (end - start) / 60_000);
  const dwell = total - DWELL_MINUTES * intermediates > total * 0.5 ? DWELL_MINUTES : 0;
  const running = total - dwell * intermediates;
  const seg = (i: number) => (running * (stops[i]!.position - stops[i - 1]!.position)) / route.transferAt;
  const standAt = (i: number) => (stops[i]!.role === "intermediate" ? dwell : 0);

  const arrive: number[] = new Array(n).fill(0);
  const depart: number[] = new Array(n).fill(0);
  arrive[0] = depart[0] = start;
  for (let i = 1; i < n; i++) {
    arrive[i] = depart[i - 1]! + seg(i) * 60_000;
    depart[i] = arrive[i]! + standAt(i) * 60_000;
  }

  let source: TrainLocation["source"] = "timetable";
  const k = location ? stops.findIndex((s) => s.code === location.stationCode) : -1;
  if (location && k > 0) {
    const t = toMs(location.observedAt);
    const at = location.locationStatus === "APPROACHING" ? t + 2 * 60_000 : location.locationStatus === "DEPARTED" ? t - standAt(k) * 60_000 : t;
    arrive[k] = at;
    depart[k] = location.locationStatus === "DEPARTED" ? t : at + standAt(k) * 60_000;
    for (let i = k + 1; i < n; i++) {
      arrive[i] = depart[i - 1]! + seg(i) * 60_000;
      depart[i] = arrive[i]! + standAt(i) * 60_000;
    }
    source = "reported";
  }

  const etas: Record<string, string> = {};
  stops.forEach((s, i) => (etas[s.code] = new Date(arrive[i]!).toISOString()));
  const base = { source, etas };

  if (now < start) return { ...base, progress: 0, phase: "not-started", lastStop: stops[0], nextStop: stops[1] };
  for (let i = 1; i < n; i++) {
    if (now < arrive[i]!) {
      const span = Math.max(1, arrive[i]! - depart[i - 1]!);
      const frac = Math.min(1, Math.max(0, 1 - (arrive[i]! - now) / span));
      const left = (arrive[i]! - now) / 60_000;
      return {
        ...base,
        progress: stops[i - 1]!.position + frac * (stops[i]!.position - stops[i - 1]!.position),
        phase: left <= APPROACH_MINUTES ? "approaching" : "running",
        lastStop: stops[i - 1],
        nextStop: stops[i],
        minutesToNext: Math.max(0, Math.ceil(left)),
      };
    }
    if (now < depart[i]!) {
      return { ...base, progress: stops[i]!.position, phase: "at-station", lastStop: stops[i], nextStop: stops[i + 1] };
    }
  }
  return { ...base, progress: route.transferAt, phase: "arrived", lastStop: stops[n - 1] };
}
