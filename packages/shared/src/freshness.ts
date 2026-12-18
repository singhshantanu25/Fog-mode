import { DEFAULT_ENGINE_CONFIG, type EngineConfig } from "./config";
import { toMs, exactMinutesBetween } from "./time";
import type { FreshnessState, TrainObservation } from "./types";

/**
 * Freshness is judged against how often we expect updates. Far from the
 * connection we only check every 15 minutes, so 12-minute-old data is normal
 * there; in the final hour the same age is a warning sign.
 */
export function freshnessLimits(
  checkIntervalMinutes: number | undefined,
  config: EngineConfig = DEFAULT_ENGINE_CONFIG,
): { fresh: number; aging: number } {
  const interval = checkIntervalMinutes ?? 0;
  return {
    fresh: Math.max(config.freshness.freshMaxMinutes, interval + 3),
    aging: Math.max(config.freshness.agingMaxMinutes, interval * 2 + 3),
  };
}

export function classifyFreshness(
  dataAgeMinutes: number | null,
  config: EngineConfig = DEFAULT_ENGINE_CONFIG,
  checkIntervalMinutes?: number,
): FreshnessState {
  if (dataAgeMinutes === null) return "STALE";
  const limits = freshnessLimits(checkIntervalMinutes, config);
  if (dataAgeMinutes < limits.fresh) return "FRESH";
  if (dataAgeMinutes < limits.aging) return "AGING";
  return "STALE";
}

/**
 * Ordering rule for observations: newer observedAt wins; ties are broken by
 * provider sequence, then by receivedAt. An observation that loses is never
 * allowed to overwrite the current one.
 */
export function isNewer(candidate: TrainObservation, current: TrainObservation): boolean {
  const c = toMs(candidate.observedAt);
  const k = toMs(current.observedAt);
  if (c !== k) return c > k;
  if (candidate.sequence !== undefined && current.sequence !== undefined) {
    return candidate.sequence > current.sequence;
  }
  return toMs(candidate.receivedAt) > toMs(current.receivedAt);
}

/** Latest accepted observation of a kind, ignoring ones the normaliser rejected. */
export function latestObservation(
  observations: TrainObservation[],
  kind: TrainObservation["kind"],
): TrainObservation | undefined {
  let latest: TrainObservation | undefined;
  for (const o of observations) {
    if (o.kind !== kind || o.ignoredReason) continue;
    if (!latest || isNewer(o, latest)) latest = o;
  }
  return latest;
}

/**
 * Decide whether an incoming observation should be accepted, given what is
 * already stored. Returns a reason string when it must be ignored.
 */
export function normaliseObservation(
  incoming: TrainObservation,
  existing: TrainObservation[],
): { accepted: boolean; reason?: string } {
  if (existing.some((o) => o.observationId === incoming.observationId)) {
    return { accepted: false, reason: "Duplicate observation already processed" };
  }
  const current = latestObservation(existing, incoming.kind);
  if (current && !isNewer(incoming, current)) {
    return {
      accepted: false,
      reason: "Older than the latest accepted update, so it cannot replace it",
    };
  }
  return { accepted: true };
}

export function dataAgeMinutes(observation: TrainObservation | undefined, now: string): number | null {
  if (!observation) return null;
  return Math.max(0, exactMinutesBetween(observation.observedAt, now));
}
