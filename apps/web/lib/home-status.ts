import { trainDisplayState, type Journey, type RiskAssessment, type TrainDataStatus } from "@fog-mode/shared";

/** "00:34" style durations, as on a departure board. Negative keeps a minus. */
export function clockDuration(minutes: number): string {
  const sign = minutes < 0 ? "−" : "";
  const m = Math.abs(Math.round(minutes));
  return `${sign}${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/**
 * A duration for the big status figures: minutes under an hour ("2", "min";
 * "−12", "min"), hours and minutes from an hour ("4:17", "h"), so 2 minutes
 * never reads as "00:02 h".
 */
export function boardDuration(minutes: number): { value: string; unit: "min" | "h" } {
  const sign = minutes < 0 ? "−" : "";
  const m = Math.abs(Math.round(minutes));
  if (m < 60) return { value: `${sign}${m}`, unit: "min" };
  return { value: `${sign}${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`, unit: "h" };
}

/** The same as one string: "2 min", "−12 min", "1:05 h". */
export function durationText(minutes: number): string {
  const d = boardDuration(minutes);
  return `${d.value} ${d.unit}`;
}

export type StatusTone = "clear" | "watch" | "risk" | "neutral";

/** What the status panel's chip may truthfully say about the data behind the state. */
export function feedLabel(j: Journey, a: RiskAssessment, data?: TrainDataStatus[]): { text: string; live: boolean } {
  if (j.isDemo) return { text: "DEMO", live: false };
  if (j.status !== "MONITORING") return { text: j.status === "COMPLETED" ? "FINISHED" : "NOT MONITORED", live: false };
  // The train that still matters: once the first train is in, the connecting train's data counts.
  const first = activeTrain(data);
  if (first?.monitoringStatus === "PAUSED_MONTHLY_QUOTA") return { text: "UPDATES PAUSED", live: false };
  if ((a.freshness === "STALE" && !a.arrivalConfirmed) || first?.freshness === "STALE") return { text: "DATA STALE", live: false };
  if (a.arrival.basis !== "observed" && first?.role !== "SECOND") return { text: "TIMETABLE", live: false };
  // LIVE only for data RailRadar updated in the last few minutes; older data says how old it is.
  if (first && (first.display ?? trainDisplayState(first)) !== "LIVE") return { text: first.ageMinutes !== null ? `UPDATED ${first.ageMinutes} MIN AGO` : "TIMETABLE", live: false };
  return { text: "LIVE", live: true };
}

/**
 * The train whose data matters now: the first train until it is confirmed at
 * the change station (its run then ends), then the connecting train.
 */
export function activeTrain(data?: TrainDataStatus[]): TrainDataStatus | undefined {
  const first = data?.find((s) => s.role === "FIRST");
  const second = data?.find((s) => s.role === "SECOND");
  if (first && first.monitoringStatus === "ENDED" && second && second.monitoringStatus !== "ENDED") return second;
  return first;
}

/** First train's running status, from the engine's arrival estimate only. */
export function firstTrainStatus(j: Journey, a: RiskAssessment, data?: TrainDataStatus[]): { label: string; tone: StatusTone } {
  if (j.status !== "MONITORING") return { label: j.status === "COMPLETED" ? "Finished" : "Not watched", tone: "neutral" };
  // Confirmed at the change station: its old update is history, not a warning.
  if (a.arrivalConfirmed) return { label: "Arrived", tone: "clear" };
  if (a.arrival.basis !== "observed") return { label: "Timetable", tone: "neutral" };
  const s = data?.find((x) => x.role === "FIRST");
  // RailRadar data over 30 minutes old: say so rather than "on time".
  if (s && (s.display === "STALE" || s.freshness === "STALE")) return { label: `${a.arrival.delayMinutes > 2 ? `${a.arrival.delayMinutes} min late · ` : ""}old data`, tone: "watch" };
  const d = a.arrival.delayMinutes;
  if (d <= 2 && d >= -2) return { label: "On Time", tone: "clear" };
  if (d < 0) return { label: `${-d} min early`, tone: "clear" };
  return { label: `${d} min late`, tone: d >= 30 ? "risk" : "watch" };
}

/** Connecting train's status: only a reported live delay counts. */
export function secondTrainStatus(j: Journey, a: RiskAssessment, data?: TrainDataStatus[]): { label: string; tone: StatusTone } {
  if (j.status !== "MONITORING") return { label: j.status === "COMPLETED" ? "Finished" : "Not watched", tone: "neutral" };
  const dep = a.departure;
  if (!dep || dep.basis !== "live-delay") {
    // RailRadar has a recent report but no delay the engine counts on (on
    // time, early, or within the make-up allowance): say what RailRadar
    // reports; the plan still uses the timetable departure.
    const s = data?.find((x) => x.role === "SECOND");
    const shown = s ? (s.display ?? trainDisplayState(s)) : undefined;
    if (s && (shown === "LIVE" || shown === "RECENT") && s.delayMinutes !== undefined) {
      if (s.delayMinutes <= 2) return { label: "On Time", tone: "clear" };
      return { label: `${s.delayMinutes} min late`, tone: "watch" };
    }
    return { label: "Timetable", tone: "neutral" };
  }
  const d = dep.reportedDelayMinutes;
  if (d <= 2) return { label: "On Time", tone: "clear" };
  return { label: `${d} min late`, tone: d >= 30 ? "risk" : "watch" };
}
