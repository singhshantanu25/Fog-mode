import type { RiskState } from "./types";

/**
 * Adaptive polling policy for live railway data.
 *
 * Each train run is polled on its own clock. How often depends on how close
 * the event that matters for that train is (the first train reaching the
 * change station, the connecting train leaving it), the connection's risk,
 * whether the provider's data is actually changing, and how much of the
 * provider's monthly quota is left. All numbers are minutes and can be
 * overridden with the RAIL_POLLING_POLICY environment variable (JSON).
 */

/** Who needs this poll most. CRITICAL polls are the last to be held back for quota. */
export type PollPriority = "CRITICAL" | "HIGH" | "NORMAL" | "LOW";
export const PRIORITY_ORDER: Record<PollPriority, number> = { LOW: 0, NORMAL: 1, HIGH: 2, CRITICAL: 3 };

export interface TierIntervals {
  /** More than thresholds.far minutes away. */
  far: number;
  /** Between thresholds.mid and thresholds.far. */
  mid: number;
  /** Between thresholds.near and thresholds.mid. */
  near: number;
  /** Under thresholds.near. */
  imminent: number;
}

export interface PollingPolicy {
  /** Monitoring of a journey starts this long before its connecting train leaves. */
  windowStartMinutes: number;
  thresholds: { far: number; mid: number; near: number };
  /** Intervals for the first train, by minutes until it reaches the change station. */
  firstTrain: TierIntervals;
  /** Intervals for the connecting train, by minutes until it leaves the change station. */
  secondTrain: TierIntervals;
  /** An AT_RISK or CRITICAL connection inside `withinMinutes` is polled at least this often. */
  highRisk: { everyMinutes: number; withinMinutes: number };
  /**
   * A CLEAR connection with at least this much spare time (and current data)
   * is polled one tier more slowly: a 10 minute swing can't change its state.
   */
  comfortableBufferMinutes: number;
  /**
   * When the provider returned the same update `afterRepeats` times in a row
   * (its own timestamp didn't move), asking more often only wastes quota, so
   * the interval is multiplied by `factor`, up to `maxEveryMinutes`. Never
   * applied to CRITICAL polls.
   */
  unchanged: { afterRepeats: number; factor: number; maxEveryMinutes: number };
  /** The dispatcher's own rate: no interval is shorter than this. */
  minEveryMinutes: number;
  /**
   * RailRadar's authoritative=true bypasses its cache. Used only for a
   * CRITICAL poll of an AT_RISK or CRITICAL connection whose provider data is
   * at least `minProviderAgeMinutes` old, at most once per `minGapMinutes`
   * per train run, and only while the quota manager allows CRITICAL calls.
   */
  authoritative: { enabled: boolean; minProviderAgeMinutes: number; minGapMinutes: number };
}

export const DEFAULT_POLLING_POLICY: PollingPolicy = {
  windowStartMinutes: 360,
  thresholds: { far: 360, mid: 120, near: 30 },
  firstTrain: { far: 30, mid: 15, near: 5, imminent: 2 },
  secondTrain: { far: 60, mid: 30, near: 10, imminent: 4 },
  highRisk: { everyMinutes: 3, withinMinutes: 120 },
  comfortableBufferMinutes: 45,
  unchanged: { afterRepeats: 2, factor: 2, maxEveryMinutes: 30 },
  minEveryMinutes: 2,
  authoritative: { enabled: true, minProviderAgeMinutes: 20, minGapMinutes: 30 },
};

export type TrainRole = "FIRST" | "SECOND";

export interface PollInput {
  role: TrainRole;
  /**
   * Minutes until this train's event: the first train's (predicted) arrival
   * at the change station, or the connecting train's (predicted) departure.
   */
  minutesToEvent: number;
  /** Minutes until the connecting train's planned departure (ends monitoring). */
  minutesToSecondDeparture: number;
  riskState?: RiskState | null;
  /** The engine's uncertain flag (data stale or schedule only). */
  uncertain?: boolean;
  bufferMinutes?: number | null;
  /** How many fetches in a row returned an unchanged provider update time. */
  unchangedRepeats?: number;
  /** Minutes since the provider's own last update for this train, if known. */
  providerAgeMinutes?: number | null;
  /** >= 1. From the quota manager: how far the projected demand exceeds the budget. */
  quotaFactor?: number;
  /** First train already confirmed at the change station: it needs no more polling. */
  arrived?: boolean;
  /** Connecting train already reported gone. */
  departed?: boolean;
}

export interface PollDecision {
  /** False when this train needs no more polling for this journey. */
  poll: boolean;
  everyMinutes: number;
  priority: PollPriority;
  tier: keyof TierIntervals | "done";
  /** Plain-language reasons, for logs and the monitoring panel. */
  reasons: string[];
}

const TIER_ORDER: Array<keyof TierIntervals> = ["far", "mid", "near", "imminent"];
const TIER_PRIORITY: Record<keyof TierIntervals, PollPriority> = { far: "LOW", mid: "NORMAL", near: "HIGH", imminent: "CRITICAL" };

function tierFor(minutes: number, p: PollingPolicy): keyof TierIntervals {
  if (minutes > p.thresholds.far) return "far";
  if (minutes > p.thresholds.mid) return "mid";
  if (minutes > p.thresholds.near) return "near";
  return "imminent";
}

/** How often to poll one train for one journey right now, and how important it is. */
export function pollDecision(input: PollInput, policy: PollingPolicy = DEFAULT_POLLING_POLICY): PollDecision {
  const reasons: string[] = [];
  if (input.minutesToSecondDeparture < 0 || input.departed) {
    return { poll: false, everyMinutes: 0, priority: "LOW", tier: "done", reasons: ["The connecting train has left; monitoring is over."] };
  }
  if (input.role === "FIRST" && input.arrived) {
    return { poll: false, everyMinutes: 0, priority: "LOW", tier: "done", reasons: ["The first train is confirmed at the change station."] };
  }
  if (input.minutesToSecondDeparture > policy.windowStartMinutes) {
    return { poll: false, everyMinutes: 0, priority: "LOW", tier: "far", reasons: ["Outside the monitoring window."] };
  }
  const table = input.role === "FIRST" ? policy.firstTrain : policy.secondTrain;
  // Whichever is sooner decides: the train's own event, or the departure that ends the journey.
  const toEvent = Math.min(input.minutesToEvent, input.minutesToSecondDeparture);
  let tier = tierFor(toEvent, policy);
  let priority = TIER_PRIORITY[tier];
  reasons.push(`${Math.max(0, Math.round(toEvent))} min to ${input.role === "FIRST" ? "the change station" : "departure"}: ${tier} tier.`);

  const risky = input.riskState === "AT_RISK" || input.riskState === "CRITICAL";
  const comfortable =
    input.riskState === "CLEAR" && !input.uncertain && typeof input.bufferMinutes === "number" && input.bufferMinutes >= policy.comfortableBufferMinutes;
  if (comfortable && tier !== "far") {
    tier = TIER_ORDER[TIER_ORDER.indexOf(tier) - 1]!;
    priority = TIER_PRIORITY[tier];
    reasons.push(`Comfortable connection (${input.bufferMinutes} min spare): one tier slower.`);
  }
  let every = table[tier];

  if (risky && toEvent <= policy.highRisk.withinMinutes) {
    if (every > policy.highRisk.everyMinutes) reasons.push(`Connection ${input.riskState === "CRITICAL" ? "critical" : "at risk"}: every ${policy.highRisk.everyMinutes} min.`);
    every = Math.min(every, policy.highRisk.everyMinutes);
    priority = toEvent <= policy.thresholds.near ? "CRITICAL" : PRIORITY_ORDER[priority] < PRIORITY_ORDER.HIGH ? "HIGH" : priority;
  }

  const repeats = input.unchangedRepeats ?? 0;
  if (priority !== "CRITICAL" && repeats >= policy.unchanged.afterRepeats) {
    const slowed = Math.min(Math.max(every, every * policy.unchanged.factor), Math.max(every, policy.unchanged.maxEveryMinutes));
    if (slowed > every) {
      reasons.push(`RailRadar's update didn't change in the last ${repeats} checks: every ${slowed} min.`);
      every = slowed;
    }
  }

  const factor = Math.max(1, input.quotaFactor ?? 1);
  if (factor > 1 && priority !== "CRITICAL") {
    const applied = priority === "HIGH" ? Math.min(factor, 2) : factor;
    const stretched = Math.ceil(every * applied);
    if (stretched > every) {
      reasons.push(`Saving the monthly quota: every ${stretched} min.`);
      every = stretched;
    }
  }

  every = Math.max(policy.minEveryMinutes, every);
  return { poll: true, everyMinutes: every, priority, tier, reasons };
}

/** Policy with optional overrides from JSON. Throws on anything that isn't a sensible number. */
export function pollingPolicyWithOverrides(base: PollingPolicy, json: string | undefined): PollingPolicy {
  if (!json || !json.trim()) return base;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new Error("RAIL_POLLING_POLICY is not valid JSON");
  }
  const out = structuredClone(base) as unknown as Record<string, unknown>;
  const minutes = (path: string, v: unknown, max = 1440) => {
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) throw new Error(`RAIL_POLLING_POLICY: ${path} must be a number of minutes from 0 to ${max}`);
    return v;
  };
  for (const [k, v] of Object.entries(parsed)) {
    if (!(k in out)) throw new Error(`RAIL_POLLING_POLICY: unknown setting ${k}`);
    const target = out[k];
    if (typeof target === "number") out[k] = minutes(k, v);
    else if (typeof target === "object" && target && typeof v === "object" && v) {
      for (const [k2, v2] of Object.entries(v)) {
        const t2 = (target as Record<string, unknown>)[k2];
        if (t2 === undefined) throw new Error(`RAIL_POLLING_POLICY: unknown setting ${k}.${k2}`);
        (target as Record<string, unknown>)[k2] = typeof t2 === "boolean" ? Boolean(v2) : minutes(`${k}.${k2}`, v2);
      }
    } else throw new Error(`RAIL_POLLING_POLICY: ${k} has the wrong shape`);
  }
  const p = out as unknown as PollingPolicy;
  if (!(p.thresholds.far > p.thresholds.mid && p.thresholds.mid > p.thresholds.near && p.thresholds.near > 0)) {
    throw new Error("RAIL_POLLING_POLICY: thresholds must be far > mid > near > 0");
  }
  for (const t of [p.firstTrain, p.secondTrain]) {
    for (const k of TIER_ORDER) if (t[k] < 1) throw new Error("RAIL_POLLING_POLICY: every interval must be at least 1 minute");
  }
  if (p.minEveryMinutes < 1) throw new Error("RAIL_POLLING_POLICY: minEveryMinutes must be at least 1");
  if (p.unchanged.factor < 1) throw new Error("RAIL_POLLING_POLICY: unchanged.factor must be at least 1");
  return p;
}
