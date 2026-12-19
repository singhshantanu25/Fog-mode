/**
 * Fog Mode domain types.
 *
 * These types are shared by the web app (Phase 1, mock services) and will be
 * reused unchanged by the Lambda functions in Phase 3+. Timestamps are ISO-8601
 * strings so they survive JSON, localStorage, DynamoDB and EventBridge as-is.
 */

export type ISODateString = string;

/** Connection risk, mapped to Indian Railways colour-light signal aspects. */
export type RiskState = "CLEAR" | "WATCH" | "AT_RISK" | "CRITICAL";

/** How current the latest train observation is. */
export type FreshnessState = "FRESH" | "AGING" | "STALE";

/**
 * Categorical confidence. Deliberately not a percentage: the MVP has no
 * calibrated probability model, so we only claim what the rules support.
 */
export type Confidence = "HIGH" | "MEDIUM" | "LOW";

export type JourneyStatus = "SCHEDULED" | "MONITORING" | "COMPLETED" | "CANCELLED";

export type WalkingPace = "relaxed" | "normal" | "brisk";

export type DataSource = "DEMO_SIMULATOR" | "SCHEDULE" | "LIVE_PROVIDER";

export interface StationRef {
  code: string;
  name: string;
}

export interface FirstTrain {
  number: string;
  name: string;
  boardingStation: StationRef;
  scheduledDeparture?: ISODateString;
  /** Scheduled arrival at the transfer station. */
  scheduledArrival: ISODateString;
  /** Day this run left its origin (YYYY-MM-DD, IST), from the timetable. */
  startDate?: string;
}

export interface SecondTrain {
  number: string;
  name: string;
  destination: StationRef;
  /** Scheduled departure from the transfer station. */
  scheduledDeparture: ISODateString;
  /** Day this run left its origin (YYYY-MM-DD, IST), from the timetable. */
  startDate?: string;
  /** Scheduled arrival at the destination, when known. */
  scheduledArrival?: ISODateString;
}

export interface NotificationPreferences {
  emailEnabled: boolean;
  /**
   * Email goes to the owner's verified account address, looked up when the
   * alert is sent. Signed-in journeys always use this; a journey never
   * stores its own address.
   */
  toAccount?: boolean;
  /** Legacy (pre-sign-in) journeys only. Never used to send. */
  email?: string;
  smsEnabled: boolean;
  phone?: string;
  /** SMS is only ever sent with explicit consent. */
  smsConsent: boolean;
}

export interface JourneyPreferences {
  stepFree: boolean;
  walkingPace: WalkingPace;
  /** Extra minutes the passenger wants kept spare at the transfer. */
  safetyBufferMinutes: number;
  notifications: NotificationPreferences;
}

export interface Journey {
  id: string;
  label?: string;
  firstTrain: FirstTrain;
  transferStation: StationRef;
  secondTrain: SecondTrain;
  /** Platform the passenger expects train 1 to arrive on, if known. */
  expectedArrivalPlatform?: string;
  /** Platform the passenger expects train 2 to depart from, if known. */
  expectedDeparturePlatform?: string;
  preferences: JourneyPreferences;
  status: JourneyStatus;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  /** True for simulated journeys. The UI must label these as demo data. */
  isDemo: boolean;
  /**
   * Extra minutes reported for the platform change itself, e.g. crowding or a
   * closed footbridge at the change station. Set by the demo simulator today;
   * a station-conditions feed can set it later.
   */
  transferDelayMinutes?: number;
  /**
   * Set when both trains, the stations and the times were checked against
   * the provider's timetables when the journey was saved. Absent on journeys
   * entered by hand before timetable checks existed.
   */
  timetable?: { provider: string; checkedAt: ISODateString; runDaysChecked: boolean };
}

export type ObservationKind = "ARRIVAL_STATUS" | "DEPARTURE_PLATFORM" | "LOCATION" | "RUN_STATUS";

/**
 * RUN_STATUS observations: something the provider reported that changes
 * whether a train can be used at the change station at all.
 * - CANCELLED: the run is cancelled.
 * - STATION_SKIPPED: the run no longer calls at the change station
 *   (diverted, or cancelled for part of its route).
 * - DEPARTED: the connecting train has left the change station.
 * - RUNNING: none of these; a later RUNNING report clears an earlier one
 *   (a cancellation can be withdrawn).
 */
export type RunStatus = "CANCELLED" | "STATION_SKIPPED" | "DEPARTED" | "RUNNING";

/** Where a LOCATION observation says the first train is, relative to `stationCode`. */
export type LocationStatus = "APPROACHING" | "ARRIVED" | "DEPARTED";

export interface TrainObservation {
  observationId: string;
  journeyId: string;
  kind: ObservationKind;
  trainNumber: string;
  stationCode: string;
  /** Delay against schedule, in minutes. Only meaningful for ARRIVAL_STATUS. */
  delayMinutes: number;
  platform?: string;
  /** For LOCATION observations: approaching, at, or leaving `stationCode`. */
  locationStatus?: LocationStatus;
  /** For LOCATION observations: the station's name, for display. */
  stationName?: string;
  /** For RUN_STATUS observations. */
  runStatus?: RunStatus;
  /** RUN_STATUS DEPARTED: when the train left `stationCode`, as reported. */
  departedAt?: ISODateString;
  /** When the source says the information was recorded. */
  observedAt: ISODateString;
  /** When Fog Mode received it. */
  receivedAt: ISODateString;
  dataSource: DataSource;
  /** Monotonic sequence from the provider, when available. */
  sequence?: number;
  /** Set when the normaliser rejected the observation (e.g. out of order). */
  ignoredReason?: string;
  /**
   * ARRIVAL_STATUS only: the actual arrival time at `stationCode`, when the
   * source confirms the train has arrived there. Without it the engine never
   * assumes the train has arrived, however old the data is.
   */
  arrivedAt?: ISODateString;
}

/* ------------------------------------------------------------------ */
/* Stations and transfer graph                                         */
/* ------------------------------------------------------------------ */

export type ConnectorKind = "walkway" | "footbridge" | "underpass" | "lift" | "ramp";

export interface TransferEdge {
  from: string;
  to: string;
  minutes: number;
  kind: ConnectorKind;
  /** False when the connector involves stairs. */
  stepFree: boolean;
  label?: string;
}

export interface TransferNode {
  id: string;
  label: string;
  /** Platform nodes can be a train's arrival or departure point. */
  isPlatform: boolean;
}

export interface StationLayout {
  code: string;
  name: string;
  nodes: TransferNode[];
  edges: TransferEdge[];
  /** True for illustrative layouts that have not been surveyed. */
  isDemoLayout: boolean;
  accessibilityNote?: string;
}

export interface TransferStep {
  from: string;
  to: string;
  fromLabel: string;
  toLabel: string;
  kind: ConnectorKind;
  minutes: number;
  label?: string;
}

export interface TransferEstimate {
  minutes: number;
  /** True when platforms were unknown and a worst-case estimate was used. */
  uncertain: boolean;
  basis: "platforms" | "station-worst-case" | "station-default";
  fromPlatform?: string;
  toPlatform?: string;
  steps: TransferStep[];
  walkingMinutes: number;
  paceAdjustmentMinutes: number;
  crowdBufferMinutes: number;
  /** Reported extra time at the station (crowding, closures), included in minutes. */
  stationDelayMinutes: number;
  stepFree: boolean;
  /** Set when a layout was supplied but failed validation and was not used. */
  layoutRejected?: string;
}

/* ------------------------------------------------------------------ */
/* Risk assessment                                                     */
/* ------------------------------------------------------------------ */

export interface ArrivalEstimate {
  scheduled: ISODateString;
  earliest: ISODateString;
  expected: ISODateString;
  latest: ISODateString;
  delayMinutes: number;
  basis: "observed" | "schedule-only";
}

export interface DepartureEstimate {
  scheduled: ISODateString;
  /** The departure the buffer was worked out against. Never before `scheduled`. */
  planned: ISODateString;
  /** Delay the latest fresh update reported for the connecting train; 0 if none. */
  reportedDelayMinutes: number;
  /** Part of that delay the engine counts on (after the make-up allowance and cap). */
  creditedDelayMinutes: number;
  basis: "timetable" | "live-delay";
}

export type Disruption = "FIRST_CANCELLED" | "FIRST_SKIPS_STATION" | "SECOND_CANCELLED" | "SECOND_SKIPS_STATION" | "SECOND_DEPARTED";

export interface RiskAssessment {
  journeyId: string;
  computedAt: ISODateString;
  state: RiskState;
  confidence: Confidence;
  freshness: FreshnessState;
  /** Minutes since the latest accepted observation; null if none yet. */
  dataAgeMinutes: number | null;
  arrival: ArrivalEstimate;
  transfer: TransferEstimate;
  safetyBufferMinutes: number;
  /** Spare minutes after transfer and safety buffer, using the planning arrival. */
  bufferMinutes: number;
  /** Spare minutes if train 1 arrives at its expected time. */
  bufferAtExpectedMinutes: number;
  /** Which arrival the decision used. Poor data quality forces "latest". */
  planningArrival: "expected" | "latest";
  minutesToDeparture: number;
  checkIntervalMinutes: number;
  nextCheckAt: ISODateString;
  /** True when the state is held back because data is stale. */
  uncertain: boolean;
  /** True once a source has confirmed train 1 reached the change station. */
  arrivalConfirmed?: boolean;
  /** Id of the arrival observation the assessment used, if any. */
  latestObservationId?: string;
  /** How the connecting train's departure time was chosen. */
  departure?: DepartureEstimate;
  /**
   * Set when the provider reports something that breaks the connection
   * outright: a cancelled train, a train no longer calling at the change
   * station, or the connecting train already gone. The state is CRITICAL.
   */
  disruption?: { kind: Disruption; train: string; message: string; reportedAt: ISODateString };
  currentArrivalPlatform?: string;
  currentDeparturePlatform?: string;
  headline: string;
  recommendedAction: string;
  reasons: string[];
}

/* ------------------------------------------------------------------ */
/* Alerts                                                              */
/* ------------------------------------------------------------------ */

export type AlertType =
  | "MONITORING_STARTED"
  | "RISK_ESCALATED"
  | "CONNECTION_INFEASIBLE"
  | "PLATFORM_CHANGED"
  | "DATA_STALE"
  | "CONNECTION_RECOVERED"
  | "TRAIN_DELAYED"
  | "ALTERNATIVE_AVAILABLE";

export type NotificationChannel = "EMAIL" | "SMS";

export type AlertStatus = "SENT" | "SUPPRESSED";

export interface AlertRecord {
  alertId: string;
  journeyId: string;
  alertType: AlertType;
  title: string;
  message: string;
  riskState: RiskState;
  previousRiskState?: RiskState;
  riskVersion: number;
  alertStatus: AlertStatus;
  /** Why the engine decided not to notify. Only set for SUPPRESSED. */
  suppressedReason?: string;
  notificationChannels: NotificationChannel[];
  createdAt: ISODateString;
  deduplicationKey: string;
  isDemo: boolean;
  /** When the passenger marked the alert as read in the app. */
  readAt?: ISODateString;
}

/** Per-journey memory the alert engine needs between evaluations. */
export interface AlertMemory {
  /** The disruption the passenger was last told about, so each is told once. */
  lastDisruption?: Disruption;
  /** The risk state the passenger was last told about. */
  notifiedState: RiskState | null;
  /** Latest computed state, after hysteresis. */
  lastState: RiskState | null;
  riskVersion: number;
  lastSentAtByType: Partial<Record<AlertType, ISODateString>>;
  staleWarningActive: boolean;
  lastArrivalPlatform?: string;
  lastDeparturePlatform?: string;
  /** The first train's delay the passenger was last told about. */
  lastNotifiedDelay?: number;
  /**
   * An improvement on notifiedState that has not been confirmed yet. A
   * recovery is only announced once the better state has held for
   * `alerts.recoveryConfirmMinutes`, so a buffer that keeps crossing a
   * boundary can't send alternating "at risk" and "improving" alerts.
   */
  recoveryCandidate?: { state: RiskState; firstSeenAt: ISODateString };
}
