import { z } from "zod";

/**
 * Domain events on FogModeEventBus.
 *
 * Rules:
 * - Never put passenger contact details (email, phone) in an event. Pass the
 *   journeyId and look details up in DynamoDB.
 * - Every event carries a unique eventId; consumers must be idempotent
 *   because EventBridge delivers at least once.
 * - `version` is bumped only for breaking payload changes.
 */

export const EVENT_SOURCE_PREFIX = "fog-mode." as const;

export const DOMAIN_EVENT_TYPES = [
  "JourneyCreated",
  "JourneyUpdated",
  "TrainStatusCheckRequested",
  "TrainStatusUpdated",
  "TrainStatusUnavailable",
  "TrainDataBecameStale",
  "PlatformChanged",
  "RiskRecalculated",
  "ConnectionRiskChanged",
  "NotificationRequested",
  "NotificationSent",
  "JourneyCompleted",
  "TestNotificationRequested",
] as const;

export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

const riskState = z.enum(["CLEAR", "WATCH", "AT_RISK", "CRITICAL"]);
const isoDate = z.iso.datetime({ offset: true });
const trainNumber = z.string().regex(/^[0-9A-Za-z]{1,10}$/);
const stationCode = z.string().regex(/^[A-Z0-9]{1,8}$/);
const runDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** One fetch per train run, shared by every journey that watches it. */
const trainWatch = z.object({
  journeyId: z.string().min(1),
  stationCode,
  role: z.enum(["FIRST_TRAIN_ARRIVAL", "SECOND_TRAIN_DEPARTURE"]),
  /** The journey's scheduled time at that station, used to pick the right run. */
  scheduledAt: isoDate,
});

export const payloadSchemas = {
  JourneyCreated: z.object({ journeyId: z.string().min(1) }),
  JourneyUpdated: z.object({ journeyId: z.string().min(1), changes: z.array(z.string()).max(40) }),
  TrainStatusCheckRequested: z.object({
    trainNumber,
    /** Scheduled arrival/departure date at the watched station, IST. */
    serviceDate: runDate,
    /** Day the run left its origin, from the timetable, when known. Saves the provider a guess. */
    startDate: runDate.optional(),
    watches: z.array(trainWatch).min(1).max(200),
    /** Who needs this fetch most; the quota manager holds back low-priority calls first. */
    priority: z.enum(["CRITICAL", "HIGH", "NORMAL", "LOW", "MANUAL"]).optional(),
    /** Ask RailRadar to bypass its cache (authoritative=true). Only for CRITICAL, quota permitting. */
    authoritative: z.boolean().optional(),
    /** A fetch of this run within this many seconds of the last one is skipped (dedup across invocations). */
    minGapSeconds: z.number().int().min(0).max(3600).optional(),
  }),
  TrainStatusUpdated: z.object({
    trainNumber,
    serviceDate: runDate,
    observationIds: z.array(z.string()).max(400),
    journeyIds: z.array(z.string()).min(1).max(200),
    provider: z.string(),
    providerUpdatedAt: isoDate.optional(),
  }),
  TrainStatusUnavailable: z.object({
    trainNumber,
    serviceDate: runDate,
    journeyIds: z.array(z.string()).min(1).max(200),
    provider: z.string(),
    reason: z.enum(["RATE_LIMITED", "NOT_FOUND", "NOT_RUNNING", "UPSTREAM_ERROR", "INVALID_RESPONSE", "STATION_NOT_ON_ROUTE", "AUTH_FAILED", "TIMEOUT", "MINUTE_LIMIT", "MONTHLY_QUOTA"]),
    retryAfterSeconds: z.number().int().nonnegative().optional(),
  }),
  TrainDataBecameStale: z.object({ journeyId: z.string(), dataAgeMinutes: z.number().nullable() }),
  PlatformChanged: z.object({
    journeyId: z.string(),
    arrivalPlatform: z.string().optional(),
    departurePlatform: z.string().optional(),
  }),
  RiskRecalculated: z.object({
    journeyId: z.string(),
    state: riskState,
    bufferMinutes: z.number(),
    freshness: z.enum(["FRESH", "AGING", "STALE"]),
    confidence: z.enum(["HIGH", "MEDIUM", "LOW"]),
    nextCheckAt: isoDate,
  }),
  ConnectionRiskChanged: z.object({
    journeyId: z.string(),
    previousState: riskState.nullable(),
    state: riskState,
    riskVersion: z.number().int(),
  }),
  NotificationRequested: z.object({
    journeyId: z.string(),
    alertId: z.string(),
    deduplicationKey: z.string(),
    channels: z.array(z.enum(["EMAIL", "SMS"])),
    urgent: z.boolean(),
  }),
  NotificationSent: z.object({
    journeyId: z.string(),
    alertId: z.string(),
    channel: z.enum(["EMAIL", "SMS"]),
    /** The SNS MessageId AWS returned for the publish call. */
    providerMessageId: z.string().min(1),
  }),
  JourneyCompleted: z.object({ journeyId: z.string(), reason: z.enum(["DEPARTED", "CANCELLED"]) }),
  /** A signed-in user asked for a test email from their account page. Carries no address: SNS has it. */
  TestNotificationRequested: z.object({ userId: z.string().min(1).max(128) }),
} satisfies Record<DomainEventType, z.ZodType>;

export type EventPayload<T extends DomainEventType> = z.infer<(typeof payloadSchemas)[T]>;

export interface DomainEvent<T extends DomainEventType = DomainEventType> {
  eventId: string;
  eventType: T;
  occurredAt: string;
  source: `fog-mode.${string}`;
  version: 1;
  /** Empty for train-level events that concern several journeys. */
  journeyId: string;
  payload: EventPayload<T>;
}

const envelope = z.object({
  eventId: z.string().min(8),
  eventType: z.enum(DOMAIN_EVENT_TYPES),
  occurredAt: isoDate,
  source: z.string().startsWith(EVENT_SOURCE_PREFIX),
  version: z.literal(1),
  journeyId: z.string(),
  payload: z.unknown(),
});

/** Build an event and validate its payload before it leaves the producer. */
export function createEvent<T extends DomainEventType>(
  eventType: T,
  source: `fog-mode.${string}`,
  payload: EventPayload<T>,
  options: { eventId: string; occurredAt: string; journeyId?: string },
): DomainEvent<T> {
  const parsed = payloadSchemas[eventType].parse(payload) as EventPayload<T>;
  return {
    eventId: options.eventId,
    eventType,
    occurredAt: options.occurredAt,
    source,
    version: 1,
    journeyId: options.journeyId ?? ("journeyId" in parsed ? String(parsed.journeyId) : ""),
    payload: parsed,
  };
}

/**
 * Validate an event a consumer received (the EventBridge `detail`). Throws a
 * ZodError on a malformed event, which sends it to the dead-letter queue.
 */
export function parseEvent<T extends DomainEventType>(expected: T | readonly T[], detail: unknown): DomainEvent<T> {
  const env = envelope.parse(detail);
  const allowed = (Array.isArray(expected) ? expected : [expected]) as readonly string[];
  if (!allowed.includes(env.eventType)) {
    throw new Error(`Unexpected event type ${env.eventType}; expected ${allowed.join(" or ")}`);
  }
  const payload = payloadSchemas[env.eventType as T].parse(env.payload);
  return { ...env, eventType: env.eventType as T, source: env.source as `fog-mode.${string}`, payload } as DomainEvent<T>;
}

/** Fields that must never appear in an event payload. */
export const FORBIDDEN_PAYLOAD_KEYS = ["email", "phone", "apiKey", "password"] as const;
