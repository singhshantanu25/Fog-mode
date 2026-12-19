"use client";

import { useState } from "react";
import { CircleAlert, CirclePause, Clock, RefreshCw, TrainFront } from "lucide-react";
import { describeAge, type DataFreshness, type TrainDataStatus } from "@fog-mode/shared";
import { useRefreshJourney } from "@/hooks/use-fog-mode";
import { formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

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

function TrainRow({ s, now }: { s: TrainDataStatus; now: number }) {
  const paused = s.monitoringStatus === "PAUSED_MONTHLY_QUOTA" || s.monitoringStatus === "PAUSED_MINUTE_LIMIT";
  const checkedMin = s.lastFetchedAt ? Math.max(0, Math.floor((now - Date.parse(s.lastFetchedAt)) / 60_000)) : null;
  return (
    <li className="flex min-w-0 flex-col gap-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <TrainFront className="size-4 text-muted-foreground" aria-hidden />
        <span className="font-mono text-sm font-semibold tabular">{s.trainNumber}</span>
        <span className="text-xs text-muted-foreground">{s.role === "FIRST" ? "first train" : "connecting train"}</span>
        <FreshnessBadge freshness={s.freshness} />
      </div>
      <p className="text-sm">
        {describeAge(s.ageMinutes)}
        {s.providerUpdatedAt ? <span className="text-muted-foreground"> RailRadar&apos;s time: {formatTime(s.providerUpdatedAt)} IST.</span> : null}
      </p>
      <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          {paused ? <CirclePause className="size-3" aria-hidden /> : s.monitoringStatus === "RETRYING" ? <CircleAlert className="size-3" aria-hidden /> : <Clock className="size-3" aria-hidden />}
          {STATE[s.monitoringStatus]}
        </span>
        {checkedMin !== null ? <span>Fog Mode last asked {checkedMin < 1 ? "just now" : `${checkedMin} min ago`}</span> : null}
        {s.nextCheckAt && s.monitoringStatus !== "ENDED" ? <span>Next check about {formatTime(s.nextCheckAt)} IST</span> : null}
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
  const refresh = useRefreshJourney();
  const [message, setMessage] = useState<string | null>(null);
  const now = Date.now();
  if (!dataStatus?.length) return null;
  const pausedMonthly = dataStatus.some((s) => s.monitoringStatus === "PAUSED_MONTHLY_QUOTA");
  return (
    <section aria-labelledby={`fresh-${journeyId}`} className={cn("panel p-4", className)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 id={`fresh-${journeyId}`} className="text-sm font-bold">
          Railway data
        </h3>
        {live && monitoring ? (
          <button
            type="button"
            disabled={refresh.isPending}
            onClick={() =>
              refresh.mutate(journeyId, {
                onSuccess: (r) => setMessage(r.message),
                onError: (e) => setMessage(e instanceof Error ? e.message : "Couldn't refresh right now."),
              })
            }
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={cn("size-3.5", refresh.isPending && "animate-spin")} aria-hidden />
            Check now
          </button>
        ) : null}
      </div>
      <ul className="divide-y divide-border">
        {dataStatus.map((s) => (
          <TrainRow key={s.role} s={s} now={now} />
        ))}
      </ul>
      {pausedMonthly ? (
        <p className="mt-3 rounded-lg bg-watch-tint px-3 py-2 text-xs">
          Automatic updates are paused to save this month&apos;s RailRadar quota. The last known update is kept, and the connection estimate allows for it being old.
        </p>
      ) : null}
      {message ? (
        <p role="status" className="mt-3 text-xs text-muted-foreground">
          {message}
        </p>
      ) : null}
    </section>
  );
}

/** One line for headers: the first train's railway update age, never our own fetch time. */
export function railwayUpdateLine(dataStatus?: TrainDataStatus[]): { text: string; freshness: DataFreshness } | null {
  const first = dataStatus?.find((s) => s.role === "FIRST");
  if (!first) return null;
  const age = first.ageMinutes;
  const text = age === null ? "No railway update yet" : age < 1 ? "Railway update just now" : `Railway update ${age < 60 ? `${age} min` : `${Math.floor(age / 60)} h ${age % 60} min`} ago`;
  return { text, freshness: first.freshness };
}
