import {
  addMinutes,
  buildRoute,
  locateTrain,
  type RouteStop,
  DEMO_BOARDING_STATIONS,
  DEMO_STATIONS,
  findStation,
  latestObservation,
  type AlertRecord,
  type Journey,
} from "@fog-mode/shared";
import { fromLocalInputValue } from "@/lib/format";
import { journeyInputSchema, type JourneyInput } from "@/lib/journey-schema";
import type {
  ActivityEntry,
  ActivityKind,
  AlertQuery,
  ChatMessage,
  JourneyDetail,
  JourneySummary,
  SimulationAction,
  SimulationResult,
  SimulationSource,
  TrainLookup,
} from "@/types/api";
import { ApiError, type FogModeApi } from "../api";
import { answer } from "./assistant";
import {
  assess,
  evaluate,
  ingestObservation,
  latestArrival,
  newId,
  observationsFor,
  STATE_VERSION,
  summariseDecisions,
  type DemoState,
} from "./pipeline";
import { createSeedState } from "./seed";

const STORAGE_KEY = "fog-mode:demo-state";
/** Reseed when the demo is older than this, so scenarios stay current. */
const MAX_AGE_HOURS = 6;

let memoryFallback: DemoState | null = null;

function readState(): DemoState {
  let state: DemoState | null = memoryFallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) state = JSON.parse(raw) as DemoState;
  } catch {
    // Storage blocked (private mode, embedded preview): keep it in memory.
  }
  const stale =
    !state ||
    state.version !== STATE_VERSION ||
    Date.now() - Date.parse(state.seededAt) > MAX_AGE_HOURS * 3_600_000;
  if (stale) {
    state = createSeedState();
    writeState(state);
  }
  return state!;
}

function writeState(state: DemoState) {
  memoryFallback = state;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // In-memory only.
  }
}

const RISK_WORD = { CLEAR: "clear", WATCH: "watch", AT_RISK: "at risk", CRITICAL: "critical" } as const;

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Simulated network latency, so loading states are real and visible. */
const latency = () => delay(120 + Math.random() * 180);
const nowIso = () => new Date().toISOString();

function summary(state: DemoState, journey: Journey, now: string): JourneySummary {
  const alerts = state.alerts
    .filter((a) => a.journeyId === journey.id && a.alertStatus === "SENT")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    journey,
    assessment: assess(state, journey, now),
    latestAlert: alerts[0],
    latestObservation: latestObservation(observationsFor(state, journey.id), "ARRIVAL_STATUS"),
    latestLocation: latestObservation(observationsFor(state, journey.id), "LOCATION"),
  };
}

function findJourney(state: DemoState, id: string): Journey {
  const journey = state.journeys.find((j) => j.id === id);
  if (!journey) throw new ApiError("We couldn't find that journey. It may have been deleted.", 404);
  return journey;
}

/** Every station the demo knows by name: boarding stations and junctions. */
const KNOWN_STATIONS = [...DEMO_BOARDING_STATIONS, ...DEMO_STATIONS.map((s) => ({ code: s.code, name: s.name }))];

function destinationRef(name: string) {
  const known = KNOWN_STATIONS.find((s) => s.name.toLowerCase() === name.trim().toLowerCase() || s.code.toLowerCase() === name.trim().toLowerCase());
  return known ?? { code: name.replace(/[^A-Za-z]/g, "").slice(0, 4).toUpperCase(), name };
}

function buildFromInput(input: JourneyInput, base?: Journey): Journey {
  const now = nowIso();
  const station = findStation(input.transferStationCode);
  const boarding = input.boardingStationCode.toUpperCase();
  return {
    id: base?.id ?? newId("jrn"),
    label: input.label || undefined,
    firstTrain: {
      number: input.firstTrainNumber,
      name: input.firstTrainName || `Train ${input.firstTrainNumber}`,
      boardingStation: {
        code: boarding,
        name:
          KNOWN_STATIONS.find((s) => s.code === boarding)?.name ??
          (base?.firstTrain.boardingStation.code === boarding ? base.firstTrain.boardingStation.name : boarding),
      },
      scheduledArrival: fromLocalInputValue(input.firstTrainArrival),
    },
    transferStation: { code: input.transferStationCode, name: station?.name ?? input.transferStationCode },
    secondTrain: {
      number: input.secondTrainNumber,
      name: input.secondTrainName || `Train ${input.secondTrainNumber}`,
      destination: destinationRef(input.destinationName),
      scheduledDeparture: fromLocalInputValue(input.secondTrainDeparture),
    },
    expectedArrivalPlatform: input.expectedArrivalPlatform,
    expectedDeparturePlatform: input.expectedDeparturePlatform,
    preferences: {
      stepFree: input.stepFree,
      walkingPace: input.walkingPace,
      safetyBufferMinutes: input.safetyBufferMinutes,
      notifications: {
        emailEnabled: input.emailEnabled,
        email: input.emailEnabled ? input.email : undefined,
        smsEnabled: input.smsEnabled,
        phone: input.smsEnabled ? input.phone : undefined,
        smsConsent: input.smsEnabled && input.smsConsent,
      },
    },
    status: base?.status === "CANCELLED" || base?.status === "COMPLETED" ? base.status : "MONITORING",
    createdAt: base?.createdAt ?? now,
    updatedAt: now,
    isDemo: true,
    transferDelayMinutes: base?.transferDelayMinutes,
  };
}

function validate(input: JourneyInput): JourneyInput {
  const parsed = journeyInputSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[issue.path.join(".")] = issue.message;
    throw new ApiError("Some details need fixing.", 422, fieldErrors);
  }
  return parsed.data;
}

export class MockApi implements FogModeApi {
  readonly mode = "demo" as const;
  readonly supportsSimulation = true;

  async listJourneys(): Promise<JourneySummary[]> {
    await latency();
    const state = readState();
    const now = nowIso();
    return state.journeys.map((j) => summary(state, j, now));
  }

  async getJourney(id: string): Promise<JourneyDetail> {
    await latency();
    const state = readState();
    const journey = findJourney(state, id);
    const now = nowIso();
    return {
      ...summary(state, journey, now),
      observations: observationsFor(state, id).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)),
      alerts: state.alerts
        .filter((a) => a.journeyId === id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      layout: findStation(journey.transferStation.code),
      activity: state.activity.filter((e) => e.journeyId === id).sort((a, b) => b.at.localeCompare(a.at)),
    };
  }

  async createJourney(input: JourneyInput): Promise<Journey> {
    await latency();
    const data = validate(input);
    const state = readState();
    const journey = buildFromInput(data);
    state.journeys.unshift(journey);
    evaluate(state, journey, nowIso(), "journey-change");
    writeState(state);
    return journey;
  }

  async updateJourney(id: string, input: JourneyInput): Promise<Journey> {
    await latency();
    const data = validate(input);
    const state = readState();
    const existing = findJourney(state, id);
    const updated = buildFromInput(data, existing);
    state.journeys = state.journeys.map((j) => (j.id === id ? updated : j));
    if (updated.status === "MONITORING") evaluate(state, updated, nowIso(), "journey-change");
    writeState(state);
    return updated;
  }

  async cancelJourney(id: string): Promise<Journey> {
    await latency();
    const state = readState();
    const journey = findJourney(state, id);
    journey.status = "CANCELLED";
    journey.updatedAt = nowIso();
    writeState(state);
    return journey;
  }

  async deleteJourney(id: string): Promise<void> {
    await latency();
    const state = readState();
    findJourney(state, id);
    state.journeys = state.journeys.filter((j) => j.id !== id);
    state.observations = state.observations.filter((o) => o.journeyId !== id);
    state.alerts = state.alerts.filter((a) => a.journeyId !== id);
    state.activity = state.activity.filter((e) => e.journeyId !== id);
    delete state.memory[id];
    writeState(state);
  }

  async listAlerts(query: AlertQuery = {}): Promise<AlertRecord[]> {
    await latency();
    const state = readState();
    return state.alerts
      .filter((a) => (query.journeyId ? a.journeyId === query.journeyId : true))
      .filter((a) => query.includeSuppressed || a.alertStatus === "SENT")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async markAlertsRead(ids?: string[]): Promise<void> {
    await delay(60);
    const state = readState();
    const now = nowIso();
    const wanted = ids ? new Set(ids) : null;
    for (const a of state.alerts) {
      if (!a.readAt && (!wanted || wanted.has(a.alertId))) a.readAt = now;
    }
    writeState(state);
  }

  /** The demo has no timetable data: it never invents a train. */
  async lookupTrain(): Promise<TrainLookup> {
    throw new ApiError("Train lookup uses RailRadar's timetables and is only available in the live app.", 503);
  }

  async chat(journeyId: string, message: string): Promise<ChatMessage> {
    await delay(500 + Math.random() * 500);
    const detail = await this.getJourney(journeyId);
    const reply = answer(message, detail);
    return {
      id: newId("msg"),
      role: "assistant",
      content: reply.content,
      createdAt: nowIso(),
      grounding: reply.grounding,
      cards: reply.cards,
      source: "mock",
    };
  }

  async simulate(journeyId: string, action: SimulationAction, source: SimulationSource = "DEMO_SIMULATOR"): Promise<SimulationResult> {
    await latency();
    const state = readState();
    const journey = findJourney(state, journeyId);
    if (journey.status !== "MONITORING") {
      throw new ApiError("This journey isn't being monitored, so there's nothing to simulate.", 409);
    }
    const now = nowIso();
    // Held ("no change") decisions are logged for hands-on simulation only;
    // the background demo feed would bury the alert history in them.
    const logHeld = source === "DEMO_SIMULATOR";
    const before = assess(state, journey, now);
    const latest = latestArrival(state, journeyId);
    const seq = observationsFor(state, journeyId).reduce((m, o) => Math.max(m, o.sequence ?? 0), 0) + 1;
    const base = {
      journeyId,
      stationCode: journey.transferStation.code,
      receivedAt: now,
      dataSource: "DEMO_SIMULATOR" as const,
      sequence: seq,
    };
    const arrivalUpdate = (delayMinutes: number, platform = latest?.platform) =>
      ingestObservation(
        state,
        journey,
        {
          ...base,
          observationId: newId("obs"),
          kind: "ARRIVAL_STATUS",
          trainNumber: journey.firstTrain.number,
          delayMinutes,
          platform,
          observedAt: now,
        },
        now,
        { logHeld },
      );

    let result: SimulationResult;
    let kind: ActivityKind;
    let label: string;
    switch (action.type) {
      case "DELAY_CHANGE":
      case "CONFIRM_UPDATE": {
        const current = latest?.delayMinutes ?? 0;
        const next = action.type === "DELAY_CHANGE" ? Math.max(-10, current + action.deltaMinutes) : current;
        kind = action.type === "DELAY_CHANGE" ? "DELAY" : "CONFIRMED";
        label =
          action.type === "DELAY_CHANGE"
            ? `Train ${journey.firstTrain.number} delay ${action.deltaMinutes > 0 ? "rose" : "fell"} from ${current} to ${next} min`
            : `Train ${journey.firstTrain.number} confirmed at ${current} min late`;
        result = summariseDecisions(arrivalUpdate(next).decisions);
        break;
      }
      case "SET_RISK": {
        // Work back from the target buffer to the delay that produces it.
        const target = { CLEAR: 20, WATCH: 10, AT_RISK: 3, CRITICAL: -7 }[action.target];
        const gap = Math.floor((Date.parse(journey.secondTrain.scheduledDeparture) - Date.parse(journey.firstTrain.scheduledArrival)) / 60_000);
        const next = Math.max(-10, gap - before.transfer.minutes - journey.preferences.safetyBufferMinutes - target);
        kind = "SCENARIO";
        label = `Scenario: delay set to ${next} min to test ${RISK_WORD[action.target]}`;
        result = summariseDecisions(arrivalUpdate(next).decisions);
        break;
      }
      case "PLATFORM_CHANGE": {
        const arrival = action.which === "arrival";
        kind = "PLATFORM";
        label = arrival
          ? `Train ${journey.firstTrain.number} now arrives on platform ${action.platform}`
          : `Train ${journey.secondTrain.number} now leaves from platform ${action.platform}`;
        const r = arrival
          ? arrivalUpdate(latest?.delayMinutes ?? 0, action.platform)
          : ingestObservation(
              state,
              journey,
              {
                ...base,
                observationId: newId("obs"),
                kind: "DEPARTURE_PLATFORM",
                trainNumber: journey.secondTrain.number,
                delayMinutes: 0,
                platform: action.platform,
                observedAt: now,
              },
              now,
              { logHeld },
            );
        result = summariseDecisions(r.decisions);
        break;
      }
      case "TRAIN_LOCATION": {
        const loc = latestObservation(observationsFor(state, journeyId), "LOCATION");
        const route = buildRoute(journey, before.arrival.delayMinutes);
        const where = locateTrain(route, before.arrival.expected, Date.parse(now), loc);
        let target: RouteStop | undefined;
        if (action.status === "DEPARTED") {
          if (where.phase !== "at-station" || !where.lastStop) {
            throw new ApiError("The train isn't standing at a station right now. Simulate an arrival first.", 409);
          }
          target = where.lastStop;
        } else {
          target = where.phase === "at-station" ? where.nextStop : where.nextStop;
          if (!target || where.phase === "arrived" || where.phase === "not-started") {
            throw new ApiError("The first train isn't between stations right now, so there's no stop to reach.", 409);
          }
          if (action.status === "ARRIVED" && target.role === "transfer") {
            throw new ApiError(
              `The next stop is ${target.name}, where you change. Its arrival comes from the railway's running status, so use the delay controls instead.`,
              409,
            );
          }
        }
        const words = { APPROACHING: "is approaching", ARRIVED: "has arrived at", DEPARTED: "has left" } as const;
        kind = "LOCATION";
        label = `Train ${journey.firstTrain.number} ${words[action.status]} ${target.name}`;
        // A position report: stored as a LOCATION observation, plus the
        // running status it comes with (same delay, freshly confirmed).
        ingestObservation(
          state,
          journey,
          {
            ...base,
            observationId: newId("obs"),
            kind: "LOCATION",
            trainNumber: journey.firstTrain.number,
            stationCode: target.code,
            stationName: target.name,
            locationStatus: action.status,
            delayMinutes: latest?.delayMinutes ?? 0,
            observedAt: now,
          },
          now,
          { logHeld: false },
        );
        const r = arrivalUpdate(latest?.delayMinutes ?? 0);
        result = r.decisions.some((d) => d.notify)
          ? summariseDecisions(r.decisions)
          : { summary: `${label}. Running status confirmed at ${latest?.delayMinutes ?? 0} min late; the connection risk is unchanged.`, notified: false };
        break;
      }
      case "TRANSFER_DELAY": {
        const current = journey.transferDelayMinutes ?? 0;
        const next = Math.max(0, Math.min(20, current + action.deltaMinutes));
        journey.transferDelayMinutes = next;
        journey.updatedAt = now;
        kind = "TRANSFER";
        label = next > current
          ? `Crowding at ${journey.transferStation.name}: platform change takes ${next} min longer`
          : `Crowding at ${journey.transferStation.name} eased: ${next} min extra`;
        const r = evaluate(state, journey, now, "journey-change", { logHeld });
        result = summariseDecisions(r.decisions);
        break;
      }
      case "SKIP_AHEAD": {
        // The railway feed goes silent: every update we hold, and every
        // cooldown, gets older. The timetable itself doesn't move.
        const shift = (iso: string) => addMinutes(iso, -action.minutes);
        for (const o of state.observations) {
          if (o.journeyId !== journeyId) continue;
          o.observedAt = shift(o.observedAt);
          o.receivedAt = shift(o.receivedAt);
        }
        for (const a of state.alerts) if (a.journeyId === journeyId) a.createdAt = shift(a.createdAt);
        for (const e of state.activity) if (e.journeyId === journeyId) e.at = shift(e.at);
        const mem = state.memory[journeyId];
        if (mem) {
          for (const k of Object.keys(mem.lastSentAtByType) as Array<keyof typeof mem.lastSentAtByType>) {
            const v = mem.lastSentAtByType[k];
            if (v) mem.lastSentAtByType[k] = shift(v);
          }
        }
        const r = evaluate(state, journey, now, "monitoring-tick");
        kind = "STALE";
        label = `Railway feed went quiet for ${action.minutes} min`;
        result = r.decisions.length
          ? summariseDecisions(r.decisions)
          : {
              summary: `No update for another ${action.minutes} min. Data is now ${r.assessment.freshness.toLowerCase()} (${r.assessment.dataAgeMinutes} min old).`,
              notified: false,
            };
        break;
      }
      case "LATE_OLD_UPDATE": {
        if (!latest) throw new ApiError("Send at least one update first.", 409);
        const old = Math.max(0, latest.delayMinutes - 15);
        const r = ingestObservation(state, journey, {
          ...base,
          sequence: undefined,
          observationId: newId("obs"),
          kind: "ARRIVAL_STATUS",
          trainNumber: journey.firstTrain.number,
          delayMinutes: old,
          observedAt: addMinutes(latest.observedAt, -12),
        }, now, { logHeld });
        kind = "OUT_OF_ORDER";
        label = `An older reading (${old} min late) arrived out of order`;
        result = r.accepted
          ? summariseDecisions(r.decisions)
          : { summary: `Old update ignored: ${r.reason?.toLowerCase()}.`, notified: false };
        break;
      }
      case "DUPLICATE_EVENT": {
        if (!latest) throw new ApiError("Send at least one update first.", 409);
        const r = ingestObservation(state, journey, { ...latest }, now);
        kind = "DUPLICATE";
        label = "The last railway event was delivered twice";
        result = { summary: `Duplicate event ignored: ${r.reason?.toLowerCase() ?? "already processed"}. No second alert.`, notified: false };
        break;
      }
    }

    const after = assess(state, journey, now);
    const entry: ActivityEntry = {
      id: newId("act"),
      journeyId,
      kind,
      label,
      outcome: result.summary,
      riskBefore: before.state,
      riskAfter: after.state,
      bufferBefore: before.bufferMinutes,
      bufferAfter: after.bufferMinutes,
      at: now,
      source,
    };
    state.activity.push(entry);
    if (state.activity.length > 400) state.activity.splice(0, state.activity.length - 400);
    writeState(state);
    return { ...result, activity: entry };
  }

  async monitoringTick(): Promise<void> {
    const state = readState();
    const now = nowIso();
    for (const journey of state.journeys) {
      if (journey.status !== "MONITORING") continue;
      const a = assess(state, journey, now);
      if (a.minutesToDeparture < -10) {
        journey.status = "COMPLETED";
        continue;
      }
      evaluate(state, journey, now, "monitoring-tick");
    }
    // Always persist: alert memory (risk version, last state) moves on ticks
    // even when no new alert record is written.
    writeState(state);
  }

  async resetDemo(): Promise<void> {
    await latency();
    writeState(createSeedState());
  }
}
