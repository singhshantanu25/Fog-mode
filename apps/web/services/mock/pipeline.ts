import {
  assessRisk,
  emptyAlertMemory,
  evaluateAlerts,
  findStation,
  normaliseObservation,
  notificationChannels,
  latestObservation,
  type AlertDecision,
  type AlertMemory,
  type AlertRecord,
  type EvaluationTrigger,
  type Journey,
  type RiskAssessment,
  type TrainObservation,
} from "@fog-mode/shared";
import type { ActivityEntry } from "@/types/api";

/**
 * In-browser stand-in for the Phase 3-6 event pipeline:
 * normalizeTrainUpdate -> calculateRisk -> evaluateAlert -> sendNotification.
 * It runs the real shared engine, so the demo behaves like the backend will.
 */

export interface DemoState {
  version: number;
  seededAt: string;
  journeys: Journey[];
  observations: TrainObservation[];
  alerts: AlertRecord[];
  memory: Record<string, AlertMemory>;
  activity: ActivityEntry[];
}

export const STATE_VERSION = 6; // 6: one demo journey only

export function newId(prefix: string): string {
  const raw =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${raw}`;
}

export function observationsFor(state: DemoState, journeyId: string): TrainObservation[] {
  return state.observations.filter((o) => o.journeyId === journeyId);
}

export function assess(state: DemoState, journey: Journey, now: string): RiskAssessment {
  return assessRisk({
    journey,
    observations: observationsFor(state, journey.id),
    layout: findStation(journey.transferStation.code),
    now,
    previousState: state.memory[journey.id]?.lastState ?? null,
  });
}

function toRecord(journey: Journey, a: RiskAssessment, d: AlertDecision, memory: AlertMemory, now: string): AlertRecord {
  return {
    alertId: newId("alr"),
    journeyId: journey.id,
    alertType: d.alertType,
    title: d.title,
    message: d.notify ? d.message : d.reason,
    riskState: a.state,
    previousRiskState: d.previousRiskState,
    riskVersion: memory.riskVersion,
    alertStatus: d.notify ? "SENT" : "SUPPRESSED",
    suppressedReason: d.notify ? undefined : d.reason,
    notificationChannels: d.notify ? notificationChannels(journey) : [],
    createdAt: now,
    deduplicationKey: d.deduplicationKey,
    isDemo: true,
  };
}

/** Assess, decide and persist alerts idempotently (dedup key is unique). */
export function evaluate(
  state: DemoState,
  journey: Journey,
  now: string,
  trigger: EvaluationTrigger,
  options: { logHeld?: boolean } = {},
): { assessment: RiskAssessment; decisions: AlertDecision[] } {
  const assessment = assess(state, journey, now);
  const memory = state.memory[journey.id] ?? emptyAlertMemory();
  const result = evaluateAlerts({ journey, assessment, memory, now, trigger });
  state.memory[journey.id] = result.memory;
  const seen = new Set(state.alerts.map((a) => a.deduplicationKey));
  for (const d of result.decisions) {
    if (seen.has(d.deduplicationKey)) continue;
    // "No change" decisions are only worth logging when someone is watching
    // (simulated updates); in replayed history they are noise.
    if (!options.logHeld && d.deduplicationKey.includes(":NO_CHANGE:")) continue;
    state.alerts.push(toRecord(journey, assessment, d, result.memory, now));
    seen.add(d.deduplicationKey);
  }
  return { assessment, decisions: result.decisions };
}

/** normalizeTrainUpdate: accept or reject, then trigger evaluation. */
export function ingestObservation(
  state: DemoState,
  journey: Journey,
  observation: TrainObservation,
  now: string,
  options: { logHeld?: boolean } = {},
): { accepted: boolean; reason?: string; decisions: AlertDecision[] } {
  const existing = observationsFor(state, journey.id);
  const verdict = normaliseObservation(observation, existing);
  if (!verdict.accepted) {
    if (!existing.some((o) => o.observationId === observation.observationId)) {
      state.observations.push({ ...observation, ignoredReason: verdict.reason });
    }
    return { accepted: false, reason: verdict.reason, decisions: [] };
  }
  state.observations.push(observation);
  const { decisions } = evaluate(state, journey, now, "observation", options);
  return { accepted: true, decisions };
}

export function latestArrival(state: DemoState, journeyId: string): TrainObservation | undefined {
  return latestObservation(observationsFor(state, journeyId), "ARRIVAL_STATUS");
}

export function summariseDecisions(decisions: AlertDecision[]): { summary: string; notified: boolean } {
  const sent = decisions.filter((d) => d.notify);
  if (sent.length) {
    return { summary: `Alert sent: ${sent.map((d) => d.title).join(", ")}`, notified: true };
  }
  const held = decisions[0];
  return { summary: held ? held.reason : "No change worth notifying.", notified: false };
}
