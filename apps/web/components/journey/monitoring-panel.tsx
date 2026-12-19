"use client";

import { useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowUpDown,
  CircleCheck,
  CloudFog,
  Copy,
  FlaskConical,
  History,
  MapPin,
  PauseCircle,
  Radio,
  RefreshCw,
  TrainFront,
  TriangleAlert,
  Users,
} from "lucide-react";
import { freshnessLimits, type Journey, type RiskAssessment, type TrainObservation } from "@fog-mode/shared";
import { AnimatedNumber, signedMinutes } from "@/components/motion/animated-number";
import { CONFIDENCE_LABEL } from "@/components/signal/signal";
import { Switch } from "@/components/ui/form-controls";
import { Tooltip } from "@/components/ui/misc";
import { DismissButton } from "@/components/ui/dismiss-button";
import { dismiss, isDismissed, noticeKey, subscribeDismissals } from "@/lib/dismissals";
import { formatRelative, formatTime, signed } from "@/lib/format";
import { useUI } from "@/lib/ui-store";
import { cn } from "@/lib/utils";
import { observationText } from "@/lib/observation-text";
import type { ActivityEntry, ActivityKind } from "@/types/api";
import { apiModeFromEnv } from "@/services/api";

const FRESH_TONE = {
  FRESH: { label: "Fresh", text: "text-clear", bar: "bg-lamp-green" },
  AGING: { label: "Ageing", text: "text-watch", bar: "bg-lamp-yellow" },
  STALE: { label: "Stale", text: "text-critical", bar: "bg-lamp-red" },
} as const;

const ACTIVITY_ICON: Record<ActivityKind, typeof Radio> = {
  DELAY: TrainFront,
  CONFIRMED: RefreshCw,
  PLATFORM: ArrowUpDown,
  STALE: CloudFog,
  OUT_OF_ORDER: History,
  DUPLICATE: Copy,
  TRANSFER: Users,
  SCENARIO: FlaskConical,
  LOCATION: MapPin,
};

export interface FeedEvent {
  id: string;
  at: string;
  icon: typeof Radio;
  title: string;
  detail?: string;
  tone: "ok" | "muted" | "warn";
  demo: boolean;
}

/** Railway feed events and simulator actions, newest first. */
export function buildEvents(observations: TrainObservation[], activity: ActivityEntry[], journey: Journey): FeedEvent[] {
  const fromActivity: FeedEvent[] = activity.map((e) => ({
    id: e.id,
    at: e.at,
    icon: ACTIVITY_ICON[e.kind],
    title: e.label,
    detail: e.outcome,
    tone: e.riskAfter && e.riskBefore && e.riskAfter !== e.riskBefore ? "warn" : "ok",
    demo: true,
  }));
  const covered = new Set(activity.map((e) => e.at));
  const fromObs: FeedEvent[] = observations
    .filter((o) => !covered.has(o.receivedAt))
    .map((o) => ({
      id: o.observationId,
      at: o.receivedAt,
      icon: o.ignoredReason ? PauseCircle : o.kind === "LOCATION" ? MapPin : o.kind === "DEPARTURE_PLATFORM" ? ArrowUpDown : TrainFront,
      title: observationText(o, journey.transferStation.code),
      detail: o.ignoredReason ? `Ignored: ${o.ignoredReason.toLowerCase()}` : undefined,
      tone: o.ignoredReason ? "muted" : o.kind === "RUN_STATUS" && o.runStatus !== "RUNNING" ? "warn" : "ok",
      demo: o.dataSource === "DEMO_SIMULATOR",
    }));
  return [...fromActivity, ...fromObs].sort((a, b) => b.at.localeCompare(a.at));
}

function Stat({ label, children, sub, className }: { label: string; children: React.ReactNode; sub?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 rounded-lg border border-border bg-navy-900/60 px-3 py-2.5", className)}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="mt-0.5 text-lg font-bold leading-tight">{children}</div>
      {sub ? <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{sub}</p> : null}
    </div>
  );
}

export function MonitoringPanel({
  journey: j,
  assessment: a,
  events,
  now,
  showFeedSwitch = true,
  limit = 6,
}: {
  journey: Journey;
  assessment: RiskAssessment;
  events: FeedEvent[];
  now: number;
  showFeedSwitch?: boolean;
  limit?: number;
}) {
  const ui = useUI();
  const limits = freshnessLimits(a.checkIntervalMinutes);
  const age = a.dataAgeMinutes;
  const fresh = FRESH_TONE[a.freshness];
  const stale = a.freshness === "STALE";
  // Closing the stale-data notice hides it until a new update arrives; the
  // red panel border still marks the data as stale.
  const staleKey = noticeKey("stale", j.id, a.latestObservationId);
  const staleClosed = useSyncExternalStore(subscribeDismissals, () => isDismissed(staleKey), () => false);
  const nextIn = Math.max(0, Math.ceil((Date.parse(a.nextCheckAt) - now) / 1000));
  const lastObs = a.arrival.basis === "observed";
  const scale = limits.aging * 1.5;

  return (
    <section
      aria-labelledby={`mon-${j.id}`}
      className={cn("panel overflow-hidden transition-colors duration-500", stale && "border-lamp-red/40")}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h3 id={`mon-${j.id}`} className="flex items-center gap-2 text-sm font-bold">
          <span className="relative grid size-2.5 place-items-center">
            {!stale ? <span className="live-ping absolute inset-0 rounded-full bg-lamp-green" /> : null}
            <span className={cn("relative size-2.5 rounded-full", stale ? "bg-lamp-red" : "bg-lamp-green")} />
          </span>
          Monitoring
          {apiModeFromEnv() === "live" ? (
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-semibold">RailRadar feed</span>
          ) : (
            <span className="rounded-full bg-demo-tint px-2 py-0.5 text-[11px] font-semibold text-demo">Simulated feed</span>
          )}
        </h3>
        {showFeedSwitch && apiModeFromEnv() === "demo" ? (
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <Tooltip content="Sends a simulated delay update for one monitored journey every 20 seconds. Nothing is live.">
              <span className="underline decoration-dotted underline-offset-2">Demo feed</span>
            </Tooltip>
            <Switch checked={ui.demoFeed} onCheckedChange={ui.setDemoFeed} aria-label="Demo feed" />
          </label>
        ) : null}
      </div>

      <AnimatePresence initial={false}>
        {stale && !staleClosed ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <p role="alert" className="relative flex items-start gap-2.5 border-b border-lamp-red/30 bg-critical-tint py-2.5 pl-4 pr-12 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-critical" />
              <span>
                <span className="font-semibold text-critical">Stale railway data.</span> No update for {age} min. We&apos;re planning on the latest
                likely arrival and won&apos;t assume the train is on time.
              </span>
              <DismissButton onDismiss={() => dismiss(staleKey)} className="right-1.5 top-1.5" />
            </p>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 xl:grid-cols-5">
        <Stat label="Last updated" sub={lastObs ? `at ${formatTime(new Date(now - (age ?? 0) * 60_000).toISOString())}` : "waiting for the first update"}>
          {age === null ? "No data" : age < 1 ? "Just now" : (
            <>
              <AnimatedNumber value={age} /> <span className="text-sm font-semibold">min ago</span>
            </>
          )}
        </Stat>
        <Stat
          label="Data freshness"
          sub={`stale after ${limits.aging} min`}
        >
          <span className={fresh.text}>{age === null ? "No data" : fresh.label}</span>
          <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-navy-950">
            <motion.span
              className={cn("block h-full rounded-full", fresh.bar)}
              animate={{ width: `${Math.min(100, ((age ?? 0) / scale) * 100)}%` }}
              initial={false}
              transition={{ type: "spring", stiffness: 120, damping: 20 }}
            />
          </span>
        </Stat>
        <Stat label="Current delay" sub={lastObs ? `train ${j.firstTrain.number}` : "timetable only"}>
          {lastObs ? (
            <span className={cn("font-mono tabular", a.arrival.delayMinutes > 15 ? "text-risk" : a.arrival.delayMinutes > 0 ? "text-watch" : "text-clear")}>
              <AnimatedNumber value={a.arrival.delayMinutes} format={signedMinutes} /> <span className="text-sm">min</span>
            </span>
          ) : (
            "--"
          )}
        </Stat>
        <Stat
          label="Confidence"
          sub={stale ? "updates not current" : a.transfer.uncertain ? "platforms unconfirmed" : "fresh data, known route"}
        >
          <span className="flex items-center gap-2">
            {CONFIDENCE_LABEL[a.confidence]}
            <span className="flex gap-0.5" aria-hidden>
              {[1, 2, 3].map((n) => (
                <span
                  key={n}
                  className={cn(
                    "h-2.5 w-1.5 rounded-sm transition-colors duration-500",
                    n <= { HIGH: 3, MEDIUM: 2, LOW: 1 }[a.confidence] ? "bg-volt" : "bg-navy-700",
                  )}
                />
              ))}
            </span>
          </span>
        </Stat>
        <Stat label="Next check" sub={`every ${a.checkIntervalMinutes} min now`} className="col-span-2 sm:col-span-1">
          <span className="font-mono tabular">
            {nextIn <= 0 ? "Due now" : `${Math.floor(nextIn / 60)}:${String(nextIn % 60).padStart(2, "0")}`}
          </span>
        </Stat>
      </div>

      <div className="border-t border-border px-4 pb-3 pt-3">
        <h4 className="text-xs font-semibold text-muted-foreground">Recent railway events</h4>
        {events.length ? (
          <ol className="mt-2 flex flex-col">
            <AnimatePresence initial={false}>
              {events.slice(0, limit).map((e) => (
                <motion.li
                  key={e.id}
                  layout
                  initial={{ opacity: 0, x: -10, backgroundColor: "rgba(92,157,255,0.18)" }}
                  animate={{ opacity: 1, x: 0, backgroundColor: "rgba(92,157,255,0)" }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.5 }}
                  className="flex items-start gap-2.5 rounded-md px-1 py-1.5"
                >
                  <e.icon
                    className={cn(
                      "mt-0.5 size-3.5 shrink-0",
                      e.tone === "warn" ? "text-risk" : e.tone === "muted" ? "text-subtle-foreground" : "text-volt",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <p className={cn("text-sm leading-snug", e.tone === "muted" && "text-muted-foreground")}>{e.title}</p>
                    {e.detail ? <p className="truncate text-xs text-muted-foreground">{e.detail}</p> : null}
                  </div>
                  <time className="shrink-0 font-mono text-[11px] tabular text-muted-foreground" dateTime={e.at}>
                    {formatRelative(e.at, now)}
                  </time>
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
        ) : (
          <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
            <CircleCheck className="size-4" /> No railway events yet.
          </p>
        )}
      </div>
    </section>
  );
}
