import type { EventBridgeEvent } from "aws-lambda";
import type { DomainEvent } from "@fog-mode/event-contracts";
import { addMinutes, type Journey } from "@fog-mode/shared";
import type { LanguageModel } from "../src/ai/assistant";
import { createLogger } from "../src/lib/logger";
import { RecordingPublisher } from "../src/lib/events";
import type { Notifier } from "../src/notifications/notifier";
import { MockTrainProvider } from "../src/providers/mock";
import { BundledLayoutRepository, MemoryAlertRepository, MemoryEvaluationStore, MemoryJourneyRepository, MemoryObservationRepository, MemoryProviderCache } from "../src/repositories/memory";
import { DEFAULT_LOOKUP_LIMITS } from "../src/services/train-lookup";
import type { Deps } from "../src/services/deps";

export const T0 = "2026-12-20T03:00:00.000Z"; // 08:30 IST

export class FakeClock {
  constructor(public now = T0) {}
  advance(minutes: number) {
    this.now = addMinutes(this.now, minutes);
  }
  fn = () => this.now;
}

/** FAKE notifier: records what would be sent, returns an invented id. Tests only. */
export class FakeNotifier implements Notifier {
  readonly mode = "sns" as const;
  sent: Array<{ alertId: string; subject: string }> = [];
  fail = false;
  async sendEmail(alert: { alertId: string; title: string }) {
    if (this.fail) throw new Error("SNS unavailable (simulated)");
    this.sent.push({ alertId: alert.alertId, subject: alert.title });
    return { messageId: `fake-msg-${this.sent.length}` };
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
  const deps: Deps = {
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
    model: new FakeModel(),
    cache: new MemoryProviderCache(),
    schedules: null,
    lookupLimits: DEFAULT_LOOKUP_LIMITS,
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

export function apiEvent(routeKey: string, opts: { body?: unknown; journeyId?: string; rawBody?: string } = {}) {
  return {
    routeKey,
    rawPath: "/", rawQueryString: "", headers: {}, isBase64Encoded: false, version: "2.0",
    pathParameters: opts.journeyId ? { journeyId: opts.journeyId } : undefined,
    body: opts.rawBody ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    requestContext: { requestId: "req-1" },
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
