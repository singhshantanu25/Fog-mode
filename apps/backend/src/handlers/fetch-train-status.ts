import type { EventBridgeEvent } from "aws-lambda";
import { createEvent, parseEvent } from "@fog-mode/event-contracts";
import { invalidObservationReason, normaliseObservation } from "@fog-mode/shared";
import { LIVE_ENGINE_CONFIG } from "../domain/live-config";
import { newId } from "../lib/ids";
import { snapshotToObservations } from "../providers/normalise";
import { ProviderError, type ProviderErrorCode, type TrainRunSnapshot } from "../providers/types";
import type { FetchOutcome, RunWatcher, TrainRunState } from "../repositories/monitoring";
import { awsDeps, type Deps } from "../services/deps";

const SOURCE = "fog-mode.train-status" as const;
/** A fetch holds the run's lease this long at most (the Lambda times out at 20 s). */
const LEASE_MS = 45_000;

type UnavailableReason = ProviderErrorCode | "MINUTE_LIMIT" | "MONTHLY_QUOTA";

/**
 * fetchTrainStatus + normalizeTrainUpdate for ONE train run, shared by every
 * journey that depends on it.
 *
 * - Takes the run's lease in DynamoDB first: if another invocation is
 *   fetching this run, or fetched it within minGapSeconds, this one stops
 *   without calling RailRadar (concurrency-safe deduplication).
 * - Takes a slot in the shared per-minute budget.
 * - Calls RailRadar once (authoritative only when the dispatcher justified it).
 * - Gives every response's rate-limit headers to the quota manager.
 * - If RailRadar's own update time didn't move, nothing new is stored (the
 *   observation ids repeat) and no timestamp is refreshed that would make the
 *   data look newer: only lastSuccessAt, "we asked", moves.
 * - Fans the result out to every journey registered on the run, each with
 *   its own change station.
 */
export function makeFetchTrainStatusHandler(deps: Deps) {
  return async function fetchTrainStatus(event: EventBridgeEvent<string, unknown>) {
    const e = parseEvent("TrainStatusCheckRequested", event.detail);
    const { trainNumber, serviceDate, startDate } = e.payload;
    const now = deps.clock();
    const log = deps.log.child({ trainNumber, serviceDate, eventId: e.eventId, priority: e.payload.priority });

    const leaseId = newId("lse");
    const minGapMs = (e.payload.minGapSeconds ?? 60) * 1000;
    if (!(await deps.runs.acquireLease(trainNumber, serviceDate, leaseId, now, LEASE_MS, minGapMs))) {
      log.info("Train run already being fetched or fetched recently; skipped", { minGapSeconds: e.payload.minGapSeconds ?? 60 });
      return { skipped: "lease" as const };
    }
    const before = await deps.runs.get(trainNumber, serviceDate);

    // Every journey on the run, not just the ones that were due.
    const registered = await deps.runs.watchers(trainNumber, serviceDate);
    const watches = mergeWatches(registered.filter((w) => Date.parse(w.until) > Date.parse(now)), e.payload.watches);
    const journeyIds = [...new Set(watches.map((w) => w.journeyId))];
    if (!journeyIds.length) {
      await deps.runs.completeFetch(trainNumber, serviceDate, leaseId, { ...carry(before), monitoringStatus: "ENDED", note: "No journey depends on this train any more." });
      return { skipped: "no-watchers" as const };
    }

    const unavailable = async (reason: UnavailableReason, message: string, retryAfterSeconds?: number, outcome?: Partial<FetchOutcome>) => {
      await deps.runs.completeFetch(trainNumber, serviceDate, leaseId, {
        ...carry(before),
        consecutiveFailures: (before?.consecutiveFailures ?? 0) + (reason === "MINUTE_LIMIT" || reason === "MONTHLY_QUOTA" ? 0 : 1),
        lastError: `${reason}: ${message}`.slice(0, 300),
        monitoringStatus: reason === "MINUTE_LIMIT" ? "PAUSED_MINUTE_LIMIT" : reason === "MONTHLY_QUOTA" ? "PAUSED_MONTHLY_QUOTA" : "RETRYING",
        note: NOTE[reason] ?? "RailRadar didn't answer properly; trying again at the next check.",
        ...outcome,
      });
      await deps.events.publish([
        createEvent("TrainStatusUnavailable", SOURCE, {
          trainNumber, serviceDate, journeyIds, provider: deps.provider.name, reason, retryAfterSeconds,
        }, { eventId: newId("evt"), occurredAt: now }),
      ]);
      return { stored: 0, ignored: 0, unavailable: reason };
    };

    // Shared per-minute budget, counted atomically across all Lambdas.
    if (!(await deps.quota.takeSlot(now))) {
      const retryAt = deps.quota.nextMinute(now);
      log.warn("Per-minute budget full; this fetch waits for the next minute");
      return unavailable("MINUTE_LIMIT", "Fog Mode's per-minute share of RailRadar calls is used", secondsUntil(retryAt, now));
    }

    const authoritative = e.payload.authoritative === true;
    let snapshot: TrainRunSnapshot;
    const callsBefore = deps.provider.callsMade ?? 0;
    try {
      const first = watches[0]!;
      snapshot = await deps.provider.getRun({
        trainNumber, stationCode: first.stationCode, scheduledAt: first.scheduledAt, startDate: startDate ?? before?.startDate, authoritative,
      });
      if (!Number.isFinite(Date.parse(snapshot.providerUpdatedAt)) || !Number.isFinite(Date.parse(snapshot.fetchedAt))) {
        throw new ProviderError("INVALID_RESPONSE", "Provider update time is not a valid timestamp");
      }
    } catch (err) {
      const verdict = await afterCalls(deps, now, callsBefore, log);
      if (!(err instanceof ProviderError)) {
        // Unknown errors: release the lease, then let EventBridge retry and dead-letter.
        await deps.runs.completeFetch(trainNumber, serviceDate, leaseId, { ...carry(before), consecutiveFailures: (before?.consecutiveFailures ?? 0) + 1, lastError: String(err).slice(0, 300), monitoringStatus: "RETRYING" });
        throw err;
      }
      log.warn("Train status unavailable", { code: err.code, message: err.message });
      if (err.code === "RATE_LIMITED") {
        // Never retried blindly: the quota manager decides from the headers whether it's the minute or the month.
        if (verdict.monthly) return unavailable("MONTHLY_QUOTA", err.message);
        return unavailable("MINUTE_LIMIT", err.message, verdict.retryAt ? secondsUntil(verdict.retryAt, now) : 65);
      }
      return unavailable(err.code, err.message, err.retryAfterSeconds);
    }
    await afterCalls(deps, now, callsBefore, log);

    const unchanged = before?.providerUpdatedAt !== undefined && Date.parse(before.providerUpdatedAt) === Date.parse(snapshot.providerUpdatedAt);
    const older = before?.providerUpdatedAt !== undefined && Date.parse(snapshot.providerUpdatedAt) < Date.parse(before.providerUpdatedAt);
    const storedIds: string[] = [];
    let ignored = 0;
    {
      // Observation ids come from RailRadar's own update time, so an unchanged
      // update produces the same ids and nothing new is stored, while a journey
      // that joined the run since still gets the facts for its own station.
      for (const obs of snapshotToObservations(snapshot, watches)) {
        // Bad timestamps are rejected with a reason, never allowed to crash the run.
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
    }

    await deps.runs.completeFetch(trainNumber, serviceDate, leaseId, {
      lastSuccessAt: now,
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
      delayMinutes: snapshot.delayMinutes, isLive: snapshot.isLive, providerUpdatedAt: snapshot.providerUpdatedAt,
    });
    return { stored: storedIds.length, ignored, unchanged, journeys: journeyIds.length };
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

const secondsUntil = (iso: string, now: string) => Math.max(1, Math.round((Date.parse(iso) - Date.parse(now)) / 1000));

/** Count the calls just made and hand their rate-limit headers to the quota manager. Never fails the fetch. */
async function afterCalls(deps: Deps, now: string, callsBefore: number, log: Deps["log"]) {
  const calls = (deps.provider.callsMade ?? 0) - callsBefore;
  const responses = deps.provider.drainResponses?.() ?? [];
  try {
    await deps.quota.count(now, "live", calls);
    const verdict = await deps.quota.afterResponses(responses);
    const last = responses.at(-1);
    log.info("Provider calls", { calls, status: last?.status, rateLimit: last?.rateLimit });
    return verdict;
  } catch (err) {
    log.warn("Couldn't record provider calls", { error: err });
    return { monthly: false, minute: false };
  }
}

export const handler = (event: EventBridgeEvent<string, unknown>) => makeFetchTrainStatusHandler(awsDeps("fetch-train-status"))(event);
