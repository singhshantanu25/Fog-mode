import type { EventBridgeEvent } from "aws-lambda";
import type { DomainEvent } from "@fog-mode/event-contracts";
import { addMinutes, DEFAULT_POLLING_POLICY, type Journey } from "@fog-mode/shared";
import type { LanguageModel } from "../src/ai/assistant";
import { createLogger } from "../src/lib/logger";
import { RecordingPublisher } from "../src/lib/events";
import type { AlertSubscriptions, Notifier, SubscriptionState } from "../src/notifications/notifier";
import { MemoryUserRepository, emailHash, newUserRecord } from "../src/repositories/users";
import { MockTrainProvider } from "../src/providers/mock";
import { BundledLayoutRepository, MemoryAlertRepository, MemoryEvaluationStore, MemoryJourneyRepository, MemoryObservationRepository, MemoryProviderCache } from "../src/repositories/memory";
import { DEFAULT_LOOKUP_LIMITS } from "../src/services/train-lookup";
import type { Deps } from "../src/services/deps";
import { MemoryQuotaStore, MemoryTrainRunRepository } from "../src/repositories/monitoring";
import { DEFAULT_QUOTA_CONFIG, QuotaManager } from "../src/services/quota";
import { MemoryRecoveryStore } from "../src/repositories/recovery";

export const T0 = "2026-12-20T03:00:00.000Z"; // 08:30 IST

export class FakeClock {
  constructor(public now = T0) {}
  advance(minutes: number) {
    this.now = addMinutes(this.now, minutes);
  }
  fn = () => this.now;
}

/**
 * FAKE SNS: records what would be published and keeps subscriptions in
 * memory with the same filter rule SNS applies. Returns invented ids. Tests only.
 */
export class FakeNotifier implements Notifier, AlertSubscriptions {
  readonly mode = "sns" as const;
  sent: Array<{ userId: string; subject: string; alertId?: string; body: string }> = [];
  subs = new Map<string, { email: string; filterUserId?: string; state: SubscriptionState }>();
  fail = false;
  async sendToUser(userId: string, email: { subject: string; body: string; attributes?: Record<string, string> }) {
    if (this.fail) throw new Error("SNS unavailable (simulated)");
    this.sent.push({ userId, subject: email.subject, body: email.body, alertId: email.attributes?.alertId });
    return { messageId: `fake-msg-${this.sent.length}` };
  }
  /** Who SNS would deliver message n to: confirmed subscriptions whose filter admits its userId. */
  recipientsOf(n: number) {
    const m = this.sent[n];
    return [...this.subs.values()].filter((s) => s.state === "CONFIRMED" && m && s.filterUserId === m.userId).map((s) => s.email);
  }
  async subscribe(email: string, userId: string) {
    const arn = `arn:aws:sns:ap-south-1:000000000000:FogModeUserAlerts:${userId}-${email.length}`;
    if (!this.subs.has(arn)) this.subs.set(arn, { email, filterUserId: userId, state: "PENDING" });
    return { subscriptionArn: arn, state: this.subs.get(arn)!.state };
  }
  async status(arn: string) {
    const s = this.subs.get(arn);
    return s ? { state: s.state, filterUserId: s.filterUserId } : { state: "MISSING" as const };
  }
  async unsubscribe(arn: string) {
    this.subs.delete(arn);
  }
  /** What clicking the link in SNS's confirmation email does. */
  confirm(arn: string) {
    const s = this.subs.get(arn);
    if (s) s.state = "CONFIRMED";
  }
}

/** FAKE language model for tests. */
export class FakeModel implements LanguageModel {
  readonly model = "fake-model";
  lastUser = "";
  lastSystem = "";
  reply = JSON.stringify({ answer: "You have time to make the change." });
  async generateJson(input: { system: string; user: string }) {
    this.lastSystem = input.system;
    this.lastUser = input.user;
    return this.reply;
  }
}

export function testDeps(overrides: Partial<Deps> = {}) {
  const clock = new FakeClock();
  const events = new RecordingPublisher();
  const provider = new MockTrainProvider(clock.fn);
  const lines: string[] = [];
  const journeys = (overrides.journeys as MemoryJourneyRepository | undefined) ?? new MemoryJourneyRepository(4);
  const alerts = (overrides.alerts as MemoryAlertRepository | undefined) ?? new MemoryAlertRepository();
  // With a fake SNS, USER_A starts with a confirmed, filtered subscription
  // (as if they had clicked the link in SNS's email), unless a test says otherwise.
  const users = (overrides.users as MemoryUserRepository | undefined) ?? new MemoryUserRepository();
  const fake = overrides.notifier instanceof FakeNotifier ? overrides.notifier : null;
  if (fake && overrides.subscriptions === undefined) {
    const arn = `arn:aws:sns:ap-south-1:000000000000:FogModeUserAlerts:${USER_A.sub}`;
    fake.subs.set(arn, { email: USER_A.email, filterUserId: USER_A.sub, state: "CONFIRMED" });
    const rec = newUserRecord({ userId: USER_A.sub, email: USER_A.email, emailVerified: true, name: USER_A.name ?? "", phoneVerified: false }, T0);
    rec.emailAlerts = { status: "CONFIRMED", subscriptionArn: arn, subscribedEmailHash: emailHash(USER_A.email), sentTo: "as•••@example.com", consentAt: T0 };
    users.items.set(USER_A.sub, rec);
  }
  const cache = (overrides.cache as MemoryProviderCache | undefined) ?? new MemoryProviderCache();
  const deps: Deps = {
    runs: new MemoryTrainRunRepository(),
    quota: new QuotaManager(new MemoryQuotaStore(), cache, DEFAULT_QUOTA_CONFIG),
    policy: DEFAULT_POLLING_POLICY,
    clock: clock.fn,
    log: createLogger({ service: "test" }, (l) => lines.push(l), "debug"),
    ownerId: "public",
    shards: 4,
    journeys,
    observations: new MemoryObservationRepository(),
    alerts,
    evaluations: new MemoryEvaluationStore(journeys, alerts),
    layouts: new BundledLayoutRepository(),
    events,
    provider,
    notifier: null,
    subscriptions: fake,
    users,
    model: new FakeModel(),
    cache,
    schedules: null,
    lookupLimits: DEFAULT_LOOKUP_LIMITS,
    routes: null,
    recovery: new MemoryRecoveryStore(),
    ...overrides,
  };
  return { deps, clock, events, provider, lines };
}

export function ebEvent(e: DomainEvent): EventBridgeEvent<string, unknown> {
  return {
    version: "0", id: e.eventId, "detail-type": e.eventType, source: e.source, account: "000000000000",
    time: e.occurredAt, region: "ap-south-1", resources: [], detail: JSON.parse(JSON.stringify(e)),
  };
}

/** Claims as API Gateway's JWT authorizer passes them, after verifying a Cognito ID token. */
export interface TestUser {
  sub: string;
  email: string;
  email_verified?: string;
  name?: string;
  phone_number?: string;
  phone_number_verified?: string;
}
export const USER_A: TestUser = { sub: "user-a", email: "asha@example.com", email_verified: "true", name: "Asha Verma", phone_number: "+919876543210", phone_number_verified: "false" };
export const USER_B: TestUser = { sub: "user-b", email: "bilal@example.com", email_verified: "true", name: "Bilal Khan" };

export function apiEvent(
  routeKey: string,
  opts: { body?: unknown; journeyId?: string; rawBody?: string; user?: TestUser | null; path?: Record<string, string> } = {},
) {
  const user = opts.user === undefined ? USER_A : opts.user;
  return {
    routeKey,
    rawPath: "/", rawQueryString: "", headers: {}, isBase64Encoded: false, version: "2.0",
    pathParameters: opts.journeyId ? { journeyId: opts.journeyId, ...opts.path } : opts.path,
    body: opts.rawBody ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    requestContext: {
      requestId: "req-1",
      ...(user ? { authorizer: { jwt: { claims: { token_use: "id", email_verified: "true", ...user }, scopes: null } } } : {}),
    },
  } as never;
}

/** Form input for a PRYJ connection: 12417 arrives 11:00 IST, 15159 leaves 11:50 IST on 20 Dec 2026. */
export function formInput(over: Record<string, unknown> = {}) {
  return {
    label: "Delhi to Varanasi",
    firstTrainNumber: "12417", firstTrainName: "Prayagraj Express",
    boardingStationCode: "NDLS", transferStationCode: "PRYJ",
    firstTrainArrival: "2026-12-20T11:00", secondTrainNumber: "15159", secondTrainName: "Sarnath Express",
    destinationName: "Varanasi Jn", secondTrainDeparture: "2026-12-20T11:50",
    expectedArrivalPlatform: "1", expectedDeparturePlatform: "2",
    stepFree: false, walkingPace: "normal", safetyBufferMinutes: 5,
    emailEnabled: true, email: "traveller@example.com", smsEnabled: false, smsConsent: false,
    ...over,
  };
}

export type { Journey };
