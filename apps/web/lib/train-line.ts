import type { TrainDataStatus, TrainDisplayState } from "@fog-mode/shared";

/** "just now", "6 min ago", "1 h 20 min ago", "20 h ago" (whole hours past 2 h). */
export function shortAge(min: number): string {
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h >= 2 || m === 0) return `${h} h ago`;
  return `${h} h ${m} min ago`;
}

function delayText(d: number): string {
  if (d > 0) return `${d} min late`;
  if (d < 0) return `${Math.abs(d)} min early`;
  return "on time";
}

/**
 * One short line per train for the journey overview, from fields the API
 * already sends. When the running update is old it says so, and says what
 * the risk engine does about it: for the connecting train it plans on the
 * timetable departure; for the first train it allows a wider arrival window.
 */
export function trainStatusLine(s: TrainDataStatus, display: TrainDisplayState, opts: { arrived?: boolean } = {}): string {
  if (s.role === "FIRST" && opts.arrived) return "monitoring ended";
  const age = s.ageMinutes;
  const hasUpdate = Boolean(s.providerUpdatedAt) && age !== null;
  if (!hasUpdate || display === "TIMETABLE" || display === "UNAVAILABLE") {
    return s.role === "SECOND"
      ? "no running update yet, so its timetable time is used"
      : "no running update yet, so the timetable is used with a wider margin";
  }
  if (display === "STALE") {
    return s.role === "SECOND"
      ? `last real update ${shortAge(age!)}, so its timetable time is used`
      : `${typeof s.delayMinutes === "number" ? `${delayText(s.delayMinutes)} at its ` : ""}last real update ${shortAge(age!)}, so extra time is allowed`;
  }
  const parts: string[] = [];
  if (typeof s.delayMinutes === "number") parts.push(delayText(s.delayMinutes));
  parts.push(`updated ${shortAge(age!)}`);
  return parts.join(" · ");
}

/** What an old or missing update means for the risk, for the detail panel. Empty when the data is current. */
export function staleConsequence(s: TrainDataStatus, display: TrainDisplayState): string {
  if (display === "STALE") {
    return s.role === "SECOND" ? "That's old, so the risk uses its timetable departure." : "That's old, so the risk allows extra time for its arrival.";
  }
  if (display === "TIMETABLE" || display === "UNAVAILABLE") {
    return s.role === "SECOND" ? "The risk uses its timetable departure." : "The risk uses the timetable with a wider arrival window.";
  }
  return "";
}
