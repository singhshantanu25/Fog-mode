import type { EventBridgeEvent } from "aws-lambda";
import { parseEvent } from "@fog-mode/event-contracts";
import { awsDeps, type Deps } from "../services/deps";
import { evaluateJourney } from "../services/connection";

const TRIGGERS = ["JourneyCreated", "JourneyUpdated", "TrainStatusUpdated", "TrainStatusUnavailable"] as const;

/** calculateRisk + evaluateAlert for every journey an event concerns. */
export function makeEvaluateConnectionHandler(deps: Deps) {
  return async function evaluate(event: EventBridgeEvent<string, unknown>) {
    const e = parseEvent(TRIGGERS, event.detail);
    const p = e.payload as { journeyId?: string; journeyIds?: string[]; retryAfterSeconds?: number };
    const ids = p.journeyIds ?? (p.journeyId ? [p.journeyId] : []);
    const trigger = e.eventType === "TrainStatusUpdated" ? "observation" : e.eventType === "TrainStatusUnavailable" ? "monitoring-tick" : "journey-change";
    const results: Record<string, string> = {};
    for (const id of ids) {
      results[id] = await evaluateJourney(deps, id, { trigger, retryAfterSeconds: p.retryAfterSeconds });
    }
    return results;
  };
}

export const handler = (event: EventBridgeEvent<string, unknown>) => makeEvaluateConnectionHandler(awsDeps("evaluate-connection"))(event);
