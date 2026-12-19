import { addMinutes, minutesBetween, toMs } from "./time";
import type { ISODateString, RiskAssessment, StationRef } from "./types";

/**
 * Connection recovery: what the passenger can take from the change station
 * to their destination if the planned connection fails.
 *
 * Candidates come only from the railway provider (RailRadar's journey
 * planner, or its trains-between-stations timetable as a fallback). This
 * module never invents a train, a time or a probability. It decides, with
 * fixed rules, whether each candidate can actually be caught given the first
 * train's predicted arrival, and ranks the ones that can.
 */

/** What a selective live check of one candidate train found. */
export interface LiveCheck {
  /** When Fog Mode asked. */
  checkedAt: ISODateString;
  /** When RailRadar last updated the run, if it said. */
  providerUpdatedAt?: ISODateString;
  delayMinutes?: number;
  /**
   * RUNNING: a live run was found. NOT_STARTED: the run hasn't started yet,
   * so only the timetable is known. CANCELLED / NOT_CALLING: the provider
   * says the train can't be used here. UNAVAILABLE: the check failed.
   */
  status: "RUNNING" | "NOT_STARTED" | "CANCELLED" | "NOT_CALLING" | "UNAVAILABLE";
  note?: string;
}

export interface RecoveryLeg {
  trainNumber: string;
  trainName: string;
  from: StationRef;
  to: StationRef;
  /** Timetabled departure from `from`. */
  departure: ISODateString;
  /** Timetabled arrival at `to`. */
  arrival: ISODateString;
  durationMinutes?: number;
  distanceKm?: number;
  /** Figures RailRadar attached to the leg, passed through unchanged. */
  provider?: { expectedDelayMinutes?: number; delayKnown?: boolean; reliability?: string };
  live?: LiveCheck;
}

export interface RecoveryTransfer {
  station: StationRef;
  /** Timetabled wait, from RailRadar. */
  waitMinutes?: number;
  /** RailRadar's own assessment of this change, passed through unchanged. */
  provider?: { risk?: string; connectionProbability?: number; overnightHalt?: boolean };
}

export interface RecoveryCandidate {
  id: string;
  source: "JOURNEY_PLAN" | "TRAINS_BETWEEN";
  legs: RecoveryLeg[];
  transfers: RecoveryTransfer[];
  /** RailRadar's own labels for the whole itinerary, passed through unchanged. */
  provider?: { overallRisk?: string; overallReliability?: string; recommended?: boolean };
}

export type CandidateStatus = "FEASIBLE" | "TIGHT" | "NOT_FEASIBLE";

export interface CandidateCheck {
  candidateId: string;
  status: CandidateStatus;
  /** Plain reasons, worst first. */
  reasons: string[];
  /** Minutes between the earliest the passenger can board and the first leg's departure. */
  boardingMarginMinutes: number;
  /** Smallest spare time at any later change, after the change allowance; null with no later change. */
  laterChangeMarginMinutes: number | null;
  /** Arrival at the destination, with any delay the provider reported. */
  finalArrival: ISODateString;
  finalArrivalBasis: "timetable" | "provider-expected-delay" | "live";
  /** LIVE_VERIFIED only when every leg had a successful live check. */
  dataKind: "TIMETABLE" | "LIVE_VERIFIED";
  changes: number;
}

export interface EarliestDeparture {
  /** Earliest time the passenger can be on another train's platform. */
  at: ISODateString;
  predictedArrival: ISODateString;
  predictedArrivalBasis: "expected" | "latest";
  transferMinutes: number;
  safetyBufferMinutes: number;
}

/** Below this many minutes of margin a candidate is TIGHT rather than FEASIBLE. */
export const TIGHT_MARGIN_MINUTES = 10;

/**
 * EarliestAlternativeDeparture = PredictedFirstTrainArrival + StationTransferTime + SafetyBuffer.
 * The engine's own planning arrival is used: when its data is poor it plans
 * on the latest arrival, and so does this.
 */
export function earliestAlternativeDeparture(a: RiskAssessment): EarliestDeparture {
  const basis = a.planningArrival;
  const predictedArrival = basis === "latest" ? a.arrival.latest : a.arrival.expected;
  return {
    at: addMinutes(predictedArrival, a.transfer.minutes + a.safetyBufferMinutes),
    predictedArrival,
    predictedArrivalBasis: basis,
    transferMinutes: a.transfer.minutes,
    safetyBufferMinutes: a.safetyBufferMinutes,
  };
}

export interface RecoveryRules {
  now: ISODateString;
  earliestDeparture: ISODateString;
  /** The change station, where every alternative must start. */
  interchangeCode: string;
  destinationCode: string;
  /**
   * Minimum change time at any later change inside an alternative. Fog Mode
   * has no layout for those stations, so this is a flat allowance, the same
   * figure the planner was asked to respect; it is never presented as a
   * station-specific walking time.
   */
  laterChangeMinutes: number;
  tightMarginMinutes?: number;
}

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/** Delay the provider reported for a leg, live check first. Undefined: none known. */
function knownDelay(leg: RecoveryLeg): { minutes: number; basis: "live" | "provider-expected-delay" } | undefined {
  if (leg.live?.status === "RUNNING" && typeof leg.live.delayMinutes === "number") return { minutes: Math.max(0, leg.live.delayMinutes), basis: "live" };
  if (leg.provider?.delayKnown && typeof leg.provider.expectedDelayMinutes === "number") {
    return { minutes: Math.max(0, leg.provider.expectedDelayMinutes), basis: "provider-expected-delay" };
  }
  return undefined;
}

/** Deterministic feasibility check of one candidate. */
export function checkCandidate(c: RecoveryCandidate, rules: RecoveryRules): CandidateCheck {
  const tight = rules.tightMarginMinutes ?? TIGHT_MARGIN_MINUTES;
  const blocking: string[] = [];
  const warnings: string[] = [];
  const legs = c.legs;
  const first = legs[0];
  const last = legs[legs.length - 1];
  const changes = Math.max(0, legs.length - 1);
  if (!first || !last) {
    return {
      candidateId: c.id, status: "NOT_FEASIBLE", reasons: ["The provider returned no train legs for this option."],
      boardingMarginMinutes: 0, laterChangeMarginMinutes: null, finalArrival: rules.earliestDeparture, finalArrivalBasis: "timetable", dataKind: "TIMETABLE", changes: 0,
    };
  }
  if (!same(first.from.code, rules.interchangeCode)) {
    blocking.push(`It starts from ${first.from.name || first.from.code}, not your change station, and Fog Mode has no transfer time for getting there.`);
  }
  if (!same(last.to.code, rules.destinationCode)) {
    blocking.push(`It ends at ${last.to.name || last.to.code}, not your destination.`);
  }
  for (const leg of legs) {
    if (leg.live?.status === "CANCELLED") blocking.push(`RailRadar reports train ${leg.trainNumber} as cancelled.`);
    if (leg.live?.status === "NOT_CALLING") blocking.push(`RailRadar reports train ${leg.trainNumber} no longer calls at ${leg.from.name || leg.from.code}.`);
  }
  const boardingMarginMinutes = minutesBetween(rules.earliestDeparture, first.departure);
  if (toMs(first.departure) <= toMs(rules.now)) {
    blocking.push(`Train ${first.trainNumber} is timetabled to leave before now.`);
  } else if (boardingMarginMinutes < 0) {
    blocking.push(`Train ${first.trainNumber} is timetabled to leave ${-boardingMarginMinutes} min before you could be on its platform.`);
  } else if (boardingMarginMinutes < tight) {
    warnings.push(`Only ${boardingMarginMinutes} min to spare boarding train ${first.trainNumber}.`);
  }
  let laterChangeMarginMinutes: number | null = null;
  for (let i = 1; i < legs.length; i++) {
    const inbound = legs[i - 1]!;
    const outbound = legs[i]!;
    if (!same(inbound.to.code, outbound.from.code)) {
      blocking.push(`The change from ${inbound.trainNumber} to ${outbound.trainNumber} needs a move between stations (${inbound.to.code} to ${outbound.from.code}).`);
      continue;
    }
    const delay = knownDelay(inbound)?.minutes ?? 0;
    const margin = minutesBetween(addMinutes(inbound.arrival, delay + rules.laterChangeMinutes), outbound.departure);
    laterChangeMarginMinutes = laterChangeMarginMinutes === null ? margin : Math.min(laterChangeMarginMinutes, margin);
    const where = outbound.from.name || outbound.from.code;
    if (margin < 0) {
      blocking.push(`At ${where}, train ${outbound.trainNumber} leaves ${-margin} min too soon after ${inbound.trainNumber} gets in${delay ? ` (counting its reported ${delay} min delay)` : ""}.`);
    } else if (margin < tight) {
      warnings.push(`Only ${margin} min to spare at ${where}.`);
    }
  }
  const lastDelay = knownDelay(last);
  const finalArrival = addMinutes(last.arrival, lastDelay?.minutes ?? 0);
  const allLive = legs.every((l) => l.live?.status === "RUNNING" || l.live?.status === "NOT_STARTED");
  const status: CandidateStatus = blocking.length ? "NOT_FEASIBLE" : warnings.length ? "TIGHT" : "FEASIBLE";
  if (!allLive) warnings.push("Times are from the timetable; no live check confirmed them.");
  return {
    candidateId: c.id,
    status,
    reasons: [...blocking, ...warnings],
    boardingMarginMinutes,
    laterChangeMarginMinutes,
    finalArrival,
    finalArrivalBasis: lastDelay?.basis ?? "timetable",
    dataKind: allLive ? "LIVE_VERIFIED" : "TIMETABLE",
    changes,
  };
}

const STATUS_ORDER: Record<CandidateStatus, number> = { FEASIBLE: 0, TIGHT: 1, NOT_FEASIBLE: 2 };

/**
 * Ranking, for options that can be caught: earliest arrival at the
 * destination, then fewer changes, then more spare time, then live-checked
 * before timetable-only. Options that can't be caught sort last.
 */
export function compareChecks(a: CandidateCheck, b: CandidateCheck): number {
  return (
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    toMs(a.finalArrival) - toMs(b.finalArrival) ||
    a.changes - b.changes ||
    Math.min(b.boardingMarginMinutes, b.laterChangeMarginMinutes ?? Infinity) - Math.min(a.boardingMarginMinutes, a.laterChangeMarginMinutes ?? Infinity) ||
    (a.dataKind === "LIVE_VERIFIED" ? 0 : 1) - (b.dataKind === "LIVE_VERIFIED" ? 0 : 1) ||
    a.candidateId.localeCompare(b.candidateId)
  );
}

export function evaluateCandidates(candidates: RecoveryCandidate[], rules: RecoveryRules): CandidateCheck[] {
  return candidates.map((c) => checkCandidate(c, rules)).sort(compareChecks);
}

/** Why the last search was run. */
export type RecoveryTrigger = "AT_RISK" | "CRITICAL" | "INFEASIBLE" | "DISRUPTION" | "PASSENGER_REQUEST";

export type RecoveryOutcome =
  /** At least one option can be caught. */
  | "FOUND"
  /** The provider returned options, but none can be caught. */
  | "NONE_FEASIBLE"
  /** The provider returned no trains. */
  | "NO_RESULTS"
  /** The quota manager didn't allow a search. */
  | "QUOTA_BLOCKED"
  /** RailRadar failed or answered in a way Fog Mode couldn't read. */
  | "PROVIDER_ERROR"
  /** No route source is configured (local mock provider). */
  | "UNAVAILABLE";

/** One search's stored result, as the API returns it. */
export interface RecoveryResult {
  journeyId: string;
  searchId: string;
  trigger: RecoveryTrigger;
  searchedAt: ISODateString;
  /** The rule's inputs, so the passenger can see where the earliest time came from. */
  earliest: EarliestDeparture;
  from: StationRef;
  to: StationRef;
  /** Which RailRadar endpoints answered, in order. */
  sources: Array<"JOURNEY_PLAN" | "TRAINS_BETWEEN" | "LIVE_STATUS">;
  /** RailRadar calls this search made (each counts against the monthly quota). */
  providerCalls: number;
  /** True when the route list came from a cached search (no new call). */
  fromCache: boolean;
  outcome: RecoveryOutcome;
  note?: string;
  candidates: RecoveryCandidate[];
  /** Feasibility checks, ranked best first. */
  checks: CandidateCheck[];
  /** Results are reused until then, unless the trigger state worsens. */
  freshUntil: ISODateString;
  /** The option the passenger was last emailed about, so each option is emailed once. */
  alerted?: { candidateId: string; at: ISODateString };
}

/** Which assessment states start an automatic search. CLEAR and WATCH never do. */
export function recoveryTriggerFor(a: Pick<RiskAssessment, "state" | "bufferMinutes" | "disruption">): RecoveryTrigger | null {
  if (a.disruption) return "DISRUPTION";
  if (a.state === "CRITICAL") return a.bufferMinutes < 0 ? "INFEASIBLE" : "CRITICAL";
  if (a.state === "AT_RISK") return "AT_RISK";
  return null;
}
