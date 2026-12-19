import { createEvent, type DomainEvent } from "@fog-mode/event-contracts";
import { PRIORITY_ORDER, type PollPriority } from "@fog-mode/shared";
import { shouldComplete } from "../domain/journey";
import { planJourney, runDue, runId, runsOf, nextPollAt, type RunRef, type TrainPlan } from "../domain/run-plan";
import { newId } from "../lib/ids";
import type { RunWatcher, TrainRunState } from "../repositories/monitoring";
import { ConflictError, type JourneyRecord } from "../repositories/types";
import { awsDeps, type Deps } from "../services/deps";
import { unregisterJourney } from "../services/runs";

const SOURCE = "fog-mode.dispatcher" as const;
/** Per shard per run; anything left over is picked up two minutes later. */
const BATCH = 100;
/** Claim window: a dispatched journey isn't dispatched again for this long. */
const CLAIM_MINUTES = 4;

interface RunGroup {
  run: RunRef;
  state?: TrainRunState;
  plans: Array<{ plan: TrainPlan; record: JourneyRecord }>;
}

/**
 * dispatchMonitoringJobs, run by EventBridge Scheduler every 2 minutes.
 *
 * 1. Query the sparse dueForCheck index (no scans) and claim each due
 *    journey with an optimistic-lock write. Journeys whose connecting train
 *    has left are completed and leave the train-run registry.
 * 2. Plan each journey's two trains independently (adaptive polling).
 * 3. Register each journey as a watcher of its two train runs.
 * 4. Group by train run: one run is fetched once, for every journey on it.
 *    A run that was fetched recently enough for all of them is not fetched
 *    again: its last observation is reused and the journeys re-evaluated.
 * 5. Ask the quota manager before each fetch; a refused run is marked
 *    paused, and its journeys are told why.
 */
export function makeDispatchHandler(deps: Deps) {
  return async function dispatch(): Promise<{ due: number; checks: number; reused: number; held: number; completed: number }> {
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
            await unregisterJourney(deps, r.journey);
            await deps.events.publish([createEvent("JourneyCompleted", SOURCE, { journeyId: r.journey.id, reason: "DEPARTED" }, { eventId: newId("evt"), occurredAt: now })]);
            completed++;
            continue;
          }
          claimed.push(await deps.journeys.save({ ...r, nextCheckAt: claimUntil }));
        } catch (err) {
          if (err instanceof ConflictError) continue; // another writer got there first
          throw err;
        }
      }
    }
    if (!claimed.length) {
      deps.log.info("Dispatch run", { due, claimed: 0, completed });
      return { due, checks: 0, reused: 0, held: 0, completed };
    }

    // Run states, read once per run for this pass.
    const states = new Map<string, TrainRunState | undefined>();
    const stateOf = async (ref: RunRef) => {
      const id = runId(ref);
      if (!states.has(id)) states.set(id, await deps.runs.get(ref.trainNumber, ref.serviceDate));
      return states.get(id);
    };
    const quotaSnap = await deps.quota.snapshot(now);

    // First pass without quota pressure, to estimate the calls the active runs need.
    const plansFor = async (r: JourneyRecord, quotaFactor: number) => {
      const refs = runsOf(r.journey);
      const first = await stateOf(refs.first);
      const second = await stateOf(refs.second);
      return planJourney({ journey: r.journey, assessment: r.lastAssessment, runs: { first, second }, now, policy: deps.policy, quotaFactor });
    };
    let projected = 0;
    for (const r of claimed) {
      for (const p of await plansFor(r, 1)) {
        if (!p.decision.poll) continue;
        projected += Math.max(1, p.watcher.until ? (Date.parse(p.watcher.until) - Date.parse(now) - 120 * 60_000) / 60_000 / p.decision.everyMinutes : 1);
      }
    }
    const factor = deps.quota.pressureFactor(projected, quotaSnap);

    const groups = new Map<string, RunGroup>();
    for (const r of claimed) {
      for (const plan of await plansFor(r, factor)) {
        if (!plan.decision.poll) continue;
        await deps.runs.register(plan.run.trainNumber, plan.run.serviceDate, plan.watcher);
        const id = runId(plan.run);
        const g = groups.get(id) ?? { run: plan.run, state: states.get(id), plans: [] };
        g.run.startDate ??= plan.run.startDate;
        g.plans.push({ plan, record: r });
        groups.set(id, g);
      }
    }

    const events: DomainEvent[] = [];
    const meta = () => ({ eventId: newId("evt"), occurredAt: now });
    const reevaluate = new Set<string>();
    let checks = 0;
    let reused = 0;
    let held = 0;
    for (const g of groups.values()) {
      const every = Math.min(...g.plans.map((x) => x.plan.decision.everyMinutes));
      const priority = g.plans.map((x) => x.plan.decision.priority).reduce<PollPriority>((a, b) => (PRIORITY_ORDER[b] > PRIORITY_ORDER[a] ? b : a), "LOW");
      const journeyIds = [...new Set(g.plans.map((x) => x.record.journey.id))];
      const { trainNumber, serviceDate } = g.run;

      if (!runDue(g.state, every, now)) {
        // Fetched recently enough for every journey on it: reuse that observation.
        reused++;
        journeyIds.forEach((id) => reevaluate.add(id));
        await deps.runs.setSchedule(trainNumber, serviceDate, { nextPollAt: nextPollAt(g.state, every, now), everyMinutes: every, priority, monitoringStatus: "ACTIVE", note: undefined });
        continue;
      }

      const permit = await deps.quota.permit(priority, now, quotaSnap);
      if (!permit.allowed) {
        held++;
        const status = permit.reason === "MINUTE_LIMIT" ? "PAUSED_MINUTE_LIMIT" : "PAUSED_MONTHLY_QUOTA";
        await deps.runs.setSchedule(trainNumber, serviceDate, { nextPollAt: permit.retryAt, everyMinutes: every, priority, monitoringStatus: status, note: permit.note });
        events.push(createEvent("TrainStatusUnavailable", SOURCE, {
          trainNumber, serviceDate, journeyIds, provider: deps.provider.name,
          reason: permit.reason === "MINUTE_LIMIT" ? "MINUTE_LIMIT" : "MONTHLY_QUOTA",
          retryAfterSeconds: permit.retryAt ? Math.max(60, Math.round((Date.parse(permit.retryAt) - Date.parse(now)) / 1000)) : undefined,
        }, meta()));
        deps.log.warn("Train run held back by the quota manager", { trainNumber, serviceDate, priority, reason: permit.reason, remaining: permit.remaining, basis: permit.basis });
        continue;
      }

      // Every journey registered on this run is served by this one fetch.
      const registered = await deps.runs.watchers(trainNumber, serviceDate);
      const watches = mergeWatches(registered.filter((w) => Date.parse(w.until) > Date.parse(now)), g.plans.map((x) => x.plan.watcher));
      checks++;
      await deps.runs.setSchedule(trainNumber, serviceDate, { nextPollAt: new Date(Date.parse(now) + every * 60_000).toISOString(), everyMinutes: every, priority, monitoringStatus: "ACTIVE", note: undefined });
      events.push(createEvent("TrainStatusCheckRequested", SOURCE, {
        trainNumber, serviceDate, ...(g.run.startDate ? { startDate: g.run.startDate } : {}),
        watches: watches.map(({ until: _u, ...w }) => w),
        priority,
        authoritative: wantsAuthoritative(deps, g, priority, now),
        // A duplicate request inside most of the interval is skipped by the run lease.
        minGapSeconds: Math.max(60, Math.round(every * 60 - 45)),
      }, meta()));
    }
    for (const id of reevaluate) {
      events.push(createEvent("JourneyUpdated", SOURCE, { journeyId: id, changes: [] }, meta()));
    }
    // Journeys with nothing to poll right now still need their freshness re-judged.
    for (const r of claimed) {
      const polled = [...groups.values()].some((g) => g.plans.some((x) => x.record.journey.id === r.journey.id));
      if (!polled) events.push(createEvent("JourneyUpdated", SOURCE, { journeyId: r.journey.id, changes: [] }, meta()));
    }
    await deps.events.publish(events);
    deps.log.info("Dispatch run", { due, claimed: claimed.length, runs: groups.size, checks, reused, held, completed, quotaRemaining: quotaSnap.remaining, quotaBasis: quotaSnap.basis, pressure: factor });
    return { due, checks, reused, held, completed };
  };
}

function mergeWatches(a: RunWatcher[], b: RunWatcher[]): RunWatcher[] {
  const out = new Map<string, RunWatcher>();
  for (const w of [...a, ...b]) out.set(`${w.journeyId}#${w.role}`, w);
  return [...out.values()].slice(0, 200);
}

/**
 * RailRadar's cache bypass, only for a CRITICAL poll of a connection that is
 * at risk while RailRadar's own data is old, at most once per gap per run.
 */
function wantsAuthoritative(deps: Deps, g: RunGroup, priority: PollPriority, now: string): boolean {
  const a = deps.policy.authoritative;
  if (!a.enabled || priority !== "CRITICAL") return false;
  const risky = g.plans.some((x) => x.record.lastAssessment?.state === "AT_RISK" || x.record.lastAssessment?.state === "CRITICAL");
  if (!risky) return false;
  const s = g.state;
  if (!s?.providerUpdatedAt) return false;
  const age = (Date.parse(now) - Date.parse(s.providerUpdatedAt)) / 60_000;
  if (age < a.minProviderAgeMinutes) return false;
  if (s.lastAuthoritativeAt && Date.parse(now) - Date.parse(s.lastAuthoritativeAt) < a.minGapMinutes * 60_000) return false;
  return true;
}

export const handler = () => makeDispatchHandler(awsDeps("dispatcher"))();
