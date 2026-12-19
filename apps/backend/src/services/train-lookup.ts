import { addMinutes, type TrainSchedule } from "@fog-mode/shared";
import { HttpError } from "../lib/http";
import type { ScheduleSource } from "../providers/railradar-schedule";
import { ProviderError } from "../providers/types";
import type { ProviderCache } from "../repositories/types";
import type { QuotaManager } from "./quota";

/**
 * Train identification from the provider's timetable, with a cache and a
 * monthly budget.
 *
 * RailRadar's free plan allows about 500 calls a month, shared by timetable
 * lookups and live monitoring. Timetables barely change, so each train is
 * looked up at most once a week; an unknown number is remembered for a day.
 * Lookups stop when their own monthly cap is reached, or when the month's
 * total leaves less than `reserveForMonitoring` calls, so form-filling can
 * never use up the calls that live monitoring needs.
 */
export interface LookupLimits {
  /** Most timetable calls in one calendar month (IST). */
  monthlyLookupCap: number;
  /** The provider's monthly allowance, all calls together. */
  monthlyProviderLimit: number;
  /** Calls kept back for live monitoring. */
  reserveForMonitoring: number;
}

export const DEFAULT_LOOKUP_LIMITS: LookupLimits = { monthlyLookupCap: 150, monthlyProviderLimit: 500, reserveForMonitoring: 150 };

export const TIMETABLE_FRESH_DAYS = 7;
export const NOT_FOUND_FRESH_HOURS = 24;

export interface LookupResult {
  schedule: TrainSchedule;
  /** True when served from the cache (no provider call made). */
  cached: boolean;
  /** When the timetable was fetched from the provider. */
  fetchedAt: string;
}

/** Calendar month in IST, e.g. "2026-12". */
export function istMonth(now: string): string {
  return addMinutes(now, 330).slice(0, 7);
}

const inFlight = new Map<string, Promise<LookupResult>>();

export async function lookupTrain(
  ctx: { cache: ProviderCache; source: ScheduleSource; now: string; limits?: LookupLimits; quota?: QuotaManager },
  trainNumber: string,
): Promise<LookupResult> {
  const number = trainNumber.trim();
  if (!/^\d{5}$/.test(number)) {
    throw new HttpError(422, "Enter the 5-digit train number, like 12417.", { trainNumber: "Enter the 5-digit train number, like 12417" });
  }
  // Two requests for the same train in the same container share one call.
  const pending = inFlight.get(number);
  if (pending) return pending;
  const p = doLookup(ctx, number).finally(() => inFlight.delete(number));
  inFlight.set(number, p);
  return p;
}

async function doLookup(ctx: { cache: ProviderCache; source: ScheduleSource; now: string; limits?: LookupLimits; quota?: QuotaManager }, number: string): Promise<LookupResult> {
  const { cache, source, now } = ctx;
  const limits = ctx.limits ?? DEFAULT_LOOKUP_LIMITS;
  const hit = await cache.getTimetable(number);
  if (hit && Date.parse(hit.freshUntil) > Date.parse(now)) {
    if (hit.notFound) throw notFound(number);
    if (hit.schedule) return { schedule: hit.schedule, cached: true, fetchedAt: hit.cachedAt };
  }

  const month = istMonth(now);
  const used = await cache.usage(month);
  const total = used.schedule + used.live;
  if (used.schedule >= limits.monthlyLookupCap || total >= limits.monthlyProviderLimit - limits.reserveForMonitoring) {
    // A stale timetable is still a real timetable; say how old it is rather than fail.
    if (hit?.schedule) return { schedule: hit.schedule, cached: true, fetchedAt: hit.cachedAt };
    throw new HttpError(
      429,
      "Fog Mode has used this month's train lookups on its free RailRadar plan, so it can't look up a new train right now. Trains looked up before still work.",
    );
  }

  if (ctx.quota) {
    // The central quota manager: monthly pause, per-minute budget, and the reserve for live monitoring.
    const permit = await ctx.quota.permit("LOOKUP", now);
    if (!permit.allowed || !(await ctx.quota.takeSlot(now))) {
      if (hit?.schedule) return { schedule: hit.schedule, cached: true, fetchedAt: hit.cachedAt };
      throw new HttpError(429, permit.note ?? "RailRadar's per-minute limit was reached. Try again in a minute.");
    }
    await ctx.quota.count(now, "schedule");
  } else {
    await cache.countCalls(month, "schedule");
  }
  let schedule: TrainSchedule;
  try {
    schedule = await source.getSchedule(number);
    await ctx.quota?.afterResponses(source.drainResponses?.() ?? []);
  } catch (err) {
    await ctx.quota?.afterResponses(source.drainResponses?.() ?? []).catch(() => undefined);
    if (err instanceof ProviderError) {
      if (err.code === "NOT_FOUND") {
        await cache.putTimetable({ trainNumber: number, notFound: true, cachedAt: now, freshUntil: addMinutes(now, NOT_FOUND_FRESH_HOURS * 60) });
        throw notFound(number);
      }
      if (hit?.schedule) return { schedule: hit.schedule, cached: true, fetchedAt: hit.cachedAt };
      throw providerHttpError(err);
    }
    throw err;
  }
  await cache.putTimetable({ trainNumber: number, schedule, cachedAt: now, freshUntil: addMinutes(now, TIMETABLE_FRESH_DAYS * 1440) });
  return { schedule, cached: false, fetchedAt: now };
}

function notFound(number: string) {
  return new HttpError(404, `RailRadar has no train ${number} in its timetable. Check the number on your ticket.`, {
    trainNumber: `No train ${number} found`,
  });
}

export function providerHttpError(err: ProviderError): HttpError {
  switch (err.code) {
    case "RATE_LIMITED":
      return new HttpError(429, "RailRadar asked us to slow down. Try again in a minute.");
    case "TIMEOUT":
      return new HttpError(504, "RailRadar didn't answer in time. Try again.");
    case "AUTH_FAILED":
      return new HttpError(502, "Fog Mode couldn't sign in to RailRadar. This needs fixing on our side.");
    case "INVALID_RESPONSE":
      return new HttpError(502, "RailRadar sent a timetable Fog Mode couldn't read, so nothing is shown rather than a guess.");
    default:
      return new HttpError(502, "RailRadar isn't answering properly right now. Try again in a few minutes.");
  }
}
