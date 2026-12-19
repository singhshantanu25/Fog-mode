import type { WalkingPace } from "./types";

/**
 * Every threshold the engine uses, in one place. These are MVP values chosen
 * to be explainable, not tuned against historical data. Phase 6 makes them
 * environment-configurable; the UI shows them on the journey details page.
 */
export interface EngineConfig {
  freshness: {
    /** Data younger than this is FRESH. */
    freshMaxMinutes: number;
    /** Data younger than this (and not fresh) is AGING; older is STALE. */
    agingMaxMinutes: number;
  };
  arrival: {
    /** Spread either side of the expected arrival with fresh data. */
    baseSpreadMinutes: number;
    /** Extra late-side spread per minute of data age past "fresh". */
    lateSpreadPerAgedMinute: number;
    /** Cap on late-side spread so a long outage stays readable. */
    maxLateSpreadMinutes: number;
    /** Spread used when we have no observation at all (schedule only). */
    scheduleOnlySpreadMinutes: number;
  };
  risk: {
    /** Buffer at or above this is CLEAR. */
    clearMinBuffer: number;
    /** Buffer at or above this (below clear) is WATCH. */
    watchMinBuffer: number;
    /** Buffer at or above this (below watch) is AT_RISK; below is CRITICAL. */
    atRiskMinBuffer: number;
    /** Minutes the buffer must recover past a threshold before de-escalating. */
    hysteresisMinutes: number;
  };
  transfer: {
    paceMultiplier: Record<WalkingPace, number>;
    /** Flat crowd allowance added to every transfer. */
    crowdBufferMinutes: number;
    /** Used when a station has no layout at all. */
    defaultStationTransferMinutes: number;
  };
  monitoring: {
    /** [minutesRemainingAbove, checkEveryMinutes], evaluated top-down. */
    schedule: Array<[number, number]>;
    /** Live provider checks begin this many minutes before the connecting train leaves. */
    liveChecksStartMinutes: number;
  };
  alerts: {
    /** Minimum gap between two alerts of the same type for one journey. */
    cooldownMinutes: number;
    /** Delay growth since the last notice that earns a "train delayed" alert. */
    delayStepMinutes: number;
    /** How long an improved state must hold before "connection improving" is sent. */
    recoveryConfirmMinutes: number;
  };
  departure: {
    /**
     * A late connecting train can make up time before it reaches the change
     * station, so this much of its reported delay is never counted on.
     */
    makeUpAllowanceMinutes: number;
    /** The most connecting-train delay the engine will ever count on. */
    maxCreditedDelayMinutes: number;
  };
  observations: {
    /** observedAt may be at most this far after receivedAt (clock skew allowance). */
    maxFutureSkewMinutes: number;
  };
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  freshness: { freshMaxMinutes: 8, agingMaxMinutes: 18 },
  arrival: {
    baseSpreadMinutes: 3,
    lateSpreadPerAgedMinute: 1,
    maxLateSpreadMinutes: 45,
    scheduleOnlySpreadMinutes: 10,
  },
  risk: {
    clearMinBuffer: 15,
    watchMinBuffer: 6,
    atRiskMinBuffer: 0,
    hysteresisMinutes: 3,
  },
  transfer: {
    paceMultiplier: { relaxed: 1.35, normal: 1, brisk: 0.85 },
    crowdBufferMinutes: 2,
    defaultStationTransferMinutes: 12,
  },
  monitoring: {
    schedule: [
      [240, 15],
      [60, 5],
      [Number.NEGATIVE_INFINITY, 1],
    ],
    liveChecksStartMinutes: 240,
  },
  alerts: { cooldownMinutes: 5, delayStepMinutes: 10, recoveryConfirmMinutes: 3 },
  departure: { makeUpAllowanceMinutes: 15, maxCreditedDelayMinutes: 60 },
  observations: { maxFutureSkewMinutes: 2 },
};
