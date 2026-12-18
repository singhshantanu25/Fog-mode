import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { z } from "zod";
import { createEvent } from "@fog-mode/event-contracts";
import { assessRisk, journeyInputSchema, latestObservation, type AlertRecord, type Journey } from "@fog-mode/shared";
import { LIVE_ENGINE_CONFIG } from "../domain/live-config";
import { assertEditable, buildJourney, changedFields } from "../domain/journey";
import { initialNextCheckAt } from "../domain/monitoring";
import type { StoredAlert } from "../domain/evaluate";
import { HttpError, fail, jsonBody, ok, zodFieldErrors } from "../lib/http";
import { newId } from "../lib/ids";
import { ConflictError, type JourneyRecord } from "../repositories/types";
import { awsDeps, type Deps } from "../services/deps";

const SOURCE = "fog-mode.api" as const;

/** What the browser sees of a stored alert: delivery internals stay server-side. */
function publicAlert(a: StoredAlert): AlertRecord {
  const { deliveryStatus: _s, providerMessageId: _m, deliveredAt: _d, deliveryError: _e, urgent: _u, ...rest } = a;
  return rest;
}

async function loadOwned(deps: Deps, id: string): Promise<JourneyRecord> {
  const r = await deps.journeys.get(id);
  if (!r || r.ownerId !== deps.ownerId) throw new HttpError(404, "We couldn't find that journey.");
  return r;
}

async function summarise(deps: Deps, r: JourneyRecord, now: string) {
  const [observations, layout, alerts] = await Promise.all([
    deps.observations.forJourney(r.journey),
    deps.layouts.get(r.journey.transferStation.code),
    deps.alerts.listByJourney(r.journey.id),
  ]);
  // Recomputed on read so freshness reflects the time of the request.
  // Reads never write: alert memory only changes in the event pipeline.
  const assessment = assessRisk({
    journey: r.journey, observations, layout, now,
    previousState: r.alertMemory?.lastState ?? null, config: LIVE_ENGINE_CONFIG,
  });
  return {
    summary: {
      journey: r.journey,
      assessment,
      latestAlert: alerts.find((a) => a.alertStatus === "SENT") && publicAlert(alerts.find((a) => a.alertStatus === "SENT")!),
      latestObservation: latestObservation(observations, "ARRIVAL_STATUS"),
      latestLocation: latestObservation(observations, "LOCATION"),
    },
    observations, layout, alerts,
  };
}

function parseJourneyInput(body: unknown) {
  const parsed = journeyInputSchema.safeParse(body);
  if (!parsed.success) throw new HttpError(422, "Some journey details need fixing.", zodFieldErrors(parsed.error.issues));
  return parsed.data;
}

const cancelSchema = z.object({ status: z.literal("CANCELLED") }).strict();
const readSchema = z.object({ alertIds: z.union([z.literal("ALL"), z.array(z.string().max(80)).max(500)]) });

export function makeApiHandler(deps: Deps) {
  return async function handle(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
    const log = deps.log.child({ requestId: event.requestContext?.requestId, route: event.routeKey });
    try {
      const now = deps.clock();
      const id = event.pathParameters?.journeyId;
      switch (event.routeKey) {
        case "GET /journeys": {
          const records = await deps.journeys.listByOwner(deps.ownerId);
          const out = await Promise.all(records.map((r) => summarise(deps, r, now)));
          return ok(out.map((o) => o.summary));
        }
        case "POST /journeys": {
          const input = parseJourneyInput(jsonBody(event));
          const journey = buildJourney(input, { id: newId("jrn"), now });
          await deps.journeys.create({ journey, ownerId: deps.ownerId, itemVersion: 0, nextCheckAt: initialNextCheckAt(journey, now) });
          await deps.events.publish([createEvent("JourneyCreated", SOURCE, { journeyId: journey.id }, { eventId: newId("evt"), occurredAt: now })]);
          log.info("Journey created", { journeyId: journey.id });
          return ok(journey, 201);
        }
        case "GET /journeys/{journeyId}": {
          const r = await loadOwned(deps, id!);
          const { summary, observations, layout, alerts } = await summarise(deps, r, now);
          return ok({ ...summary, observations, alerts: alerts.map(publicAlert), layout, activity: [] });
        }
        case "PUT /journeys/{journeyId}": {
          const r = await loadOwned(deps, id!);
          const body = jsonBody(event);
          let journey: Journey;
          if (cancelSchema.safeParse(body).success) {
            assertEditable(r.journey.status);
            journey = { ...r.journey, status: "CANCELLED", updatedAt: now };
            await deps.journeys.save({ ...r, journey, nextCheckAt: undefined });
            await deps.events.publish([createEvent("JourneyCompleted", SOURCE, { journeyId: journey.id, reason: "CANCELLED" }, { eventId: newId("evt"), occurredAt: now })]);
            return ok(journey);
          }
          assertEditable(r.journey.status);
          const input = parseJourneyInput(body);
          journey = buildJourney(input, { id: r.journey.id, now, base: r.journey });
          const changes = changedFields(r.journey, journey);
          await deps.journeys.save({ ...r, journey, nextCheckAt: initialNextCheckAt(journey, now) });
          await deps.events.publish([createEvent("JourneyUpdated", SOURCE, { journeyId: journey.id, changes }, { eventId: newId("evt"), occurredAt: now })]);
          return ok(journey);
        }
        case "DELETE /journeys/{journeyId}": {
          await loadOwned(deps, id!);
          await deps.alerts.deleteForJourney(id!);
          await deps.journeys.delete(id!);
          return ok(undefined, 204);
        }
        case "GET /journeys/{journeyId}/risk": {
          const r = await loadOwned(deps, id!);
          return ok((await summarise(deps, r, now)).summary.assessment);
        }
        case "GET /journeys/{journeyId}/alerts": {
          await loadOwned(deps, id!);
          return ok((await deps.alerts.listByJourney(id!)).map(publicAlert));
        }
        case "GET /journeys/{journeyId}/history": {
          const r = await loadOwned(deps, id!);
          const obs = await deps.observations.forJourney(r.journey);
          return ok(obs.sort((a, b) => b.observedAt.localeCompare(a.observedAt)));
        }
        case "POST /alerts/read": {
          const parsed = readSchema.safeParse(jsonBody(event));
          if (!parsed.success) throw new HttpError(422, "Send alertIds as a list or \"ALL\".", zodFieldErrors(parsed.error.issues));
          const wanted = parsed.data.alertIds === "ALL" ? null : new Set(parsed.data.alertIds);
          for (const r of await deps.journeys.listByOwner(deps.ownerId)) {
            const keys = (await deps.alerts.listByJourney(r.journey.id))
              .filter((a) => !a.readAt && (wanted === null || wanted.has(a.alertId)))
              .map((a) => a.deduplicationKey);
            if (keys.length) await deps.alerts.markRead(r.journey.id, keys, now);
          }
          return ok(undefined, 204);
        }
        default:
          throw new HttpError(404, "Unknown route.");
      }
    } catch (err) {
      if (err instanceof HttpError) return fail(err);
      if (err instanceof ConflictError) return fail(new HttpError(409, "This journey changed at the same time. Reload and try again."));
      log.error("Unhandled API error", { error: err });
      return fail(new HttpError(500, "Something went wrong on our side. Try again in a moment."));
    }
  };
}

export const handler = (event: APIGatewayProxyEventV2) => makeApiHandler(awsDeps("journey-api"))(event);
