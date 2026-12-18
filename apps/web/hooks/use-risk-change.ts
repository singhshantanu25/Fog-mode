"use client";

import { useEffect, useState } from "react";
import { RISK_ORDER, type RiskAssessment, type RiskState } from "@fog-mode/shared";

/**
 * Notices when a journey's risk state changes while you are looking at it,
 * and explains the change from the engine's own inputs: delay, platform
 * change time, data freshness, station delay and the resulting buffer.
 */

interface Snapshot {
  state: RiskState;
  buffer: number;
  delay: number;
  transfer: number;
  stationDelay: number;
  planning: RiskAssessment["planningArrival"];
  arrivalPf?: string;
  departurePf?: string;
}

export interface RiskTransition {
  from: RiskState;
  to: RiskState;
  at: number;
  direction: "worse" | "better";
  bufferFrom: number;
  bufferTo: number;
  causes: string[];
}

const snapshots = new Map<string, Snapshot>();
const transitions = new Map<string, RiskTransition>();

const take = (a: RiskAssessment): Snapshot => ({
  state: a.state,
  buffer: a.bufferMinutes,
  delay: a.arrival.delayMinutes,
  transfer: a.transfer.minutes,
  stationDelay: a.transfer.stationDelayMinutes ?? 0,
  planning: a.planningArrival,
  arrivalPf: a.currentArrivalPlatform,
  departurePf: a.currentDeparturePlatform,
});

function explain(prev: Snapshot, next: Snapshot): string[] {
  const causes: string[] = [];
  if (next.delay !== prev.delay) {
    causes.push(`The first train's delay ${next.delay > prev.delay ? "rose" : "fell"} from ${prev.delay} to ${next.delay} min.`);
  }
  if (next.departurePf !== prev.departurePf && next.departurePf) {
    causes.push(`The connecting train moved to platform ${next.departurePf}${prev.departurePf ? ` from ${prev.departurePf}` : ""}.`);
  }
  if (next.arrivalPf !== prev.arrivalPf && next.arrivalPf) {
    causes.push(`The first train now arrives on platform ${next.arrivalPf}${prev.arrivalPf ? ` instead of ${prev.arrivalPf}` : ""}.`);
  }
  if (next.stationDelay !== prev.stationDelay) {
    causes.push(
      next.stationDelay > prev.stationDelay
        ? `Crowding at the station adds ${next.stationDelay} min to the change.`
        : `Crowding at the station eased to ${next.stationDelay} min extra.`,
    );
  }
  if (next.transfer !== prev.transfer) {
    causes.push(`The platform change now takes ${next.transfer} min instead of ${prev.transfer}.`);
  }
  if (next.planning !== prev.planning) {
    causes.push(
      next.planning === "latest"
        ? "Updates went quiet, so the estimate now plans on the latest likely arrival."
        : "A fresh update arrived, so the estimate plans on the expected arrival again.",
    );
  }
  if (next.buffer === prev.buffer) {
    causes.push(
      next.planning === "expected"
        ? `The buffer is unchanged at ${next.buffer} min, but it now rests on fresh data, so the status is no longer held back.`
        : `The buffer is unchanged at ${next.buffer} min; the status moved because the data behind it changed.`,
    );
    return causes;
  }
  causes.push(
    next.buffer >= 0
      ? `Spare time ${next.buffer < prev.buffer ? "fell" : "rose"} from ${prev.buffer} to ${next.buffer} min.`
      : `The connection is now ${Math.abs(next.buffer)} min short (was ${prev.buffer >= 0 ? `${prev.buffer} min spare` : `${Math.abs(prev.buffer)} min short`}).`,
  );
  return causes;
}

export function useRiskChange(journeyId: string, assessment: RiskAssessment | undefined): RiskTransition | null {
  const [transition, setTransition] = useState<RiskTransition | null>(() => transitions.get(journeyId) ?? null);

  useEffect(() => {
    setTransition(transitions.get(journeyId) ?? null);
  }, [journeyId]);

  useEffect(() => {
    if (!assessment) return;
    const next = take(assessment);
    const prev = snapshots.get(journeyId);
    snapshots.set(journeyId, next);
    if (!prev || prev.state === next.state) return;
    const t: RiskTransition = {
      from: prev.state,
      to: next.state,
      at: Date.now(),
      direction: RISK_ORDER[next.state] > RISK_ORDER[prev.state] ? "worse" : "better",
      bufferFrom: prev.buffer,
      bufferTo: next.buffer,
      causes: explain(prev, next),
    };
    transitions.set(journeyId, t);
    setTransition(t);
  }, [journeyId, assessment]);

  return transition;
}

export function dismissRiskChange(journeyId: string) {
  transitions.delete(journeyId);
}
