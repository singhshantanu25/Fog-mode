import { z } from "zod";
import { istLocalToIso, type RecoveryCandidate, type RecoveryLeg } from "@fog-mode/shared";
import { ProviderError, type ProviderResponseInfo } from "./types";
import { railRadarError, readRateLimit, responseIds } from "./railradar";

/**
 * RailRadar route search, for connection recovery.
 *
 * Built only from RailRadar's published documentation (read 19 Dec 2026):
 *
 * - POST https://api.railradar.in/v1/journeys/plan
 *   (https://railradar.in/docs/plan-journey). Body: stops (2 to 6 station
 *   codes), date (YYYY-MM-DD, IST), departAfter ("HH:MM"), windowHours
 *   (1 to 24), maxTransfers (0 to 2), minTransferMinutes (15 to 480),
 *   maxItineraries (1 to 50), byCity (boolean). Answer:
 *   data.segments[].plan.direct[] (one train) and .itineraries[] (with
 *   changes), each leg carrying train, from/to with "HH:MM" and date,
 *   expectedDelayMinutes, delayKnown and reliability.
 * - GET https://api.railradar.in/v1/trains/between/{from}/{to}?date=YYYY-MM-DD
 *   (https://railradar.in/docs/trains-between-stations). Timetable only:
 *   departure/arrival "HH:MM" with day numbers counted along the train's run.
 *
 * Every request counts against the monthly quota, whatever its status, so
 * the caller must get the quota manager's permission first. Schemas are
 * lenient (unknown fields kept, most optional) and every answer is
 * validated before use. Nothing returned here is live position data.
 */

const hhmm = z.string().regex(/^\d{1,2}:\d{2}$/);
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const station = z.looseObject({ code: z.string().min(1), name: z.string().optional() });

const planLeg = z.looseObject({
  train: z.looseObject({ number: z.union([z.string(), z.number()]).transform(String), name: z.string().optional() }),
  from: z.looseObject({ code: z.string().min(1), name: z.string().optional(), departure: hhmm, date: ymd }),
  to: z.looseObject({ code: z.string().min(1), name: z.string().optional(), arrival: hhmm, date: ymd }),
  durationMinutes: z.number().nullish(),
  distanceKm: z.number().nullish(),
  expectedDelayMinutes: z.number().nullish(),
  delayKnown: z.boolean().nullish(),
  reliability: z.string().nullish(),
});

const planTransfer = z.looseObject({
  station: station.nullish(),
  waitMinutes: z.number().nullish(),
  risk: z.string().nullish(),
  connectionProbability: z.number().nullish(),
  overnightHalt: z.boolean().nullish(),
});

const planItinerary = z.looseObject({
  legs: z.array(planLeg),
  transfers: z.array(planTransfer).nullish(),
  overallRisk: z.string().nullish(),
  overallReliability: z.string().nullish(),
  recommended: z.boolean().nullish(),
});

export const planResponseSchema = z.looseObject({
  success: z.literal(true),
  data: z.looseObject({
    segments: z.array(
      z.looseObject({
        plan: z.looseObject({
          direct: z.array(planLeg).nullish(),
          itineraries: z.array(planItinerary).nullish(),
        }).nullish(),
      }),
    ),
  }),
});

const betweenEnd = z.looseObject({
  code: z.string().min(1),
  name: z.string().optional(),
  departure: hhmm.nullish(),
  arrival: hhmm.nullish(),
  day: z.number().int().nullish(),
});

export const betweenResponseSchema = z.looseObject({
  success: z.literal(true),
  data: z.looseObject({
    trains: z.array(
      z.looseObject({
        train: z.looseObject({ number: z.union([z.string(), z.number()]).transform(String), name: z.string().optional() }),
        from: betweenEnd,
        to: betweenEnd,
        duration: z.number().nullish(),
        distance: z.number().nullish(),
      }),
    ),
  }),
});

export interface PlanRequest {
  from: string;
  to: string;
  /** YYYY-MM-DD in IST. */
  date: string;
  /** "HH:MM" IST. */
  departAfter: string;
  windowHours: number;
  maxTransfers: 0 | 1 | 2;
  minTransferMinutes: number;
  maxItineraries: number;
}

/** What the recovery service needs from a route source. Implemented by RailRadar; tests pass labelled fakes. */
export interface RouteSource {
  readonly name: string;
  plan(req: PlanRequest): Promise<RecoveryCandidate[]>;
  between(from: string, to: string, date: string): Promise<RecoveryCandidate[]>;
  drainResponses(): ProviderResponseInfo[];
}

const pad = (t: string) => (t.length === 4 ? `0${t}` : t);
const at = (date: string, time: string) => istLocalToIso(`${date}T${pad(time)}`);
const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

function toLeg(l: z.infer<typeof planLeg>): RecoveryLeg {
  return {
    trainNumber: l.train.number,
    trainName: l.train.name ?? "",
    from: { code: l.from.code.toUpperCase(), name: l.from.name ?? l.from.code },
    to: { code: l.to.code.toUpperCase(), name: l.to.name ?? l.to.code },
    departure: at(l.from.date, l.from.departure),
    arrival: at(l.to.date, l.to.arrival),
    ...(l.durationMinutes != null ? { durationMinutes: l.durationMinutes } : {}),
    ...(l.distanceKm != null ? { distanceKm: l.distanceKm } : {}),
    provider: {
      ...(l.expectedDelayMinutes != null ? { expectedDelayMinutes: l.expectedDelayMinutes } : {}),
      ...(l.delayKnown != null ? { delayKnown: l.delayKnown } : {}),
      ...(l.reliability ? { reliability: l.reliability } : {}),
    },
  };
}

/** Candidates from a journeys/plan answer. Exported for tests against the documented example. */
export function candidatesFromPlan(body: z.infer<typeof planResponseSchema>): RecoveryCandidate[] {
  const out: RecoveryCandidate[] = [];
  for (const seg of body.data.segments) {
    for (const d of seg.plan?.direct ?? []) {
      const leg = toLeg(d);
      out.push({ id: `plan:${leg.trainNumber}:${leg.departure}`, source: "JOURNEY_PLAN", legs: [leg], transfers: [] });
    }
    for (const it of seg.plan?.itineraries ?? []) {
      const legs = it.legs.map(toLeg);
      if (!legs.length) continue;
      out.push({
        id: `plan:${legs.map((l) => l.trainNumber).join("+")}:${legs[0]!.departure}`,
        source: "JOURNEY_PLAN",
        legs,
        transfers: (it.transfers ?? []).map((t) => ({
          station: { code: (t.station?.code ?? "").toUpperCase(), name: t.station?.name ?? t.station?.code ?? "" },
          ...(t.waitMinutes != null ? { waitMinutes: t.waitMinutes } : {}),
          provider: {
            ...(t.risk ? { risk: t.risk } : {}),
            ...(t.connectionProbability != null ? { connectionProbability: t.connectionProbability } : {}),
            ...(t.overnightHalt != null ? { overnightHalt: t.overnightHalt } : {}),
          },
        })),
        provider: {
          ...(it.overallRisk ? { overallRisk: it.overallRisk } : {}),
          ...(it.overallReliability ? { overallReliability: it.overallReliability } : {}),
          ...(it.recommended != null ? { recommended: it.recommended } : {}),
        },
      });
    }
  }
  return out;
}

/**
 * Candidates from a trains/between answer for one boarding date. The day
 * numbers count along each train's run, so the arrival date is the boarding
 * date plus (to.day - from.day). Trains without times or day numbers are
 * left out rather than guessed. Runs-on-this-date is RailRadar's to decide
 * from the date parameter.
 */
export function candidatesFromBetween(body: z.infer<typeof betweenResponseSchema>, date: string): RecoveryCandidate[] {
  const out: RecoveryCandidate[] = [];
  for (const t of body.data.trains) {
    if (!t.from.departure || !t.to.arrival || t.from.day == null || t.to.day == null) continue;
    const leg: RecoveryLeg = {
      trainNumber: t.train.number,
      trainName: t.train.name ?? "",
      from: { code: t.from.code.toUpperCase(), name: t.from.name ?? t.from.code },
      to: { code: t.to.code.toUpperCase(), name: t.to.name ?? t.to.code },
      departure: at(date, t.from.departure),
      arrival: at(addDays(date, t.to.day - t.from.day), t.to.arrival),
      ...(t.duration != null ? { durationMinutes: t.duration } : {}),
      ...(t.distance != null ? { distanceKm: t.distance } : {}),
    };
    out.push({ id: `between:${leg.trainNumber}:${leg.departure}`, source: "TRAINS_BETWEEN", legs: [leg], transfers: [] });
  }
  return out;
}

export interface RailRadarRoutesOptions {
  baseUrl: string;
  apiKey: () => Promise<string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  clock?: () => string;
}

export class RailRadarRouteClient implements RouteSource {
  readonly name = "RAILRADAR";
  private responses: ProviderResponseInfo[] = [];
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: RailRadarRoutesOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    if (!/^https:\/\//.test(opts.baseUrl)) throw new Error("RAIL_API_BASE_URL must be an https URL");
  }

  drainResponses(): ProviderResponseInfo[] {
    const out = this.responses;
    this.responses = [];
    return out;
  }

  async plan(req: PlanRequest): Promise<RecoveryCandidate[]> {
    const body = {
      stops: [req.from, req.to],
      date: req.date,
      departAfter: req.departAfter,
      windowHours: req.windowHours,
      maxTransfers: req.maxTransfers,
      minTransferMinutes: req.minTransferMinutes,
      maxItineraries: req.maxItineraries,
      byCity: false,
    };
    const json = await this.request(new URL("/v1/journeys/plan", this.opts.baseUrl), { method: "POST", body: JSON.stringify(body) });
    const parsed = planResponseSchema.safeParse(json);
    if (!parsed.success) throw invalid(parsed.error);
    return candidatesFromPlan(parsed.data);
  }

  async between(from: string, to: string, date: string): Promise<RecoveryCandidate[]> {
    const url = new URL(`/v1/trains/between/${encodeURIComponent(from)}/${encodeURIComponent(to)}`, this.opts.baseUrl);
    url.searchParams.set("date", date);
    const json = await this.request(url, { method: "GET" });
    const parsed = betweenResponseSchema.safeParse(json);
    if (!parsed.success) throw invalid(parsed.error);
    return candidatesFromBetween(parsed.data, date);
  }

  private async request(url: URL, init: { method: "GET" | "POST"; body?: string }): Promise<unknown> {
    const key = await this.opts.apiKey();
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: init.method,
        headers: { authorization: `Bearer ${key}`, accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}) },
        ...(init.body ? { body: init.body } : {}),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new ProviderError(timedOut ? "TIMEOUT" : "UPSTREAM_ERROR", `RailRadar request failed: ${(err as Error).message}`);
    }
    this.responses.push({
      status: res.status, at: (this.opts.clock ?? (() => new Date().toISOString()))(), rateLimit: readRateLimit(res), ...responseIds(res),
    });
    const json: unknown = await res.json().catch(() => undefined);
    if (!res.ok) throw railRadarError(res, json);
    return json;
  }
}

function invalid(error: z.ZodError) {
  return new ProviderError(
    "INVALID_RESPONSE",
    `RailRadar response didn't match the documented schema: ${error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
  );
}
