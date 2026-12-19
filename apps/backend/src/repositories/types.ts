import type { AlertMemory, Journey, RiskAssessment, StationLayout, TrainObservation, TrainSchedule } from "@fog-mode/shared";
import type { DeliveryStatus, StoredAlert } from "../domain/evaluate";

export interface JourneyRecord {
  journey: Journey;
  ownerId: string;
  alertMemory?: AlertMemory;
  lastAssessment?: RiskAssessment;
  /** When the dispatcher should next fetch train data for this journey. */
  nextCheckAt?: string;
  /**
   * The provider asked us to wait until this time (rate limit). Kept apart
   * from nextCheckAt so another train's update for the same journey can't
   * pull the next check earlier than the provider allows.
   */
  backoffUntil?: string;
  /** Optimistic-locking counter; every save must name the version it read. */
  itemVersion: number;
}

export class ConflictError extends Error {
  constructor(message = "The item changed since it was read") {
    super(message);
    this.name = "ConflictError";
  }
}

export interface JourneyRepository {
  create(record: JourneyRecord): Promise<void>;
  get(journeyId: string): Promise<JourneyRecord | undefined>;
  listByOwner(ownerId: string): Promise<JourneyRecord[]>;
  /** Writes the record with itemVersion + 1, only if the stored version is `record.itemVersion`. */
  save(record: JourneyRecord): Promise<JourneyRecord>;
  delete(journeyId: string): Promise<void>;
  /** Journeys in one monitoring shard whose nextCheckAt is due. Uses the dueForCheck index, never a scan. */
  listDue(shard: number, now: string, limit: number): Promise<JourneyRecord[]>;
}

export interface ObservationRepository {
  /** Stores the observation unless one with the same id exists. Returns true if stored. */
  put(observation: TrainObservation, serviceDate: string): Promise<boolean>;
  /** Observations relevant to one journey, stamped with its journeyId. */
  forJourney(journey: Journey): Promise<TrainObservation[]>;
  /** Earlier observations of one train at one station, for ordering checks. */
  forTrainAtStation(trainNumber: string, serviceDate: string, stationCode: string): Promise<TrainObservation[]>;
}

export interface AlertRepository {
  /** Inserts unless an alert with this deduplicationKey exists. Returns the stored alert either way. */
  putIfAbsent(alert: StoredAlert): Promise<{ inserted: boolean; alert: StoredAlert }>;
  get(journeyId: string, deduplicationKey: string): Promise<StoredAlert | undefined>;
  listByJourney(journeyId: string): Promise<StoredAlert[]>;
  markRead(journeyId: string, deduplicationKeys: string[], readAt: string): Promise<void>;
  /** Atomically move delivery from `from` to `to`. Returns false if the alert wasn't in `from`. */
  transitionDelivery(
    journeyId: string,
    deduplicationKey: string,
    from: DeliveryStatus,
    to: DeliveryStatus,
    fields?: Partial<Pick<StoredAlert, "providerMessageId" | "deliveredAt" | "deliveryError" | "deliveryAttempts">>,
  ): Promise<boolean>;
  deleteForJourney(journeyId: string): Promise<void>;
}

/**
 * Writes one evaluation atomically: the journey (with its alert memory,
 * conditional on the version that was read) and every new alert, or
 * nothing. Without this, two concurrent evaluations could both insert
 * alerts before one of them lost the journey's optimistic lock, leaving
 * alerts that no saved memory accounts for.
 */
export interface EvaluationStore {
  /**
   * Throws ConflictError if the journey changed since it was read. Alerts
   * whose dedup key already exists are left as they are and returned as
   * stored. Returns the saved record and every alert as it is now stored.
   */
  commit(record: JourneyRecord, alerts: StoredAlert[]): Promise<{ record: JourneyRecord; alerts: StoredAlert[] }>;
}

export interface LayoutRepository {
  get(stationCode: string): Promise<StationLayout | undefined>;
}

/** A timetable kept so the same train isn't looked up twice. */
export interface CachedTimetable {
  trainNumber: string;
  /** Set when the provider knew the train. */
  schedule?: TrainSchedule;
  /** Set when the provider said there is no such train. */
  notFound?: boolean;
  cachedAt: string;
  /** ISO time after which the entry is looked up again. */
  freshUntil: string;
}

export type ProviderCallKind = "schedule" | "live";

/**
 * Timetable cache and the monthly count of calls made to the railway
 * provider. Kept in the TrainObservations table under their own keys, so no
 * new table is needed.
 */
export interface ProviderCache {
  getTimetable(trainNumber: string): Promise<CachedTimetable | undefined>;
  putTimetable(entry: CachedTimetable): Promise<void>;
  /** Adds `count` calls of one kind to this month's tally and returns the month's totals. */
  countCalls(month: string, kind: ProviderCallKind, count?: number): Promise<Record<ProviderCallKind, number>>;
  usage(month: string): Promise<Record<ProviderCallKind, number>>;
}
