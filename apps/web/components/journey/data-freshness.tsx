"use client";

import { useState } from "react";
import { CircleAlert, CirclePause, Clock, RefreshCw, TrainFront } from "lucide-react";
import { describeAge, trainDisplayState, type DataFreshness, type TrainDataStatus, type TrainDisplayState } from "@fog-mode/shared";
import { useRefreshJourney } from "@/hooks/use-fog-mode";
import { formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { RefreshResult } from "@/types/api";
import { activeTrain } from "@/lib/home-status";
import { DEMO_JOURNEY_ID } from "@/services/demo/demo-journey";
import { staleConsequence, trainStatusLine } from "@/lib/train-line";

/**
 * How old each train's railway data is, kept apart from how recently Fog
 * Mode asked: RailRadar's own update time sets the age and the label, so
 * asking again and getting the same update never makes it look newer.
 */

const TONE: Record<DataFreshness, { label: string; cls: string }> = {
  FRESH: { label: "Fresh", cls: "bg-clear-tint text-clear" },
  RECENT: { label: "Recent", cls: "bg-watch-tint text-watch" },
  STALE: { label: "Stale", cls: "bg-critical-tint text-critical" },
  UNAVAILABLE: { label: "No update yet", cls: "bg-paper-200 text-muted-foreground" },
};

const STATE: Record<TrainDataStatus["monitoringStatus"], string> = {
  ACTIVE: "Checking automatically",
  WAITING: "Not checking yet",
  PAUSED_MINUTE_LIMIT: "Paused for a minute",
  PAUSED_MONTHLY_QUOTA: "Automatic updates paused",
  RETRYING: "Retrying",
  ENDED: "No longer checked",
};

export function FreshnessBadge({ freshness, className }: { freshness: DataFreshness; className?: string }) {
  const t = TONE[freshness];
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold", t.cls, className)}>{t.label}</span>;
}

/**
 * What one train's data is: Live (RailRadar, under 10 min, run live), Recent
 * (10-30 min), Stale (over 30 min), Timetable (no RailRadar update yet) or
 * Unavailable (tried, no usable data). Only Live gets the green dot.
 */
const DISPLAY: Record<TrainDisplayState, { label: string; cls: string; title: string }> = {
  LIVE: { label: "Live", cls: "bg-clear-tint text-clear", title: "RailRadar update under 10 minutes old" },
  RECENT: { label: "Recent", cls: "bg-watch-tint text-watch", title: "RailRadar update 10 to 30 minutes old" },
  STALE: { label: "Stale", cls: "bg-critical-tint text-critical", title: "RailRadar update over 30 minutes old" },
  TIMETABLE: { label: "Timetable", cls: "bg-paper-200 text-charcoal-700", title: "No RailRadar update yet: times are from the timetable" },
  UNAVAILABLE: { label: "Unavailable", cls: "bg-paper-200 text-critical", title: "RailRadar gave no usable data" },
};

export function displayOf(s: TrainDataStatus): TrainDisplayState {
  return s.display ?? trainDisplayState(s);
}

/** The demo journey's updates come from the simulator, so they never read as live railway data. */
const SIMULATED = { label: "Simulated", cls: "bg-demo-tint text-demo", title: "Demo journey: this update was simulated, not from RailRadar" };

export function DataStateBadge({ state, simulated, className }: { state: TrainDisplayState; simulated?: boolean; className?: string }) {
  if (simulated && state !== "TIMETABLE" && state !== "UNAVAILABLE") {
    return (
      <span title={SIMULATED.title} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", SIMULATED.cls, className)}>
        {SIMULATED.label}
      </span>
    );
  }
  const t = DISPLAY[state];
  return (
    <span title={t.title} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", t.cls, className)}>
      {state === "LIVE" ? <span aria-hidden className="size-1.5 rounded-full bg-clear" /> : null}
      {t.label}
    </span>
  );
}

function TrainRow({ s, now, simulated }: { s: TrainDataStatus; now: number; simulated?: boolean }) {
  const paused = s.monitoringStatus === "PAUSED_MONTHLY_QUOTA" || s.monitoringStatus === "PAUSED_MINUTE_LIMIT";
  const checkedMin = s.lastFetchedAt ? Math.max(0, Math.floor((now - Date.parse(s.lastFetchedAt)) / 60_000)) : null;
  return (
    <li className="flex min-w-0 flex-col gap-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <TrainFront className="size-4 text-muted-foreground" aria-hidden />
        <span className="font-mono text-sm font-semibold tabular">{s.trainNumber}</span>
        <span className="text-xs text-muted-foreground">{s.role === "FIRST" ? "first train" : "connecting train"}</span>
        <DataStateBadge state={displayOf(s)} simulated={simulated} />
      </div>
      <p className="text-sm">
        {simulated ? describeAge(s.ageMinutes).replace("railway update", "simulated update") : describeAge(s.ageMinutes)}
        {s.providerUpdatedAt ? (
          <span className="text-muted-foreground">
            {" "}
            {simulated ? "Simulated at" : "RailRadar's time:"} {formatTime(s.providerUpdatedAt)} IST.
          </span>
        ) : null}
        {staleConsequence(s, displayOf(s)) ? (
          <span className={cn("font-medium", displayOf(s) === "STALE" ? "text-critical" : "text-muted-foreground")}> {staleConsequence(s, displayOf(s))}</span>
        ) : null}
      </p>
      <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          {paused ? <CirclePause className="size-3" aria-hidden /> : s.monitoringStatus === "RETRYING" ? <CircleAlert className="size-3" aria-hidden /> : <Clock className="size-3" aria-hidden />}
          {STATE[s.monitoringStatus]}
        </span>
        {checkedMin !== null ? <span>Fog Mode last asked {checkedMin < 1 ? "just now" : `${checkedMin} min ago`}</span> : null}
        {s.nextCheckAt && s.monitoringStatus !== "ENDED" ? <span>Next automatic check about {formatTime(s.nextCheckAt)} IST</span> : null}
        {s.nextRefreshAllowedAt ? <span>Refresh available {formatTime(s.nextRefreshAllowedAt)} IST</span> : null}
      </p>
      {s.note && s.monitoringStatus !== "ACTIVE" ? <p className="text-xs text-muted-foreground">{s.note}</p> : null}
    </li>
  );
}

/** Per-train railway data age, monitoring state and (live only) a quota-checked manual refresh. */
export function DataFreshnessPanel({
  journeyId,
  dataStatus,
  live,
  monitoring,
  className,
}: {
  journeyId: string;
  dataStatus?: TrainDataStatus[];
  live: boolean;
  monitoring: boolean;
  className?: string;
}) {
  const [result, setResult] = useState<RefreshOutcomeView | null>(null);
  const now = Date.now();
  if (!dataStatus?.length) return null;
  const pausedMonthly = dataStatus.some((s) => s.monitoringStatus === "PAUSED_MONTHLY_QUOTA");
  return (
    <section aria-labelledby={`fresh-${journeyId}`} className={cn("panel p-4", className)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 id={`fresh-${journeyId}`} className="text-sm font-bold">
          {journeyId === DEMO_JOURNEY_ID ? "Train data (simulated)" : "Railway data"}
        </h3>
        {live && monitoring ? <RefreshButton journeyId={journeyId} variant="text" onResult={setResult} /> : null}
      </div>
      <ul className="divide-y divide-border">
        {dataStatus.map((s) => (
          <TrainRow key={s.role} s={s} now={now} simulated={journeyId === DEMO_JOURNEY_ID} />
        ))}
      </ul>
      {pausedMonthly ? (
        <p className="mt-3 rounded-lg bg-watch-tint px-3 py-2 text-xs">
          Automatic updates are paused to save this month&apos;s RailRadar quota. The last known update is kept, and the connection estimate allows for it being old.
        </p>
      ) : null}
      <RefreshStatusLine view={result} className="mt-3" />
    </section>
  );
}

/** One line for headers: the first train's railway update age, never our own fetch time. */
export function railwayUpdateLine(dataStatus?: TrainDataStatus[]): { text: string; freshness: DataFreshness; display: TrainDisplayState } | null {
  const first = activeTrain(dataStatus);
  if (!first) return null;
  const age = first.ageMinutes;
  const text = age === null ? "No railway update yet" : `Last railway update ${ageText(age)}`;
  return { text, freshness: first.freshness, display: displayOf(first) };
}

function ageText(min: number) {
  if (min < 1) return "just now";
  return `${min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`} ago`;
}

/* ---------- The refresh button and what it says ---------- */

type Tone = "ok" | "info" | "warn" | "error";

/** What the last press of the refresh button came to, in words, with a tone. */
export interface RefreshOutcomeView {
  tone: Tone;
  text: string;
  /** For the countdown: when the button can go to RailRadar again (earliest of the two trains). */
  nextAt?: string;
  at: number;
}

const minsUntil = (iso: string, now: number) => Math.max(1, Math.ceil((Date.parse(iso) - now) / 60_000));

export function describeRefresh(r: RefreshResult, now = Date.now()): RefreshOutcomeView {
  const acts = new Set(r.trains.map((t) => t.action));
  const nexts = r.trains.map((t) => t.nextRefreshAllowedAt).filter((x): x is string => Boolean(x) && Date.parse(x!) > now);
  const nextAt = nexts.sort()[0];
  const later = nextAt ? ` Next refresh available in ${minsUntil(nextAt, now)} min.` : "";
  if (!r.trains.length) return { tone: "info", text: r.message, at: now };
  if (acts.has("FETCHED")) {
    const which = r.trains.filter((t) => t.action === "FETCHED").map((t) => t.trainNumber).join(" and ");
    return { tone: "ok", text: `New railway update for ${which}. Connection risk recalculated.`, nextAt, at: now };
  }
  if (acts.has("ERROR")) {
    const t = r.trains.find((x) => x.action === "ERROR")!;
    return { tone: "error", text: `${t.trainNumber}: ${t.message}`, nextAt, at: now };
  }
  if (acts.has("QUOTA")) return { tone: "warn", text: r.trains.find((x) => x.action === "QUOTA")!.message, nextAt, at: now };
  if (acts.has("UNCHANGED")) return { tone: "info", text: `Checked RailRadar: nothing newer than what's shown.${later}`, nextAt, at: now };
  if (acts.has("IN_PROGRESS")) return { tone: "info", text: "An update for this journey is already being fetched. It will show here in a moment.", nextAt, at: now };
  if (acts.has("COOLDOWN")) {
    const t = r.trains.find((x) => x.action === "COOLDOWN")!;
    return { tone: "info", text: r.trains.every((x) => x.action === "COOLDOWN" || x.action === "ENDED") ? t.message : `Recently refreshed.${later}`, nextAt, at: now };
  }
  if (acts.has("TOO_EARLY")) return { tone: "info", text: `Railway updates open ${nextAt ? `at ${formatTime(nextAt)} IST` : "closer to the journey"}, an hour before your first train leaves.`, nextAt, at: now };
  return { tone: "info", text: r.message, at: now };
}

const LINE_TONE: Record<Tone, string> = {
  ok: "text-clear",
  info: "text-muted-foreground",
  warn: "text-watch",
  error: "text-critical",
};

export function RefreshStatusLine({ view, pending, className }: { view: RefreshOutcomeView | null; pending?: boolean; className?: string }) {
  if (pending) {
    return (
      <p role="status" aria-live="polite" className={cn("text-xs text-muted-foreground", className)}>
        Checking railway updates...
      </p>
    );
  }
  if (!view) return null;
  return (
    <p role="status" aria-live="polite" className={cn("text-xs", LINE_TONE[view.tone], className)}>
      {view.text}
    </p>
  );
}

/**
 * The refresh button. Each press asks the backend, which decides per train
 * run whether RailRadar may be called (30-minute cooldown, quota) and answers
 * only when the result is stored. While it works the button is disabled, so
 * double clicks can't send a second request; it always comes back, with the
 * outcome in words, on success, a refusal or an error.
 */
export function RefreshButton({
  journeyId,
  variant = "icon",
  onResult,
  onPendingChange,
  className,
}: {
  journeyId: string;
  variant?: "icon" | "text";
  onResult: (v: RefreshOutcomeView) => void;
  onPendingChange?: (pending: boolean) => void;
  className?: string;
}) {
  const refresh = useRefreshJourney();
  const press = () => {
    if (refresh.isPending) return;
    onPendingChange?.(true);
    refresh.mutate(journeyId, {
      onSuccess: (r) => onResult(describeRefresh(r)),
      onError: (e) =>
        onResult({
          tone: "error",
          text: e instanceof Error && e.name !== "TimeoutError" ? `${e.message} Your saved data is still shown.` : "The railway check took too long. Your saved data is still shown; try again in a minute.",
          at: Date.now(),
        }),
      onSettled: () => onPendingChange?.(false),
    });
  };
  const busy = refresh.isPending;
  if (variant === "text") {
    return (
      <button
        type="button"
        onClick={press}
        disabled={busy}
        aria-busy={busy}
        className={cn(
          "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold transition hover:bg-surface-hover disabled:cursor-wait disabled:opacity-70",
          className,
        )}
      >
        <RefreshCw className={cn("size-3.5", busy && "animate-spin")} aria-hidden />
        {busy ? "Checking railway updates..." : "Check now"}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={press}
      disabled={busy}
      aria-busy={busy}
      aria-label={busy ? "Checking railway updates" : "Check for a railway update"}
      title={busy ? "Checking railway updates..." : "Check for a railway update"}
      className={cn(
        "grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95 disabled:cursor-wait",
        className,
      )}
    >
      <RefreshCw className={cn("size-[18px]", busy && "animate-spin")} strokeWidth={1.8} aria-hidden />
    </button>
  );
}

/**
 * The refresh area: one short line per train with its data label, delay and
 * how old RailRadar's last update is, saying plainly when it's old and what
 * that means for the risk. When Fog Mode last fetched it, the next automatic
 * check and the monitoring state are in the row's tooltip.
 */
export function RefreshArea({ dataStatus, now, arrived, className }: { dataStatus?: TrainDataStatus[]; now: number; arrived?: boolean; className?: string }) {
  if (!dataStatus?.length) return null;
  return (
    <ul className={cn("divide-y divide-border rounded-lg border border-border bg-paper-50/70 text-[0.8rem] text-charcoal-700", className)}>
      {dataStatus.map((s) => {
        const fetched = s.lastSuccessfulFetchAt ?? s.lastSuccessAt;
        const ended = s.monitoringStatus === "ENDED";
        const display = displayOf(s);
        const isArrived = s.role === "FIRST" && Boolean(arrived) && ended;
        const tip = [
          s.providerUpdatedAt ? `RailRadar's update: ${formatTime(s.providerUpdatedAt)} IST.` : "No RailRadar update yet.",
          fetched ? `Fog Mode last fetched it at ${formatTime(fetched)} IST.` : "",
          ended ? "Monitoring ended." : s.nextCheckAt ? `Next automatic check about ${formatTime(s.nextCheckAt)} IST.` : `${STATE[s.monitoringStatus]}.`,
        ]
          .filter(Boolean)
          .join(" ");
        const refreshIn = s.nextRefreshAllowedAt && Date.parse(s.nextRefreshAllowedAt) > now ? minsUntil(s.nextRefreshAllowedAt, now) : null;
        return (
          <li key={s.role} title={tip} className="flex items-center gap-x-2 px-3 py-1.5">
            <span className="font-mono font-semibold text-foreground tabular">{s.trainNumber}</span>
            {isArrived ? (
              <span className="inline-flex shrink-0 items-center rounded-full bg-clear-tint px-2 py-0.5 text-[11px] font-semibold text-clear">Arrived</span>
            ) : (
              <DataStateBadge state={display} className="shrink-0" />
            )}
            <span className={cn("min-w-0 flex-1 first-letter:uppercase", display === "STALE" && !isArrived && "text-critical")}>{trainStatusLine(s, display, { arrived: isArrived })}</span>
            {refreshIn !== null && !ended ? (
              <span className="hidden shrink-0 whitespace-nowrap text-[0.74rem] text-muted-foreground sm:inline">Refresh in {refreshIn} min</span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
