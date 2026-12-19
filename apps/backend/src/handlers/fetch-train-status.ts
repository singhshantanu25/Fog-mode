import type { EventBridgeEvent } from "aws-lambda";
import { createEvent, parseEvent } from "@fog-mode/event-contracts";
import { invalidObservationReason, normaliseObservation } from "@fog-mode/shared";
import { LIVE_ENGINE_CONFIG } from "../domain/live-config";
import { newId } from "../lib/ids";
import { snapshotToObservations } from "../providers/normalise";
import { ProviderError } from "../providers/types";
import { awsDeps, type Deps } from "../services/deps";
import { istMonth } from "../services/train-lookup";

const SOURCE = "fog-mode.train-status" as const;

/**
 * fetchTrainStatus + normalizeTrainUpdate. One provider call per train run,
 * shared by every journey watching it. Observations are validated, checked
 * for duplicates and ordering, and written with a conditional put. Provider
 * failures become TrainStatusUnavailable so the risk engine can judge the
 * data as ageing instead of the journey silently going quiet.
 */
export function makeFetchTrainStatusHandler(deps: Deps) {
  return async function fetchTrainStatus(event: EventBridgeEvent<string, unknown>) {
    const e = parseEvent("TrainStatusCheckRequested", event.detail);
    const { trainNumber, serviceDate, startDate, watches } = e.payload;
    const journeyIds = [...new Set(watches.map((w) => w.journeyId))];
    const now = deps.clock();
    const log = deps.log.child({ trainNumber, serviceDate, eventId: e.eventId });

    let snapshot;
    const callsBefore = deps.provider.callsMade ?? 0;
    try {
      // All watches of a run share a train and date; the first one's station and time pick the run.
      const first = watches[0]!;
      snapshot = await deps.provider
        .getRun({ trainNumber, stationCode: first.stationCode, scheduledAt: first.scheduledAt, startDate })
        .finally(() => countLiveCalls(deps, now, (deps.provider.callsMade ?? 0) - callsBefore, log));
      if (!Number.isFinite(Date.parse(snapshot.providerUpdatedAt)) || !Number.isFinite(Date.parse(snapshot.fetchedAt))) {
        throw new ProviderError("INVALID_RESPONSE", "Provider update time is not a valid timestamp");
      }
    } catch (err) {
      if (!(err instanceof ProviderError)) throw err; // unknown errors retry, then go to the DLQ
      log.warn("Train status unavailable", { code: err.code, message: err.message });
      await deps.events.publish([
        createEvent("TrainStatusUnavailable", SOURCE, {
          trainNumber, serviceDate, journeyIds, provider: deps.provider.name, reason: err.code, retryAfterSeconds: err.retryAfterSeconds,
        }, { eventId: newId("evt"), occurredAt: now }),
      ]);
      return { stored: 0, ignored: 0, unavailable: err.code };
    }

    const candidates = snapshotToObservations(snapshot, watches);
    const storedIds: string[] = [];
    let ignored = 0;
    for (const obs of candidates) {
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
    await deps.events.publish([
      createEvent("TrainStatusUpdated", SOURCE, {
        trainNumber, serviceDate, observationIds: storedIds, journeyIds, provider: snapshot.provider, providerUpdatedAt: snapshot.providerUpdatedAt,
      }, { eventId: newId("evt"), occurredAt: now }),
    ]);
    log.info("Train status fetched", { provider: snapshot.provider, stored: storedIds.length, ignored, delayMinutes: snapshot.delayMinutes, isLive: snapshot.isLive, providerUpdatedAt: snapshot.providerUpdatedAt });
    return { stored: storedIds.length, ignored };
  };
}

/** Add this run's provider calls to the month's tally. A failed count never stops monitoring. */
async function countLiveCalls(deps: Deps, now: string, calls: number, log: Deps["log"]) {
  if (calls <= 0) return;
  try {
    const month = istMonth(now);
    const totals = await deps.cache.countCalls(month, "live", calls);
    log.info("Provider calls this month", { month, ...totals });
  } catch (err) {
    log.warn("Couldn't record provider calls", { error: err });
  }
}

export const handler = (event: EventBridgeEvent<string, unknown>) => makeFetchTrainStatusHandler(awsDeps("fetch-train-status"))(event);
