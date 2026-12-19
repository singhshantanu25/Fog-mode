import type { Journey, RiskAssessment, TrainDataStatus, TrainObservation } from "@fog-mode/shared";
import { journeyNextCheck, nextPollAt, planJourney, refreshOpensAt, runId, runsOf, storedProviderTime, trainDataStatus, type TrainPlan } from "../domain/run-plan";
import type { TrainRunState } from "../repositories/monitoring";
import type { Deps } from "./deps";

/** A finished, deleted or edited journey stops being a watcher of its old train runs. */
export async function unregisterJourney(deps: Deps, journey: Journey): Promise<void> {
  const refs = runsOf(journey);
  try {
    await Promise.all([
      deps.runs.unregister(refs.first.trainNumber, refs.first.serviceDate, journey.id, "FIRST_TRAIN_ARRIVAL"),
      deps.runs.unregister(refs.second.trainNumber, refs.second.serviceDate, journey.id, "SECOND_TRAIN_DEPARTURE"),
    ]);
  } catch (err) {
    // The watcher record has a TTL, so a failed delete only costs a little storage.
    deps.log.warn("Couldn't remove the journey from its train runs", { journeyId: journey.id, error: err });
  }
}

export interface JourneyMonitoring {
  plans: TrainPlan[];
  runs: Map<string, TrainRunState | undefined>;
  trains: TrainDataStatus[];
  nextCheckAt?: string;
}

/** Both runs' shared state, this journey's polling plan, and what to tell the passenger about each train's data. */
export async function journeyMonitoring(
  deps: Deps,
  journey: Journey,
  assessment: RiskAssessment | undefined,
  now: string,
  observations?: TrainObservation[],
): Promise<JourneyMonitoring> {
  const refs = runsOf(journey);
  const [first, second] = await Promise.all([
    deps.runs.get(refs.first.trainNumber, refs.first.serviceDate),
    deps.runs.get(refs.second.trainNumber, refs.second.serviceDate),
  ]);
  const runs = new Map<string, TrainRunState | undefined>([
    [runId(refs.first), first],
    [runId(refs.second), second],
  ]);
  const plans = planJourney({ journey, assessment, runs: { first, second }, now, policy: deps.policy });
  const nextCheckAt = journeyNextCheck(plans, runs, now);
  const trains = plans.map((p) => {
    const run = runs.get(runId(p.run));
    const paused = run?.monitoringStatus === "PAUSED_MINUTE_LIMIT" || run?.monitoringStatus === "PAUSED_MONTHLY_QUOTA";
    return trainDataStatus(p, run, now, paused ? run?.nextPollAt : p.decision.poll ? nextPollAt(run, p.decision.everyMinutes, now) : undefined, {
      storedProviderUpdatedAt: storedProviderTime(p.run.trainNumber, observations),
      refreshOpensAt: refreshOpensAt(journey),
    });
  });
  return { plans, runs, trains, nextCheckAt };
}
