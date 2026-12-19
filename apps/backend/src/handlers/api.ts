import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { z } from "zod";
import { createEvent } from "@fog-mode/event-contracts";
import {
  assessRisk,
  findInterchanges,
  journeyInputSchema,
  latestObservation,
  planConnection,
  type AlertRecord,
  type Journey,
  type JourneyInput,
} from "@fog-mode/shared";
import { LIVE_ENGINE_CONFIG } from "../domain/live-config";
import { applyTimetable, assertEditable, buildJourney, changedFields } from "../domain/journey";
import { initialNextCheckAt } from "../domain/monitoring";
import type { StoredAlert } from "../domain/evaluate";
import { HttpError, fail, jsonBody, ok, zodFieldErrors } from "../lib/http";
import { newId } from "../lib/ids";
import { identityFrom, requireVerified } from "../lib/identity";
import { handleAccount } from "./account";
import { ConflictError, type JourneyRecord } from "../repositories/types";
import { awsDeps, type Deps } from "../services/deps";
import { lookupTrain } from "../services/train-lookup";
import { journeyMonitoring, unregisterJourney } from "../services/runs";

const SOURCE = "fog-mode.api" as const;

/** What the browser sees of a stored alert: delivery internals stay server-side. */
function publicAlert(a: StoredAlert): AlertRecord {
  const { deliveryStatus: _s, providerMessageId: _m, deliveredAt: _d, deliveryError: _e, urgent: _u, ...rest } = a;
  return rest;
}

/** A journey of the signed-in user. Another user's journey reads as missing, so ids can't be probed. */
async function loadOwned(deps: Deps, id: string, ownerId: string): Promise<JourneyRecord> {
  const r = await deps.journeys.get(id);
  if (!r || r.ownerId !== ownerId) throw new HttpError(404, "We couldn't find that journey.");
  return r;
}

async function summarise(deps: Deps, r: JourneyRecord, now: string) {
  const [observations, layout, alerts, monitoring] = await Promise.all([
    deps.observations.forJourney(r.journey),
    deps.layouts.get(r.journey.transferStation.code),
    deps.alerts.listByJourney(r.journey.id),
    journeyMonitoring(deps, r.journey, r.lastAssessment, now),
  ]);
  // Recomputed on read so freshness reflects the time of the request.
  // Reads never write: alert memory only changes in the event pipeline.
  const firstPlan = monitoring.plans.find((p) => p.role === "FIRST");
  const assessment = assessRisk({
    journey: r.journey, observations, layout, now,
    previousState: r.alertMemory?.lastState ?? null, config: LIVE_ENGINE_CONFIG,
    pollIntervalMinutes: firstPlan?.decision.poll ? firstPlan.decision.everyMinutes : undefined,
  });
  const live = r.journey.status === "MONITORING";
  return {
    summary: {
      journey: r.journey,
      assessment,
      // Per-train data freshness and monitoring state: RailRadar's own update time,
      // Fog Mode's last fetch, the age, and the next planned check.
      dataStatus: live ? monitoring.trains : monitoring.trains.map((t) => ({ ...t, monitoringStatus: "ENDED" as const, nextCheckAt: undefined })),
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

/** Look up a train for a journey, naming the form field if it's unknown. */
async function lookupFor(deps: Deps, now: string, trainNumber: string, field: "firstTrainNumber" | "secondTrainNumber") {
  try {
    return await lookupTrain({ cache: deps.cache, source: deps.schedules!, now, limits: deps.lookupLimits, quota: deps.quota }, trainNumber);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) throw new HttpError(422, err.message, { [field]: err.fieldErrors?.trainNumber ?? err.message });
    throw err;
  }
}

/**
 * Build the journey and, when timetables are available, check it against
 * both trains' timetables: stations must be on the routes in the right
 * order, and the times come from the timetables, not from the form.
 */
async function verifiedJourney(deps: Deps, input: JourneyInput, ctx: { id: string; now: string; base?: Journey }): Promise<Journey> {
  const journey = forAccount(buildJourney(input, ctx), input);
  if (!deps.schedules) return journey; // local mock provider only
  if (!input.journeyDate) throw new HttpError(422, "Pick the date you travel.", { journeyDate: "Pick the date you travel" });
  const [first, second] = await Promise.all([
    lookupFor(deps, ctx.now, input.firstTrainNumber, "firstTrainNumber"),
    lookupFor(deps, ctx.now, input.secondTrainNumber, "secondTrainNumber"),
  ]);
  const { plan, issues } = planConnection({
    first: first.schedule,
    second: second.schedule,
    boardingCode: input.boardingStationCode,
    transferCode: input.transferStationCode,
    destinationCode: input.destinationStationCode,
    journeyDate: input.journeyDate,
  });
  if (!plan) {
    const fieldErrors: Record<string, string> = {};
    for (const i of issues) fieldErrors[i.field] ??= i.message;
    throw new HttpError(422, issues[0]?.message ?? "This connection doesn't match the timetables.", fieldErrors);
  }
  if (!ctx.base && Date.parse(plan.secondDeparture) < Date.parse(ctx.now)) {
    throw new HttpError(422, "By the timetable, this connection has already left. Pick a later date.", { journeyDate: "This connection has already left" });
  }
  return applyTimetable(journey, { first: first.schedule, second: second.schedule, plan, provider: deps.schedules.name, checkedAt: ctx.now });
}

/**
 * Alerts for a signed-in journey go to the owner's verified account email,
 * looked up when they're sent. Any address or phone number in the request is
 * ignored, and SMS stays off (it isn't set up).
 */
function forAccount(journey: Journey, input: JourneyInput): Journey {
  return {
    ...journey,
    preferences: {
      ...journey.preferences,
      notifications: { emailEnabled: input.emailEnabled, toAccount: true, smsEnabled: false, smsConsent: false },
    },
  };
}

const trainParam = z.string().regex(/^\d{5}$/);
/** A train run is fetched by hand at most this often (seconds), however many people press refresh. */
const MANUAL_MIN_GAP_S = 180;

const cancelSchema = z.object({ status: z.literal("CANCELLED") }).strict();
const readSchema = z.object({ alertIds: z.union([z.literal("ALL"), z.array(z.string().max(80)).max(500)]) });

export function makeApiHandler(deps: Deps) {
  return async function handle(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
    const log = deps.log.child({ requestId: event.requestContext?.requestId, route: event.routeKey });
    try {
      const now = deps.clock();
      const id = event.pathParameters?.journeyId;
      // Who's asking comes only from the verified token, never the request.
      const me = requireVerified(identityFrom(event));
      const owner = me.userId;
      const account = await handleAccount(deps, me, event);
      if (account) return account;
      switch (event.routeKey) {
        case "GET /journeys": {
          const records = await deps.journeys.listByOwner(owner);
          const out = await Promise.all(records.map((r) => summarise(deps, r, now)));
          return ok(out.map((o) => o.summary));
        }
        case "POST /journeys": {
          const input = parseJourneyInput(jsonBody(event));
          const journey = await verifiedJourney(deps, input, { id: newId("jrn"), now });
          await deps.journeys.create({ journey, ownerId: owner, itemVersion: 0, nextCheckAt: initialNextCheckAt(journey, now) });
          await deps.events.publish([createEvent("JourneyCreated", SOURCE, { journeyId: journey.id }, { eventId: newId("evt"), occurredAt: now })]);
          log.info("Journey created", { journeyId: journey.id });
          return ok(journey, 201);
        }
        case "GET /journeys/{journeyId}": {
          const r = await loadOwned(deps, id!, owner);
          const { summary, observations, layout, alerts } = await summarise(deps, r, now);
          return ok({ ...summary, observations, alerts: alerts.map(publicAlert), layout, activity: [] });
        }
        case "PUT /journeys/{journeyId}": {
          const r = await loadOwned(deps, id!, owner);
          const body = jsonBody(event);
          let journey: Journey;
          if (cancelSchema.safeParse(body).success) {
            assertEditable(r.journey.status);
            journey = { ...r.journey, status: "CANCELLED", updatedAt: now };
            await deps.journeys.save({ ...r, journey, nextCheckAt: undefined });
            await unregisterJourney(deps, r.journey);
            await deps.events.publish([createEvent("JourneyCompleted", SOURCE, { journeyId: journey.id, reason: "CANCELLED" }, { eventId: newId("evt"), occurredAt: now })]);
            return ok(journey);
          }
          assertEditable(r.journey.status);
          const input = parseJourneyInput(body);
          journey = await verifiedJourney(deps, input, { id: r.journey.id, now, base: r.journey });
          const changes = changedFields(r.journey, journey);
          await deps.journeys.save({ ...r, journey, nextCheckAt: initialNextCheckAt(journey, now) });
          // Trains or dates may have changed: it re-registers on its next dispatch.
          if (changes.length) await unregisterJourney(deps, r.journey);
          await deps.events.publish([createEvent("JourneyUpdated", SOURCE, { journeyId: journey.id, changes }, { eventId: newId("evt"), occurredAt: now })]);
          return ok(journey);
        }
        case "DELETE /journeys/{journeyId}": {
          const gone = await loadOwned(deps, id!, owner);
          await unregisterJourney(deps, gone.journey);
          await deps.alerts.deleteForJourney(id!);
          await deps.journeys.delete(id!);
          return ok(undefined, 204);
        }
        case "GET /journeys/{journeyId}/risk": {
          const r = await loadOwned(deps, id!, owner);
          return ok((await summarise(deps, r, now)).summary.assessment);
        }
        case "POST /journeys/{journeyId}/refresh": {
          // Manual refresh: one quota-checked fetch per train run, shared with
          // everyone on it, and never more often than every 3 minutes per run.
          const r = await loadOwned(deps, id!, owner);
          if (r.journey.status !== "MONITORING") throw new HttpError(409, "This journey isn't being monitored any more, so there's nothing to refresh.");
          const m = await journeyMonitoring(deps, r.journey, r.lastAssessment, now);
          const wanted = m.plans.filter((p) => p.decision.poll);
          if (!wanted.length) {
            throw new HttpError(409, m.plans[0]!.decision.tier === "far" ? "Live checks haven't started for this journey yet." : "Neither train needs checking any more.");
          }
          const permit = await deps.quota.permit("MANUAL", now);
          if (!permit.allowed) throw new HttpError(429, permit.note ?? "A manual refresh isn't possible right now.");
          const requested: string[] = [];
          const recent: string[] = [];
          for (const p of wanted) {
            const run = m.runs.get(`${p.run.trainNumber}#${p.run.serviceDate}`);
            if (run?.lastAttemptAt && Date.parse(now) - Date.parse(run.lastAttemptAt) < MANUAL_MIN_GAP_S * 1000) {
              recent.push(p.run.trainNumber);
              continue;
            }
            await deps.runs.register(p.run.trainNumber, p.run.serviceDate, p.watcher);
            const { until: _u, ...watch } = p.watcher;
            await deps.events.publish([createEvent("TrainStatusCheckRequested", SOURCE, {
              trainNumber: p.run.trainNumber, serviceDate: p.run.serviceDate, ...(p.run.startDate ? { startDate: p.run.startDate } : {}),
              watches: [watch], priority: "MANUAL", minGapSeconds: MANUAL_MIN_GAP_S,
            }, { eventId: newId("evt"), occurredAt: now })]);
            requested.push(p.run.trainNumber);
          }
          log.info("Manual refresh", { journeyId: r.journey.id, requested, recent });
          return ok({
            requested,
            recent,
            message: requested.length
              ? "Asking RailRadar for the latest update now."
              : "Both trains were checked in the last 3 minutes, so Fog Mode is using that update.",
          }, 202);
        }
        case "GET /journeys/{journeyId}/alerts": {
          await loadOwned(deps, id!, owner);
          return ok((await deps.alerts.listByJourney(id!)).map(publicAlert));
        }
        case "GET /journeys/{journeyId}/history": {
          const r = await loadOwned(deps, id!, owner);
          const obs = await deps.observations.forJourney(r.journey);
          return ok(obs.sort((a, b) => b.observedAt.localeCompare(a.observedAt)));
        }
        case "GET /trains/{trainNumber}": {
          if (!deps.schedules) throw new HttpError(503, "Train lookups need the RailRadar provider, which isn't set up here.");
          const result = await lookupTrain({ cache: deps.cache, source: deps.schedules, now, limits: deps.lookupLimits, quota: deps.quota }, event.pathParameters?.trainNumber ?? "");
          return ok(result);
        }
        case "GET /connections": {
          // Interchange suggestions and, with a date, the exact plan.
          if (!deps.schedules) throw new HttpError(503, "Train lookups need the RailRadar provider, which isn't set up here.");
          const q = event.queryStringParameters ?? {};
          if (!trainParam.safeParse(q.first).success || !trainParam.safeParse(q.second).success) {
            throw new HttpError(422, "Send first and second as 5-digit train numbers.");
          }
          const [first, second] = await Promise.all([lookupFor(deps, now, q.first!, "firstTrainNumber"), lookupFor(deps, now, q.second!, "secondTrainNumber")]);
          const interchanges = findInterchanges(first.schedule, second.schedule, q.boarding?.toUpperCase());
          const planned =
            q.boarding && q.transfer && q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date)
              ? planConnection({ first: first.schedule, second: second.schedule, boardingCode: q.boarding, transferCode: q.transfer, destinationCode: q.destination, journeyDate: q.date })
              : undefined;
          return ok({ interchanges, plan: planned?.plan, issues: planned?.issues ?? [] });
        }
        case "POST /alerts/read": {
          const parsed = readSchema.safeParse(jsonBody(event));
          if (!parsed.success) throw new HttpError(422, "Send alertIds as a list or \"ALL\".", zodFieldErrors(parsed.error.issues));
          const wanted = parsed.data.alertIds === "ALL" ? null : new Set(parsed.data.alertIds);
          for (const r of await deps.journeys.listByOwner(owner)) {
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
