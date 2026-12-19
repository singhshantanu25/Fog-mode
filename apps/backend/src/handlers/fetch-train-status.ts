import type { EventBridgeEvent } from "aws-lambda";
import { parseEvent } from "@fog-mode/event-contracts";
import { newId } from "../lib/ids";
import { awsDeps, type Deps } from "../services/deps";
import { LEASE_MS, fetchRunWithLease } from "../services/fetch-run";

/**
 * The scheduled path: fetchTrainStatus + normalizeTrainUpdate for ONE train
 * run, shared by every journey that depends on it (see services/fetch-run).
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
    // Unknown errors are rethrown so EventBridge retries and dead-letters them.
    const r = await fetchRunWithLease(deps, {
      trainNumber, serviceDate, startDate, leaseId, watches: e.payload.watches,
      authoritative: e.payload.authoritative === true, trigger: e.payload.priority === "MANUAL" ? "REFRESH" : "SCHEDULED",
    });
    if (r.kind === "NO_WATCHERS") return { skipped: "no-watchers" as const };
    if (r.kind === "UNAVAILABLE") return { stored: 0, ignored: 0, unavailable: r.reason };
    return { stored: r.stored, ignored: r.ignored, unchanged: r.unchanged, journeys: r.journeyIds.length };
  };
}

export const handler = (event: EventBridgeEvent<string, unknown>) => makeFetchTrainStatusHandler(awsDeps("fetch-train-status"))(event);
