import { addMinutes, findStation, type Journey, type StationRef } from "@fog-mode/shared";
import { evaluate, ingestObservation, newId, STATE_VERSION, type DemoState } from "./pipeline";

/**
 * DEMO journeys. Train numbers and names are real Indian Railways services
 * used for realism only; every time, delay and platform below is simulated
 * and the UI labels it as demo data. Times are relative to when the demo is
 * seeded so the scenarios stay live.
 */

/** [minutes relative to seed time, delay in minutes]. Negative = past. */
type DelayKey = [number, number];

interface PlatformChange {
  at: number;
  arrival?: string;
  departure?: string;
}

interface SeedSpec {
  id: string;
  label: string;
  t1: { number: string; name: string; from: StationRef; arrive: number };
  transfer: string;
  t2: { number: string; name: string; to: StationRef; depart: number };
  arrivalPlatform?: string;
  departurePlatform?: string;
  stepFree?: boolean;
  walkingPace?: Journey["preferences"]["walkingPace"];
  safety?: number;
  sms?: boolean;
  /** Delay keyframes; updates arrive between them at a realistic cadence. */
  delays: DelayKey[];
  platformChanges?: PlatformChange[];
  /** Updates stop after this time (defaults to the last keyframe). */
  quietAfter?: number;
}

const SPECS: SeedSpec[] = [
  {
    id: "jrn_dli_bsb",
    label: "Home for the wedding",
    t1: { number: "12417", name: "Prayagraj Express", from: { code: "NDLS", name: "New Delhi" }, arrive: 58 },
    transfer: "PRYJ",
    t2: { number: "15159", name: "Sarnath Express", to: { code: "BSB", name: "Varanasi Jn" }, depart: 108 },
    arrivalPlatform: "4",
    departurePlatform: "7",
    delays: [[-420, 5], [-300, 12], [-180, 18], [-70, 24], [-34, 29], [-13, 32], [-3, 34]],
  },
  {
    id: "jrn_cnb_gkp",
    label: "Work trip",
    t1: { number: "12034", name: "Kanpur Shatabdi", from: { code: "NDLS", name: "New Delhi" }, arrive: 150 },
    transfer: "CNB",
    t2: { number: "15004", name: "Chauri Chaura Express", to: { code: "GKP", name: "Gorakhpur Jn" }, depart: 225 },
    arrivalPlatform: "1",
    departurePlatform: "6",
    safety: 10,
    delays: [[-95, 0], [-41, 5], [-2, 8]],
  },
  {
    id: "jrn_hwh_ddn",
    label: "With Nani to Dehradun",
    t1: { number: "12381", name: "Poorva Express", from: { code: "HWH", name: "Howrah Jn" }, arrive: 42 },
    transfer: "DDU",
    t2: { number: "13009", name: "Doon Express", to: { code: "DDN", name: "Dehradun" }, depart: 100 },
    departurePlatform: "5",
    walkingPace: "relaxed",
    sms: true,
    delays: [[-240, 10], [-150, 18], [-80, 22], [-26, 25]],
  },
  {
    id: "jrn_gkp_ndls",
    label: "Back to Delhi",
    t1: { number: "12553", name: "Vaishali Express", from: { code: "GKP", name: "Gorakhpur Jn" }, arrive: 25 },
    transfer: "LKO",
    t2: { number: "12230", name: "Lucknow Mail", to: { code: "NDLS", name: "New Delhi" }, depart: 60 },
    arrivalPlatform: "2",
    departurePlatform: "3",
    delays: [[-210, 20], [-125, 30], [-46, 38], [-20, 44], [-1, 48]],
    platformChanges: [{ at: -46, departure: "6" }],
  },
  {
    id: "jrn_mfp_lko",
    label: "Last week's visit",
    t1: { number: "15707", name: "Amrapali Express", from: { code: "MFP", name: "Muzaffarpur Jn" }, arrive: -1310 },
    transfer: "LKO",
    t2: { number: "14005", name: "Lichchavi Express", to: { code: "ANVT", name: "Anand Vihar Terminal" }, depart: -1245 },
    arrivalPlatform: "3",
    departurePlatform: "6",
    delays: [[-1500, 6], [-1400, 11], [-1330, 9], [-1305, 8], [-1250, 8]],
  },
];

function buildJourney(spec: SeedSpec, seedAt: string): Journey {
  const station = findStation(spec.transfer);
  return {
    id: spec.id,
    label: spec.label,
    firstTrain: {
      number: spec.t1.number,
      name: spec.t1.name,
      boardingStation: spec.t1.from,
      scheduledArrival: addMinutes(seedAt, spec.t1.arrive),
    },
    transferStation: { code: spec.transfer, name: station?.name ?? spec.transfer },
    secondTrain: {
      number: spec.t2.number,
      name: spec.t2.name,
      destination: spec.t2.to,
      scheduledDeparture: addMinutes(seedAt, spec.t2.depart),
    },
    expectedArrivalPlatform: spec.arrivalPlatform,
    expectedDeparturePlatform: spec.departurePlatform,
    preferences: {
      stepFree: spec.stepFree ?? false,
      walkingPace: spec.walkingPace ?? "normal",
      safetyBufferMinutes: spec.safety ?? 5,
      notifications: {
        emailEnabled: true,
        email: "traveller@example.com",
        smsEnabled: spec.sms ?? false,
        phone: spec.sms ? "98XXXXXX21" : undefined,
        smsConsent: spec.sms ?? false,
      },
    },
    status: "MONITORING",
    createdAt: addMinutes(seedAt, (spec.delays[0]?.[0] ?? 0) - 30),
    updatedAt: addMinutes(seedAt, spec.delays[0]?.[0] ?? 0),
    isDemo: true,
  };
}

/**
 * Replays each journey's history through the real pipeline, with monitoring
 * ticks between updates, so seeded alerts are exactly what the engine would
 * have produced.
 */
export function createSeedState(seedAt: string = new Date().toISOString()): DemoState {
  const state: DemoState = {
    version: STATE_VERSION,
    seededAt: seedAt,
    journeys: [],
    observations: [],
    alerts: [],
    memory: {},
    activity: [],
  };

  for (const spec of SPECS) {
    const journey = buildJourney(spec, seedAt);
    state.journeys.push(journey);

    const first = spec.delays[0]?.[0] ?? 0;
    const quiet = spec.quietAfter ?? spec.delays[spec.delays.length - 1]?.[0] ?? 0;
    const end = Math.min(0, spec.t2.depart + 10);
    evaluate(state, journey, addMinutes(seedAt, first - 5), "journey-change");

    // Update times follow the monitoring cadence: sparse when far out,
    // every couple of minutes in the final hour.
    const updateTimes = new Set<number>();
    for (let t = first; t < quiet; ) {
      updateTimes.add(t);
      const toDeparture = spec.t2.depart - t;
      t += toDeparture > 240 ? 15 : toDeparture > 60 ? 5 : 3;
    }
    updateTimes.add(quiet);

    const delayAt = (t: number): number => {
      const keys = spec.delays;
      for (let i = 0; i < keys.length - 1; i++) {
        const [t0, d0] = keys[i]!;
        const [t1, d1] = keys[i + 1]!;
        if (t >= t0 && t <= t1) return Math.round(d0 + ((d1 - d0) * (t - t0)) / (t1 - t0));
      }
      return keys[keys.length - 1]?.[1] ?? 0;
    };

    let seq = 0;
    let lastEval = first;
    const push = (now: string, kind: "ARRIVAL_STATUS" | "DEPARTURE_PLATFORM", delay: number, platform?: string) => {
      seq += 1;
      ingestObservation(
        state,
        journey,
        {
          observationId: newId("obs"),
          journeyId: journey.id,
          kind,
          trainNumber: kind === "ARRIVAL_STATUS" ? journey.firstTrain.number : journey.secondTrain.number,
          stationCode: journey.transferStation.code,
          delayMinutes: delay,
          platform,
          observedAt: addMinutes(now, -1),
          receivedAt: now,
          dataSource: "DEMO_SIMULATOR",
          sequence: seq,
        },
        now,
      );
    };

    for (let t = first; t <= end; t += 1) {
      const now = addMinutes(seedAt, t);
      let evaluated = false;
      for (const change of spec.platformChanges ?? []) {
        if (change.at !== t) continue;
        if (change.departure) push(now, "DEPARTURE_PLATFORM", 0, change.departure);
        if (change.arrival) push(now, "ARRIVAL_STATUS", delayAt(t), change.arrival);
        evaluated = true;
      }
      if (updateTimes.has(t)) {
        push(now, "ARRIVAL_STATUS", delayAt(t));
        evaluated = true;
      }
      if (evaluated) {
        lastEval = t;
      } else if (t - lastEval >= 5) {
        evaluate(state, journey, now, "monitoring-tick");
        lastEval = t;
      }
    }

    if (spec.t2.depart + 10 < 0) journey.status = "COMPLETED";
  }

  // Older alerts arrive already read, so the bell shows only recent ones.
  const readBefore = Date.parse(seedAt) - 40 * 60_000;
  for (const a of state.alerts) if (Date.parse(a.createdAt) < readBefore) a.readAt = a.createdAt;

  return state;
}
