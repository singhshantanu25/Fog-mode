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
}

export interface TrainDataProvider {
  readonly name: string;
  /** Requests made to the provider so far by this instance, for the monthly tally. */
  readonly callsMade?: number;
  /** Fetch the run of `trainNumber` that calls at `stationCode` around `scheduledAt`. */
  getRun(request: RunRequest): Promise<TrainRunSnapshot>;
}
