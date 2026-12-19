import { createEvent } from "@fog-mode/event-contracts";
import { planTrainChecks } from "../domain/monitoring";
import { shouldComplete } from "../domain/journey";
import { newId } from "../lib/ids";
import { ConflictError, type JourneyRecord } from "../repositories/types";
import { awsDeps, type Deps } from "../services/deps";

const SOURCE = "fog-mode.dispatcher" as const;
/** Per shard per run; anything left over is picked up two minutes later. */
const BATCH = 100;
/** Claim window: a dispatched journey isn't dispatched again for this long. */
const CLAIM_MINUTES = 4;

/**
 * dispatchMonitoringJobs, run by EventBridge Scheduler every 2 minutes.
 * Queries the sparse dueForCheck index (no scans), claims each due journey by
 * moving its nextCheckAt forward with an optimistic-lock write, then emits one
 * TrainStatusCheckRequested per train run. Journeys whose connecting train
 * has left are marked COMPLETED instead.
 */
export function makeDispatchHandler(deps: Deps) {
  return async function dispatch(): Promise<{ due: number; checks: number; completed: number }> {
    const now = deps.clock();
    const claimUntil = new Date(Date.parse(now) + CLAIM_MINUTES * 60_000).toISOString();
    const claimed: JourneyRecord[] = [];
    let completed = 0;
    let due = 0;
    for (let shard = 0; shard < deps.shards; shard++) {
      const records = await deps.journeys.listDue(shard, now, BATCH);
      due += records.length;
      for (const r of records) {
        try {
          if (shouldComplete(r.journey, now, r.lastAssessment?.departure?.planned)) {
            await deps.journeys.save({ ...r, journey: { ...r.journey, status: "COMPLETED", updatedAt: now }, nextCheckAt: undefined });
            await deps.events.publish([createEvent("JourneyCompleted", SOURCE, { journeyId: r.journey.id, reason: "DEPARTED" }, { eventId: newId("evt"), occurredAt: now })]);
            completed++;
            continue;
          }
          const saved = await deps.journeys.save({ ...r, nextCheckAt: claimUntil });
          claimed.push(saved);
        } catch (err) {
          if (err instanceof ConflictError) continue; // another writer got there first
          throw err;
        }
      }
    }
    const checks = planTrainChecks(claimed.map((r) => r.journey), now, (j) => claimed.find((r) => r.journey.id === j.id)?.lastAssessment?.departure?.planned);
    await deps.events.publish(
      checks.map((c) => createEvent("TrainStatusCheckRequested", SOURCE, c, { eventId: newId("evt"), occurredAt: now })),
    );
    // Journeys outside the polling window still need their freshness re-judged.
    const outside = claimed.filter((r) => !checks.some((c) => c.watches.some((w) => w.journeyId === r.journey.id)));
    if (outside.length) {
      await deps.events.publish(outside.map((r) =>
        createEvent("JourneyUpdated", SOURCE, { journeyId: r.journey.id, changes: [] }, { eventId: newId("evt"), occurredAt: now })));
    }
    deps.log.info("Dispatch run", { due, claimed: claimed.length, checks: checks.length, completed });
    return { due, checks: checks.length, completed };
  };
}

export const handler = () => makeDispatchHandler(awsDeps("dispatcher"))();
