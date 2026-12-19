import { DEFAULT_ENGINE_CONFIG, DEFAULT_POLLING_POLICY, pollingPolicyWithOverrides, type EngineConfig, type PollingPolicy } from "@fog-mode/shared";

/**
 * Adaptive polling policy for RailRadar (see packages/shared/src/polling.ts).
 * Optional JSON overrides in RAIL_POLLING_POLICY, e.g.
 * {"firstTrain":{"near":10},"windowStartMinutes":240}. Invalid values throw
 * at start-up.
 */
export const LIVE_POLLING_POLICY: PollingPolicy = pollingPolicyWithOverrides(
  DEFAULT_POLLING_POLICY,
  typeof process === "undefined" ? undefined : process.env.RAIL_POLLING_POLICY,
);

/**
 * Engine settings for the live backend. Identical to the demo defaults except
 * the check schedule, which follows the polling policy's first-train tiers
 * (the evaluator also passes the interval actually chosen for each journey,
 * so freshness is judged against real polling, not a guess).
 */
const BASE_LIVE_CONFIG: EngineConfig = {
  ...DEFAULT_ENGINE_CONFIG,
  monitoring: {
    schedule: [
      [LIVE_POLLING_POLICY.thresholds.far, LIVE_POLLING_POLICY.firstTrain.far],
      [LIVE_POLLING_POLICY.thresholds.mid, LIVE_POLLING_POLICY.firstTrain.mid],
      [LIVE_POLLING_POLICY.thresholds.near, LIVE_POLLING_POLICY.firstTrain.near],
      [Number.NEGATIVE_INFINITY, LIVE_POLLING_POLICY.firstTrain.imminent],
    ],
    liveChecksStartMinutes: LIVE_POLLING_POLICY.windowStartMinutes,
  },
};

type Overrides = {
  freshness?: Partial<EngineConfig["freshness"]>;
  risk?: Partial<EngineConfig["risk"]>;
  alerts?: Partial<EngineConfig["alerts"]>;
  arrival?: Partial<EngineConfig["arrival"]>;
  departure?: Partial<EngineConfig["departure"]>;
};

/**
 * Optional threshold overrides from the ENGINE_CONFIG_OVERRIDES environment
 * variable (JSON), e.g. {"risk":{"clearMinBuffer":20}}. Only numeric fields
 * in freshness, risk, alerts and arrival can change. An invalid value throws
 * at start-up, so a typo can never silently change who gets alerted.
 */
export function engineConfigWithOverrides(base: EngineConfig, json: string | undefined): EngineConfig {
  if (!json || !json.trim()) return base;
  let parsed: Overrides;
  try {
    parsed = JSON.parse(json) as Overrides;
  } catch {
    throw new Error("ENGINE_CONFIG_OVERRIDES is not valid JSON");
  }
  const out: EngineConfig = structuredClone(base);
  for (const section of ["freshness", "risk", "alerts", "arrival", "departure"] as const) {
    const given = parsed[section];
    if (given === undefined) continue;
    const target = out[section] as unknown as Record<string, number>;
    for (const [k, v] of Object.entries(given)) {
      if (!(k in target)) throw new Error(`ENGINE_CONFIG_OVERRIDES: unknown setting ${section}.${k}`);
      if (typeof v !== "number" || !Number.isFinite(v) || v < -60 || v > 240) {
        throw new Error(`ENGINE_CONFIG_OVERRIDES: ${section}.${k} must be a number of minutes`);
      }
      target[k] = v;
    }
  }
  const r = out.risk;
  if (!(r.clearMinBuffer > r.watchMinBuffer && r.watchMinBuffer > r.atRiskMinBuffer)) {
    throw new Error("ENGINE_CONFIG_OVERRIDES: risk thresholds must be clear > watch > at-risk");
  }
  if (r.hysteresisMinutes < 0) throw new Error("ENGINE_CONFIG_OVERRIDES: hysteresis can't be negative");
  if (!(out.freshness.freshMaxMinutes > 0 && out.freshness.freshMaxMinutes < out.freshness.agingMaxMinutes)) {
    throw new Error("ENGINE_CONFIG_OVERRIDES: freshness needs 0 < fresh < aging");
  }
  if (out.departure.makeUpAllowanceMinutes < 0 || out.departure.maxCreditedDelayMinutes < 0) {
    throw new Error("ENGINE_CONFIG_OVERRIDES: departure allowances can't be negative");
  }
  if (out.alerts.cooldownMinutes < 0 || out.alerts.recoveryConfirmMinutes < 0) {
    throw new Error("ENGINE_CONFIG_OVERRIDES: alert timings can't be negative");
  }
  return out;
}

export const LIVE_ENGINE_CONFIG: EngineConfig = engineConfigWithOverrides(
  BASE_LIVE_CONFIG,
  typeof process === "undefined" ? undefined : process.env.ENGINE_CONFIG_OVERRIDES,
);

/** Live polling starts this many minutes before the connecting train leaves. */
export const POLL_WINDOW_MINUTES = LIVE_POLLING_POLICY.windowStartMinutes;

/**
 * Train 2 is fetched (for its platform and its own delay) inside this window.
 * It used to be 90 min; the live test on 19 Dec showed that a late first
 * train then raised a false "connection lost" for over an hour while the
 * connecting train, also late, wasn't being looked at. Costs roughly one
 * more RailRadar call per poll.
 */
export const DEPARTURE_PLATFORM_WINDOW_MINUTES = POLL_WINDOW_MINUTES;
