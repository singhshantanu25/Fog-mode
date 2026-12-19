import { z } from "zod";
import { parseRunDays, type ScheduleStop, type TrainSchedule } from "@fog-mode/shared";
import { ProviderError, type ProviderResponseInfo } from "./types";
import { railRadarError, readRateLimit } from "./railradar";

/**
 * RailRadar train schedule (timetable) client.
 *
 * Built from RailRadar's published documentation
 * (https://railradar.in/docs/get-train-details, read 19 Dec 2026):
 *   GET https://api.railradar.in/v1/trains/{number}?haltsOnly=true
 *   Authorization: Bearer <key>
 * Response: { success, data: { train: {...}, route: [...] }, meta }.
 * Route stops carry station { code, name }, "HH:MM" arrival/departure
 * times and arrivalDay/departureDay numbers. 404 TRAIN_NOT_FOUND for an
 * unknown number.
 *
 * Timetable data only: it never says where a train is. The schema is
 * lenient (unknown fields kept, most optional) and every response is
 * validated before use. RailRadar is an independent service, not Indian
 * Railways, CRIS or NTES.
 */

const hhmm = z.string().regex(/^\d{1,2}:\d{2}$/);

const routeStop = z.looseObject({
  sequence: z.number().optional(),
  station: z.looseObject({ code: z.string().min(1), name: z.string().optional() }),
  isHalt: z.boolean().optional(),
  platform: z.union([z.string(), z.number()]).nullish(),
  arrival: hhmm.nullish(),
  arrivalDay: z.number().int().nullish(),
  departure: hhmm.nullish(),
  departureDay: z.number().int().nullish(),
  distance: z.number().nullish(),
});

export const scheduleResponseSchema = z.looseObject({
  success: z.literal(true),
  data: z.looseObject({
    train: z.looseObject({
      number: z.string(),
      name: z.string(),
      type: z.string().nullish(),
      source: z.looseObject({ code: z.string(), name: z.string().optional() }).nullish(),
      destination: z.looseObject({ code: z.string(), name: z.string().optional() }).nullish(),
      runDays: z.unknown().optional(),
    }),
    route: z.array(routeStop),
  }),
});

export type RailRadarSchedule = z.infer<typeof scheduleResponseSchema>;

const pad = (t: string) => (t.length === 4 ? `0${t}` : t);
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * Turn the provider's day numbers into offsets from the origin (origin = 0),
 * whatever the provider counts from. Where a stop has no day number, the day
 * is carried forward and bumped when the clock goes backwards, which is how
 * a timetable crosses midnight.
 */
export function normaliseSchedule(body: RailRadarSchedule, fetchedAt: string, provider = "RAILRADAR"): TrainSchedule {
  const route = body.data.route.filter((s) => s.isHalt !== false);
  const firstDay = route[0]?.departureDay ?? route[0]?.arrivalDay ?? 1;
  let day = 0;
  let lastClock = -1;
  const stops: ScheduleStop[] = route.map((s, i) => {
    const arrival = s.arrival ? pad(s.arrival) : undefined;
    const departure = s.departure ? pad(s.departure) : undefined;
    const offset = (reported: number | null | undefined, clock: string | undefined) => {
      if (!clock) return undefined;
      if (typeof reported === "number") {
        day = reported - firstDay;
      } else if (minutesOf(clock) < lastClock) {
        day += 1;
      }
      lastClock = minutesOf(clock);
      return day;
    };
    const arrivalDayOffset = offset(s.arrivalDay, arrival);
    const departureDayOffset = offset(s.departureDay, departure);
    const platform = s.platform === undefined || s.platform === null || s.platform === "" ? undefined : String(s.platform).toUpperCase();
    return {
      sequence: s.sequence ?? i + 1,
      code: s.station.code.trim().toUpperCase(),
      name: s.station.name?.trim() || s.station.code.trim().toUpperCase(),
      arrival,
      departure,
      arrivalDayOffset,
      departureDayOffset,
      platform,
      distanceKm: s.distance ?? undefined,
    };
  });
  const t = body.data.train;
  return {
    number: t.number,
    name: t.name,
    type: t.type ?? undefined,
    source: t.source ? { code: t.source.code.toUpperCase(), name: t.source.name ?? t.source.code } : undefined,
    destination: t.destination ? { code: t.destination.code.toUpperCase(), name: t.destination.name ?? t.destination.code } : undefined,
    runDays: parseRunDays(t.runDays),
    stops,
    provider,
    fetchedAt,
  };
}

export interface ScheduleSource {
  readonly name: string;
  getSchedule(trainNumber: string): Promise<TrainSchedule>;
  /** Every response seen since the last drain, for the quota manager. */
  drainResponses?(): ProviderResponseInfo[];
}

export class RailRadarScheduleClient implements ScheduleSource {
  readonly name = "RAILRADAR";
  private responses: ProviderResponseInfo[] = [];
  drainResponses(): ProviderResponseInfo[] {
    const out = this.responses;
    this.responses = [];
    return out;
  }
  constructor(
    private readonly opts: {
      baseUrl: string;
      apiKey: () => Promise<string>;
      fetchImpl?: typeof fetch;
      timeoutMs?: number;
      clock?: () => string;
    },
  ) {
    if (!/^https:\/\//.test(opts.baseUrl)) throw new Error("RAIL_API_BASE_URL must be an https URL");
  }

  async getSchedule(trainNumber: string): Promise<TrainSchedule> {
    if (!/^\d{5}$/.test(trainNumber)) throw new ProviderError("NOT_FOUND", `Invalid train number ${trainNumber}`);
    const url = new URL(`/v1/trains/${encodeURIComponent(trainNumber)}`, this.opts.baseUrl);
    url.searchParams.set("haltsOnly", "true");
    const key = await this.opts.apiKey();
    let res: Response;
    try {
      res = await (this.opts.fetchImpl ?? fetch)(url, {
        headers: { authorization: `Bearer ${key}`, accept: "application/json" },
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 8000),
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new ProviderError(timedOut ? "TIMEOUT" : "UPSTREAM_ERROR", `RailRadar schedule request failed: ${(err as Error).message}`);
    }
    this.responses.push({ status: res.status, at: (this.opts.clock ?? (() => new Date().toISOString()))(), rateLimit: readRateLimit(res) });
    const body: unknown = await res.json().catch(() => undefined);
    if (!res.ok) throw railRadarError(res, body);
    const parsed = scheduleResponseSchema.safeParse(body);
    if (!parsed.success) {
      throw new ProviderError(
        "INVALID_RESPONSE",
        `RailRadar schedule didn't match the documented schema: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      );
    }
    const schedule = normaliseSchedule(parsed.data, (this.opts.clock ?? (() => new Date().toISOString()))());
    if (schedule.stops.length < 2) throw new ProviderError("INVALID_RESPONSE", `RailRadar returned no route for train ${trainNumber}`);
    if (schedule.number !== trainNumber) {
      throw new ProviderError("INVALID_RESPONSE", `RailRadar returned train ${schedule.number} for ${trainNumber}`);
    }
    return schedule;
  }
}
