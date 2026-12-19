import { DEFAULT_ENGINE_CONFIG, type EngineConfig } from "./config";
import { classifyFreshness, dataAgeMinutes, freshnessLimits, latestObservation } from "./freshness";
import { addMinutes, exactMinutesBetween, toMs, MINUTE_MS } from "./time";
import { estimateTransfer } from "./transfer";
import type {
  ArrivalEstimate,
  Confidence,
  DepartureEstimate,
  Disruption,
  FreshnessState,
  Journey,
  RiskAssessment,
  RiskState,
  StationLayout,
  TrainObservation,
} from "./types";

export const RISK_ORDER: Record<RiskState, number> = {
  CLEAR: 0,
  WATCH: 1,
  AT_RISK: 2,
  CRITICAL: 3,
};

function rawState(buffer: number, config: EngineConfig): RiskState {
  if (buffer >= config.risk.clearMinBuffer) return "CLEAR";
  if (buffer >= config.risk.watchMinBuffer) return "WATCH";
  if (buffer >= config.risk.atRiskMinBuffer) return "AT_RISK";
  return "CRITICAL";
}

/** Lower bound of the buffer band for a state; CRITICAL has none. */
function lowerBound(state: RiskState, config: EngineConfig): number {
  switch (state) {
    case "CLEAR":
      return config.risk.clearMinBuffer;
    case "WATCH":
      return config.risk.watchMinBuffer;
    case "AT_RISK":
      return config.risk.atRiskMinBuffer;
    case "CRITICAL":
      return Number.NEGATIVE_INFINITY;
  }
}

/**
 * Classify with hysteresis. Escalation is immediate. De-escalation only
 * happens once the buffer clears the target state's threshold by
 * `hysteresisMinutes`, so a buffer hovering at a boundary doesn't flap.
 */
export function classifyRisk(
  bufferMinutes: number,
  previous: RiskState | null,
  config: EngineConfig = DEFAULT_ENGINE_CONFIG,
): RiskState {
  const next = rawState(bufferMinutes, config);
  if (!previous || RISK_ORDER[next] >= RISK_ORDER[previous]) return next;

  // Proposed improvement: walk down from the previous state one step at a
  // time and only accept steps the buffer clears with margin.
  const order: RiskState[] = ["CRITICAL", "AT_RISK", "WATCH", "CLEAR"];
  let accepted = previous;
  for (let i = order.indexOf(previous) + 1; i < order.length; i++) {
    const candidate = order[i]!;
    if (RISK_ORDER[candidate] < RISK_ORDER[next]) break;
    if (bufferMinutes >= lowerBound(candidate, config) + config.risk.hysteresisMinutes) {
      accepted = candidate;
    } else {
      break;
    }
  }
  return accepted;
}

export function checkIntervalMinutes(
  minutesToDeparture: number,
  config: EngineConfig = DEFAULT_ENGINE_CONFIG,
): number {
  for (const [above, every] of config.monitoring.schedule) {
    if (minutesToDeparture > above) return every;
  }
  return 1;
}

/**
 * Has a source confirmed that train 1 reached the change station? Either an
 * arrival observation carrying arrivedAt, or a position report saying the
 * train is at, or has left, the change station.
 */
export function confirmedArrivalAt(
  observations: TrainObservation[],
  stationCode: string,
): string | undefined {
  let best: string | undefined;
  for (const o of observations) {
    if (o.ignoredReason) continue;
    let at: string | undefined;
    if (o.kind === "ARRIVAL_STATUS" && o.arrivedAt && o.stationCode === stationCode) at = o.arrivedAt;
    if (o.kind === "LOCATION" && o.stationCode === stationCode && (o.locationStatus === "ARRIVED" || o.locationStatus === "DEPARTED")) {
      at = o.observedAt;
    }
    if (at && Number.isFinite(Date.parse(at)) && (!best || Date.parse(at) < Date.parse(best))) best = at;
  }
  return best;
}

/**
 * A train that hasn't been confirmed at the station can't have arrived in
 * the past. Without this, stale data would let the latest-likely arrival
 * slide behind "now", and missing updates would read as an arrival.
 */
function notBeforeNow(estimate: ArrivalEstimate, now: string | undefined): ArrivalEstimate {
  if (!now) return estimate;
  const n = toMs(now);
  if (toMs(estimate.latest) >= n) return estimate;
  return { ...estimate, latest: new Date(n).toISOString() };
}

export function estimateArrival(
  journey: Journey,
  observation: TrainObservation | undefined,
  ageMinutes: number | null,
  config: EngineConfig = DEFAULT_ENGINE_CONFIG,
  freshLimitMinutes: number = config.freshness.freshMaxMinutes,
  context: { now?: string; arrivedAt?: string } = {},
): ArrivalEstimate {
  const scheduled = journey.firstTrain.scheduledArrival;
  if (context.arrivedAt) {
    const delay = Math.round(exactMinutesBetween(scheduled, context.arrivedAt));
    return {
      scheduled,
      earliest: context.arrivedAt,
      expected: context.arrivedAt,
      latest: context.arrivedAt,
      delayMinutes: delay,
      basis: "observed",
    };
  }
  if (!observation) {
    const spread = config.arrival.scheduleOnlySpreadMinutes;
    return notBeforeNow({
      scheduled,
      earliest: addMinutes(scheduled, -spread / 2),
      expected: scheduled,
      latest: addMinutes(scheduled, spread),
      delayMinutes: 0,
      basis: "schedule-only",
    }, context.now);
  }
  const delay = observation.delayMinutes;
  const expected = addMinutes(scheduled, delay);
  const aged = Math.max(0, (ageMinutes ?? 0) - freshLimitMinutes);
  // Trains in fog lose time far more often than they make it up, so the
  // spread grows only on the late side as data ages.
  const lateSpread = Math.min(
    config.arrival.maxLateSpreadMinutes,
    config.arrival.baseSpreadMinutes + Math.round(aged * config.arrival.lateSpreadPerAgedMinute),
  );
  return notBeforeNow({
    scheduled,
    earliest: addMinutes(expected, -config.arrival.baseSpreadMinutes),
    expected,
    latest: addMinutes(expected, lateSpread),
    delayMinutes: delay,
    basis: "observed",
  }, context.now);
}

function deriveConfidence(
  freshness: FreshnessState,
  hasObservation: boolean,
  transferUncertain: boolean,
): Confidence {
  if (!hasObservation || freshness === "STALE") return "LOW";
  if (freshness === "FRESH") return transferUncertain ? "MEDIUM" : "HIGH";
  return transferUncertain ? "LOW" : "MEDIUM";
}

function formatAge(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min ago`;
}

export interface AssessInput {
  journey: Journey;
  observations: TrainObservation[];
  layout?: StationLayout;
  now: string;
  previousState: RiskState | null;
  config?: EngineConfig;
  /**
   * How often the live backend is actually polling the first train right
   * now (its adaptive polling policy). When given, freshness and the next
   * check are judged against it instead of the config's fixed schedule, so
   * a deliberately slower poll on a comfortable connection doesn't read as
   * "updates have gone quiet", and a faster one isn't held to a slow one's
   * looser limits.
   */
  pollIntervalMinutes?: number;
}

/**
 * The deterministic risk engine. Everything the UI and the AI assistant say
 * about a connection comes from this function's output.
 */
const DISRUPTION_HEADLINE: Record<Disruption, string> = {
  FIRST_CANCELLED: "Your first train is reported cancelled",
  FIRST_SKIPS_STATION: "Your first train won't stop at your change station",
  SECOND_CANCELLED: "Your connecting train is reported cancelled",
  SECOND_SKIPS_STATION: "Your connecting train won't stop at your change station",
  SECOND_DEPARTED: "Your connecting train has left",
};

const istClock = (iso: string) => addMinutes(iso, 330).slice(11, 16);

/**
 * The latest RUN_STATUS report for each train, turned into a disruption
 * when it breaks the connection. Evidence only: a connecting train that
 * left counts only when the first train is known not to have arrived and
 * was expected after it left.
 */
export function findDisruption(
  journey: Journey,
  observations: TrainObservation[],
  arrivedAt: string | undefined,
  expectedArrival: string,
): RiskAssessment["disruption"] {
  const runs = observations.filter((o) => o.kind === "RUN_STATUS" && o.stationCode === journey.transferStation.code);
  const t1 = journey.firstTrain.number;
  const t2 = journey.secondTrain.number;
  const station = journey.transferStation.name;
  const first = latestObservation(runs.filter((o) => o.trainNumber === t1), "RUN_STATUS");
  const second = latestObservation(runs.filter((o) => o.trainNumber === t2), "RUN_STATUS");
  if (first && !arrivedAt) {
    if (first.runStatus === "CANCELLED") {
      return { kind: "FIRST_CANCELLED", train: t1, reportedAt: first.observedAt, message: `RailRadar reports train ${t1} as cancelled, so it won't take you to ${station}.` };
    }
    if (first.runStatus === "STATION_SKIPPED") {
      return { kind: "FIRST_SKIPS_STATION", train: t1, reportedAt: first.observedAt, message: `RailRadar reports that train ${t1} won't call at ${station} on this run (diverted or cancelled for part of its route).` };
    }
  }
  if (second) {
    if (second.runStatus === "CANCELLED") {
      return { kind: "SECOND_CANCELLED", train: t2, reportedAt: second.observedAt, message: `RailRadar reports your connecting train ${t2} as cancelled.` };
    }
    if (second.runStatus === "STATION_SKIPPED") {
      return { kind: "SECOND_SKIPS_STATION", train: t2, reportedAt: second.observedAt, message: `RailRadar reports that train ${t2} won't call at ${station} on this run (diverted or cancelled for part of its route).` };
    }
    if (second.runStatus === "DEPARTED" && second.departedAt && !arrivedAt && toMs(expectedArrival) >= toMs(second.departedAt)) {
      return {
        kind: "SECOND_DEPARTED",
        train: t2,
        reportedAt: second.observedAt,
        message: `RailRadar reports train ${t2} left ${station} at ${istClock(second.departedAt)}, before train ${t1} was expected there.`,
      };
    }
  }
  return undefined;
}

export function assessRisk(input: AssessInput): RiskAssessment {
  const config = input.config ?? DEFAULT_ENGINE_CONFIG;
  const { journey, observations, now } = input;

  const arrivalObs = latestObservation(observations, "ARRIVAL_STATUS");
  const departureObs = latestObservation(observations, "DEPARTURE_PLATFORM");
  const age = dataAgeMinutes(arrivalObs, now);
  // Polling cadence follows the timetable, as the dispatcher does.
  const interval =
    input.pollIntervalMinutes !== undefined && Number.isFinite(input.pollIntervalMinutes) && input.pollIntervalMinutes > 0
      ? input.pollIntervalMinutes
      : checkIntervalMinutes(exactMinutesBetween(now, journey.secondTrain.scheduledDeparture), config);
  const departureEstimate = estimateDeparture(journey, departureObs, now, interval, config);
  const minutesToDeparture = exactMinutesBetween(now, departureEstimate.planned);
  const freshness = classifyFreshness(age, config, interval);
  const arrivedAt = confirmedArrivalAt(observations, journey.transferStation.code);
  const arrival = estimateArrival(journey, arrivalObs, age, config, freshnessLimits(interval, config).fresh, {
    now,
    arrivedAt,
  });

  // Platforms come from the latest update that actually reported one, so a
  // later delay-only update doesn't silently revert a platform change.
  const arrivalPlatformObs = latestObservation(
    observations.filter((o) => o.platform),
    "ARRIVAL_STATUS",
  );
  const currentArrivalPlatform = arrivalPlatformObs?.platform ?? journey.expectedArrivalPlatform;
  const departurePlatformObs = latestObservation(
    observations.filter((o) => o.platform),
    "DEPARTURE_PLATFORM",
  );
  const currentDeparturePlatform = departurePlatformObs?.platform ?? journey.expectedDeparturePlatform;

  const transfer = estimateTransfer(
    {
      layout: input.layout,
      arrivalPlatform: currentArrivalPlatform,
      departurePlatform: currentDeparturePlatform,
      stepFree: journey.preferences.stepFree,
      walkingPace: journey.preferences.walkingPace,
      stationDelayMinutes: journey.transferDelayMinutes,
    },
    config,
  );

  const safety = journey.preferences.safetyBufferMinutes;
  const departure = departureEstimate.planned;
  const planningArrival: RiskAssessment["planningArrival"] =
    arrivedAt || (freshness === "FRESH" && arrival.basis === "observed") ? "expected" : "latest";
  const planningTime = planningArrival === "expected" ? arrival.expected : arrival.latest;

  const bufferMinutes = Math.floor(
    exactMinutesBetween(planningTime, departure) - transfer.minutes - safety,
  );
  const bufferAtExpectedMinutes = Math.floor(
    exactMinutesBetween(arrival.expected, departure) - transfer.minutes - safety,
  );

  let state = classifyRisk(bufferMinutes, input.previousState, config);
  const disruption = findDisruption(journey, observations, arrivedAt, arrival.expected);
  if (disruption) state = "CRITICAL";
  // Once the train is confirmed at the station, its arrival is a fact, not an estimate.
  const uncertain = !disruption && !arrivedAt && (freshness === "STALE" || arrival.basis === "schedule-only");

  // Stale data must never create false certainty that the connection is
  // lost. CRITICAL needs evidence: if only the widened late edge is negative
  // while the expected arrival still works, hold at AT_RISK and say why.
  if (uncertain && state === "CRITICAL" && rawState(bufferAtExpectedMinutes, config) !== "CRITICAL") {
    state = "AT_RISK";
  }

  let nextCheckAt: string;
  if (arrivalObs) {
    const since = Math.max(0, toMs(now) - toMs(arrivalObs.receivedAt));
    const k = Math.max(1, Math.ceil(since / (interval * MINUTE_MS)));
    nextCheckAt = new Date(toMs(arrivalObs.receivedAt) + k * interval * MINUTE_MS).toISOString();
  } else {
    nextCheckAt = addMinutes(now, interval);
  }

  const confidence = deriveConfidence(freshness, Boolean(arrivalObs), transfer.uncertain);
  const station = journey.transferStation.name;
  const t1 = journey.firstTrain.number;

  const reasons: string[] = [];
  if (arrivedAt) {
    reasons.push(`Train ${t1} reached ${station} ${formatAge(Math.max(0, exactMinutesBetween(arrivedAt, now)))}.`);
  } else if (arrivalObs) {
    const lateness =
      arrival.delayMinutes > 0
        ? `running ${arrival.delayMinutes} min late`
        : arrival.delayMinutes < 0
          ? `running ${Math.abs(arrival.delayMinutes)} min early`
          : "running on time";
    reasons.push(`Train ${t1} is ${lateness}, last reported ${formatAge(age ?? 0)}.`);
  } else {
    reasons.push(`No status update for train ${t1} yet, so the estimate uses the timetable.`);
  }
  if (planningArrival === "latest") {
    reasons.push(
      "Updates are not current, so the buffer is worked out from the latest likely arrival, not the expected one.",
    );
  }
  if (transfer.basis === "platforms" && transfer.fromPlatform === transfer.toPlatform) {
    reasons.push(
      `Both trains use platform ${transfer.fromPlatform}, so there's no platform to cross; we allow ${transfer.minutes} min.`,
    );
  } else if (transfer.basis === "platforms") {
    reasons.push(
      `Changing from platform ${transfer.fromPlatform} to ${transfer.toPlatform} takes about ${transfer.minutes} min.`,
    );
  } else if (transfer.basis === "station-worst-case") {
    reasons.push(
      `Platforms aren't confirmed, so we allow the longest change at ${station}: about ${transfer.minutes} min.`,
    );
  } else if (transfer.layoutRejected) {
    reasons.push(`The platform map for ${station} failed checks, so we allow a conservative ${transfer.minutes} min to change.`);
  } else {
    reasons.push(`No surveyed layout for ${station}, so we allow a conservative ${transfer.minutes} min to change.`);
  }
  if (transfer.stationDelayMinutes > 0) {
    reasons.push(`That includes ${transfer.stationDelayMinutes} min reported extra at ${station} (crowding or a closed route).`);
  }
  const t2 = journey.secondTrain.number;
  if (departureEstimate.basis === "live-delay") {
    reasons.push(
      `Train ${t2} is reported ${departureEstimate.reportedDelayMinutes} min late. We count ${departureEstimate.creditedDelayMinutes} min of that, because it could make up time.`,
    );
  } else if (departureEstimate.reportedDelayMinutes > 0) {
    reasons.push(
      `Train ${t2} is reported ${departureEstimate.reportedDelayMinutes} min late, but we plan on its timetable time in case it makes up the delay.`,
    );
  } else if (departureObs && departureObs.delayMinutes > 0) {
    reasons.push(`Train ${t2} was reported late, but that update is old, so we plan on its timetable time.`);
  } else if (!departureObs) {
    reasons.push(`No live update for train ${t2} yet, so we plan on its timetable departure.`);
  }
  reasons.push(
    bufferMinutes >= 0
      ? `That leaves ${bufferMinutes} min spare after your ${safety} min safety margin.`
      : `That is ${Math.abs(bufferMinutes)} min short once your ${safety} min safety margin is kept.`,
  );

  const described = describe(state, uncertain, {
    station,
    interval,
    toPlatform: transfer.toPlatform,
    destination: journey.secondTrain.destination.name,
    departed: minutesToDeparture < 0,
    checks: checkSchedulePhrase(minutesToDeparture, interval, config),
  });
  let headline = described.headline;
  let recommendedAction =
    departureEstimate.basis === "live-delay" && minutesToDeparture >= 0
      ? `${described.recommendedAction} ${departureDependence(journey, departureEstimate)}`
      : described.recommendedAction;
  if (disruption) {
    reasons.unshift(disruption.message);
    headline = DISRUPTION_HEADLINE[disruption.kind];
    recommendedAction = `Look at later services to ${journey.secondTrain.destination.name} now, and check with the station or NTES before you act.`;
  }

  return {
    journeyId: journey.id,
    computedAt: now,
    state,
    confidence,
    freshness,
    dataAgeMinutes: age === null ? null : Math.round(age),
    arrival,
    transfer,
    safetyBufferMinutes: safety,
    bufferMinutes,
    bufferAtExpectedMinutes,
    planningArrival,
    minutesToDeparture: Math.round(minutesToDeparture),
    checkIntervalMinutes: interval,
    nextCheckAt,
    uncertain,
    arrivalConfirmed: Boolean(arrivedAt),
    latestObservationId: arrivalObs?.observationId,
    departure: departureEstimate,
    ...(disruption ? { disruption } : {}),
    currentArrivalPlatform,
    currentDeparturePlatform,
    headline,
    recommendedAction,
    reasons,
  };
}

/**
 * The connecting train's departure to plan against. A fresh report that it is
 * running late moves the planned departure later, but only by the delay
 * beyond a make-up allowance and never past a cap, so the engine doesn't
 * count on time the train might recover. A stale or missing report, or one
 * at or under the allowance, keeps the timetable time. The planned departure
 * is never earlier than the timetable: a train doesn't leave early.
 */
export function estimateDeparture(
  journey: Journey,
  departureObs: TrainObservation | undefined,
  now: string,
  interval: number,
  config: EngineConfig = DEFAULT_ENGINE_CONFIG,
): DepartureEstimate {
  const scheduled = journey.secondTrain.scheduledDeparture;
  const age = dataAgeMinutes(departureObs, now);
  const fresh = age !== null && age < freshnessLimits(interval, config).fresh;
  const reported = fresh && departureObs ? Math.max(0, Math.round(departureObs.delayMinutes)) : 0;
  const credited = Math.min(
    Math.max(0, reported - config.departure.makeUpAllowanceMinutes),
    Math.max(0, config.departure.maxCreditedDelayMinutes),
  );
  return {
    scheduled,
    planned: credited > 0 ? addMinutes(scheduled, credited) : scheduled,
    reportedDelayMinutes: reported,
    creditedDelayMinutes: credited,
    basis: credited > 0 ? "live-delay" : "timetable",
  };
}

/** The sentence every message carries when the result leans on train 2 running late. */
export function departureDependence(journey: Journey, d: DepartureEstimate | undefined): string {
  if (!d || d.basis !== "live-delay") return "";
  return `This counts on train ${journey.secondTrain.number} leaving about ${d.creditedDelayMinutes} min late, as last reported; we'll warn you if that changes.`;
}

/**
 * What we tell the passenger about when we'll look again. Outside the live
 * window nothing is polled yet, so promising "every 15 min" would be untrue.
 */
export function checkSchedulePhrase(minutesToDeparture: number, interval: number, config: EngineConfig = DEFAULT_ENGINE_CONFIG): string {
  const start = config.monitoring.liveChecksStartMinutes;
  if (minutesToDeparture > start) {
    const hours = start % 60 === 0 ? `${start / 60} hours` : `${start} min`;
    return `Live checks start ${hours} before your connecting train leaves, then every ${interval} min, and we'll tell you if anything changes.`;
  }
  return `We'll check every ${interval} min and tell you if that changes.`;
}

function describe(
  state: RiskState,
  uncertain: boolean,
  ctx: { station: string; interval: number; toPlatform?: string; destination: string; departed: boolean; checks: string },
): { headline: string; recommendedAction: string } {
  if (ctx.departed) {
    return {
      headline: "Your connecting train has left",
      recommendedAction: "Monitoring has finished for this journey.",
    };
  }
  const platform = ctx.toPlatform ? `platform ${ctx.toPlatform}` : "your departure platform";
  if (uncertain && state === "CRITICAL") {
    return {
      headline: "Connection unlikely, and updates have gone quiet",
      recommendedAction: `Even the expected arrival leaves too little time, so look at later services to ${ctx.destination} now. The last update is old, so check the coach display or NTES; we'll tell you straight away if a confirmed update changes this.`,
    };
  }
  if (uncertain && state !== "CLEAR") {
    return {
      headline: "Connection uncertain: updates have gone quiet",
      recommendedAction:
        "Don't assume the train is on time. Check the coach display or NTES when you can. We'll keep retrying and tell you as soon as a confirmed update arrives.",
    };
  }
  if (uncertain && state === "CLEAR") {
    return {
      headline: "Connection looks fine, but updates are missing",
      recommendedAction: `On the timetable you have time, but we have no current update for your train, so this isn't confirmed. ${ctx.checks}`,
    };
  }
  switch (state) {
    case "CLEAR":
      return {
        headline: "Connection looks comfortable",
        recommendedAction: `Nothing to do yet. ${ctx.checks}`,
      };
    case "WATCH":
      return {
        headline: "Connection is tighter than planned",
        recommendedAction: `Be ready a few minutes before ${ctx.station} and know your way to ${platform}.`,
      };
    case "AT_RISK":
      return {
        headline: "Connection at risk",
        recommendedAction: `Pack up before ${ctx.station}, move towards the exit nearest the footbridge, and look up later services to ${ctx.destination} now in case you need them.`,
      };
    case "CRITICAL":
      return {
        headline: "Connection unlikely on current estimate",
        recommendedAction: `Look at later services to ${ctx.destination} now so you have a backup. We'll tell you straight away if the delay recovers.`,
      };
  }
}

export interface WhatIfDelay {
  extraDelayMinutes: number;
  spareMinutes: number;
  riskState: RiskState;
}

/**
 * Deterministic "what if the first train loses N more minutes" for the
 * assistant to explain. Every minute of extra delay moves the planning
 * arrival N minutes later, so the buffer falls by exactly N; the state is
 * classified with no hysteresis (it is a hypothetical, not a transition).
 * Returns null once arrival is confirmed, because then delay can't grow.
 */
export function whatIfExtraDelay(
  assessment: RiskAssessment,
  extraDelayMinutes: number,
  config: EngineConfig = DEFAULT_ENGINE_CONFIG,
): WhatIfDelay | null {
  if (assessment.arrivalConfirmed) return null;
  const spare = assessment.bufferMinutes - Math.max(0, Math.round(extraDelayMinutes));
  return { extraDelayMinutes, spareMinutes: spare, riskState: classifyRisk(spare, null, config) };
}
