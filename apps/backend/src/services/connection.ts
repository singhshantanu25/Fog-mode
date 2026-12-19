import { createEvent, type DomainEvent } from "@fog-mode/event-contracts";
import type { EvaluationTrigger } from "@fog-mode/shared";
import { evaluateConnection, nextCheckAfter } from "../domain/evaluate";
import { initialNextCheckAt } from "../domain/monitoring";
import { shouldComplete } from "../domain/journey";
import { newId } from "../lib/ids";
import { ConflictError, type JourneyRecord } from "../repositories/types";
import type { Deps } from "./deps";

const SOURCE = "fog-mode.risk" as const;
/** A PENDING alert older than this is requested again on the next evaluation. */
const REQUEUE_PENDING_AFTER_MS = 2 * 60_000;

export interface EvaluateOptions {
  trigger: EvaluationTrigger;
  /** Provider asked us to back off (HTTP 429). */
  retryAfterSeconds?: number;
}

/**
 * calculateRisk + evaluateAlert for one journey, then persist:
 * 1. in one DynamoDB transaction: the journey's alert memory, assessment
 *    and next check (optimistic lock on itemVersion) and every new alert
 *    (conditional on its dedup key), so both are written or neither is,
 * 2. domain events, including NotificationRequested for every new PENDING
 *    alert and for any PENDING alert an earlier run left behind.
 */
export async function evaluateJourney(deps: Deps, journeyId: string, opts: EvaluateOptions): Promise<"evaluated" | "completed" | "skipped"> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const record = await deps.journeys.get(journeyId);
    if (!record || record.ownerId === undefined) return "skipped";
    if (record.journey.status !== "MONITORING") return "skipped";
    const now = deps.clock();
    try {
      if (shouldComplete(record.journey, now, record.lastAssessment?.departure?.planned)) {
        await complete(deps, record, now);
        return "completed";
      }
      await evaluateOnce(deps, record, now, opts);
      return "evaluated";
    } catch (err) {
      if (err instanceof ConflictError && attempt < 3) {
        deps.log.warn("Journey changed during evaluation, retrying", { journeyId, attempt });
        continue;
      }
      throw err;
    }
  }
  return "skipped";
}

async function complete(deps: Deps, record: JourneyRecord, now: string) {
  await deps.journeys.save({ ...record, journey: { ...record.journey, status: "COMPLETED", updatedAt: now }, nextCheckAt: undefined });
  await deps.events.publish([
    createEvent("JourneyCompleted", "fog-mode.dispatcher", { journeyId: record.journey.id, reason: "DEPARTED" }, { eventId: newId("evt"), occurredAt: now }),
  ]);
}

async function evaluateOnce(deps: Deps, record: JourneyRecord, now: string, opts: EvaluateOptions) {
  const { journey } = record;
  const [observations, layout] = await Promise.all([
    deps.observations.forJourney(journey),
    deps.layouts.get(journey.transferStation.code),
  ]);
  const result = evaluateConnection({ journey, observations, layout, memory: record.alertMemory, now, trigger: opts.trigger });


  // A new or edited journey with no train data yet is fetched as soon as
  // its polling window is open, rather than waiting a full interval.
  const neverFetched = !observations.some((o) => o.kind === "ARRIVAL_STATUS");
  const windowOpens = Date.parse(initialNextCheckAt(journey, now));
  const backoffUntil = opts.retryAfterSeconds
    ? new Date(Date.parse(now) + opts.retryAfterSeconds * 1000).toISOString()
    : record.backoffUntil && Date.parse(record.backoffUntil) > Date.parse(now)
      ? record.backoffUntil
      : undefined;
  const nextCheckAt = new Date(
    opts.trigger === "journey-change" && neverFetched
      ? windowOpens
      : Math.max(
          Date.parse(nextCheckAfter(result.assessment, now, opts.retryAfterSeconds)),
          windowOpens,
          backoffUntil ? Date.parse(backoffUntil) : 0,
        ),
  ).toISOString();
  // Journey memory and new alerts are written in one transaction, so an
  // alert exists if and only if the saved memory accounts for it.
  const committed = await deps.evaluations.commit(
    { ...record, alertMemory: result.memory, lastAssessment: result.assessment, nextCheckAt, backoffUntil },
    result.alerts,
  );
  const pending = committed.alerts.filter((x) => x.deliveryStatus === "PENDING");

  // Recovery: an alert left PENDING by an earlier run (crash after the
  // commit, before publishing) is requested again. The sender's conditional
  // claim makes a second request harmless if the first did get through.
  const requeueBefore = Date.parse(now) - REQUEUE_PENDING_AFTER_MS;
  const fresh = new Set(pending.map((p) => p.deduplicationKey));
  for (const old of await deps.alerts.listByJourney(journey.id)) {
    if (old.deliveryStatus === "PENDING" && !fresh.has(old.deduplicationKey) && Date.parse(old.createdAt) <= requeueBefore) {
      pending.push(old);
    }
  }

  const a = result.assessment;
  const meta = () => ({ eventId: newId("evt"), occurredAt: now });
  const events: DomainEvent[] = [
    createEvent("RiskRecalculated", SOURCE, {
      journeyId: journey.id, state: a.state, bufferMinutes: a.bufferMinutes, freshness: a.freshness, confidence: a.confidence, nextCheckAt,
    }, meta()),
  ];
  if (result.stateChanged) {
    events.push(createEvent("ConnectionRiskChanged", SOURCE, {
      journeyId: journey.id, previousState: result.previousState, state: a.state, riskVersion: result.memory.riskVersion,
    }, meta()));
  }
  for (const d of result.decisions) {
    if (d.alertType === "PLATFORM_CHANGED" && d.notify) {
      events.push(createEvent("PlatformChanged", SOURCE, {
        journeyId: journey.id, arrivalPlatform: a.currentArrivalPlatform, departurePlatform: a.currentDeparturePlatform,
      }, meta()));
    }
    if (d.alertType === "DATA_STALE" && d.notify) {
      events.push(createEvent("TrainDataBecameStale", SOURCE, { journeyId: journey.id, dataAgeMinutes: a.dataAgeMinutes }, meta()));
    }
  }
  for (const p of pending) {
    events.push(createEvent("NotificationRequested", SOURCE, {
      journeyId: journey.id, alertId: p.alertId, deduplicationKey: p.deduplicationKey, channels: p.notificationChannels, urgent: p.urgent,
    }, meta()));
  }
  await deps.events.publish(events);
  deps.log.info("Connection evaluated", {
    journeyId: journey.id, trigger: opts.trigger, state: a.state, bufferMinutes: a.bufferMinutes,
    freshness: a.freshness, alerts: result.alerts.length, notificationsRequested: pending.length, nextCheckAt,
  });
}
