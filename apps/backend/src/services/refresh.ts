import type { Journey, RiskAssessment } from "@fog-mode/shared";
import { refreshOpensAt, runId, type TrainPlan } from "../domain/run-plan";
import { newId } from "../lib/ids";
import type { TrainRunState } from "../repositories/monitoring";
import { evaluateJourney } from "./connection";
import type { Deps } from "./deps";
import { LEASE_MS, REFRESH_COOLDOWN_MINUTES, fetchRunWithLease, type FetchRunResult } from "./fetch-run";
import { journeyMonitoring } from "./runs";

/**
 * What the refresh button did for one train:
 * - FETCHED: RailRadar was called and sent a newer update (stored, risk recalculated).
 * - UNCHANGED: RailRadar was called and had nothing newer than what was stored.
 * - COOLDOWN: this train run was fetched in the last 30 minutes (by anyone); cached data returned, no call.
 * - IN_PROGRESS: another request is fetching this run right now; no second call.
 * - QUOTA: the RailRadar quota (monthly, its reserve, or the per-minute limit) doesn't allow a call now.
 * - ERROR: RailRadar was called and gave no usable data (timeout, 429, error); backing off.
 * - TOO_EARLY: the journey is too far off for live data to exist; no call.
 * - ENDED: this train no longer matters to the journey; no call.
 */
export type RefreshAction = "FETCHED" | "UNCHANGED" | "COOLDOWN" | "IN_PROGRESS" | "QUOTA" | "ERROR" | "TOO_EARLY" | "ENDED";

export interface TrainRefresh {
  role: "FIRST" | "SECOND";
  trainNumber: string;
  serviceDate: string;
  action: RefreshAction;
  /** RailRadar calls this request made for this train (0 unless it went upstream). */
  railRadarCalls: number;
  /** RailRadar's own last update time for the run (what the page shows), after this request. */
  providerUpdatedAt?: string;
  /** When Fog Mode last got usable data for the run (any trigger). */
  lastSuccessfulFetchAt?: string;
  /** When this request asked RailRadar, if it did. */
  fetchedAt?: string;
  /** The button may go to RailRadar for this run again from this time. */
  nextRefreshAllowedAt?: string;
  httpStatus?: number;
  /** NEW / UNCHANGED from RailRadar's update time; ERROR when no usable data. */
  cacheStatus?: "NEW" | "UNCHANGED" | "ERROR";
  errorCode?: string;
  message: string;
}

export interface RefreshOutcome {
  checkedAt: string;
  trains: TrainRefresh[];
  railRadarCalls: number;
  /** True when at least one train got a new RailRadar update. */
  updated: boolean;
  /** The journey's risk was recalculated from the stored observations during this request. */
  recalculated: boolean;
  message: string;
}

const minutesBetween = (later: string, earlier: string) => Math.max(0, Math.ceil((Date.parse(later) - Date.parse(earlier)) / 60_000));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

const ago = (now: string, at: string) => {
  const m = Math.max(0, Math.floor((Date.parse(now) - Date.parse(at)) / 60_000));
  return m < 1 ? "just now" : `${plural(m, "minute")} ago`;
};

function lastUpdateLine(run: TrainRunState | undefined, now: string): string {
  if (run?.providerUpdatedAt) return `Last railway update: ${ago(now, run.providerUpdatedAt)}.`;
  return "No railway update yet.";
}

/** The run's own cooldown end: its stored nextRefreshAllowedAt, or 30 minutes after the last fetch with data (runs fetched by older code). */
export function cooldownEnds(run: TrainRunState | undefined): string | undefined {
  const fromFetch = run?.lastSuccessAt ? Date.parse(run.lastSuccessAt) + REFRESH_COOLDOWN_MINUTES * 60_000 : 0;
  const stored = run?.nextRefreshAllowedAt ? Date.parse(run.nextRefreshAllowedAt) : 0;
  const end = Math.max(fromFetch, stored);
  return end ? new Date(end).toISOString() : undefined;
}

/**
 * The refresh button, end to end, for one journey. Synchronous: when it
 * returns, any new RailRadar update is stored, the journey's risk has been
 * recalculated from it, and every other journey on the same train runs has
 * an evaluation queued.
 *
 * Per train run (trainNumber + serviceDate), independently for both trains:
 * 1. Ended or too far off: no call.
 * 2. Fetched in the last 30 minutes, by anyone: cached data, no call.
 * 3. Quota (monthly, reserve, per-minute pause) says no: no call.
 * 4. Claim the run with one conditional write (lease + cooldown). Losing the
 *    claim means another request or Lambda has it: no second call.
 * 5. One call to RailRadar's live endpoint (never authoritative=true), then
 *    store, set the 30-minute cooldown, publish TrainStatusUpdated.
 */
export async function refreshJourney(deps: Deps, journey: Journey, assessment: RiskAssessment | undefined): Promise<RefreshOutcome> {
  const now = deps.clock();
  const log = deps.log.child({ journeyId: journey.id, route: "refresh" });
  const m = await journeyMonitoring(deps, journey, assessment, now);
  const opens = refreshOpensAt(journey);

  const trains = await Promise.all(m.plans.map((p) => refreshRun(deps, journey, p, m.runs.get(runId(p.run)), now, opens)));

  // Recalculate this journey now from whatever is stored (a fetch just now, or
  // the shared observation another journey's fetch left), so the response and
  // the stored assessment show it. Other journeys on the same runs are
  // recalculated by the TrainStatusUpdated event. No RailRadar call here.
  const haveData = trains.some((t) => ["FETCHED", "UNCHANGED", "COOLDOWN", "IN_PROGRESS", "ERROR", "QUOTA"].includes(t.action) && t.providerUpdatedAt);
  let recalculated = false;
  if (haveData) {
    try {
      const r = await evaluateJourney(deps, journey.id, { trigger: "observation" });
      recalculated = r === "evaluated" || r === "completed";
    } catch (err) {
      log.warn("Refresh: recalculation failed; the event pipeline will retry it", { error: err });
    }
  }
  const railRadarCalls = trains.reduce((n, t) => n + t.railRadarCalls, 0);
  const updated = trains.some((t) => t.action === "FETCHED");
  log.info("Manual refresh", {
    actions: trains.map((t) => `${t.trainNumber}:${t.action}`), railRadarCalls, recalculated,
    evidence: trains.map((t) => ({ train: t.trainNumber, httpStatus: t.httpStatus, providerUpdatedAt: t.providerUpdatedAt, fetchedAt: t.fetchedAt, cacheStatus: t.cacheStatus })),
  });
  return { checkedAt: now, trains, railRadarCalls, updated, recalculated, message: summaryMessage(trains) };
}

async function refreshRun(deps: Deps, journey: Journey, p: TrainPlan, run: TrainRunState | undefined, now: string, opens: string): Promise<TrainRefresh> {
  const base = { role: p.role, trainNumber: p.run.trainNumber, serviceDate: p.run.serviceDate, railRadarCalls: 0 };
  const cached = (action: RefreshAction, message: string, r: TrainRunState | undefined = run, next?: string): TrainRefresh => ({
    ...base, action, message,
    providerUpdatedAt: r?.providerUpdatedAt,
    lastSuccessfulFetchAt: r?.lastSuccessfulFetchAt ?? r?.lastSuccessAt,
    nextRefreshAllowedAt: next,
  });

  if (p.decision.tier === "done") return cached("ENDED", p.decision.reasons[0] ?? "This train no longer needs checking.");
  if (Date.parse(now) < Date.parse(opens)) {
    return cached("TOO_EARLY", `Railway updates for this journey open an hour before your first train leaves. ${lastUpdateLine(run, now)}`, run, opens);
  }
  const busy = (r: TrainRunState | undefined) => Boolean(r?.leaseUntil && Date.parse(r.leaseUntil) >= Date.parse(now));
  const cooling = (r: TrainRunState | undefined) => {
    const end = cooldownEnds(r);
    return end && Date.parse(end) > Date.parse(now) ? end : undefined;
  };
  const explain = (r: TrainRunState | undefined): TrainRefresh | undefined => {
    if (busy(r)) return cached("IN_PROGRESS", "Another request is getting this train's update right now.", r, r?.leaseUntil);
    const end = cooling(r);
    if (end) return cached("COOLDOWN", `${lastUpdateLine(r, now)} Next refresh available in ${plural(minutesBetween(end, now), "minute")}.`, r, end);
    return undefined;
  };
  const early = explain(run);
  if (early) return early;

  const permit = await deps.quota.permit("MANUAL", now);
  if (!permit.allowed) {
    return cached("QUOTA", permit.note ?? "RailRadar's quota doesn't allow a refresh right now.", run, permit.retryAt);
  }

  await deps.runs.register(p.run.trainNumber, p.run.serviceDate, p.watcher);
  const leaseId = newId("lse");
  if (!(await deps.runs.claimRefresh(p.run.trainNumber, p.run.serviceDate, leaseId, now, LEASE_MS, REFRESH_COOLDOWN_MINUTES * 60_000))) {
    // Someone else won the claim between our read and our write.
    const latest = await deps.runs.get(p.run.trainNumber, p.run.serviceDate);
    return explain(latest) ?? cached("IN_PROGRESS", "Another request is getting this train's update right now.", latest);
  }

  const { until: _u, ...watch } = p.watcher;
  let result: FetchRunResult;
  try {
    result = await fetchRunWithLease(deps, {
      trainNumber: p.run.trainNumber, serviceDate: p.run.serviceDate, startDate: p.run.startDate ?? run?.startDate,
      leaseId, watches: [watch], authoritative: false, trigger: "REFRESH",
    });
  } catch (err) {
    // fetchRunWithLease released the lease and set a backoff.
    const after = await deps.runs.get(p.run.trainNumber, p.run.serviceDate);
    deps.log.error("Refresh fetch failed", { trainNumber: p.run.trainNumber, error: err });
    return { ...cached("ERROR", "Something went wrong getting this train's update. Showing the last saved data.", after, after?.nextRefreshAllowedAt), errorCode: "INTERNAL" };
  }
  const after = await deps.runs.get(p.run.trainNumber, p.run.serviceDate);
  if (result.kind === "NO_WATCHERS") return cached("ENDED", "No journey depends on this train any more.", after);
  if (result.kind === "UNAVAILABLE") {
    const quota = result.reason === "MINUTE_LIMIT" || result.reason === "MONTHLY_QUOTA";
    const next = after?.nextRefreshAllowedAt;
    const wait = next ? ` You can try again in ${plural(minutesBetween(next, now), "minute")}.` : "";
    return {
      ...cached(quota && result.calls === 0 ? "QUOTA" : "ERROR", `${UNAVAILABLE_MESSAGE[result.reason] ?? "RailRadar didn't send usable data."} Showing the last saved data.${wait}`, after, next),
      railRadarCalls: result.calls,
      fetchedAt: result.calls ? now : undefined,
      httpStatus: result.response?.status,
      cacheStatus: result.calls ? "ERROR" : undefined,
      errorCode: result.reason,
    };
  }
  const next = after?.nextRefreshAllowedAt;
  return {
    ...cached(
      result.unchanged || result.older ? "UNCHANGED" : "FETCHED",
      result.unchanged || result.older
        ? `RailRadar has nothing newer. ${lastUpdateLine(after, now)}`
        : `New railway update received. ${lastUpdateLine(after, now)}`,
      after,
      next,
    ),
    railRadarCalls: result.calls,
    fetchedAt: result.fetchedAt,
    httpStatus: result.response?.status,
    cacheStatus: result.unchanged || result.older ? "UNCHANGED" : "NEW",
  };
}

const UNAVAILABLE_MESSAGE: Record<string, string> = {
  MINUTE_LIMIT: "RailRadar's per-minute limit was reached.",
  MONTHLY_QUOTA: "This month's RailRadar quota is used up, so refreshes are paused.",
  RATE_LIMITED: "RailRadar said too many requests.",
  TIMEOUT: "RailRadar didn't answer in time.",
  UPSTREAM_ERROR: "RailRadar returned an error.",
  INVALID_RESPONSE: "RailRadar's answer couldn't be read.",
  NOT_RUNNING: "RailRadar says this train isn't running on this date.",
  STATION_NOT_ON_ROUTE: "RailRadar's run of this train doesn't call at your change station near the planned time.",
  AUTH_FAILED: "Fog Mode couldn't sign in to RailRadar.",
  NOT_FOUND: "RailRadar doesn't know this train.",
};

function summaryMessage(trains: TrainRefresh[]): string {
  const a = new Set(trains.map((t) => t.action));
  if (a.has("FETCHED")) return "New railway update received. Your connection risk has been recalculated.";
  if (a.has("UNCHANGED")) return "Checked RailRadar: no newer update than the one shown.";
  if (a.has("ERROR")) return "Couldn't get a railway update just now. Showing the last saved data.";
  if (a.has("QUOTA")) return trains.find((t) => t.action === "QUOTA")!.message;
  if (a.has("IN_PROGRESS")) return "A railway update for this journey is already being fetched.";
  if (a.has("COOLDOWN")) return "Recently refreshed. Showing the saved railway data.";
  if (a.has("TOO_EARLY")) return "Railway updates for this journey haven't opened yet.";
  return "Neither train needs checking any more.";
}
