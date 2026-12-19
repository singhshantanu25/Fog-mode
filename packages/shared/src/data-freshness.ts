/**
 * What the passenger is told about how old the railway data is.
 *
 * Two clocks are kept apart on purpose:
 * - providerUpdatedAt: when RailRadar says the train data was last updated.
 *   This is the only time that says anything about the train.
 * - fetchedAt: when Fog Mode last asked RailRadar. Asking again and getting
 *   the same old update does not make the data any newer, so a fresh
 *   fetchedAt never makes data look fresh.
 *
 * The category uses fixed limits (not the polling interval), so 35 minute
 * old data is never called fresh, however rarely we chose to poll.
 */

export type DataFreshness = "FRESH" | "RECENT" | "STALE" | "UNAVAILABLE";

export interface DataFreshnessLimits {
  /** Under this many minutes old: FRESH. */
  freshMaxMinutes: number;
  /** Under this many minutes old: RECENT. Older: STALE. */
  recentMaxMinutes: number;
}

export const DEFAULT_DATA_FRESHNESS_LIMITS: DataFreshnessLimits = { freshMaxMinutes: 10, recentMaxMinutes: 30 };

export function dataFreshness(
  providerUpdatedAt: string | undefined | null,
  now: string,
  limits: DataFreshnessLimits = DEFAULT_DATA_FRESHNESS_LIMITS,
): { category: DataFreshness; ageMinutes: number | null } {
  const at = providerUpdatedAt ? Date.parse(providerUpdatedAt) : Number.NaN;
  if (!Number.isFinite(at)) return { category: "UNAVAILABLE", ageMinutes: null };
  const age = Math.max(0, Math.floor((Date.parse(now) - at) / 60_000));
  if (age < limits.freshMaxMinutes) return { category: "FRESH", ageMinutes: age };
  if (age < limits.recentMaxMinutes) return { category: "RECENT", ageMinutes: age };
  return { category: "STALE", ageMinutes: age };
}

/** Why automatic polling of a train run is not happening right now. */
export type MonitoringStatus =
  /** Being polled on its adaptive schedule. */
  | "ACTIVE"
  /** Monitoring window hasn't opened yet. */
  | "WAITING"
  /** Held back: RailRadar's per-minute limit. Resumes within minutes. */
  | "PAUSED_MINUTE_LIMIT"
  /** Held back: the monthly quota is used up, or kept for imminent connections. */
  | "PAUSED_MONTHLY_QUOTA"
  /** Last attempts failed (timeout, provider error). Retrying. */
  | "RETRYING"
  /** Nothing more to poll: arrived, departed, or the journey ended. */
  | "ENDED";

/** One train's live-data state as the journey page and the assistant see it. */
export interface TrainDataStatus {
  role: "FIRST" | "SECOND";
  trainNumber: string;
  /** RailRadar's own last update time for this run. */
  providerUpdatedAt?: string;
  /** When Fog Mode last asked RailRadar (successfully or not). */
  lastFetchedAt?: string;
  /** Last fetch that returned data, whether or not it was new. */
  lastSuccessAt?: string;
  ageMinutes: number | null;
  freshness: DataFreshness;
  monitoringStatus: MonitoringStatus;
  /** When the next automatic check is planned, if known. */
  nextCheckAt?: string;
  /** Plain-language note on a pause or failure. */
  note?: string;
  /** Latest live facts for this run, all from RailRadar's last update. */
  delayMinutes?: number;
  currentLocation?: { stationCode: string; stationName?: string; status: "APPROACHING" | "ARRIVED" | "DEPARTED" };
  runStatus?: string;
  /** Changes whenever RailRadar sends a new update; used to avoid repeating the same disclosure. */
  observationVersion?: string;
  /** RailRadar's isLive flag on its last update for this run. */
  isLive?: boolean;
  /** Last fetch (automatic or refresh) that returned usable data. */
  lastSuccessfulFetchAt?: string;
  /** Last time someone pressed refresh and Fog Mode went to RailRadar for it. */
  lastRefreshAttemptAt?: string;
  /** The refresh button can ask RailRadar about this run again from this time. */
  nextRefreshAllowedAt?: string;
  /** The refresh button can't ask RailRadar about this run before this time (journey too far off). */
  refreshOpensAt?: string;
  /** Where the data came from: RAILRADAR, or STORED when only older stored observations exist. */
  source?: "RAILRADAR" | "STORED";
  /** What the page shows for this train. See trainDisplayState. */
  display?: TrainDisplayState;
}

/**
 * What one train's data is, as shown to the passenger:
 * - LIVE: RailRadar update under 10 minutes old, and RailRadar says the run is live.
 * - RECENT: RailRadar update 10-30 minutes old.
 * - STALE: RailRadar update over 30 minutes old.
 * - TIMETABLE: no RailRadar update yet; times are from the timetable.
 * - UNAVAILABLE: Fog Mode tried and RailRadar gave no usable data, and there is nothing stored.
 * Timetable data is never called LIVE.
 */
export type TrainDisplayState = "LIVE" | "RECENT" | "TIMETABLE" | "STALE" | "UNAVAILABLE";

export function trainDisplayState(t: Pick<TrainDataStatus, "freshness" | "providerUpdatedAt" | "monitoringStatus" | "lastFetchedAt" | "isLive">): TrainDisplayState {
  if (!t.providerUpdatedAt || t.freshness === "UNAVAILABLE") {
    const tried = Boolean(t.lastFetchedAt);
    const failing = t.monitoringStatus === "RETRYING" || t.monitoringStatus === "PAUSED_MINUTE_LIMIT" || t.monitoringStatus === "PAUSED_MONTHLY_QUOTA";
    return tried && failing ? "UNAVAILABLE" : "TIMETABLE";
  }
  if (t.freshness === "FRESH") return t.isLive === false ? "RECENT" : "LIVE";
  if (t.freshness === "RECENT") return "RECENT";
  return "STALE";
}

/** "Last railway update received 12 minutes ago." */
export function describeAge(ageMinutes: number | null): string {
  if (ageMinutes === null) return "No railway update received yet.";
  if (ageMinutes < 1) return "Last railway update received just now.";
  if (ageMinutes < 60) return `Last railway update received ${ageMinutes} minute${ageMinutes === 1 ? "" : "s"} ago.`;
  const h = Math.floor(ageMinutes / 60);
  const m = ageMinutes % 60;
  return `Last railway update received ${h} h${m ? ` ${m} min` : ""} ago.`;
}
