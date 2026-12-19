import { monitorShards, notificationsMode, optionalEnv, railProviderName, requireEnv } from "../config/env";
import { GeminiModel } from "../ai/gemini";
import type { LanguageModel } from "../ai/assistant";
import { systemClock, type Clock } from "../lib/clock";
import { EventBridgePublisher, type EventPublisher } from "../lib/events";
import { createLogger, type Logger } from "../lib/logger";
import { ParameterStoreReader } from "../lib/secrets";
import { SnsNotifier, type AlertSubscriptions, type Notifier } from "../notifications/notifier";
import { DynamoUserRepository, type UserRepository } from "../repositories/users";
import { MockTrainProvider } from "../providers/mock";
import { RailRadarProvider } from "../providers/railradar";
import { RailRadarScheduleClient, type ScheduleSource } from "../providers/railradar-schedule";
import { RailRadarRouteClient, type RouteSource } from "../providers/railradar-routes";
import { DynamoRecoveryStore, type RecoveryStore } from "../repositories/recovery";
import { DEFAULT_LOOKUP_LIMITS, type LookupLimits } from "./train-lookup";
import type { TrainDataProvider } from "../providers/types";
import {
  DynamoAlertRepository,
  DynamoEvaluationStore,
  DynamoJourneyRepository,
  DynamoLayoutRepository,
  DynamoObservationRepository,
  DynamoProviderCache,
  docClient,
} from "../repositories/dynamo";
import type { AlertRepository, EvaluationStore, JourneyRepository, LayoutRepository, ObservationRepository, ProviderCache } from "../repositories/types";
import { DynamoQuotaStore, DynamoTrainRunRepository, type TrainRunRepository } from "../repositories/monitoring";
import { DEFAULT_QUOTA_CONFIG, QuotaManager, type QuotaConfig } from "./quota";
import type { PollingPolicy } from "@fog-mode/shared";
import { LIVE_POLLING_POLICY } from "../domain/live-config";

/**
 * Everything a handler needs, injected so unit tests can pass in-memory
 * doubles. Each getter builds its client on first use, so a handler only
 * needs the environment variables for the services it actually touches.
 */
export interface Deps {
  clock: Clock;
  log: Logger;
  /**
   * Owner of journeys made before sign-in existed ("public"). Requests now
   * take their owner from the verified token, never from here.
   */
  ownerId: string;
  shards: number;
  journeys: JourneyRepository;
  observations: ObservationRepository;
  alerts: AlertRepository;
  /** Atomic journey + alerts write for an evaluation. */
  evaluations: EvaluationStore;
  layouts: LayoutRepository;
  events: EventPublisher;
  provider: TrainDataProvider;
  notifier: Notifier | null;
  /** Per-user SNS email subscriptions; null when notifications are disabled. */
  subscriptions: AlertSubscriptions | null;
  /** Notification preferences and subscription state, keyed by Cognito sub. */
  users: UserRepository;
  model: LanguageModel;
  /** Timetable cache and the provider's monthly call tally. */
  cache: ProviderCache;
  /**
   * Timetables from the railway provider. Null only with the local mock
   * provider, where journeys keep their hand-entered times.
   */
  schedules: ScheduleSource | null;
  lookupLimits: LookupLimits;
  /** Train-run registry: one record per train and date, shared by every journey on it. */
  runs: TrainRunRepository;
  /** Central RailRadar quota manager. */
  quota: QuotaManager;
  /** Adaptive polling policy. */
  policy: PollingPolicy;
  /** Route search for connection recovery; null with the local mock provider. */
  routes: RouteSource | null;
  /** Connection-recovery results. */
  recovery: RecoveryStore;
}

/** Quota settings from the environment (all optional; defaults match RailRadar's free plan). */
export function quotaConfigFromEnv(env: NodeJS.ProcessEnv = process.env): QuotaConfig {
  const num = (name: string, fallback: number, min: number, max: number) => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
    return n;
  };
  const reset = env.RAIL_BILLING_RESET_DAY?.trim();
  return {
    monthlyLimit: num("RAIL_MONTHLY_LIMIT", DEFAULT_QUOTA_CONFIG.monthlyLimit, 1, 10_000_000),
    minuteLimit: num("RAIL_MINUTE_LIMIT", DEFAULT_QUOTA_CONFIG.minuteLimit, 1, 100_000),
    criticalReserve: num("RAIL_CRITICAL_RESERVE", DEFAULT_QUOTA_CONFIG.criticalReserve, 0, 100_000),
    reserve: num("RAIL_QUOTA_RESERVE", DEFAULT_QUOTA_CONFIG.reserve, 0, 1_000_000),
    lookupReserve: num("RAIL_MONITORING_RESERVE", DEFAULT_QUOTA_CONFIG.lookupReserve, 0, 1_000_000),
    minuteSafety: num("RAIL_MINUTE_SAFETY", DEFAULT_QUOTA_CONFIG.minuteSafety, 0, 1000),
    exhaustedProbeHours: num("RAIL_EXHAUSTED_PROBE_HOURS", DEFAULT_QUOTA_CONFIG.exhaustedProbeHours, 1, 744),
    ...(reset ? { billingResetDay: num("RAIL_BILLING_RESET_DAY", 1, 1, 28) } : {}),
  };
}

/** Owner id stored on journeys created before sign-in. Nobody can sign in as it. */
export const DEFAULT_OWNER_ID = "public";

let cached: Deps | undefined;

export function awsDeps(service: string): Deps {
  if (cached) return cached;
  const doc = docClient();
  const secrets = new ParameterStoreReader();
  const lazy = <T>(make: () => T) => {
    let v: T | undefined;
    return () => (v ??= make());
  };
  const journeys = lazy(() => new DynamoJourneyRepository(doc, requireEnv("JOURNEYS_TABLE"), monitorShards()));
  const observations = lazy(() => new DynamoObservationRepository(doc, requireEnv("OBSERVATIONS_TABLE")));
  const alerts = lazy(() => new DynamoAlertRepository(doc, requireEnv("ALERTS_TABLE")));
  const evaluations = lazy(() => new DynamoEvaluationStore(doc, journeys(), alerts(), requireEnv("ALERTS_TABLE")));
  const layouts = lazy(() => new DynamoLayoutRepository(doc, requireEnv("TRANSFERS_TABLE"), optionalEnv("ALLOW_ILLUSTRATIVE_LAYOUTS", "false") === "true"));
  const events = lazy(() => new EventBridgePublisher(requireEnv("EVENT_BUS_NAME")));
  const provider = lazy((): TrainDataProvider => {
    if (railProviderName() === "mock") return new MockTrainProvider();
    const secretName = requireEnv("RAIL_API_KEY_PARAMETER");
    return new RailRadarProvider({ baseUrl: requireEnv("RAIL_API_BASE_URL"), apiKey: () => secrets.apiKey(secretName) });
  });
  const cache = lazy(() => new DynamoProviderCache(doc, requireEnv("OBSERVATIONS_TABLE")));
  const schedules = lazy((): ScheduleSource | null => {
    if (railProviderName() === "mock") return null;
    const secretName = requireEnv("RAIL_API_KEY_PARAMETER");
    return new RailRadarScheduleClient({ baseUrl: requireEnv("RAIL_API_BASE_URL"), apiKey: () => secrets.apiKey(secretName) });
  });
  const routes = lazy((): RouteSource | null => {
    if (railProviderName() === "mock") return null;
    const secretName = requireEnv("RAIL_API_KEY_PARAMETER");
    return new RailRadarRouteClient({ baseUrl: requireEnv("RAIL_API_BASE_URL"), apiKey: () => secrets.apiKey(secretName) });
  });
  const recovery = lazy(() => new DynamoRecoveryStore(doc, requireEnv("OBSERVATIONS_TABLE")));
  const sns = lazy(() => (notificationsMode() === "sns" ? new SnsNotifier(requireEnv("ALERTS_TOPIC_ARN")) : null));
  const users = lazy(() => new DynamoUserRepository(doc, requireEnv("USERS_TABLE")));
  const runs = lazy(() => new DynamoTrainRunRepository(doc, requireEnv("OBSERVATIONS_TABLE")));
  const quota = lazy(() => new QuotaManager(new DynamoQuotaStore(doc, requireEnv("OBSERVATIONS_TABLE")), cache(), quotaConfigFromEnv()));
  const model = lazy(() => {
    const secretName = requireEnv("GEMINI_API_KEY_PARAMETER");
    return new GeminiModel(requireEnv("GEMINI_MODEL"), () => secrets.apiKey(secretName));
  });
  cached = {
    clock: systemClock,
    log: createLogger({ service }),
    ownerId: optionalEnv("OWNER_ID", DEFAULT_OWNER_ID),
    get shards() { return monitorShards(); },
    get journeys() { return journeys(); },
    get observations() { return observations(); },
    get alerts() { return alerts(); },
    get evaluations() { return evaluations(); },
    get layouts() { return layouts(); },
    get events() { return events(); },
    get provider() { return provider(); },
    get notifier() { return sns(); },
    get subscriptions() { return sns(); },
    get users() { return users(); },
    get model() { return model(); },
    get cache() { return cache(); },
    get schedules() { return schedules(); },
    get runs() { return runs(); },
    get quota() { return quota(); },
    get routes() { return routes(); },
    get recovery() { return recovery(); },
    policy: LIVE_POLLING_POLICY,
    lookupLimits: {
      monthlyLookupCap: Number(optionalEnv("LOOKUP_MONTHLY_CAP", String(DEFAULT_LOOKUP_LIMITS.monthlyLookupCap))),
      monthlyProviderLimit: Number(optionalEnv("RAIL_MONTHLY_LIMIT", String(DEFAULT_LOOKUP_LIMITS.monthlyProviderLimit))),
      reserveForMonitoring: Number(optionalEnv("RAIL_MONITORING_RESERVE", String(DEFAULT_LOOKUP_LIMITS.reserveForMonitoring))),
    },
  };
  return cached;
}
