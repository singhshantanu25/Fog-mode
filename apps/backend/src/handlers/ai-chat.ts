import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { z } from "zod";
import { assessRisk } from "@fog-mode/shared";
import { MAX_QUESTION_CHARS, answerQuestion } from "../ai/assistant";
import { LIVE_ENGINE_CONFIG } from "../domain/live-config";
import { HttpError, fail, jsonBody, ok, zodFieldErrors } from "../lib/http";
import { newId } from "../lib/ids";
import { identityFrom, requireVerified } from "../lib/identity";
import { awsDeps, type Deps } from "../services/deps";
import { journeyMonitoring } from "../services/runs";

/** What the conversation was already told about each train's data; the client keeps it between turns. */
const contextSchema = z.object({
  journeyId: z.string().min(1).max(80),
  trains: z.record(
    z.string().regex(/^[0-9A-Za-z]{1,10}$/),
    z.object({
      version: z.string().max(40).optional(),
      freshness: z.enum(["FRESH", "RECENT", "STALE", "UNAVAILABLE"]),
      ageMinutes: z.number().int().min(0).max(100_000).nullable(),
      disclosedAt: z.string().max(40),
    }),
  ).refine((t) => Object.keys(t).length <= 4, "Too many trains"),
});

const bodySchema = z.object({
  journeyId: z.string().min(1).max(80),
  message: z.string().trim().min(1, "Type a question").max(MAX_QUESTION_CHARS, `Keep questions under ${MAX_QUESTION_CHARS} characters`),
  context: contextSchema.optional(),
});

/** POST /ai/chat: Gemini explains the engine's current assessment. */
export function makeAiChatHandler(deps: Deps) {
  return async function chat(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
    const log = deps.log.child({ requestId: event.requestContext?.requestId });
    try {
      const me = requireVerified(identityFrom(event));
      const parsed = bodySchema.safeParse(jsonBody(event));
      if (!parsed.success) throw new HttpError(422, "Check your question.", zodFieldErrors(parsed.error.issues));
      const record = await deps.journeys.get(parsed.data.journeyId);
      if (!record || record.ownerId !== me.userId) throw new HttpError(404, "We couldn't find that journey.");
      const now = deps.clock();
      const [observations, layout, monitoring, recovery] = await Promise.all([
        deps.observations.forJourney(record.journey),
        deps.layouts.get(record.journey.transferStation.code),
        journeyMonitoring(deps, record.journey, record.lastAssessment, now),
        // The stored recovery result only: an assistant message never starts a RailRadar search.
        deps.recovery.latest(record.journey.id),
      ]);
      const firstPlan = monitoring.plans.find((p) => p.role === "FIRST");
      const assessment = assessRisk({
        journey: record.journey, observations, layout, now,
        previousState: record.alertMemory?.lastState ?? null, config: LIVE_ENGINE_CONFIG,
        pollIntervalMinutes: firstPlan?.decision.poll ? firstPlan.decision.everyMinutes : undefined,
      });
      const reply = await answerQuestion({
        journey: record.journey, assessment, question: parsed.data.message, model: deps.model, id: newId("msg"), now,
        trains: monitoring.trains, context: parsed.data.context, config: LIVE_ENGINE_CONFIG, recovery,
      });
      log.info("Assistant answered", { journeyId: record.journey.id, model: deps.model.model, state: assessment.state, kind: reply.questionKind, disclosed: Boolean(reply.freshnessDisclosure),
        toolSelection: reply.toolSelection, toolCalls: reply.toolCalls, recoveryOutcome: recovery?.outcome ?? null });
      return ok(reply);
    } catch (err) {
      if (err instanceof HttpError) return fail(err);
      log.error("Assistant failed", { error: err });
      // No canned fallback answer: a made-up reply would look like the real thing.
      return fail(new HttpError(502, "The assistant can't answer right now. Your connection status on the journey page is still current."));
    }
  };
}

export const handler = (event: APIGatewayProxyEventV2) => makeAiChatHandler(awsDeps("ai-assistant"))(event);
