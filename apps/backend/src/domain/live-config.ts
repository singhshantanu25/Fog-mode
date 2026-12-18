import { DEFAULT_ENGINE_CONFIG, type EngineConfig } from "@fog-mode/shared";

/**
 * Engine settings for the live backend. Identical to the demo defaults except
 * the check schedule, which matches how often we really poll the railway
 * provider (every 15 min from 4 h out, every 5 min in the final hour). The
 * engine judges freshness against this interval, so it must match reality:
 * the demo's 1-minute final-hour cadence would mark live data stale.
 */
export const LIVE_ENGINE_CONFIG: EngineConfig = {
  ...DEFAULT_ENGINE_CONFIG,
  monitoring: {
    schedule: [
      [240, 15],
      [60, 15],
      [Number.NEGATIVE_INFINITY, 5],
    ],
  },
};

/** Live polling starts this many minutes before the connecting train leaves. */
export const POLL_WINDOW_MINUTES = 240;

/** Train 2 is only fetched (for its departure platform) inside this window. */
export const DEPARTURE_PLATFORM_WINDOW_MINUTES = 90;
