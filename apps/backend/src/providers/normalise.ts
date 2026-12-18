import type { TrainObservation } from "@fog-mode/shared";
import { stableId } from "../lib/ids";
import type { TrainRunSnapshot } from "./types";

export type Watch = { stationCode: string; role: "FIRST_TRAIN_ARRIVAL" | "SECOND_TRAIN_DEPARTURE" };

/**
 * normalizeTrainUpdate: turn one provider snapshot into Fog Mode
 * observations for the stations journeys are watching. Observation ids are
 * derived from the provider's own update time, so fetching the same update
 * twice produces the same id and is stored once.
 *
 * Arrival delay at the change station: if the provider reports an actual
 * arrival there we use it; otherwise the train's current running delay is
 * carried forward. That is an estimate, and the engine widens its late-side
 * spread as the data ages.
 */
export function snapshotToObservations(snapshot: TrainRunSnapshot, watches: Watch[]): TrainObservation[] {
  const out: TrainObservation[] = [];
  const dataSource = snapshot.provider === "MOCK" ? "DEMO_SIMULATOR" : "LIVE_PROVIDER";
  const seen = new Set<string>();
  for (const w of watches) {
    const key = `${w.stationCode}#${w.role}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const stop = snapshot.stops.find((s) => s.stationCode === w.stationCode.toUpperCase());
    if (!stop) continue;
    if (w.role === "FIRST_TRAIN_ARRIVAL") {
      const delay =
        stop.actualArrival && stop.scheduledArrival
          ? Math.round((Date.parse(stop.actualArrival) - Date.parse(stop.scheduledArrival)) / 60_000)
          : snapshot.delayMinutes;
      out.push({
        observationId: stableId("obs", snapshot.provider, snapshot.trainNumber, snapshot.startDate, w.stationCode, "ARRIVAL_STATUS", snapshot.providerUpdatedAt, delay, stop.platform, stop.actualArrival),
        journeyId: "",
        kind: "ARRIVAL_STATUS",
        trainNumber: snapshot.trainNumber,
        stationCode: w.stationCode,
        delayMinutes: delay,
        platform: stop.platform,
        // Only an actual arrival the provider reports counts as "arrived".
        arrivedAt: stop.actualArrival && Number.isFinite(Date.parse(stop.actualArrival)) ? stop.actualArrival : undefined,
        observedAt: snapshot.providerUpdatedAt,
        receivedAt: snapshot.fetchedAt,
        dataSource,
      });
      const loc = snapshot.currentLocation;
      if (loc) {
        out.push({
          observationId: stableId("obs", snapshot.provider, snapshot.trainNumber, snapshot.startDate, "LOCATION", loc.stationCode, loc.status, snapshot.providerUpdatedAt),
          journeyId: "",
          kind: "LOCATION",
          trainNumber: snapshot.trainNumber,
          stationCode: loc.stationCode,
          stationName: loc.stationName,
          locationStatus: loc.status,
          delayMinutes: snapshot.delayMinutes,
          observedAt: snapshot.providerUpdatedAt,
          receivedAt: snapshot.fetchedAt,
          dataSource,
        });
      }
    } else if (stop.platform) {
      out.push({
        observationId: stableId("obs", snapshot.provider, snapshot.trainNumber, snapshot.startDate, w.stationCode, "DEPARTURE_PLATFORM", snapshot.providerUpdatedAt, stop.platform),
        journeyId: "",
        kind: "DEPARTURE_PLATFORM",
        trainNumber: snapshot.trainNumber,
        stationCode: w.stationCode,
        delayMinutes: stop.departureDelayMinutes ?? 0,
        platform: stop.platform,
        observedAt: snapshot.providerUpdatedAt,
        receivedAt: snapshot.fetchedAt,
        dataSource,
      });
    }
  }
  return out;
}
