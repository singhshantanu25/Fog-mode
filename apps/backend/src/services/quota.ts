import { addMinutes, PRIORITY_ORDER, type PollPriority } from "@fog-mode/shared";
import type { ProviderResponseInfo } from "../providers/types";
import type { QuotaState, QuotaStore } from "../repositories/monitoring";
import type { ProviderCache } from "../repositories/types";
import { istMonth } from "./train-lookup";

/**
 * Central quota manager for RailRadar.
 *
 * RailRadar counts every request from a valid key, whatever its status code,
 * and refuses everything once the monthly quota is used, until the next
 * billing period. So the expensive mistake isn't a failed call, it's a
 * month's quota spent on journeys hours away while a connection minutes
 * away goes dark. This module decides, for each would-be call, whether it
 * may go now.
 *
 * Inputs it trusts, best first:
 * 1. RailRadar's own headers (X-RateLimit-Remaining-Month and -Min) on the
 *    newest response.
 * 2. Fog Mode's own tally of calls this calendar month (IST), when no header
 *    has been seen.
 *
 * Rules:
 * - Monthly quota used up: no automatic calls at all. One probe a day (or
 *   none if the reset day is configured and hasn't come), so service resumes
 *   by itself when the billing period turns over. A larger configured plan
 *   lifts the pause at once.
 * - Per-minute limit: calls are counted per minute with an atomic counter
 *   shared by all Lambdas, kept a little under RailRadar's limit. A 429 for
 *   the minute pauses only until the next minute.
 * - Reserve: the last `criticalReserve` calls are kept for CRITICAL polls
 *   (connection inside 30 minutes, or at risk). Below `reserve`, LOW and
 *   NORMAL polls and manual refreshes stop.
 * - Daily pace: LOW polls stop for the day once today's calls pass the
 *   remaining budget spread over the days left.
 * - Pressure: when the active runs' projected calls exceed the budget left
 *   above the reserve, LOW and NORMAL intervals stretch by that factor.
 * - Never more than one API key: the module has no notion of a second one.
 */

export type CallPriority = PollPriority | "MANUAL" | "LOOKUP";

export interface QuotaConfig {
  /** Monthly allowance of the configured plan (free: 500). */
  monthlyLimit: number;
  /** Per-minute allowance of the configured plan (free: 30). */
  minuteLimit: number;
  /** Calls kept back for CRITICAL polls only. */
  criticalReserve: number;
  /** Below this many calls left, only HIGH and CRITICAL polls go out. */
  reserve: number;
  /** Below this many calls left, timetable lookups stop. */
  lookupReserve: number;
  /** Stay this many calls under the per-minute limit. */
  minuteSafety: number;
  /** After the monthly quota runs out, one probe call this often. */
  exhaustedProbeHours: number;
  /** Day of the month the billing period restarts, if known (1-28). */
  billingResetDay?: number;
}

export const DEFAULT_QUOTA_CONFIG: QuotaConfig = {
  monthlyLimit: 500,
  minuteLimit: 30,
  criticalReserve: 25,
  reserve: 100,
  lookupReserve: 150,
  minuteSafety: 4,
  exhaustedProbeHours: 24,
};

export type QuotaReason = "MONTHLY_QUOTA" | "MINUTE_LIMIT" | "RESERVED_FOR_IMMINENT" | "DAILY_PACE";

export interface QuotaDecision {
  allowed: boolean;
  reason?: QuotaReason;
  /** When asking again makes sense. */
  retryAt?: string;
  /** Best estimate of calls left in the billing period. */
  remaining: number;
  /** Where `remaining` came from. */
  basis: "headers" | "tally";
  /** Plain words for the passenger and the logs. */
  note?: string;
}

export interface QuotaSnapshot {
  remaining: number;
  basis: "headers" | "tally";
  limit: number;
  usedThisMonth: number;
  usedToday: number;
  monthlyExhausted: boolean;
  minutePausedUntil?: string;
  state: QuotaState;
}

const MINUTE_MS = 60_000;
const minuteKey = (iso: string) => addMinutes(iso, 330).slice(0, 16);
const istDay = (iso: string) => addMinutes(iso, 330).slice(0, 10);
const nextMinute = (iso: string) => new Date(Math.floor(Date.parse(iso) / MINUTE_MS) * MINUTE_MS + MINUTE_MS + 5_000).toISOString();

export class QuotaManager {
  constructor(
    private readonly store: QuotaStore,
    private readonly tally: ProviderCache,
    readonly config: QuotaConfig = DEFAULT_QUOTA_CONFIG,
  ) {}

  async snapshot(now: string): Promise<QuotaSnapshot> {
    const [state, month, day] = await Promise.all([
      this.store.get(),
      this.tally.usage(istMonth(now)),
      this.tally.usage(istDay(now)),
    ]);
    const usedThisMonth = month.live + month.schedule;
    const usedToday = day.live + day.schedule;
    const h = state.headers;
    // Headers are only trusted while they are from the current month and newer than a day.
    // A larger plan configured since then makes the old plan's numbers meaningless.
    const headersUsable =
      h?.remainingMonth !== undefined && istMonth(h.observedAt) === istMonth(now) && Date.parse(now) - Date.parse(h.observedAt) < 86_400_000 &&
      !(h.limitMonth !== undefined && this.config.monthlyLimit > h.limitMonth);
    const limit = this.config.monthlyLimit;
    const remaining = headersUsable ? Math.max(0, h!.remainingMonth!) : Math.max(0, limit - usedThisMonth);
    return {
      remaining,
      basis: headersUsable ? "headers" : "tally",
      limit,
      usedThisMonth,
      usedToday,
      monthlyExhausted: Boolean(state.monthlyExhaustedAt) && !this.exhaustionLifted(state, now),
      minutePausedUntil: state.minutePausedUntil && Date.parse(state.minutePausedUntil) > Date.parse(now) ? state.minutePausedUntil : undefined,
      state,
    };
  }

  /**
   * May a call of this priority go out now? Doesn't use the call up: the
   * caller takes a minute slot with `takeSlot` just before calling.
   */
  async permit(priority: CallPriority, now: string, snap?: QuotaSnapshot): Promise<QuotaDecision> {
    const s = snap ?? (await this.snapshot(now));
    const base = { remaining: s.remaining, basis: s.basis } as const;
    if (s.monthlyExhausted) {
      if (this.probeDue(s.state, now) && (priority === "CRITICAL" || priority === "HIGH")) {
        return { allowed: true, ...base, note: "Checking whether RailRadar's monthly quota has reset." };
      }
      return {
        allowed: false, reason: "MONTHLY_QUOTA", retryAt: this.nextProbe(s.state, now), ...base,
        note: "Automatic railway updates are paused: this month's RailRadar quota is used up. They resume when the quota resets.",
      };
    }
    if (s.minutePausedUntil) {
      return { allowed: false, reason: "MINUTE_LIMIT", retryAt: s.minutePausedUntil, ...base, note: "RailRadar's per-minute limit was reached; trying again in a minute." };
    }
    if (s.remaining <= 0) {
      return {
        allowed: false, reason: "MONTHLY_QUOTA", retryAt: this.nextProbe(s.state, now), ...base,
        note: "Automatic railway updates are paused: this month's RailRadar quota is used up.",
      };
    }
    const order = priority === "LOOKUP" || priority === "MANUAL" ? PRIORITY_ORDER.NORMAL : PRIORITY_ORDER[priority];
    if (s.remaining <= this.config.criticalReserve && priority !== "CRITICAL") {
      return { allowed: false, reason: "RESERVED_FOR_IMMINENT", retryAt: addMinutes(now, 30), ...base, note: `Only ${s.remaining} RailRadar calls are left this month, so they're kept for connections in the next 30 minutes.` };
    }
    if (s.remaining <= this.config.reserve && order < PRIORITY_ORDER.HIGH) {
      return { allowed: false, reason: "RESERVED_FOR_IMMINENT", retryAt: addMinutes(now, 30), ...base, note: `${s.remaining} RailRadar calls are left this month, so updates are saved for connections in the next 2 hours.` };
    }
    if (priority === "LOOKUP" && s.remaining <= this.config.lookupReserve) {
      return { allowed: false, reason: "RESERVED_FOR_IMMINENT", ...base, note: "New train lookups are paused to keep RailRadar calls for live monitoring." };
    }
    if (priority === "LOW") {
      const pace = this.dailyAllowance(s, now);
      if (s.usedToday >= pace) {
        return { allowed: false, reason: "DAILY_PACE", retryAt: addMinutes(now, 60), ...base, note: "Today's share of the monthly RailRadar quota is used; far-off journeys are checked less until tomorrow." };
      }
    }
    return { allowed: true, ...base };
  }

  /** Count this call against the shared per-minute budget. False: wait for the next minute. */
  async takeSlot(now: string): Promise<boolean> {
    const max = Math.max(1, this.config.minuteLimit - this.config.minuteSafety);
    return this.store.takeMinuteSlot(minuteKey(now), max);
  }

  nextMinute(now: string) {
    return nextMinute(now);
  }

  /**
   * How much slower LOW and NORMAL polls should run, given the calls the
   * active runs are expected to make and the budget left above the reserve.
   */
  pressureFactor(projectedCalls: number, snap: QuotaSnapshot): number {
    const available = Math.max(1, snap.remaining - this.config.reserve);
    return projectedCalls > available ? Math.min(8, projectedCalls / available) : 1;
  }

  /**
   * Record what RailRadar's responses said. A 429 is classified from the
   * headers that came with it: Remaining-Month 0 means the month is gone;
   * otherwise it's the per-minute limit. A 429 without headers is treated
   * as per-minute, unless three arrive in a row, which suggests the month.
   */
  async afterResponses(responses: ProviderResponseInfo[]): Promise<{ monthly: boolean; minute: boolean; retryAt?: string }> {
    let monthly = false;
    let minute = false;
    let retryAt: string | undefined;
    for (const r of responses) {
      const state = await this.store.get();
      const rl = r.rateLimit;
      const hasHeaders = rl.remainingMonth !== undefined || rl.remainingMin !== undefined;
      const patch: Partial<QuotaState> = {};
      if (hasHeaders) patch.headers = { ...rl, observedAt: r.at, status: r.status };
      if (r.status === 429) {
        if (rl.remainingMonth === 0) {
          monthly = true;
          patch.monthlyExhaustedAt = r.at;
          patch.exhaustedLimit = rl.limitMonth ?? this.config.monthlyLimit;
          patch.consecutive429 = 0;
        } else if (!hasHeaders && state.consecutive429 + 1 >= 3) {
          monthly = true;
          patch.monthlyExhaustedAt = r.at;
          patch.exhaustedLimit = this.config.monthlyLimit;
          patch.consecutive429 = state.consecutive429 + 1;
        } else {
          minute = true;
          retryAt = nextMinute(r.at);
          patch.minutePausedUntil = retryAt;
          patch.consecutive429 = hasHeaders ? 0 : state.consecutive429 + 1;
        }
      } else if (r.status < 400 || (r.status >= 400 && r.status !== 401 && r.status !== 403 && hasHeaders)) {
        patch.consecutive429 = 0;
        if (rl.remainingMonth !== undefined && rl.remainingMonth > 0) {
          patch.monthlyExhaustedAt = undefined;
          patch.exhaustedLimit = undefined;
        }
        if (rl.remainingMin !== undefined && rl.remainingMin <= 0) {
          patch.minutePausedUntil = nextMinute(r.at);
        }
      }
      if (Object.keys(patch).length) await this.store.update(patch, r.at);
    }
    return { monthly, minute, retryAt: monthly ? undefined : retryAt };
  }

  private exhaustionLifted(state: QuotaState, now: string): boolean {
    if (!state.monthlyExhaustedAt) return true;
    if (state.exhaustedLimit !== undefined && this.config.monthlyLimit > state.exhaustedLimit) return true;
    if (this.config.billingResetDay) return Date.parse(now) >= Date.parse(this.resetAfter(state.monthlyExhaustedAt));
    return false;
  }

  private probeDue(state: QuotaState, now: string): boolean {
    if (!state.monthlyExhaustedAt) return true;
    if (this.config.billingResetDay) return false; // the reset day lifts it; no probing needed
    const last = Math.max(Date.parse(state.monthlyExhaustedAt), state.headers ? Date.parse(state.headers.observedAt) : 0);
    return Date.parse(now) - last >= this.config.exhaustedProbeHours * 3_600_000;
  }

  private nextProbe(state: QuotaState, now: string): string {
    if (this.config.billingResetDay && state.monthlyExhaustedAt) return this.resetAfter(state.monthlyExhaustedAt);
    const from = state.monthlyExhaustedAt ?? now;
    return new Date(Math.max(Date.parse(now) + 60 * MINUTE_MS, Date.parse(from) + this.config.exhaustedProbeHours * 3_600_000)).toISOString();
  }

  /** Midnight IST on the next billing reset day after `at`. */
  private resetAfter(at: string): string {
    const day = this.config.billingResetDay!;
    const ist = new Date(Date.parse(at) + 330 * MINUTE_MS);
    let y = ist.getUTCFullYear();
    let m = ist.getUTCMonth();
    if (ist.getUTCDate() >= day) m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
    return new Date(Date.UTC(y, m, day) - 330 * MINUTE_MS).toISOString();
  }

  /** Calls per day the rest of the budget allows, above the reserve. */
  dailyAllowance(s: QuotaSnapshot, now: string): number {
    const ist = new Date(Date.parse(now) + 330 * MINUTE_MS);
    let daysLeft: number;
    if (this.config.billingResetDay) {
      const reset = new Date(this.resetAfter(now));
      daysLeft = Math.max(1, Math.ceil((reset.getTime() - Date.parse(now)) / 86_400_000));
    } else {
      const lastDay = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + 1, 0)).getUTCDate();
      daysLeft = Math.max(1, lastDay - ist.getUTCDate() + 1);
    }
    const spare = Math.max(0, s.remaining + s.usedToday - this.config.reserve);
    return Math.max(1, Math.floor(spare / daysLeft));
  }

  /** Add one call to this month's and today's tallies. A failed count never stops a call. */
  async count(now: string, kind: "live" | "schedule", n = 1): Promise<void> {
    if (n <= 0) return;
    await Promise.all([this.tally.countCalls(istMonth(now), kind, n), this.tally.countCalls(istDay(now), kind, n)]);
  }
}

export { istDay, minuteKey };
