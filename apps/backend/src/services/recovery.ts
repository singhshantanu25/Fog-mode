import { createEvent } from "@fog-mode/event-contracts";
import {
  addMinutes,
  earliestAlternativeDeparture,
  evaluateCandidates,
  istDate,
  istLocalToIso,
  notificationChannels,
  type CandidateCheck,
  type RecoveryCandidate,
  type RecoveryResult,
  type RecoveryTrigger,
  type RiskAssessment,
} from "@fog-mode/shared";
import type { StoredAlert } from "../domain/evaluate";
import { newId, stableId } from "../lib/ids";
import { ProviderError, type ProviderResponseInfo } from "../providers/types";
import type { JourneyRecord } from "../repositories/types";
import type { Deps } from "./deps";
import type { CallPriority } from "./quota";

/**
 * Connection recovery search.
 *
 * Runs only on an event: the engine putting the connection AT_RISK or
 * CRITICAL, a disruption (cancelled, diverted or departed train), or the
 * passenger pressing "Find alternatives". Never on a page load, a frontend
 * poll or an assistant message.
 *
 * Cost, in RailRadar calls (each counts against the monthly quota):
 * - 1 journeys/plan call per search,
 * - plus 1 trains/between call only if the planner failed or found nothing,
 * - plus up to 2 live-status calls, only for the best options leaving within
 *   3 hours,
 * so at most 4, usually 1 to 3. Every call is approved by the quota manager
 * first. A search for the same change station, destination and 30-minute
 * boarding window is reused for 30 minutes, by this journey and any other.
 */

export const RECOVERY_FRESH_MINUTES = 30;
/** After a failed or refused search, try again sooner. */
export const RECOVERY_RETRY_MINUTES = 10;
export const LIVE_CHECK_WITHIN_MINUTES = 180;
export const MAX_LIVE_CHECKS = 2;
/** A live check is reused for this long. */
export const LIVE_CHECK_REUSE_MINUTES = 15;
/**
 * Flat minimum change time at any later change inside an alternative, and
 * the minimum RailRadar's planner is asked to keep. Fog Mode has no layout
 * for those stations, so it is never shown as a station walking time.
 */
export const LATER_CHANGE_MINUTES = 30;
/** One "alternative available" email per journey at most this often. */
export const ALTERNATIVE_ALERT_COOLDOWN_MINUTES = 30;
const LOCK_MINUTES = 2;
const PLAN_WINDOW_HOURS = 12;
const MAX_ITINERARIES = 10;

const SEVERITY: Record<RecoveryTrigger, number> = { PASSENGER_REQUEST: 0, AT_RISK: 1, CRITICAL: 2, INFEASIBLE: 3, DISRUPTION: 4 };

class QuotaRefused extends Error {}

const istHHMM = (iso: string) => addMinutes(iso, 330).slice(11, 16);

/** The 30-minute boarding window a search covers, in IST: date and "HH:MM" floored to :00 or :30. */
export function boardingWindow(earliest: string): { date: string; departAfter: string } {
  const date = istDate(earliest);
  const [h, m] = istHHMM(earliest).split(":").map(Number);
  return { date, departAfter: `${String(h).padStart(2, "0")}:${m! < 30 ? "00" : "30"}` };
}

function priorityFor(trigger: RecoveryTrigger): CallPriority {
  if (trigger === "PASSENGER_REQUEST") return "MANUAL";
  return trigger === "AT_RISK" ? "NORMAL" : "HIGH";
}

export interface SearchInput {
  record: JourneyRecord;
  assessment: RiskAssessment;
  trigger: RecoveryTrigger;
}

/**
 * Search for alternatives, or return the stored result when it still
 * covers the same boarding window and the situation hasn't worsened.
 */
export async function searchAlternatives(deps: Deps, input: SearchInput): Promise<RecoveryResult> {
  const { record, assessment, trigger } = input;
  const journey = record.journey;
  const now = deps.clock();
  const log = deps.log.child({ journeyId: journey.id, recoveryTrigger: trigger });
  const earliest = earliestAlternativeDeparture(assessment);
  const window = boardingWindow(earliest.at);
  const from = journey.transferStation;
  const to = journey.secondTrain.destination;
  const base = {
    journeyId: journey.id, searchId: newId("rcv"), trigger, searchedAt: now, earliest,
    from: { code: from.code, name: from.name }, to: { code: to.code, name: to.name },
  };

  const existing = await deps.recovery.latest(journey.id);
  if (existing && reusable(existing, earliest.at, trigger, now)) {
    if (existing.earliest.at === earliest.at || !existing.candidates.length) {
      log.info("Recovery search reused", { searchId: existing.searchId, outcome: existing.outcome });
      return existing;
    }
    // The predicted arrival moved, but the stored search still covers the new
    // boarding time: re-run the rules on the same trains. No RailRadar call.
    const checks = evaluateCandidates(existing.candidates, {
      now, earliestDeparture: earliest.at, interchangeCode: from.code, destinationCode: to.code, laterChangeMinutes: LATER_CHANGE_MINUTES,
    });
    const usable = checks.filter((c) => c.status !== "NOT_FEASIBLE");
    const updated: RecoveryResult = {
      ...existing, earliest, checks, outcome: usable.length ? "FOUND" : "NONE_FEASIBLE",
    };
    if (updated.outcome === "FOUND") await alertIfNew(deps, record, assessment, updated, usable[0]!, now);
    await deps.recovery.save(updated);
    log.info("Recovery result re-checked against a new arrival estimate", { searchId: existing.searchId, earliestDeparture: earliest.at, usable: usable.length });
    return updated;
  }
  if (journey.isDemo || !deps.routes) {
    return {
      ...base, sources: [], providerCalls: 0, fromCache: false, outcome: "UNAVAILABLE", candidates: [], checks: [],
      note: journey.isDemo ? "Demo journeys don't search real trains." : "No railway route source is set up on this server.",
      freshUntil: now,
    };
  }
  if (!(await deps.recovery.lock(journey.id, now, addMinutes(now, LOCK_MINUTES)))) {
    log.info("Recovery search already running for this journey");
    if (existing) return existing;
    return { ...base, sources: [], providerCalls: 0, fromCache: false, outcome: "QUOTA_BLOCKED", note: "A search for this journey is already running.", candidates: [], checks: [], freshUntil: now };
  }

  let calls = 0;
  const sources: RecoveryResult["sources"] = [];
  const priority = priorityFor(trigger);
  const routes = deps.routes;

  /** One RailRadar call, only with the quota manager's permission, counted and its headers recorded. */
  async function call<T>(kind: "schedule" | "live", drain: () => ProviderResponseInfo[], fn: () => Promise<T>): Promise<T> {
    const decision = await deps.quota.permit(priority, deps.clock());
    if (!decision.allowed) throw new QuotaRefused(decision.note ?? "The RailRadar quota manager didn't allow a search now.");
    if (!(await deps.quota.takeSlot(deps.clock()))) throw new QuotaRefused("RailRadar's per-minute limit is reached; try again in a minute.");
    try {
      return await fn();
    } finally {
      const responses = drain();
      calls += responses.length;
      if (responses.length) {
        await deps.quota.afterResponses(responses);
        await deps.quota.count(deps.clock(), kind, responses.length);
      }
    }
  }

  try {
    const cacheKey = `${from.code}#${to.code}#${window.date}#${window.departAfter}`;
    const cached = await deps.recovery.routes(cacheKey);
    let candidates: RecoveryCandidate[];
    let fromCache = false;
    let providerNote: string | undefined;
    if (cached && cached.freshUntil > now) {
      candidates = cached.candidates;
      sources.push(...cached.sources);
      fromCache = true;
    } else {
      candidates = [];
      let planFailed: ProviderError | undefined;
      try {
        candidates = await call("schedule", () => routes.drainResponses(), () => routes.plan({
          from: from.code, to: to.code, date: window.date, departAfter: window.departAfter, windowHours: PLAN_WINDOW_HOURS,
          maxTransfers: 1, minTransferMinutes: LATER_CHANGE_MINUTES, maxItineraries: MAX_ITINERARIES,
        }));
        sources.push("JOURNEY_PLAN");
      } catch (err) {
        if (!(err instanceof ProviderError)) throw err;
        planFailed = err;
        log.warn("Journey planner failed", { code: err.code, error: err.message });
      }
      const blocked = planFailed && (planFailed.code === "RATE_LIMITED" || planFailed.code === "AUTH_FAILED");
      if (!candidates.length && !blocked) {
        try {
          candidates = await call("schedule", () => routes.drainResponses(), () => routes.between(from.code, to.code, window.date));
          sources.push("TRAINS_BETWEEN");
        } catch (err) {
          if (!(err instanceof ProviderError)) throw err;
          log.warn("Trains-between fallback failed", { code: err.code, error: err.message });
          if (planFailed) providerNote = `RailRadar couldn't answer: ${planFailed.message}`;
        }
      } else if (blocked) {
        providerNote = `RailRadar refused the search: ${planFailed!.message}`;
      }
      if (sources.length) {
        await deps.recovery.putRoutes({ key: cacheKey, candidates, sources: [...sources] as Array<"JOURNEY_PLAN" | "TRAINS_BETWEEN">, cachedAt: now, freshUntil: addMinutes(now, RECOVERY_FRESH_MINUTES) });
      }
    }

    if (!sources.length) {
      const result: RecoveryResult = {
        ...base, sources, providerCalls: calls, fromCache, outcome: "PROVIDER_ERROR", note: providerNote ?? "RailRadar couldn't be reached.",
        candidates: [], checks: [], freshUntil: addMinutes(now, RECOVERY_RETRY_MINUTES), alerted: existing?.alerted,
      };
      await deps.recovery.save(result);
      return result;
    }

    const rules = {
      now, earliestDeparture: earliest.at, interchangeCode: from.code, destinationCode: to.code, laterChangeMinutes: LATER_CHANGE_MINUTES,
    };
    // Reuse recent live checks of the same options rather than calling again.
    carryLiveChecks(candidates, existing, now);
    let checks = evaluateCandidates(candidates, rules);
    const toVerify = checks
      .filter((c) => c.status !== "NOT_FEASIBLE")
      .map((c) => candidates.find((x) => x.id === c.candidateId)!)
      .filter((c) => {
        const leg = c.legs[0]!;
        return !leg.live && Date.parse(leg.departure) - Date.parse(now) <= LIVE_CHECK_WITHIN_MINUTES * 60_000;
      })
      .slice(0, MAX_LIVE_CHECKS);
    for (const c of toVerify) {
      const leg = c.legs[0]!;
      const provider = deps.provider.fork?.() ?? deps.provider;
      try {
        const snap = await call("live", () => provider.drainResponses?.() ?? [], () =>
          provider.getRun({ trainNumber: leg.trainNumber, stationCode: leg.from.code, scheduledAt: leg.departure }));
        if (!sources.includes("LIVE_STATUS")) sources.push("LIVE_STATUS");
        const broken = /cancel|divert/i.test(snap.runStatus ?? "") || (snap.exceptions ?? []).some((e) => /cancel|divert/i.test(e.type ?? ""));
        const stop = snap.stops.find((s) => s.stationCode === leg.from.code.toUpperCase());
        if (broken && !stop) {
          leg.live = { checkedAt: deps.clock(), providerUpdatedAt: snap.providerUpdatedAt, status: /cancel/i.test(snap.runStatus ?? "") ? "CANCELLED" : "NOT_CALLING" };
        } else if (broken && /cancel/i.test(snap.runStatus ?? "")) {
          leg.live = { checkedAt: deps.clock(), providerUpdatedAt: snap.providerUpdatedAt, status: "CANCELLED" };
        } else if (!snap.isLive && !snap.currentLocation) {
          leg.live = { checkedAt: deps.clock(), providerUpdatedAt: snap.providerUpdatedAt, status: "NOT_STARTED", note: "The run hasn't started, so only the timetable is known." };
        } else {
          leg.live = {
            checkedAt: deps.clock(), providerUpdatedAt: snap.providerUpdatedAt, status: "RUNNING",
            delayMinutes: Math.max(0, Math.round(stop?.departureDelayMinutes ?? snap.delayMinutes)),
          };
        }
      } catch (err) {
        if (err instanceof QuotaRefused) {
          log.info("Live check of an alternative not allowed by the quota manager", { train: leg.trainNumber, note: err.message });
          break;
        }
        if (!(err instanceof ProviderError)) throw err;
        leg.live = { checkedAt: deps.clock(), status: "UNAVAILABLE", note: `RailRadar had no live run for this train: ${err.code}` };
      }
    }
    if (toVerify.length) checks = evaluateCandidates(candidates, rules);

    const usable = checks.filter((c) => c.status !== "NOT_FEASIBLE");
    const outcome = !candidates.length ? "NO_RESULTS" : usable.length ? "FOUND" : "NONE_FEASIBLE";
    const result: RecoveryResult = {
      ...base, sources, providerCalls: calls, fromCache, outcome, candidates, checks,
      freshUntil: addMinutes(now, RECOVERY_FRESH_MINUTES), alerted: existing?.alerted,
      ...(providerNote ? { note: providerNote } : {}),
    };
    if (outcome === "FOUND") await alertIfNew(deps, record, assessment, result, usable[0]!);
    await deps.recovery.save(result);
    log.info("Recovery search done", {
      searchId: result.searchId, outcome, providerCalls: calls, fromCache, sources, candidates: candidates.length,
      usable: usable.length, best: usable[0]?.candidateId, earliestDeparture: earliest.at,
    });
    return result;
  } catch (err) {
    if (err instanceof QuotaRefused) {
      const result: RecoveryResult = {
        ...base, sources, providerCalls: calls, fromCache: false, outcome: "QUOTA_BLOCKED", note: err.message,
        candidates: [], checks: [], freshUntil: addMinutes(now, RECOVERY_RETRY_MINUTES), alerted: existing?.alerted,
      };
      await deps.recovery.save(result);
      log.info("Recovery search not allowed by the quota manager", { note: err.message });
      return result;
    }
    throw err;
  } finally {
    await deps.recovery.unlock(journey.id).catch(() => undefined);
  }
}

/**
 * Still fresh, the stored search's window still covers the new earliest
 * boarding time (it starts at that search's 30-minute window and runs
 * PLAN_WINDOW_HOURS; a later arrival only drops trains, never adds them,
 * so keep 2 hours of slack), and the situation hasn't turned critical
 * since it was searched.
 */
function reusable(r: RecoveryResult, earliestAt: string, trigger: RecoveryTrigger, now: string): boolean {
  if (r.freshUntil <= now) return false;
  if (r.outcome === "QUOTA_BLOCKED" || r.outcome === "PROVIDER_ERROR" || r.outcome === "UNAVAILABLE") {
    // A refused or failed search is retried only after its short wait, and only for the same window.
    const a = boardingWindow(r.earliest.at);
    const b = boardingWindow(earliestAt);
    if (a.date !== b.date || a.departAfter !== b.departAfter) return false;
  } else {
    const w = boardingWindow(r.earliest.at);
    const start = Date.parse(istLocalToIso(`${w.date}T${w.departAfter}`));
    const t = Date.parse(earliestAt);
    if (t < start || t > start + (PLAN_WINDOW_HOURS - 2) * 3_600_000) return false;
  }
  // Search again early only when things got worse in a way that matters:
  // critical, infeasible or disrupted, and worse than when it was searched.
  return !(SEVERITY[trigger] > SEVERITY[r.trigger] && SEVERITY[trigger] >= SEVERITY.CRITICAL);
}

function carryLiveChecks(candidates: RecoveryCandidate[], previous: RecoveryResult | undefined, now: string) {
  if (!previous) return;
  for (const c of candidates) {
    const old = previous.candidates.find((p) => p.id === c.id)?.legs[0]?.live;
    if (old && old.status !== "UNAVAILABLE" && Date.parse(now) - Date.parse(old.checkedAt) <= LIVE_CHECK_REUSE_MINUTES * 60_000) {
      c.legs[0]!.live = old;
    }
  }
}

const istClock = (iso: string) => addMinutes(iso, 330).slice(11, 16);

/** Plain description of one option, from the provider's data only. */
export function describeOption(c: RecoveryCandidate, check: CandidateCheck): string {
  const legs = c.legs.map((l) => `${l.trainNumber}${l.trainName ? ` ${l.trainName}` : ""}, ${l.from.name || l.from.code} ${istClock(l.departure)} to ${l.to.name || l.to.code} ${istClock(l.arrival)}`);
  return `${legs.join("; then ")}. ${check.dataKind === "LIVE_VERIFIED" ? "Checked against RailRadar's live status." : "Timetable times, not live."}`;
}

/**
 * Email the best option once, while the connection is at risk. A new email
 * only when the best option changes, and not more than once in 30 minutes.
 * Goes through the same per-user, preference- and subscription-checked
 * sender as every other alert.
 */
async function alertIfNew(deps: Deps, record: JourneyRecord, a: RiskAssessment, result: RecoveryResult, best: CandidateCheck, at = result.searchedAt) {
  const journey = record.journey;
  if (journey.isDemo) return;
  const prev = result.alerted;
  if (prev?.candidateId === best.candidateId) return;
  if (prev && Date.parse(at) - Date.parse(prev.at) < ALTERNATIVE_ALERT_COOLDOWN_MINUTES * 60_000) return;
  const candidate = result.candidates.find((c) => c.id === best.candidateId)!;
  const channels = notificationChannels(journey);
  const key = `${journey.id}:ALTERNATIVE_AVAILABLE:${stableId("opt", best.candidateId)}`;
  const alert: StoredAlert = {
    alertId: stableId("alr", key),
    journeyId: journey.id,
    alertType: "ALTERNATIVE_AVAILABLE",
    title: "A later train can still get you there",
    message: [
      `Your connection at ${journey.transferStation.name} is ${a.state.replace("_", " ").toLowerCase()}. If you miss train ${journey.secondTrain.number}, this option leaves after you could be on the platform:`,
      describeOption(candidate, best),
      `Arrives ${journey.secondTrain.destination.name} about ${istClock(best.finalArrival)} IST. Fog Mode hasn't checked seats or tickets; book through IRCTC or the station.`,
    ].join("\n"),
    riskState: a.state,
    riskVersion: record.alertMemory?.riskVersion ?? 0,
    alertStatus: "SENT",
    notificationChannels: channels,
    createdAt: at,
    deduplicationKey: key,
    isDemo: false,
    urgent: a.state === "CRITICAL",
    deliveryStatus: channels.length ? "PENDING" : "NOT_REQUIRED",
  };
  const stored = await deps.alerts.putIfAbsent(alert);
  result.alerted = { candidateId: best.candidateId, at };
  if (!stored.inserted || stored.alert.deliveryStatus !== "PENDING") return;
  await deps.events.publish([
    createEvent("NotificationRequested", "fog-mode.risk", {
      journeyId: journey.id, alertId: alert.alertId, deduplicationKey: key, channels: alert.notificationChannels, urgent: alert.urgent,
    }, { eventId: newId("evt"), occurredAt: at }),
  ]);
}
