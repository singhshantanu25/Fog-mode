"use client";

import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowRight, Sparkles, X } from "lucide-react";
import type { AlertRecord, Journey } from "@fog-mode/shared";
import { Chat } from "@/components/assistant/chat";
import { ALERT_META } from "@/components/journey/journey-parts";
import { useMarkAlertsRead } from "@/hooks/use-fog-mode";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

type Tone = "critical" | "warning" | "info" | "good";
function toneOf(a: AlertRecord): Tone {
  if (a.alertType === "CONNECTION_INFEASIBLE" || a.riskState === "CRITICAL") return "critical";
  if (a.alertType === "CONNECTION_RECOVERED") return "good";
  if (a.alertType === "MONITORING_STARTED" || a.alertType === "PLATFORM_CHANGED") return a.alertType === "PLATFORM_CHANGED" ? "warning" : "info";
  return "warning";
}
const TONE: Record<Tone, { card: string; icon: string; title: string }> = {
  critical: { card: "border-critical/15 bg-critical-tint", icon: "bg-[#d3261e] text-white", title: "text-critical" },
  warning: { card: "border-watch/20 bg-watch-tint", icon: "bg-[#e0a100] text-white", title: "text-watch" },
  info: { card: "border-border bg-paper-50", icon: "bg-charcoal-700 text-white", title: "text-foreground" },
  good: { card: "border-clear/15 bg-clear-tint", icon: "bg-[#1d7a4b] text-white", title: "text-clear" },
};

/**
 * Unread alerts, newest first. Dismissing marks an alert read: the record,
 * its history and the connection's risk are untouched.
 */
export function ActiveAlerts({ alerts, journeys, now, className }: { alerts: AlertRecord[]; journeys: Journey[]; now: number; className?: string }) {
  const markRead = useMarkAlertsRead();
  const reduce = useReducedMotion();
  const unread = alerts.filter((a) => !a.readAt && a.alertStatus === "SENT");
  const shown = unread.slice(0, 3);
  const trainsOf = (id: string) => journeys.find((j) => j.id === id);
  return (
    <section aria-labelledby="alerts-title" className={cn("stage min-w-0 p-5", className)}>
      <div className="flex items-center justify-between gap-3">
        <h2 id="alerts-title" className="flex items-center gap-3 text-[1.15rem] font-bold">
          <span aria-hidden className="h-6 w-[3px] rounded-full bg-signal" />
          Active Alerts <span className="font-mono text-base font-semibold tabular text-muted-foreground">({unread.length})</span>
        </h2>
        <Link href="/alerts/" className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground transition hover:text-foreground">
          View All <ArrowRight className="size-4" />
        </Link>
      </div>
      <ul className="mt-4 flex flex-col gap-2.5">
        <AnimatePresence initial={false}>
          {shown.map((a) => {
            const meta = ALERT_META[a.alertType];
            const tone = TONE[toneOf(a)];
            const j = trainsOf(a.journeyId);
            return (
              <motion.li
                key={a.alertId}
                layout={!reduce}
                initial={reduce ? false : { opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, x: 40, height: 0, marginTop: 0 }}
                transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                className={cn("relative flex gap-3 rounded-xl border p-3 pr-9", tone.card)}
              >
                <span className={cn("grid size-7 shrink-0 place-items-center rounded-full", tone.icon)}>
                  <meta.icon className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className={cn("text-sm font-semibold", tone.title)}>{meta.label}</p>
                    <time dateTime={a.createdAt} className="shrink-0 text-xs text-muted-foreground">
                      {formatRelative(a.createdAt, now)}
                    </time>
                  </div>
                  {j ? (
                    <p className="font-mono text-xs text-muted-foreground tabular">
                      {j.firstTrain.number} → {j.secondTrain.number} · {j.transferStation.code}
                    </p>
                  ) : null}
                  <p className="mt-0.5 text-sm leading-snug text-foreground/90">{a.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => markRead.mutate([a.alertId])}
                  aria-label={`Dismiss alert: ${meta.label}`}
                  className="absolute right-1.5 top-1.5 grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition hover:bg-black/5 hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {shown.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">No unread alerts. New ones slide in here as the risk engine raises them.</p> : null}
      {unread.length > shown.length ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {unread.length - shown.length} more in the <Link href="/alerts/" className="font-semibold text-link hover:underline">Alert centre</Link>.
        </p>
      ) : null}
    </section>
  );
}

/** "Ask Fog Mode": the Gemini assistant, answering from the engine's facts for one journey. */
export function AskPanel({ journey, className }: { journey?: Journey; className?: string }) {
  return (
    <section aria-labelledby="ask-title" className={cn("stage flex flex-col overflow-hidden", className)}>
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <h2 id="ask-title" className="flex items-center gap-2.5 text-[1.15rem] font-bold">
          <Sparkles className="size-5 text-signal" /> Ask Fog Mode
        </h2>
        <span className="rounded-md bg-signal px-1.5 py-0.5 text-[11px] font-bold tracking-wide text-white">AI</span>
      </div>
      {journey ? (
        <>
          <p className="px-5 pt-1 text-xs text-muted-foreground">
            About {journey.firstTrain.number} to {journey.secondTrain.number} at {journey.transferStation.name}. Answers use Fog Mode&apos;s own risk estimate.
          </p>
          <div className="flex h-[300px] min-h-0 flex-col">
            <Chat journeyId={journey.id} compact />
          </div>
        </>
      ) : (
        <p className="px-5 pb-5 pt-2 text-sm text-muted-foreground">Plan a journey first. The assistant answers questions about a connection you&apos;re watching.</p>
      )}
    </section>
  );
}
