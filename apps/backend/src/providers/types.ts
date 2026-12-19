/**
 * Train data providers. The backend talks to this interface only, so the
 * railway API can be swapped without touching the risk pipeline.
 */
export interface StopStatus {
  stationCode: string;
  stationName?: string;
  scheduledArrival?: string;
  scheduledDeparture?: string;
  actualArrival?: string;
  actualDeparture?: string;
  /** Departure delay the provider reported for this stop, if any. */
  departureDelayMinutes?: number;
  platform?: string;
  /** Provider's own word, e.g. "departed", "arrived", "upcoming". */
  status?: string;
  /** Provider's word for where a time came from, e.g. "observed". */
  provenance?: string;
}

export interface TrainRunSnapshot {
  provider: string;
  trainNumber: string;
  trainName?: string;
  /** Day the run left its origin (YYYY-MM-DD). */
  startDate: string;
  /** When the provider says the data was last updated. */
  providerUpdatedAt: string;
  fetchedAt: string;
  isLive: boolean;
  /** Current running delay of the train as a whole. */
  delayMinutes: number;
  currentLocation?: {
    stationCode: string;
    stationName?: string;
    status: "APPROACHING" | "ARRIVED" | "DEPARTED";
  };
  stops: StopStatus[];
  /** Provider's word for the run as a whole, e.g. "running", "cancelled". */
  runStatus?: string;
  /** Cancellations, part-cancellations, diversions and reschedules for this run. */
  exceptions?: Array<{ type?: string; message?: string }>;
}

export type ProviderErrorCode =
  | "RATE_LIMITED"
  | "NOT_FOUND"
  | "NOT_RUNNING"
  | "UPSTREAM_ERROR"
  | "INVALID_RESPONSE"
  | "STATION_NOT_ON_ROUTE"
  | "AUTH_FAILED"
  | "TIMEOUT";

/**
 * RailRadar's rate-limit headers, as documented on its Rate limits page
 * (railradar.in/docs/rate-limits, read 19 Dec 2026). Sent on every response
 * from a valid key, 429s included; not on 401/403. Plans without a monthly
 * cap send only the two per-minute headers.
 */
export interface RateLimitInfo {
  /** X-RateLimit-Limit-Month */
  limitMonth?: number;
  /** X-RateLimit-Remaining-Month */
  remainingMonth?: number;
  /** X-RateLimit-Limit-Min */
  limitMin?: number;
  /** X-RateLimit-Remaining-Min */
  remainingMin?: number;
}

/** What the last request to the provider got back, for the quota manager. */
export interface ProviderResponseInfo {
  status: number;
  at: string;
  rateLimit: RateLimitInfo;
  /**
   * A request or trace id header, only if the response carried one.
   * RailRadar's docs don't name such a header, so this is often empty.
   */
  traceId?: string;
  /** A cache header (e.g. x-cache), only if the response carried one. Not documented by RailRadar. */
  cacheHeader?: string;
}

export class ProviderError extends Error {
  constructor(
    readonly code: ProviderErrorCode,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface RunRequest {
  trainNumber: string;
  /** Station we care about and the journey's scheduled time there. */
  stationCode: string;
  scheduledAt: string;
  /** Day the run left its origin (YYYY-MM-DD), when the timetable told us. */
  startDate?: string;
  /** Ask the provider to bypass its cache. Only for justified CRITICAL polls. */
  authoritative?: boolean;
}

export interface TrainDataProvider {
  readonly name: string;
  /** Requests made to the provider so far by this instance, for the monthly tally. */
  readonly callsMade?: number;
  /** Every response seen by this instance since the last drain, oldest first. */
  drainResponses?(): ProviderResponseInfo[];
  /** Fetch the run of `trainNumber` that calls at `stationCode` around `scheduledAt`. */
  getRun(request: RunRequest): Promise<TrainRunSnapshot>;
  /**
   * A view with its own call count and response list, so two fetches running
   * at once in one Lambda (both trains of one refresh) each see only their own
   * calls and rate-limit headers.
   */
  fork?(): TrainDataProvider;
}
