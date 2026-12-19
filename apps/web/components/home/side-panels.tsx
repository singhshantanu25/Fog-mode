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
const TONE: Record<Tone, { card: string; icon: string; title: string; shape: "triangle" | "circle" }> = {
  critical: { card: "border-[#f3cfcb] bg-[#fdecea]", icon: "text-[#d3261e]", title: "text-[#c0221b]", shape: "circle" },
  warning: { card: "border-[#f6e0c4] bg-[#fdf3e6]", icon: "text-[#ef9a10]", title: "text-[#c26a0a]", shape: "triangle" },
  info: { card: "border-border bg-paper-50", icon: "text-charcoal-700", title: "text-foreground", shape: "circle" },
  good: { card: "border-clear/15 bg-clear-tint", icon: "text-[#1d7a4b]", title: "text-clear", shape: "circle" },
};

/** Filled warning shapes, as on the reference: an amber triangle or a red disc, each with "!". */
function AlertGlyph({ shape, className }: { shape: "triangle" | "circle"; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-7 shrink-0", className)} aria-hidden>
      {shape === "triangle" ? (
        <path d="M12 2.2 L23 21.2 H1 Z" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      ) : (
        <circle cx="12" cy="12" r="11" fill="currentColor" />
      )}
      <rect x="10.8" y={shape === "triangle" ? 8.4 : 5.8} width="2.4" height="7.2" rx="1.2" fill="#fff" />
      <circle cx="12" cy={shape === "triangle" ? 18.2 : 17.4} r="1.4" fill="#fff" />
    </svg>
  );
}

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
    <section aria-labelledby="alerts-title" className={cn("stage min-w-0 px-5 pb-5 pt-4", className)}>
      <div className="flex items-center justify-between gap-3">
        <h2 id="alerts-title" className="flex items-center gap-3.5 text-[1.32rem] font-bold tracking-[-0.01em] xl:text-[1.25rem]">
          <span aria-hidden className="h-7 w-[3px] rounded-full bg-signal" />
          Active Alerts <span className="font-bold tabular">({unread.length})</span>
        </h2>
        <Link href="/alerts/" className="inline-flex items-center gap-1.5 text-[0.9rem] font-medium text-charcoal-700 transition hover:text-foreground">
          View All <ArrowRight className="size-[18px]" strokeWidth={1.8} />
        </Link>
      </div>
      <ul className="mt-3.5 flex flex-col gap-2.5">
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
                className={cn("group relative flex gap-3.5 rounded-lg border px-4 py-3", tone.card)}
              >
                <AlertGlyph shape={tone.shape} className={cn("mt-0.5", tone.icon)} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className={cn("text-[1rem] font-semibold", tone.title)}>{meta.label}</p>
                    <time dateTime={a.createdAt} className="shrink-0 text-[0.85rem] text-charcoal-600 transition-opacity group-focus-within:opacity-0 group-hover:opacity-0 [@media(hover:none)]:mr-6">
                      {formatRelative(a.createdAt, now)}
                    </time>
                  </div>
                  {j ? (
                    <p className="sr-only">
                      {j.firstTrain.number} to {j.secondTrain.number} at {j.transferStation.code}
                    </p>
                  ) : null}
                  <p className="mt-0.5 text-[0.88rem] leading-snug text-charcoal-900">{a.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => markRead.mutate([a.alertId])}
                  aria-label={`Dismiss alert: ${meta.label}`}
                  className="absolute right-2 top-2 grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground opacity-0 transition hover:bg-black/5 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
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
        <h2 id="ask-title" className="flex items-center gap-3 text-[1.32rem] font-bold tracking-[-0.01em] xl:text-[1.25rem]">
          <Sparkles className="size-6 text-signal" strokeWidth={1.8} /> Ask Fog Mode
        </h2>
        <span className="rounded-md bg-signal px-2 py-0.5 text-[11px] font-bold tracking-wide text-white">AI</span>
      </div>
      {journey ? (
        <>
          <p className="sr-only">
            About {journey.firstTrain.number} to {journey.secondTrain.number} at {journey.transferStation.name}. Answers use Fog Mode&apos;s own risk estimate.
          </p>
          <div className="flex min-h-0 flex-col">
            <Chat journeyId={journey.id} inline />
          </div>
        </>
      ) : (
        <p className="px-5 pb-5 pt-2 text-sm text-muted-foreground">Plan a journey first. The assistant answers questions about a connection you&apos;re watching.</p>
      )}
    </section>
  );
}
