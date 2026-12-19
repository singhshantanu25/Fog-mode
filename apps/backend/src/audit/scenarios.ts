/**
 * The ten alert scenarios from the December 2026 readiness audit, run
 * through the same code the deployed EvaluateConnection Lambda runs
 * (evaluateConnection with LIVE_ENGINE_CONFIG). Scenario 6 drives the real
 * handlers with in-memory tables. Train data here is SCRIPTED test input,
 * not live railway data, and nothing is sent: SNS is never called.
 */
import { MemoryRecoveryStore } from "../repositories/recovery";
import {
  addMinutes,
  emptyAlertMemory,
  findStation,
  type AlertMemory,
  type Journey,
  type TrainObservation,
} from "@fog-mode/shared";
import { createEvent } from "@fog-mode/event-contracts";
import { evaluateConnection, type ConnectionEvaluation } from "../domain/evaluate";
import { makeSendNotificationHandler } from "../handlers/send-notification";
import { createLogger } from "../lib/logger";
import { RecordingPublisher } from "../lib/events";
import type { AlertSubscriptions, Notifier } from "../notifications/notifier";
import { MemoryUserRepository } from "../repositories/users";
import { MockTrainProvider } from "../providers/mock";
import {
  BundledLayoutRepository,
  MemoryAlertRepository,
  MemoryEvaluationStore,
  MemoryJourneyRepository,
  MemoryObservationRepository,
  MemoryProviderCache,
} from "../repositories/memory";
import type { Deps } from "../services/deps";
import { DEFAULT_LOOKUP_LIMITS } from "../services/train-lookup";
import type { LanguageModel } from "../ai/assistant";
import { MemoryQuotaStore, MemoryTrainRunRepository } from "../repositories/monitoring";
import { DEFAULT_QUOTA_CONFIG, QuotaManager } from "../services/quota";
import { DEFAULT_POLLING_POLICY } from "@fog-mode/shared";

export const T0 = "2026-12-20T03:00:00.000Z"; // 08:30 IST
const LAYOUT = findStation("PRYJ"); // ILLUSTRATIVE demo layout, labelled as such in the output

export interface ScenarioRow {
  id: number;
  name: string;
  input: string;
  previousState: string;
  newState: string;
  bufferMinutes: number;
  freshness: string;
  transfer: string;
  decision: string;
  reason: string;
  snsInvoked: string;
  pass: boolean;
  expected: string;
}

function journey(): Journey {
  return {
    id: "jrn_scenario",
    firstTrain: {
      number: "12417",
      name: "Prayagraj Express",
      boardingStation: { code: "NDLS", name: "New Delhi" },
      scheduledArrival: addMinutes(T0, 60),
    },
    transferStation: { code: "PRYJ", name: "Prayagraj Jn" },
    secondTrain: {
      number: "15159",
      name: "Sarnath Express",
      destination: { code: "BSB", name: "Varanasi Jn" },
      scheduledDeparture: addMinutes(T0, 110),
    },
    expectedArrivalPlatform: "1",
    expectedDeparturePlatform: "2",
    preferences: {
      stepFree: false,
      walkingPace: "normal",
      safetyBufferMinutes: 5,
      notifications: { emailEnabled: true, email: "test@example.invalid", smsEnabled: false, smsConsent: false },
    },
    status: "MONITORING",
    createdAt: T0,
    updatedAt: T0,
    isDemo: false,
  };
}

let n = 0;
function obs(delay: number, at: string, extra: Partial<TrainObservation> = {}): TrainObservation {
  n += 1;
  return {
    observationId: `obs_scn_${n}`,
    journeyId: "jrn_scenario",
    kind: "ARRIVAL_STATUS",
    trainNumber: "12417",
    stationCode: "PRYJ",
    delayMinutes: delay,
    observedAt: at,
    receivedAt: at,
    dataSource: "LIVE_PROVIDER",
    ...extra,
  };
}

/** A running journey: carries the alert memory between evaluations. */
class Run {
  memory: AlertMemory = emptyAlertMemory();
  observations: TrainObservation[] = [];
  journey = journey();
  last?: ConnectionEvaluation;
  step(now: string, add: TrainObservation[] = [], trigger: "observation" | "monitoring-tick" = "observation") {
    this.observations.push(...add);
    const r = evaluateConnection({ journey: this.journey, observations: this.observations, layout: LAYOUT, memory: this.memory, now, trigger });
    this.memory = r.memory;
    this.last = r;
    return r;
  }
}

/** Smallest delay that gives `state` from a fresh update at T0 (searched, not hard-coded). */
function delayFor(state: string, minBuffer = Number.NEGATIVE_INFINITY): number {
  for (let d = 0; d <= 180; d++) {
    const r = evaluateConnection({ journey: journey(), observations: [obs(d, T0)], layout: LAYOUT, now: T0, trigger: "observation" });
    if (r.assessment.state === state && r.assessment.bufferMinutes >= minBuffer) return d;
  }
  throw new Error(`No delay gives ${state}`);
}

function row(id: number, name: string, input: string, prev: string | null, r: ConnectionEvaluation, expected: string, pass: boolean, snsInvoked = "No (decision only; SNS is not called here)"): ScenarioRow {
  const a = r.assessment;
  const notified = r.decisions.filter((d) => d.notify);
  const held = r.decisions.filter((d) => !d.notify && !d.deduplicationKey.includes(":NO_CHANGE:"));
  return {
    id,
    name,
    input,
    previousState: prev ?? "none",
    newState: a.state,
    bufferMinutes: a.bufferMinutes,
    freshness: `${a.freshness}${a.dataAgeMinutes === null ? "" : ` (${a.dataAgeMinutes} min old)`}, confidence ${a.confidence}`,
    transfer: `${a.transfer.minutes} min (${a.transfer.basis}${a.transfer.fromPlatform ? `, P${a.transfer.fromPlatform}→P${a.transfer.toPlatform}` : ""}${LAYOUT?.isDemoLayout ? ", illustrative layout" : ""})`,
    decision: notified.length
      ? `NOTIFY ${notified.map((d) => `${d.alertType}${d.urgent ? " (urgent)" : ""}`).join(", ")}`
      : held.length
        ? `HOLD ${held.map((d) => d.alertType).join(", ")}`
        : "NO ALERT",
    reason: [...notified, ...held].map((d) => d.reason).join(" ") || (r.decisions[0]?.reason ?? "Nothing changed."),
    snsInvoked,
    pass,
    expected,
  };
}

/** RECORDING DOUBLE of SNS: one confirmed subscription filtered to the scenario's owner. */
class RecordingNotifier implements Notifier, AlertSubscriptions {
  readonly mode = "sns" as const;
  sends = 0;
  async sendToUser() {
    this.sends += 1;
    return { messageId: `recording-double-${this.sends}` };
  }
  async subscribe() {
    return { subscriptionArn: "arn:double", state: "CONFIRMED" as const };
  }
  async status() {
    return { state: "CONFIRMED" as const, filterUserId: SCENARIO_OWNER };
  }
  async unsubscribe() {}
}
const SCENARIO_OWNER = "scenario-owner";

async function duplicateDelivery(): Promise<{ sends: number; outcomes: string[] }> {
  const journeys = new MemoryJourneyRepository(4);
  const alerts = new MemoryAlertRepository();
  const notifier = new RecordingNotifier();
  const users = new MemoryUserRepository();
  await users.ensure({ userId: SCENARIO_OWNER, email: "owner@example.com", emailVerified: true, name: "Scenario", phoneVerified: false }, T0);
  await users.saveEmailAlerts(SCENARIO_OWNER, { status: "CONFIRMED", subscriptionArn: "arn:double" }, T0);
  const cache = new MemoryProviderCache();
  const deps: Deps = {
    clock: () => T0,
    log: createLogger({ service: "scenario" }, () => {}, "error"),
    ownerId: "public",
    shards: 4,
    journeys,
    observations: new MemoryObservationRepository(),
    alerts,
    evaluations: new MemoryEvaluationStore(journeys, alerts),
    layouts: new BundledLayoutRepository(),
    events: new RecordingPublisher(),
    provider: new MockTrainProvider(() => T0),
    notifier,
    subscriptions: notifier,
    users,
    model: { model: "none", generateJson: async () => "{}" } satisfies LanguageModel,
    cache,
    schedules: null,
    lookupLimits: DEFAULT_LOOKUP_LIMITS,
    runs: new MemoryTrainRunRepository(),
    quota: new QuotaManager(new MemoryQuotaStore(), cache, DEFAULT_QUOTA_CONFIG),
    policy: DEFAULT_POLLING_POLICY,
    routes: null,
    recovery: new MemoryRecoveryStore(),
  };
  const j = journey();
  await journeys.create({ journey: j, ownerId: SCENARIO_OWNER, itemVersion: 0 });
  const r = evaluateConnection({ journey: j, observations: [], layout: LAYOUT, now: T0, trigger: "observation" });
  const alert = r.alerts.find((a) => a.deliveryStatus === "PENDING")!;
  await alerts.putIfAbsent(alert);
  const event = createEvent("NotificationRequested", "fog-mode.risk", {
    journeyId: j.id, alertId: alert.alertId, deduplicationKey: alert.deduplicationKey, channels: alert.notificationChannels, urgent: alert.urgent,
  }, { eventId: "evt_duplicate_01", occurredAt: T0 });
  const send = makeSendNotificationHandler(deps);
  const eb = { version: "0", id: "evt_duplicate_01", "detail-type": event.eventType, source: event.source, account: "0", time: T0, region: "ap-south-1", resources: [], detail: JSON.parse(JSON.stringify(event)) };
  const outcomes: string[] = [];
  for (let i = 0; i < 3; i++) outcomes.push(String(await send(eb)));
  return { sends: notifier.sends, outcomes };
}

export async function runScenarios(): Promise<ScenarioRow[]> {
  const rows: ScenarioRow[] = [];
  const dClear = 0;
  const dWatch = delayFor("WATCH", 9);
  const dAtRisk = delayFor("AT_RISK");
  const dCritical = delayFor("CRITICAL");

  // 1. Normal journey
  {
    const run = new Run();
    run.step(T0, [obs(dClear, T0)]);
    const now = addMinutes(T0, 5);
    const r = run.step(now, [obs(dClear, now)]);
    rows.push(row(1, "Normal journey", `Train on time, fresh update at +5 min (after monitoring started)`, "CLEAR", r,
      "No notification", r.decisions.every((d) => !d.notify)));
  }
  // 2-4. Escalations
  {
    const run = new Run();
    run.step(T0, [obs(dClear, T0)]);
    let now = addMinutes(T0, 5);
    const r2 = run.step(now, [obs(dWatch, now)]);
    rows.push(row(2, "Risk increases", `Delay ${dClear} → ${dWatch} min, fresh`, "CLEAR", r2, "Early warning (RISK_ESCALATED to WATCH)",
      r2.assessment.state === "WATCH" && r2.decisions.some((d) => d.notify && d.alertType === "RISK_ESCALATED")));
    now = addMinutes(T0, 10);
    const r3 = run.step(now, [obs(dAtRisk, now)]);
    rows.push(row(3, "Serious connection risk", `Delay ${dWatch} → ${dAtRisk} min, fresh`, "WATCH", r3, "Actionable alert (RISK_ESCALATED to AT_RISK)",
      r3.assessment.state === "AT_RISK" && r3.decisions.some((d) => d.notify && d.alertType === "RISK_ESCALATED")));
    now = addMinutes(T0, 15);
    const r4 = run.step(now, [obs(dCritical + 5, now)]);
    rows.push(row(4, "Critical connection", `Delay ${dAtRisk} → ${dCritical + 5} min, fresh`, "AT_RISK", r4,
      "Urgent alert with alternative action", r4.assessment.state === "CRITICAL" &&
      r4.decisions.some((d) => d.notify && d.urgent && d.alertType === "CONNECTION_INFEASIBLE" && /later services/.test(d.message))));
  }
  // 5. Minor fluctuation
  {
    const run = new Run();
    run.step(T0, [obs(dWatch, T0)]);
    const now = addMinutes(T0, 5);
    const r = run.step(now, [obs(dWatch + 2, now)]);
    rows.push(row(5, "Minor delay fluctuation", `Delay ${dWatch} → ${dWatch + 2} min, state unchanged`, "WATCH", r,
      "No repeated notification", r.assessment.state === "WATCH" && r.decisions.every((d) => !d.notify)));
  }
  // 6. Duplicate EventBridge delivery
  {
    const { sends, outcomes } = await duplicateDelivery();
    rows.push({
      id: 6, name: "Repeated duplicate events", input: "The same NotificationRequested event delivered 3 times to the SendNotification handler",
      previousState: "-", newState: "-", bufferMinutes: Number.NaN, freshness: "-", transfer: "-",
      decision: `Handler results: ${outcomes.join(", ")}`, reason: "The PENDING→SENDING claim is a conditional write; only one delivery can win it.",
      snsInvoked: `Recording double called ${sends} time(s); real SNS not called`, expected: "One logical notification", pass: sends === 1,
    });
  }
  // 7. Oscillation
  {
    const run = new Run();
    run.step(T0, [obs(dWatch, T0)]);
    let sent = 0;
    let last: ConnectionEvaluation | undefined;
    const seqD = [dAtRisk, dWatch, dAtRisk, dWatch, dAtRisk, dWatch];
    seqD.forEach((d, i) => {
      const now = addMinutes(T0, 2 * (i + 1));
      last = run.step(now, [obs(d, now)]);
      sent += last.decisions.filter((x) => x.notify).length;
    });
    rows.push(row(7, "Risk oscillation", `Delay alternates ${dAtRisk}/${dWatch} min every 2 min, 6 updates`, "WATCH", last!,
      "No spam: one escalation, recovery held", sent === 1));
    rows[rows.length - 1]!.decision += ` (notifications across all 6 updates: ${sent})`;
  }
  // 8. Stale data
  {
    const run = new Run();
    run.step(T0, [obs(0, T0)]);
    // Live polling is every 15 min, so data counts as stale from 33 min (2 x 15 + 3).
    const aging = run.step(addMinutes(T0, 25), [], "monitoring-tick");
    const now = addMinutes(T0, 40);
    const r = run.step(now, [], "monitoring-tick");
    rows.push(row(8, "Stale railway data", `Last update at T0 (on time); at 25 min with no update: ${aging.assessment.freshness}, no alert; at 40 min with no update: STALE`, "CLEAR", r,
      "Uncertainty warning, no confident missed-connection claim",
      r.assessment.freshness === "STALE" && r.assessment.confidence === "LOW" &&
      r.decisions.filter((d) => d.notify).length === 1 &&
      r.decisions.some((d) => d.notify && (d.alertType === "DATA_STALE" || /haven't had a confirmed update/.test(d.message))) &&
      !r.decisions.some((d) => d.alertType === "CONNECTION_INFEASIBLE")));
  }
  // 9. Platform change
  {
    const run = new Run();
    run.step(T0, [obs(dWatch, T0)]);
    const before = run.last!.assessment.transfer.minutes;
    const now = addMinutes(T0, 5);
    const r = run.step(now, [obs(dWatch, now), { ...obs(0, now), kind: "DEPARTURE_PLATFORM", trainNumber: "15159", platform: "8" }]);
    rows.push(row(9, "Platform changes", `Departure platform 2 → 8, delay unchanged at ${dWatch} min (transfer was ${before} min)`, "WATCH", r,
      "Immediate recalculation and alert", r.assessment.transfer.minutes > before && r.decisions.some((d) => d.notify && d.alertType === "PLATFORM_CHANGED")));
  }
  // 10. Recovery
  {
    const run = new Run();
    run.step(T0, [obs(dAtRisk, T0)]);
    let now = addMinutes(T0, 2);
    const first = run.step(now, [obs(dClear, now)]);
    now = addMinutes(T0, 6);
    const r = run.step(now, [obs(dClear, now)]);
    rows.push(row(10, "Connection recovery", `Delay ${dAtRisk} → ${dClear} min; confirmed again 4 min later`, "AT_RISK", r,
      "Recovery notice once the improvement holds 3 min",
      first.decisions.every((d) => !d.notify) && r.decisions.some((d) => d.notify && d.alertType === "CONNECTION_RECOVERED")));
    rows[rows.length - 1]!.decision = `First update: ${first.decisions.filter((d) => !d.notify).map((d) => `HOLD ${d.alertType}`).join(", ") || "none"}; second: ${rows[rows.length - 1]!.decision}`;
  }
  return rows;
}

export function scenarioTable(rows: ScenarioRow[]): string {
  const esc = (s: string | number) => String(s).replace(/\|/g, "\\|");
  const head = "| # | Scenario | Input | Previous → new state | Buffer | Freshness | Transfer | Decision | Reason | SNS invoked | Expected | Result |";
  const sep = "|---|---|---|---|---|---|---|---|---|---|---|---|";
  const body = rows.map((r) =>
    `| ${r.id} | ${esc(r.name)} | ${esc(r.input)} | ${r.previousState} → ${r.newState} | ${Number.isNaN(r.bufferMinutes) ? "-" : `${r.bufferMinutes} min`} | ${esc(r.freshness)} | ${esc(r.transfer)} | ${esc(r.decision)} | ${esc(r.reason)} | ${esc(r.snsInvoked)} | ${esc(r.expected)} | ${r.pass ? "PASS" : "FAIL"} |`);
  return [head, sep, ...body].join("\n");
}
