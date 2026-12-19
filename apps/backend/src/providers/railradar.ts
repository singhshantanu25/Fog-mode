import { z } from "zod";
import { istDate } from "@fog-mode/shared";
import { ProviderError, type ProviderResponseInfo, type RateLimitInfo, type RunRequest, type StopStatus, type TrainDataProvider, type TrainRunSnapshot } from "./types";

/**
 * RailRadar live train status client.
 *
 * Built from RailRadar's published documentation
 * (https://railradar.in/docs/live-train-status, read 18 Dec 2026):
 *   GET https://api.railradar.in/v1/trains/{number}/live[?date=YYYY-MM-DD]
 *   Authorization: Bearer <key>
 * `date` is the day the train leaves its origin; omitted, RailRadar returns
 * the current run. Route times are ISO-8601 with a +05:30 offset.
 *
 * NOT YET VERIFIED against a live response: there is no API key in this
 * environment. The schema below is deliberately lenient (unknown fields are
 * kept, most fields optional) and every response is validated before use.
 * RailRadar is an independent service, not Indian Railways, CRIS or NTES.
 */

const iso = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "not a date-time");

const stopSchema = z.looseObject({
  sequence: z.number().optional(),
  stationCode: z.string(),
  stationName: z.string().optional(),
  isHalt: z.boolean().optional(),
  status: z.string().optional(),
  scheduledArrival: iso.optional(),
  arrivalDay: z.number().int().optional(),
  scheduledDeparture: iso.optional(),
  departureDay: z.number().int().optional(),
  actualArrival: iso.optional(),
  actualDeparture: iso.optional(),
  delayArrival: z.number().optional(),
  delayDeparture: z.number().optional(),
  platform: z.union([z.string(), z.number()]).optional(),
  provenance: z.string().optional(),
});

export const liveResponseSchema = z.looseObject({
  success: z.literal(true),
  data: z.looseObject({
    trainNumber: z.string(),
    trainName: z.string().optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    lastUpdatedAt: iso,
    status: z.string().optional(),
    isLive: z.boolean().optional(),
    delayMinutes: z.number().optional(),
    currentLocation: z
      .looseObject({
        stationCode: z.string(),
        stationName: z.string().optional(),
        status: z.string().optional(),
        delayMinutes: z.number().optional(),
      })
      .optional(),
    route: z.array(stopSchema),
    // Documented as "cancellations, partial cancellations, diversions and
    // reschedules for this run"; item fields aren't documented, so lenient.
    exceptions: z.array(z.looseObject({ type: z.string().optional(), message: z.string().optional() })).optional(),
  }),
  meta: z.looseObject({ timestamp: iso.optional() }).optional(),
});

export type RailRadarLive = z.infer<typeof liveResponseSchema>;

const errorBody = z.looseObject({
  success: z.literal(false).optional(),
  error: z.union([z.string(), z.looseObject({ code: z.string().optional(), message: z.string().optional() })]).optional(),
  code: z.string().optional(),
});

export interface RailRadarOptions {
  baseUrl: string;
  apiKey: () => Promise<string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  clock?: () => string;
  /** How far a stop's scheduled time may be from the journey's and still match. */
  matchToleranceMinutes?: number;
}

export function railRadarError(res: Response, body: unknown): ProviderError {
  const e = errorBody.safeParse(body);
  const code = e.success ? (typeof e.data.error === "object" ? e.data.error?.code : e.data.code) : undefined;
  const message = e.success && typeof e.data.error === "object" ? e.data.error?.message : undefined;
  const detail = `RailRadar ${res.status}${code ? ` ${code}` : ""}${message ? `: ${message}` : ""}`;
  switch (res.status) {
    case 401:
    case 403:
      if (code === "HISTORICAL_NOT_INCLUDED") return new ProviderError("NOT_RUNNING", detail);
      return new ProviderError("AUTH_FAILED", detail);
    case 404:
      return new ProviderError("NOT_FOUND", detail);
    case 422:
      return new ProviderError("NOT_RUNNING", detail);
    case 429:
      return new ProviderError("RATE_LIMITED", detail, retryAfter(res));
    default:
      return new ProviderError("UPSTREAM_ERROR", detail);
  }
}


/** True when the run's own status or exceptions say it is cancelled, diverted or part-cancelled. */
function breaksRoute(live: RailRadarLive): boolean {
  if (/cancel|divert/i.test(live.data.status ?? "")) return true;
  return (live.data.exceptions ?? []).some((e) => /cancel|divert/i.test(e.type ?? ""));
}

export class RailRadarProvider implements TrainDataProvider {
  readonly name = "RAILRADAR";
  /** RailRadar's rate-limit headers on the last response. */
  lastRateLimit?: RateLimitInfo;
  callsMade = 0;
  private responses: ProviderResponseInfo[] = [];
  private readonly fetchImpl: typeof fetch;
  private readonly startDates: Map<string, string>;

  constructor(private readonly opts: RailRadarOptions, shared?: { startDates: Map<string, string> }) {
    this.startDates = shared?.startDates ?? new Map<string, string>();
    this.fetchImpl = opts.fetchImpl ?? fetch;
    if (!/^https:\/\//.test(opts.baseUrl)) throw new Error("RAIL_API_BASE_URL must be an https URL");
  }

  async getRun(req: RunRequest): Promise<TrainRunSnapshot> {
    if (!/^[0-9A-Za-z]{1,10}$/.test(req.trainNumber)) {
      throw new ProviderError("NOT_FOUND", `Invalid train number ${req.trainNumber}`);
    }
    const cacheKey = `${req.trainNumber}#${istDate(req.scheduledAt)}#${req.stationCode}`;
    const knownStart = req.startDate ?? this.startDates.get(cacheKey);

    let live = await this.fetchLive(req.trainNumber, knownStart, req.authoritative);
    let stop = this.matchStop(live, req);
    if (!stop && !knownStart) {
      // The current run isn't the one the journey is on (e.g. tomorrow's
      // train). Work out its start date from the stop's day offset and ask
      // for that run explicitly: one extra call, no guessing.
      const start = this.inferStartDate(live, req);
      if (start && start !== live.data.startDate) {
        live = await this.fetchLive(req.trainNumber, start);
        stop = this.matchStop(live, req);
      }
    }
    if (!stop && knownStart && breaksRoute(live)) {
      // The run is cancelled or no longer calls here: that is the news, not an error.
      this.startDates.set(cacheKey, live.data.startDate);
      return this.toSnapshot(live);
    }
    if (!stop) {
      throw new ProviderError(
        "STATION_NOT_ON_ROUTE",
        `Train ${req.trainNumber} has no run calling at ${req.stationCode} near the journey's scheduled time`,
      );
    }
    this.startDates.set(cacheKey, live.data.startDate);
    return this.toSnapshot(live);
  }

  /** Same key and settings, its own call count and responses; shares the start-date memory. */
  fork(): RailRadarProvider {
    return new RailRadarProvider(this.opts, { startDates: this.startDates });
  }

  drainResponses(): ProviderResponseInfo[] {
    const out = this.responses;
    this.responses = [];
    return out;
  }

  private async fetchLive(trainNumber: string, date?: string, authoritative?: boolean): Promise<RailRadarLive> {
    const url = new URL(`/v1/trains/${encodeURIComponent(trainNumber)}/live`, this.opts.baseUrl);
    if (date) url.searchParams.set("date", date);
    // Routine polls use RailRadar's default (cached) response. Bypassing the
    // cache is reserved for justified CRITICAL checks; see the polling policy.
    if (authoritative) url.searchParams.set("authoritative", "true");
    const key = await this.opts.apiKey();
    let res: Response;
    this.callsMade++;
    try {
      res = await this.fetchImpl(url, {
        headers: { authorization: `Bearer ${key}`, accept: "application/json" },
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 8000),
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new ProviderError(timedOut ? "TIMEOUT" : "UPSTREAM_ERROR", `RailRadar request failed: ${(err as Error).message}`);
    }
    this.lastRateLimit = readRateLimit(res);
    this.responses.push({
      status: res.status, at: (this.opts.clock ?? (() => new Date().toISOString()))(), rateLimit: this.lastRateLimit,
      ...responseIds(res),
    });
    const body: unknown = await res.json().catch(() => undefined);
    if (!res.ok) throw railRadarError(res, body);
    const parsed = liveResponseSchema.safeParse(body);
    if (!parsed.success) {
      throw new ProviderError("INVALID_RESPONSE", `RailRadar response didn't match the documented schema: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    }
    return parsed.data;
  }

  private matchStop(live: RailRadarLive, req: RunRequest) {
    const tolerance = (this.opts.matchToleranceMinutes ?? 180) * 60_000;
    const target = Date.parse(req.scheduledAt);
    return live.data.route.find((s) => {
      if (s.stationCode.toUpperCase() !== req.stationCode.toUpperCase()) return false;
      const t = s.scheduledArrival ?? s.scheduledDeparture;
      return t !== undefined && Math.abs(Date.parse(t) - target) <= tolerance;
    });
  }

  /** Start date = journey's local date at the station minus the stop's day offset. */
  private inferStartDate(live: RailRadarLive, req: RunRequest): string | undefined {
    const stop = live.data.route.find((s) => s.stationCode.toUpperCase() === req.stationCode.toUpperCase());
    const day = stop?.arrivalDay ?? stop?.departureDay;
    if (!stop || !day) return undefined;
    const d = new Date(`${istDate(req.scheduledAt)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - (day - 1));
    return d.toISOString().slice(0, 10);
  }

  private toSnapshot(live: RailRadarLive): TrainRunSnapshot {
    const d = live.data;
    const loc = d.currentLocation;
    return {
      provider: this.name,
      trainNumber: d.trainNumber,
      trainName: d.trainName,
      startDate: d.startDate,
      providerUpdatedAt: new Date(d.lastUpdatedAt).toISOString(),
      fetchedAt: (this.opts.clock ?? (() => new Date().toISOString()))(),
      isLive: d.isLive ?? false,
      delayMinutes: Math.round(d.delayMinutes ?? loc?.delayMinutes ?? 0),
      currentLocation: loc ? { stationCode: loc.stationCode, stationName: loc.stationName, status: locationStatus(loc.status) } : undefined,
      runStatus: d.status,
      exceptions: d.exceptions?.map((e) => ({ type: e.type, message: e.message })),
      stops: d.route.map(
        (s): StopStatus => ({
          stationCode: s.stationCode.toUpperCase(),
          stationName: s.stationName,
          scheduledArrival: s.scheduledArrival && new Date(s.scheduledArrival).toISOString(),
          scheduledDeparture: s.scheduledDeparture && new Date(s.scheduledDeparture).toISOString(),
          actualArrival: s.actualArrival && new Date(s.actualArrival).toISOString(),
          actualDeparture: s.actualDeparture && new Date(s.actualDeparture).toISOString(),
          departureDelayMinutes: s.delayDeparture,
          platform: s.platform === undefined || s.platform === "" ? undefined : String(s.platform).toUpperCase(),
          status: s.status,
          provenance: s.provenance,
        }),
      ),
    };
  }
}

function locationStatus(s: string | undefined): "APPROACHING" | "ARRIVED" | "DEPARTED" {
  const v = (s ?? "").toLowerCase();
  if (v.includes("at-station") || v.includes("arrived")) return "ARRIVED";
  if (v.includes("depart")) return "DEPARTED";
  return "APPROACHING";
}

/** RailRadar's documented rate-limit headers (names are case-insensitive). */
export function readRateLimit(res: Response): RateLimitInfo {
  return {
    limitMonth: numberHeader(res, "x-ratelimit-limit-month"),
    remainingMonth: numberHeader(res, "x-ratelimit-remaining-month"),
    limitMin: numberHeader(res, "x-ratelimit-limit-min"),
    remainingMin: numberHeader(res, "x-ratelimit-remaining-min"),
  };
}

/**
 * Request id and cache headers, kept only if present. RailRadar's docs name
 * neither, so nothing here is assumed to exist; they help match a log line
 * to RailRadar's side if RailRadar ever asks.
 */
export function responseIds(res: Response): { traceId?: string; cacheHeader?: string } {
  const pick = (names: string[]) => {
    for (const n of names) {
      const v = res.headers.get(n);
      if (v) return v.slice(0, 120);
    }
    return undefined;
  };
  const traceId = pick(["x-request-id", "x-trace-id", "x-amzn-requestid", "cf-ray"]);
  const cacheHeader = pick(["x-cache", "cf-cache-status", "x-cache-status"]);
  return { ...(traceId ? { traceId } : {}), ...(cacheHeader ? { cacheHeader } : {}) };
}

function numberHeader(res: Response, name: string): number | undefined {
  const v = res.headers.get(name);
  return v === null || Number.isNaN(Number(v)) ? undefined : Number(v);
}

function retryAfter(res: Response): number | undefined {
  const ra = numberHeader(res, "retry-after");
  if (ra !== undefined) return ra;
  const reset = numberHeader(res, "x-ratelimit-reset");
  if (reset === undefined) return undefined;
  // Accept either seconds-from-now or a Unix timestamp.
  return reset > 1e9 ? Math.max(0, Math.round(reset - Date.now() / 1000)) : reset;
}
