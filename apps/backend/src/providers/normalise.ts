import type { TrainObservation } from "@fog-mode/shared";
import { stableId } from "../lib/ids";
import type { StopStatus, TrainRunSnapshot } from "./types";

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
/** Clock-skew allowance when deciding whether a reported time is in the past. */
const SKEW_MS = 2 * 60_000;

/**
 * An "actual" arrival only counts as the train having arrived when it is not
 * in the future and the stop isn't marked as still to come. Seen live on
 * 19 Dec 2026: RailRadar filled actualArrival for an upcoming stop with a
 * time 60 min in the future (and 40 min before the timetable, while the train
 * ran 81 min late). Treating that as an arrival made every update look
 * invalid, so the real delay was never used.
 */
export function confirmedActualArrival(stop: StopStatus, fetchedAt: string): string | undefined {
  if (!stop.actualArrival) return undefined;
  const at = Date.parse(stop.actualArrival);
  if (!Number.isFinite(at) || at > Date.parse(fetchedAt) + SKEW_MS) return undefined;
  const status = (stop.status ?? "").toLowerCase();
  if (status && !/arriv|depart|at-station|reached/.test(status)) return undefined;
  return stop.actualArrival;
}

/** Whole-run cancellation, from the run's status or its exceptions (not part-cancellation). */
function runCancelled(snapshot: TrainRunSnapshot): boolean {
  const status = snapshot.runStatus ?? "";
  if (/cancel/i.test(status) && !/partial/i.test(status)) return true;
  return (snapshot.exceptions ?? []).some((e) => /^cancel+ed$/i.test(e.type ?? ""));
}

/**
 * The connecting train's reported departure from the change station, only
 * when it is in the past and the stop says the train has left (the same
 * caution as for arrivals: RailRadar can fill "actual" times in advance).
 */
export function confirmedActualDeparture(stop: StopStatus, fetchedAt: string): string | undefined {
  if (!stop.actualDeparture) return undefined;
  const at = Date.parse(stop.actualDeparture);
  if (!Number.isFinite(at) || at > Date.parse(fetchedAt) + SKEW_MS) return undefined;
  if (!/depart/i.test(stop.status ?? "")) return undefined;
  return stop.actualDeparture;
}

/** RUN_STATUS for one watched station: cancelled, no longer calling there, or (train 2) gone. */
function runStatusFor(snapshot: TrainRunSnapshot, stop: StopStatus | undefined, role: Watch["role"]): { runStatus: NonNullable<TrainObservation["runStatus"]>; departedAt?: string } {
  if (runCancelled(snapshot)) return { runStatus: "CANCELLED" };
  if (!stop || /cancel|skip|divert/i.test(stop.status ?? "")) return { runStatus: "STATION_SKIPPED" };
  if (role === "SECOND_TRAIN_DEPARTURE") {
    const departedAt = confirmedActualDeparture(stop, snapshot.fetchedAt);
    if (departedAt) return { runStatus: "DEPARTED", departedAt };
  }
  return { runStatus: "RUNNING" };
}

export function snapshotToObservations(snapshot: TrainRunSnapshot, watches: Watch[]): TrainObservation[] {
  const out: TrainObservation[] = [];
  const runs: TrainObservation[] = [];
  const dataSource = snapshot.provider === "MOCK" ? "DEMO_SIMULATOR" : "LIVE_PROVIDER";
  const seen = new Set<string>();
  for (const w of watches) {
    const key = `${w.stationCode}#${w.role}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const stop = snapshot.stops.find((s) => s.stationCode === w.stationCode.toUpperCase());
    const run = runStatusFor(snapshot, stop, w.role);
    {
      runs.push({
        observationId: stableId("obs", snapshot.provider, snapshot.trainNumber, snapshot.startDate, w.stationCode, "RUN_STATUS", run.runStatus, snapshot.providerUpdatedAt, run.departedAt),
        journeyId: "",
        kind: "RUN_STATUS",
        trainNumber: snapshot.trainNumber,
        stationCode: w.stationCode.toUpperCase(),
        runStatus: run.runStatus,
        departedAt: run.departedAt,
        delayMinutes: snapshot.delayMinutes,
        observedAt: snapshot.providerUpdatedAt,
        receivedAt: snapshot.fetchedAt,
        dataSource,
      });
    }
    if (!stop) continue;
    if (w.role === "FIRST_TRAIN_ARRIVAL") {
      const arrived = confirmedActualArrival(stop, snapshot.fetchedAt);
      const delay =
        arrived && stop.scheduledArrival
          ? Math.round((Date.parse(arrived) - Date.parse(stop.scheduledArrival)) / 60_000)
          : snapshot.delayMinutes;
      out.push({
        observationId: stableId("obs", snapshot.provider, snapshot.trainNumber, snapshot.startDate, w.stationCode, "ARRIVAL_STATUS", snapshot.providerUpdatedAt, delay, stop.platform, arrived),
        journeyId: "",
        kind: "ARRIVAL_STATUS",
        trainNumber: snapshot.trainNumber,
        stationCode: w.stationCode,
        delayMinutes: delay,
        platform: stop.platform,
        // Only an actual arrival the provider reports counts as "arrived".
        arrivedAt: arrived,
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
    } else {
      // The connecting train: its platform, and its delay, which the engine
      // counts on only in part (see estimateDeparture). The stop's own
      // departure delay wins; otherwise the train's running delay.
      const delay = Math.round(stop.departureDelayMinutes ?? snapshot.delayMinutes ?? 0);
      if (!stop.platform && delay === 0) continue;
      out.push({
        observationId: stableId("obs", snapshot.provider, snapshot.trainNumber, snapshot.startDate, w.stationCode, "DEPARTURE_PLATFORM", snapshot.providerUpdatedAt, stop.platform, delay),
        journeyId: "",
        kind: "DEPARTURE_PLATFORM",
        trainNumber: snapshot.trainNumber,
        stationCode: w.stationCode,
        delayMinutes: delay,
        platform: stop.platform,
        observedAt: snapshot.providerUpdatedAt,
        receivedAt: snapshot.fetchedAt,
        dataSource,
      });
    }
  }
  // Run status last, after the station facts it sits beside.
  return [...out, ...runs];
}
