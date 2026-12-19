import {
  assessRisk,
  emptyAlertMemory,
  evaluateAlerts,
  notificationChannels,
  type AlertDecision,
  type AlertMemory,
  type AlertRecord,
  type EngineConfig,
  type EvaluationTrigger,
  type Journey,
  type RiskAssessment,
  type StationLayout,
  type TrainObservation,
} from "@fog-mode/shared";
import { stableId } from "../lib/ids";
import { LIVE_ENGINE_CONFIG } from "./live-config";

export type DeliveryStatus = "PENDING" | "SENDING" | "SENT" | "FAILED" | "DISABLED" | "NOT_REQUIRED";

/** An alert as stored in the AlertLedger table. */
export interface StoredAlert extends AlertRecord {
  deliveryStatus: DeliveryStatus;
  /** SNS MessageId, only set once AWS confirms the publish. */
  providerMessageId?: string;
  deliveredAt?: string;
  deliveryError?: string;
  /** Delivery attempts started (PENDING or FAILED -> SENDING). */
  deliveryAttempts?: number;
  urgent: boolean;
}

/** A FAILED delivery is retried until this many attempts have been made. */
export const MAX_DELIVERY_ATTEMPTS = 3;

export interface ConnectionEvaluation {
  assessment: RiskAssessment;
  decisions: AlertDecision[];
  memory: AlertMemory;
  alerts: StoredAlert[];
  stateChanged: boolean;
  previousState: AlertMemory["lastState"];
}

/**
 * The live pipeline's pure core: calculateRisk + evaluateAlert. It runs the
 * same shared engine the demo uses; this function adds nothing to the
 * decision, it only shapes the records the handler persists.
 */
export function evaluateConnection(input: {
  journey: Journey;
  observations: TrainObservation[];
  layout?: StationLayout;
  memory?: AlertMemory;
  now: string;
  trigger: EvaluationTrigger;
  config?: EngineConfig;
  /** How often the first train is being polled for this journey now (adaptive policy). */
  pollIntervalMinutes?: number;
}): ConnectionEvaluation {
  const config = input.config ?? LIVE_ENGINE_CONFIG;
  const memory = input.memory ?? emptyAlertMemory();
  const assessment = assessRisk({
    journey: input.journey,
    observations: input.observations,
    layout: input.layout,
    now: input.now,
    previousState: memory.lastState,
    config,
    pollIntervalMinutes: input.pollIntervalMinutes,
  });
  const result = evaluateAlerts({
    journey: input.journey,
    assessment,
    memory,
    now: input.now,
    trigger: input.trigger,
    config,
  });
  const channels = notificationChannels(input.journey);
  const alerts: StoredAlert[] = result.decisions
    // "No change" notes are only useful in the demo's decision log.
    .filter((d) => !d.deduplicationKey.includes(":NO_CHANGE:"))
    .map((d) => ({
      alertId: stableId("alr", d.deduplicationKey),
      journeyId: input.journey.id,
      alertType: d.alertType,
      title: d.title,
      message: d.notify ? d.message : d.reason,
      riskState: assessment.state,
      previousRiskState: d.previousRiskState,
      riskVersion: result.memory.riskVersion,
      alertStatus: d.notify ? "SENT" : "SUPPRESSED",
      suppressedReason: d.notify ? undefined : d.reason,
      notificationChannels: d.notify ? channels : [],
      createdAt: input.now,
      deduplicationKey: d.deduplicationKey,
      isDemo: false,
      urgent: d.urgent,
      deliveryStatus: d.notify && channels.length ? "PENDING" : "NOT_REQUIRED",
    }));
  return {
    assessment,
    decisions: result.decisions,
    memory: result.memory,
    alerts,
    stateChanged: memory.lastState !== result.memory.lastState,
    previousState: memory.lastState,
  };
}

/** Next poll time: the engine's cadence, pushed back if the provider asked us to wait. */
export function nextCheckAfter(assessment: RiskAssessment, now: string, retryAfterSeconds?: number): string {
  const engine = Date.parse(assessment.nextCheckAt);
  const floor = Date.parse(now) + 60_000;
  const backoff = retryAfterSeconds ? Date.parse(now) + retryAfterSeconds * 1000 : 0;
  return new Date(Math.max(engine, floor, backoff)).toISOString();
}
