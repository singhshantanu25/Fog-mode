import type { TrainObservation } from "@fog-mode/shared";
import { formatTime, signed } from "@/lib/format";

const LOCATION_WORD = { APPROACHING: "approaching", ARRIVED: "arrived at", DEPARTED: "left" } as const;

/** One line describing what a train update said, in plain words. */
export function observationText(o: TrainObservation, transferCode: string): string {
  const t = `Train ${o.trainNumber}`;
  switch (o.kind) {
    case "LOCATION":
      return `${t} ${LOCATION_WORD[o.locationStatus ?? "ARRIVED"]} ${o.stationName ?? o.stationCode}`;
    case "DEPARTURE_PLATFORM":
      return `${t} reported ${o.delayMinutes === 0 ? "on time" : `${signed(o.delayMinutes)} min`} at ${o.stationCode}${o.platform ? `, platform ${o.platform}` : ""}`;
    case "RUN_STATUS":
      return {
        RUNNING: `${t} is running and still calls at ${o.stationCode}`,
        CANCELLED: `${t} is reported cancelled`,
        STATION_SKIPPED: `${t} is reported not calling at ${o.stationCode}`,
        DEPARTED: `${t} left ${o.stationCode}${o.departedAt ? ` at ${formatTime(o.departedAt)}` : ""}`,
      }[o.runStatus ?? "RUNNING"];
    default:
      return `${t} ${o.delayMinutes === 0 ? "on time" : `${signed(o.delayMinutes)} min`} into ${transferCode}${o.platform ? `, platform ${o.platform}` : ""}`;
  }
}
