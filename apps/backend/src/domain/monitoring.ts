import { addMinutes, istDate, type Journey } from "@fog-mode/shared";
import type { EventPayload } from "@fog-mode/event-contracts";
import { effectiveDeparture } from "./journey";
import { DEPARTURE_PLATFORM_WINDOW_MINUTES, POLL_WINDOW_MINUTES } from "./live-config";

export type TrainCheck = EventPayload<"TrainStatusCheckRequested">;

/** Stable shard for the sparse dueForCheck index, spreading writes. */
export function shardFor(journeyId: string, shards: number): number {
  let h = 0;
  for (const ch of journeyId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % shards;
}

export function monitorBucket(shard: number): string {
  return `MON#${shard}`;
}

/**
 * Before the polling window opens there's nothing live to fetch, so the
 * first check is scheduled for the moment it opens.
 */
export function initialNextCheckAt(journey: Journey, now: string): string {
  const opens = addMinutes(journey.secondTrain.scheduledDeparture, -POLL_WINDOW_MINUTES);
  return Date.parse(opens) > Date.parse(now) ? opens : now;
}

/**
 * Turn due journeys into one check per train run. Several journeys watching
 * the same train share one provider call, which matters on a 500-call plan.
 */
export function planTrainChecks(journeys: Journey[], now: string, plannedDeparture?: (j: Journey) => string | undefined): TrainCheck[] {
  const checks = new Map<string, TrainCheck>();
  const add = (number: string, scheduledAt: string, watch: TrainCheck["watches"][number], startDate?: string) => {
    const serviceDate = istDate(scheduledAt);
    const key = `${number}#${serviceDate}`;
    const existing = checks.get(key);
    if (existing) {
      if (!existing.watches.some((w) => w.journeyId === watch.journeyId && w.role === watch.role)) existing.watches.push(watch);
      existing.startDate ??= startDate;
    } else {
      checks.set(key, { trainNumber: number, serviceDate, ...(startDate ? { startDate } : {}), watches: [watch] });
    }
  };
  const nowMs = Date.parse(now);
  for (const j of journeys) {
    if (j.status !== "MONITORING") continue;
    const toDeparture = (Date.parse(effectiveDeparture(j, plannedDeparture?.(j))) - nowMs) / 60_000;
    if (toDeparture < 0 || toDeparture > POLL_WINDOW_MINUTES) continue;
    add(j.firstTrain.number, j.firstTrain.scheduledArrival, {
      journeyId: j.id,
      stationCode: j.transferStation.code,
      role: "FIRST_TRAIN_ARRIVAL",
      scheduledAt: j.firstTrain.scheduledArrival,
    }, j.firstTrain.startDate);
    if (toDeparture <= DEPARTURE_PLATFORM_WINDOW_MINUTES) {
      add(j.secondTrain.number, j.secondTrain.scheduledDeparture, {
        journeyId: j.id,
        stationCode: j.transferStation.code,
        role: "SECOND_TRAIN_DEPARTURE",
        scheduledAt: j.secondTrain.scheduledDeparture,
      }, j.secondTrain.startDate);
    }
  }
  return [...checks.values()];
}
