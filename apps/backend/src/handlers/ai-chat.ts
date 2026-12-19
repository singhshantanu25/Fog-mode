import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { z } from "zod";
import { assessRisk } from "@fog-mode/shared";
import { MAX_QUESTION_CHARS, answerQuestion } from "../ai/assistant";
import { LIVE_ENGINE_CONFIG } from "../domain/live-config";
import { HttpError, fail, jsonBody, ok, zodFieldErrors } from "../lib/http";
import { newId } from "../lib/ids";
import { identityFrom, requireVerified } from "../lib/identity";
import { awsDeps, type Deps } from "../services/deps";

const bodySchema = z.object({
  journeyId: z.string().min(1).max(80),
  message: z.string().trim().min(1, "Type a question").max(MAX_QUESTION_CHARS, `Keep questions under ${MAX_QUESTION_CHARS} characters`),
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
      const [observations, layout] = await Promise.all([
        deps.observations.forJourney(record.journey),
        deps.layouts.get(record.journey.transferStation.code),
      ]);
      const assessment = assessRisk({
        journey: record.journey, observations, layout, now,
        previousState: record.alertMemory?.lastState ?? null, config: LIVE_ENGINE_CONFIG,
      });
      const reply = await answerQuestion({ journey: record.journey, assessment, question: parsed.data.message, model: deps.model, id: newId("msg"), now, config: LIVE_ENGINE_CONFIG });
      log.info("Assistant answered", { journeyId: record.journey.id, model: deps.model.model, state: assessment.state });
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
