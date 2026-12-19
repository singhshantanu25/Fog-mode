import type { Journey, RiskAssessment } from "@fog-mode/shared";

/** "00:34" style durations, as on a departure board. Negative keeps a minus. */
export function clockDuration(minutes: number): string {
  const sign = minutes < 0 ? "−" : "";
  const m = Math.abs(Math.round(minutes));
  return `${sign}${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export type StatusTone = "clear" | "watch" | "risk" | "neutral";

/** What the status panel's chip may truthfully say about the data behind the state. */
export function feedLabel(j: Journey, a: RiskAssessment): { text: string; live: boolean } {
  if (j.isDemo) return { text: "DEMO", live: false };
  if (j.status !== "MONITORING") return { text: j.status === "COMPLETED" ? "FINISHED" : "NOT MONITORED", live: false };
  if (a.freshness === "STALE") return { text: "DATA STALE", live: false };
  if (a.arrival.basis !== "observed") return { text: "TIMETABLE", live: false };
  return { text: "LIVE", live: true };
}

/** First train's running status, from the engine's arrival estimate only. */
export function firstTrainStatus(j: Journey, a: RiskAssessment): { label: string; tone: StatusTone } {
  if (j.status !== "MONITORING") return { label: j.status === "COMPLETED" ? "Finished" : "Not watched", tone: "neutral" };
  if (a.arrival.basis !== "observed") return { label: "Timetable", tone: "neutral" };
  const d = a.arrival.delayMinutes;
  if (d <= 2 && d >= -2) return { label: "On Time", tone: "clear" };
  if (d < 0) return { label: `${-d} min early`, tone: "clear" };
  return { label: `${d} min late`, tone: d >= 30 ? "risk" : "watch" };
}

/** Connecting train's status: only a reported live delay counts. */
export function secondTrainStatus(j: Journey, a: RiskAssessment): { label: string; tone: StatusTone } {
  if (j.status !== "MONITORING") return { label: j.status === "COMPLETED" ? "Finished" : "Not watched", tone: "neutral" };
  const dep = a.departure;
  if (!dep || dep.basis !== "live-delay") return { label: "Timetable", tone: "neutral" };
  const d = dep.reportedDelayMinutes;
  if (d <= 2) return { label: "On Time", tone: "clear" };
  return { label: `${d} min late`, tone: d >= 30 ? "risk" : "watch" };
}
