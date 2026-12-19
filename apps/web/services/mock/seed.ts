import { addMinutes, type Journey } from "@fog-mode/shared";
import { DEMO_SPEC, demoJourney } from "../demo/demo-journey";
import { evaluate, ingestObservation, newId, STATE_VERSION, type DemoState } from "./pipeline";

/**
 * Seeds the browser-only demo with THE single demo journey (see
 * services/demo/demo-journey.ts). Times are relative to when the demo is
 * seeded so the scenario stays live. Everything is invented and labelled.
 */
const SPECS = [DEMO_SPEC];

function buildJourney(_spec: typeof DEMO_SPEC, seedAt: string): Journey {
  return demoJourney(seedAt);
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
    const quiet = spec.delays[spec.delays.length - 1]?.[0] ?? 0;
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
