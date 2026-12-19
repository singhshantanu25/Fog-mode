import {
  dataFreshness,
  istDate,
  pollDecision,
  type Journey,
  type MonitoringStatus,
  type PollDecision,
  type PollingPolicy,
  type RiskAssessment,
  type TrainDataStatus,
  type TrainObservation,
  trainDisplayState,
} from "@fog-mode/shared";
import type { RunWatcher, TrainRunState, WatchRole } from "../repositories/monitoring";
import { effectiveDeparture } from "./journey";

/**
 * Pure planning for the central train-run monitor: which runs a journey
 * depends on, how often each should be polled for it, and whether a run is
 * due. The handlers do the I/O.
 */

export interface RunRef {
  trainNumber: string;
  serviceDate: string;
  startDate?: string;
}

export interface TrainPlan {
  role: "FIRST" | "SECOND";
  run: RunRef;
  watcher: RunWatcher;
  decision: PollDecision;
}

export const runId = (r: RunRef) => `${r.trainNumber}#${r.serviceDate}`;

export function runsOf(journey: Journey): { first: RunRef; second: RunRef } {
  return {
    first: { trainNumber: journey.firstTrain.number, serviceDate: istDate(journey.firstTrain.scheduledArrival), startDate: journey.firstTrain.startDate },
    second: { trainNumber: journey.secondTrain.number, serviceDate: istDate(journey.secondTrain.scheduledDeparture), startDate: journey.secondTrain.startDate },
  };
}

const ROLE: Record<"FIRST" | "SECOND", WatchRole> = { FIRST: "FIRST_TRAIN_ARRIVAL", SECOND: "SECOND_TRAIN_DEPARTURE" };

/**
 * How often each of the journey's two trains should be polled now. The
 * first train is keyed on its predicted arrival at the change station, the
 * connecting train on its predicted departure; each runs on its own clock.
 */
export function planJourney(input: {
  journey: Journey;
  assessment?: RiskAssessment;
  runs: { first?: TrainRunState; second?: TrainRunState };
  now: string;
  policy: PollingPolicy;
  quotaFactor?: number;
}): TrainPlan[] {
  const { journey: j, assessment: a, now, policy } = input;
  const nowMs = Date.parse(now);
  const refs = runsOf(j);
  const departure = effectiveDeparture(j, a?.departure?.planned);
  const minutesToSecondDeparture = (Date.parse(departure) - nowMs) / 60_000;
  const until = new Date(Date.parse(departure) + 120 * 60_000).toISOString();
  const providerAge = (r?: TrainRunState) => (r?.providerUpdatedAt ? (nowMs - Date.parse(r.providerUpdatedAt)) / 60_000 : null);
  const common = {
    minutesToSecondDeparture,
    riskState: a?.state ?? null,
    uncertain: a?.uncertain,
    bufferMinutes: a?.bufferMinutes ?? null,
    quotaFactor: input.quotaFactor,
    departed: a?.disruption?.kind === "SECOND_DEPARTED",
  };
  const firstEvent = a?.arrival?.expected ?? j.firstTrain.scheduledArrival;
  return [
    {
      role: "FIRST" as const,
      run: refs.first,
      watcher: { journeyId: j.id, role: ROLE.FIRST, stationCode: j.transferStation.code, scheduledAt: j.firstTrain.scheduledArrival, until },
      decision: pollDecision(
        {
          ...common,
          role: "FIRST",
          minutesToEvent: (Date.parse(firstEvent) - nowMs) / 60_000,
          arrived: a?.arrivalConfirmed === true,
          unchangedRepeats: input.runs.first?.unchangedRepeats,
          providerAgeMinutes: providerAge(input.runs.first),
        },
        policy,
      ),
    },
    {
      role: "SECOND" as const,
      run: refs.second,
      watcher: { journeyId: j.id, role: ROLE.SECOND, stationCode: j.transferStation.code, scheduledAt: j.secondTrain.scheduledDeparture, until },
      decision: pollDecision(
        {
          ...common,
          role: "SECOND",
          minutesToEvent: minutesToSecondDeparture,
          unchangedRepeats: input.runs.second?.unchangedRepeats,
          providerAgeMinutes: providerAge(input.runs.second),
        },
        policy,
      ),
    },
  ];
}

/** Grace for the dispatcher's own 2-minute tick, so a 2-minute interval isn't missed by seconds. */
const TICK_GRACE_MS = 45_000;

/** When the run is next due at this interval. Never fetched: now. */
export function nextPollAt(run: TrainRunState | undefined, everyMinutes: number, now: string): string {
  if (!run?.lastAttemptAt) return now;
  return new Date(Math.max(Date.parse(now), Date.parse(run.lastAttemptAt) + everyMinutes * 60_000)).toISOString();
}

export function runDue(run: TrainRunState | undefined, everyMinutes: number, now: string): boolean {
  if (!run?.lastAttemptAt) return true;
  return Date.parse(now) >= Date.parse(run.lastAttemptAt) + everyMinutes * 60_000 - TICK_GRACE_MS;
}

/**
 * Earliest next check for a journey across its trains that still need
 * polling. Undefined when neither does (the journey is then completed by
 * time, not by polling).
 */
export function journeyNextCheck(plans: TrainPlan[], runs: Map<string, TrainRunState | undefined>, now: string, floorMinutes = 1): string | undefined {
  const times = plans
    .filter((p) => p.decision.poll)
    .map((p) => Date.parse(nextPollAt(runs.get(runId(p.run)), p.decision.everyMinutes, now)));
  if (!times.length) return undefined;
  return new Date(Math.max(Math.min(...times), Date.parse(now) + floorMinutes * 60_000)).toISOString();
}

/**
 * When the refresh button may first go to RailRadar for this journey: an
 * hour before the first train leaves the boarding station (or, without that
 * time, 12 hours before it reaches the change station). Before then the
 * trains' runs usually haven't started, and a call would only use quota.
 */
export function refreshOpensAt(journey: Journey): string {
  const dep = journey.firstTrain.scheduledDeparture;
  const at = dep ? Date.parse(dep) - 60 * 60_000 : Date.parse(journey.firstTrain.scheduledArrival) - 12 * 60 * 60_000;
  return new Date(at).toISOString();
}

/**
 * Newest stored RailRadar observation of this train, for runs whose shared
 * state predates the run registry (or lost it): the data exists, so the page
 * must not say "no railway update yet".
 */
export function storedProviderTime(trainNumber: string, observations: TrainObservation[] | undefined): string | undefined {
  let best: string | undefined;
  for (const o of observations ?? []) {
    if (o.trainNumber !== trainNumber || o.ignoredReason || o.dataSource !== "LIVE_PROVIDER") continue;
    if (!best || Date.parse(o.observedAt) > Date.parse(best)) best = o.observedAt;
  }
  return best;
}

/** What the journey page and the assistant are told about one train's data. */
export function trainDataStatus(
  plan: TrainPlan,
  run: TrainRunState | undefined,
  now: string,
  nextCheckAt?: string,
  extra: { storedProviderUpdatedAt?: string; refreshOpensAt?: string } = {},
): TrainDataStatus {
  const fromRun = run?.providerUpdatedAt;
  const providerUpdatedAt = fromRun ?? extra.storedProviderUpdatedAt;
  const f = dataFreshness(providerUpdatedAt, now);
  let status: MonitoringStatus = run?.monitoringStatus ?? "WAITING";
  let note = run?.note;
  if (!plan.decision.poll) {
    status = plan.decision.tier === "done" ? "ENDED" : "WAITING";
    note = plan.decision.reasons[0];
  } else if (!run) {
    status = "WAITING";
    note = providerUpdatedAt ? undefined : "Not checked yet.";
  }
  const cooldownFrom = run?.lastSuccessAt ? new Date(Date.parse(run.lastSuccessAt) + 30 * 60_000).toISOString() : undefined;
  const nextRefresh = [run?.nextRefreshAllowedAt, cooldownFrom, extra.refreshOpensAt]
    .filter((x): x is string => Boolean(x))
    .reduce<string | undefined>((a, b) => (!a || Date.parse(b) > Date.parse(a) ? b : a), undefined);
  const out: TrainDataStatus = {
    role: plan.role,
    trainNumber: plan.run.trainNumber,
    providerUpdatedAt,
    lastFetchedAt: run?.lastAttemptAt,
    lastSuccessAt: run?.lastSuccessAt,
    lastSuccessfulFetchAt: run?.lastSuccessfulFetchAt ?? run?.lastSuccessAt,
    lastRefreshAttemptAt: run?.lastRefreshAttemptAt,
    nextRefreshAllowedAt: nextRefresh && Date.parse(nextRefresh) > Date.parse(now) ? nextRefresh : undefined,
    refreshOpensAt: extra.refreshOpensAt && Date.parse(extra.refreshOpensAt) > Date.parse(now) ? extra.refreshOpensAt : undefined,
    ageMinutes: f.ageMinutes,
    freshness: f.category,
    monitoringStatus: status,
    nextCheckAt: plan.decision.poll ? (nextCheckAt ?? run?.nextPollAt) : undefined,
    note,
    delayMinutes: run?.latest?.delayMinutes,
    currentLocation: run?.latest?.currentLocation,
    runStatus: run?.latest?.runStatus,
    isLive: run?.latest?.isLive,
    observationVersion: providerUpdatedAt,
    source: fromRun ? "RAILRADAR" : providerUpdatedAt ? "STORED" : undefined,
  };
  return { ...out, display: trainDisplayState(out) };
}
