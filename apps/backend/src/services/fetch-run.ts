import { createEvent } from "@fog-mode/event-contracts";
import { invalidObservationReason, normaliseObservation } from "@fog-mode/shared";
import { LIVE_ENGINE_CONFIG } from "../domain/live-config";
import { newId } from "../lib/ids";
import { snapshotToObservations } from "../providers/normalise";
import { ProviderError, type ProviderErrorCode, type ProviderResponseInfo, type TrainDataProvider, type TrainRunSnapshot } from "../providers/types";
import type { FetchOutcome, LastResponse, RunWatcher, TrainRunState } from "../repositories/monitoring";
import type { Deps } from "./deps";

const SOURCE = "fog-mode.train-status" as const;

/** The refresh button may go to RailRadar for one train run at most this often. */
export const REFRESH_COOLDOWN_MINUTES = 30;
/** After a failed refresh, the button waits this long (doubling, up to the full cooldown). */
export const REFRESH_ERROR_BACKOFF_MINUTES = 5;
/** A fetch holds the run's lease this long at most (Lambdas time out at 15-20 s). */
export const LEASE_MS = 45_000;

export type UnavailableReason = ProviderErrorCode | "MINUTE_LIMIT" | "MONTHLY_QUOTA";

export type FetchRunResult =
  | {
      kind: "FETCHED";
      journeyIds: string[];
      stored: number;
      ignored: number;
      /** RailRadar sent the same update as last time. */
      unchanged: boolean;
      /** RailRadar sent an update older than one already stored (kept the newer one). */
      older: boolean;
      providerUpdatedAt: string;
      fetchedAt: string;
      calls: number;
      response?: ProviderResponseInfo;
    }
  | { kind: "UNAVAILABLE"; journeyIds: string[]; reason: UnavailableReason; message: string; retryAfterSeconds?: number; calls: number; response?: ProviderResponseInfo }
  | { kind: "NO_WATCHERS"; journeyIds: [] };

/**
 * fetchTrainStatus + normalizeTrainUpdate for ONE train run, shared by every
 * journey that depends on it. The caller already holds the run's lease
 * (acquireLease for the dispatcher's checks, claimRefresh for the refresh
 * button); this always releases it through completeFetch.
 *
 * - Takes a slot in the shared per-minute budget.
 * - Calls RailRadar's live endpoint once (authoritative only when the
 *   dispatcher justified it; never for the refresh button).
 * - Gives every response's rate-limit headers to the quota manager.
 * - If RailRadar's own update time didn't move, nothing new is stored and no
 *   timestamp is refreshed that would make the data look newer.
 * - Publishes TrainStatusUpdated (or TrainStatusUnavailable) for every
 *   journey registered on the run, so each is re-evaluated.
 * - Sets the run's refresh cooldown: 30 minutes after a fetch that returned
 *   data, a shorter backoff after an error.
 */
export async function fetchRunWithLease(
  deps: Deps,
  input: {
    trainNumber: string;
    serviceDate: string;
    startDate?: string;
    leaseId: string;
    watches: Array<Omit<RunWatcher, "until">>;
    authoritative?: boolean;
    trigger: LastResponse["trigger"];
  },
): Promise<FetchRunResult> {
  const { trainNumber, serviceDate, leaseId } = input;
  const now = deps.clock();
  const log = deps.log.child({ trainNumber, serviceDate, trigger: input.trigger });
  const before = await deps.runs.get(trainNumber, serviceDate);

  // Every journey on the run, not just the ones that asked.
  const registered = await deps.runs.watchers(trainNumber, serviceDate);
  const watches = mergeWatches(registered.filter((w) => Date.parse(w.until) > Date.parse(now)), input.watches);
  const journeyIds = [...new Set(watches.map((w) => w.journeyId))];
  if (!journeyIds.length) {
    await deps.runs.completeFetch(trainNumber, serviceDate, leaseId, { ...carry(before), monitoringStatus: "ENDED", note: "No journey depends on this train any more." });
    return { kind: "NO_WATCHERS", journeyIds: [] };
  }

  const unavailable = async (reason: UnavailableReason, message: string, calls: number, response?: ProviderResponseInfo, retryAfterSeconds?: number): Promise<FetchRunResult> => {
    const failures = (before?.consecutiveFailures ?? 0) + (reason === "MINUTE_LIMIT" || reason === "MONTHLY_QUOTA" ? 0 : 1);
    await deps.runs.completeFetch(trainNumber, serviceDate, leaseId, {
      ...carry(before),
      consecutiveFailures: failures,
      lastError: `${reason}: ${message}`.slice(0, 300),
      monitoringStatus: reason === "MINUTE_LIMIT" ? "PAUSED_MINUTE_LIMIT" : reason === "MONTHLY_QUOTA" ? "PAUSED_MONTHLY_QUOTA" : "RETRYING",
      note: NOTE[reason] ?? "RailRadar didn't answer properly; trying again at the next check.",
      nextRefreshAllowedAt: refreshAfterError(before, now, reason, failures, retryAfterSeconds),
      ...(calls > 0 || response
        ? { lastResponse: evidence(input.trigger, now, calls, response, { cacheStatus: "ERROR", errorCode: reason }) }
        : {}),
    });
    await deps.events.publish([
      createEvent("TrainStatusUnavailable", SOURCE, {
        trainNumber, serviceDate, journeyIds, provider: deps.provider.name, reason, retryAfterSeconds,
      }, { eventId: newId("evt"), occurredAt: now }),
    ]);
    return { kind: "UNAVAILABLE", journeyIds, reason, message, retryAfterSeconds, calls, response };
  };

  // Shared per-minute budget, counted atomically across all Lambdas.
  if (!(await deps.quota.takeSlot(now))) {
    const retryAt = deps.quota.nextMinute(now);
    log.warn("Per-minute budget full; this fetch waits for the next minute");
    return unavailable("MINUTE_LIMIT", "Fog Mode's per-minute share of RailRadar calls is used", 0, undefined, secondsUntil(retryAt, now));
  }

  const authoritative = input.authoritative === true;
  let snapshot: TrainRunSnapshot;
  // Our own view of the provider: calls and headers of this fetch only.
  const provider = deps.provider.fork?.() ?? deps.provider;
  const callsBefore = provider.callsMade ?? 0;
  try {
    const first = watches[0]!;
    snapshot = await provider.getRun({
      trainNumber, stationCode: first.stationCode, scheduledAt: first.scheduledAt, startDate: input.startDate ?? before?.startDate, authoritative,
    });
    if (!Number.isFinite(Date.parse(snapshot.providerUpdatedAt)) || !Number.isFinite(Date.parse(snapshot.fetchedAt))) {
      throw new ProviderError("INVALID_RESPONSE", "Provider update time is not a valid timestamp");
    }
  } catch (err) {
    const after = await afterCalls(deps, provider, now, callsBefore, log);
    if (!(err instanceof ProviderError)) {
      // Unknown errors: release the lease and record them; the caller decides whether to rethrow.
      await deps.runs.completeFetch(trainNumber, serviceDate, leaseId, {
        ...carry(before), consecutiveFailures: (before?.consecutiveFailures ?? 0) + 1, lastError: String(err).slice(0, 300), monitoringStatus: "RETRYING",
        nextRefreshAllowedAt: refreshAfterError(before, now, "UPSTREAM_ERROR", (before?.consecutiveFailures ?? 0) + 1),
      });
      throw err;
    }
    log.warn("Train status unavailable", { code: err.code, message: err.message });
    if (err.code === "RATE_LIMITED") {
      // Never retried here: the quota manager decides from the headers whether it's the minute or the month.
      if (after.verdict.monthly) return unavailable("MONTHLY_QUOTA", err.message, after.calls, after.last);
      return unavailable("MINUTE_LIMIT", err.message, after.calls, after.last, after.verdict.retryAt ? secondsUntil(after.verdict.retryAt, now) : 65);
    }
    return unavailable(err.code, err.message, after.calls, after.last, err.retryAfterSeconds);
  }
  const after = await afterCalls(deps, provider, now, callsBefore, log);

  const unchanged = before?.providerUpdatedAt !== undefined && Date.parse(before.providerUpdatedAt) === Date.parse(snapshot.providerUpdatedAt);
  const older = before?.providerUpdatedAt !== undefined && Date.parse(snapshot.providerUpdatedAt) < Date.parse(before.providerUpdatedAt);
  const storedIds: string[] = [];
  let ignored = 0;
  // Observation ids come from RailRadar's own update time, so an unchanged
  // update produces the same ids and nothing new is stored, while a journey
  // that joined the run since still gets the facts for its own station.
  for (const obs of snapshotToObservations(snapshot, watches)) {
    const invalid = invalidObservationReason(obs, LIVE_ENGINE_CONFIG);
    if (invalid) {
      ignored++;
      log.warn("Observation rejected", { observationId: obs.observationId, kind: obs.kind, reason: invalid });
      continue;
    }
    if (obs.kind !== "LOCATION") {
      const existing = await deps.observations.forTrainAtStation(trainNumber, serviceDate, obs.stationCode);
      const verdict = normaliseObservation(obs, existing, LIVE_ENGINE_CONFIG);
      if (!verdict.accepted) {
        ignored++;
        log.debug("Observation ignored", { observationId: obs.observationId, reason: verdict.reason });
        continue;
      }
    }
    if (await deps.observations.put(obs, serviceDate)) storedIds.push(obs.observationId);
    else ignored++;
  }

  const cacheStatus = unchanged || older ? "UNCHANGED" : "NEW";
  await deps.runs.completeFetch(trainNumber, serviceDate, leaseId, {
    lastSuccessAt: now,
    lastSuccessfulFetchAt: now,
    nextRefreshAllowedAt: addMs(now, REFRESH_COOLDOWN_MINUTES * 60_000),
    // An older update arriving late never rolls the run back.
    providerUpdatedAt: older ? before!.providerUpdatedAt : snapshot.providerUpdatedAt,
    unchangedRepeats: unchanged || older ? (before?.unchangedRepeats ?? 0) + 1 : 0,
    consecutiveFailures: 0,
    lastError: null,
    startDate: snapshot.startDate,
    latest: older && before?.latest ? { ...before.latest, cacheStatus: "UNCHANGED" } : {
      source: snapshot.provider,
      cacheStatus: unchanged ? "UNCHANGED" : "NEW",
      delayMinutes: snapshot.delayMinutes,
      isLive: snapshot.isLive,
      currentLocation: snapshot.currentLocation,
      runStatus: snapshot.runStatus,
      authoritative,
    },
    lastResponse: evidence(input.trigger, snapshot.fetchedAt, after.calls, after.last, { cacheStatus, providerUpdatedAt: snapshot.providerUpdatedAt }),
    ...(authoritative ? { lastAuthoritativeAt: now } : {}),
    monitoringStatus: "ACTIVE",
    note: null,
  });
  await deps.events.publish([
    createEvent("TrainStatusUpdated", SOURCE, {
      trainNumber, serviceDate, observationIds: storedIds, journeyIds, provider: snapshot.provider, providerUpdatedAt: snapshot.providerUpdatedAt,
    }, { eventId: newId("evt"), occurredAt: now }),
  ]);
  log.info("Train status fetched", {
    provider: snapshot.provider, journeys: journeyIds.length, stored: storedIds.length, ignored, unchanged, older, authoritative,
    delayMinutes: snapshot.delayMinutes, isLive: snapshot.isLive, providerUpdatedAt: snapshot.providerUpdatedAt, fetchedAt: snapshot.fetchedAt,
    httpStatus: after.last?.status, traceId: after.last?.traceId, calls: after.calls,
  });
  return {
    kind: "FETCHED", journeyIds, stored: storedIds.length, ignored, unchanged, older,
    providerUpdatedAt: older ? before!.providerUpdatedAt! : snapshot.providerUpdatedAt, fetchedAt: snapshot.fetchedAt, calls: after.calls, response: after.last,
  };
}

const NOTE: Partial<Record<UnavailableReason, string>> = {
  MINUTE_LIMIT: "RailRadar's per-minute limit was reached; trying again in a minute.",
  MONTHLY_QUOTA: "Automatic railway updates are paused: this month's RailRadar quota is used up.",
  TIMEOUT: "RailRadar didn't answer in time; trying again at the next check.",
  NOT_RUNNING: "RailRadar says this train isn't running on this date.",
  STATION_NOT_ON_ROUTE: "RailRadar's run of this train doesn't call at the change station near the planned time.",
  AUTH_FAILED: "Fog Mode couldn't sign in to RailRadar. This needs fixing on our side.",
};

/**
 * When the refresh button may try this run again after a failure: a minute
 * limit waits for its minute, the monthly quota for the full cooldown, and
 * other errors back off 5, 10, 20, then 30 minutes. Never earlier than an
 * existing cooldown from a good fetch.
 */
function refreshAfterError(before: TrainRunState | undefined, now: string, reason: UnavailableReason, failures: number, retryAfterSeconds?: number): string {
  let waitMs: number;
  if (reason === "MINUTE_LIMIT") waitMs = Math.max(60, retryAfterSeconds ?? 65) * 1000;
  else if (reason === "MONTHLY_QUOTA") waitMs = REFRESH_COOLDOWN_MINUTES * 60_000;
  else waitMs = Math.min(REFRESH_COOLDOWN_MINUTES, REFRESH_ERROR_BACKOFF_MINUTES * 2 ** Math.max(0, failures - 1)) * 60_000;
  const candidate = Date.parse(now) + waitMs;
  const existing = before?.nextRefreshAllowedAt ? Date.parse(before.nextRefreshAllowedAt) : 0;
  return new Date(Math.max(candidate, existing)).toISOString();
}

function evidence(
  trigger: LastResponse["trigger"],
  fetchedAt: string,
  calls: number,
  r: ProviderResponseInfo | undefined,
  extra: Pick<LastResponse, "cacheStatus"> & Partial<LastResponse>,
): LastResponse {
  return {
    trigger,
    fetchedAt,
    calls,
    ...(r ? { httpStatus: r.status, rateLimit: r.rateLimit } : {}),
    ...(r?.traceId ? { traceId: r.traceId } : {}),
    ...(r?.cacheHeader ? { cacheHeader: r.cacheHeader } : {}),
    ...extra,
  };
}

/** Keep what we knew; a failure never erases the last good observation. */
function carry(before: TrainRunState | undefined): FetchOutcome {
  return {
    unchangedRepeats: before?.unchangedRepeats ?? 0,
    consecutiveFailures: before?.consecutiveFailures ?? 0,
    monitoringStatus: before?.monitoringStatus ?? "ACTIVE",
  };
}

function mergeWatches(registered: RunWatcher[], requested: Array<Omit<RunWatcher, "until">>) {
  const out = new Map<string, Omit<RunWatcher, "until">>();
  for (const w of [...registered, ...requested]) {
    out.set(`${w.journeyId}#${w.role}`, { journeyId: w.journeyId, role: w.role, stationCode: w.stationCode, scheduledAt: w.scheduledAt });
  }
  return [...out.values()].slice(0, 200);
}

const addMs = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
const secondsUntil = (iso: string, now: string) => Math.max(1, Math.round((Date.parse(iso) - Date.parse(now)) / 1000));

/** Count the calls just made and hand their rate-limit headers to the quota manager. Never fails the fetch. */
async function afterCalls(deps: Deps, provider: TrainDataProvider, now: string, callsBefore: number, log: Deps["log"]) {
  const calls = (provider.callsMade ?? 0) - callsBefore;
  const responses = provider.drainResponses?.() ?? [];
  const last = responses.at(-1);
  try {
    await deps.quota.count(now, "live", calls);
    const verdict = await deps.quota.afterResponses(responses);
    log.info("Provider calls", { calls, status: last?.status, rateLimit: last?.rateLimit, traceId: last?.traceId });
    return { calls, last, verdict };
  } catch (err) {
    log.warn("Couldn't record provider calls", { error: err });
    return { calls, last, verdict: { monthly: false, minute: false } as { monthly: boolean; minute: boolean; retryAt?: string } };
  }
}
