import type {
  AlertRecord,
  DisclosureContext,
  Journey,
  QuestionKind,
  TrainDataStatus,
  RiskAssessment,
  RiskState,
  StationLayout,
  TrainObservation,
  TrainSchedule,
} from "@fog-mode/shared";

/** A train identified from the provider's timetable (GET /trains/{n}). */
export interface TrainLookup {
  schedule: TrainSchedule;
  /** True when Fog Mode served it from its own cache. */
  cached: boolean;
  /** When the timetable was fetched from RailRadar. */
  fetchedAt: string;
}

export interface JourneySummary {
  journey: Journey;
  assessment: RiskAssessment;
  latestAlert?: AlertRecord;
  /** Latest accepted arrival observation, for the "latest updates" feed. */
  latestObservation?: TrainObservation;
  /** Latest reported position of the first train (approaching, at or leaving a station). */
  latestLocation?: TrainObservation;
  /**
   * Each train's data freshness: RailRadar's own last update, Fog Mode's last
   * fetch, the age, monitoring state and next planned check.
   */
  dataStatus?: TrainDataStatus[];
}

/**
 * What the refresh button did for one train (POST /journeys/{id}/refresh):
 * FETCHED and UNCHANGED went to RailRadar; COOLDOWN, IN_PROGRESS, QUOTA,
 * TOO_EARLY and ENDED made no call; ERROR went and got no usable data.
 */
export type RefreshAction = "FETCHED" | "UNCHANGED" | "COOLDOWN" | "IN_PROGRESS" | "QUOTA" | "ERROR" | "TOO_EARLY" | "ENDED";

export interface TrainRefresh {
  role: "FIRST" | "SECOND";
  trainNumber: string;
  serviceDate: string;
  action: RefreshAction;
  railRadarCalls: number;
  providerUpdatedAt?: string;
  lastSuccessfulFetchAt?: string;
  fetchedAt?: string;
  nextRefreshAllowedAt?: string;
  httpStatus?: number;
  cacheStatus?: "NEW" | "UNCHANGED" | "ERROR";
  errorCode?: string;
  message: string;
}

/** Answer to a refresh request: done by the time it returns, with the fresh journey summary. */
export interface RefreshResult {
  checkedAt: string;
  trains: TrainRefresh[];
  railRadarCalls: number;
  updated: boolean;
  recalculated: boolean;
  message: string;
  summary?: JourneySummary;
}

export interface JourneyDetail extends JourneySummary {
  observations: TrainObservation[];
  alerts: AlertRecord[];
  layout?: StationLayout;
  /** What happened to this journey, newest first (simulator and system). */
  activity: ActivityEntry[];
}

export type ActivityKind =
  | "DELAY"
  | "PLATFORM"
  | "STALE"
  | "OUT_OF_ORDER"
  | "DUPLICATE"
  | "TRANSFER"
  | "SCENARIO"
  | "CONFIRMED"
  | "LOCATION";

export interface ActivityEntry {
  id: string;
  journeyId: string;
  kind: ActivityKind;
  /** What was simulated or received, in plain words. */
  label: string;
  /** What the engine decided. */
  outcome: string;
  riskBefore?: RiskState;
  riskAfter?: RiskState;
  bufferBefore?: number;
  bufferAfter?: number;
  at: string;
  source: "DEMO_SIMULATOR" | "DEMO_FEED";
}

export type SimulationAction =
  | { type: "DELAY_CHANGE"; deltaMinutes: number }
  | { type: "CONFIRM_UPDATE" }
  | { type: "PLATFORM_CHANGE"; which: "arrival" | "departure"; platform: string }
  | { type: "SKIP_AHEAD"; minutes: number }
  | { type: "LATE_OLD_UPDATE" }
  | { type: "DUPLICATE_EVENT" }
  /** Extra minutes at the change station: crowding, a closed footbridge. */
  | { type: "TRANSFER_DELAY"; deltaMinutes: number }
  /** Send the delay that puts the connection into a given state. */
  | { type: "SET_RISK"; target: RiskState }
  /** The first train approaches, reaches or leaves its next (or current) stop. */
  | { type: "TRAIN_LOCATION"; status: "APPROACHING" | "ARRIVED" | "DEPARTED" };

export interface SimulationResult {
  /** One-line summary of what the engine decided, shown as a toast. */
  summary: string;
  notified: boolean;
  activity?: ActivityEntry;
}

/** A figure the assistant shows as a card beside its answer. */
export interface AnswerCard {
  label: string;
  value: string;
  tone?: "clear" | "watch" | "risk" | "critical" | "neutral";
  note?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  /** Facts from the risk engine the answer relied on. */
  grounding?: string[];
  cards?: AnswerCard[];
  /** "mock" until the Gemini API is connected. */
  source?: "mock" | "ai";
  questionKind?: QuestionKind;
  /** One short note about old railway data, only when it matters to this answer. Shown under it, never appended. */
  freshnessDisclosure?: string | null;
  /** What this conversation has been told about each train's data; sent back with the next question. */
  context?: DisclosureContext;
}

export interface AlertQuery {
  journeyId?: string;
  includeSuppressed?: boolean;
}

export type SimulationSource = ActivityEntry["source"];
