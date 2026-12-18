"use client";

import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { ArrowDownRight, ArrowUpRight, BellRing, ChevronRight, LogIn, LogOut } from "lucide-react";
import type { AlertRecord } from "@fog-mode/shared";
import { ALERT_META } from "@/components/journey/journey-parts";
import { AnimatedNumber, signedMinutes } from "@/components/motion/animated-number";
import { RISK_COLOR } from "@/components/signal/signal";
import { useMarkAlertsRead } from "@/hooks/use-fog-mode";
import { formatRelative, formatTime } from "@/lib/format";
import { fadeUp, stagger } from "@/lib/motion";
import { useUI } from "@/lib/ui-store";
import { cn } from "@/lib/utils";
import type { JourneySummary } from "@/types/api";

function Module({ title, aside, children, className }: { title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <motion.section variants={fadeUp} className={cn("flex min-w-0 flex-col", className)}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-bold">{title}</h2>
        {aside}
      </div>
      {children}
    </motion.section>
  );
}

/** What happens next across every monitored journey, soonest first. */
function ComingUp({ journeys, now }: { journeys: JourneySummary[]; now: number }) {
  const ui = useUI();
  const items = journeys
    .flatMap((s) => [
      { id: `${s.journey.id}-a`, s, at: s.assessment.arrival.expected, kind: "arrive" as const },
      { id: `${s.journey.id}-d`, s, at: s.journey.secondTrain.scheduledDeparture, kind: "depart" as const },
    ])
    .filter((x) => Date.parse(x.at) >= now - 60_000)
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(0, 5);
  return (
    <Module title="Coming up">
      {items.length ? (
        <ol className="flex flex-col">
          {items.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => ui.setFocusJourneyId(x.s.journey.id)}
                className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-surface-hover"
              >
                <span className="w-12 shrink-0 font-mono text-sm font-bold tabular">{formatTime(x.at)}</span>
                {x.kind === "arrive" ? <LogIn className="size-4 shrink-0 text-volt" /> : <LogOut className="size-4 shrink-0" style={{ color: RISK_COLOR[x.s.assessment.state] }} />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    <span className="font-mono tabular">{x.kind === "arrive" ? x.s.journey.firstTrain.number : x.s.journey.secondTrain.number}</span>{" "}
                    {x.kind === "arrive" ? "arrives at" : "leaves"} {x.s.journey.transferStation.name}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {x.kind === "depart" && x.s.assessment.currentDeparturePlatform ? `Platform ${x.s.assessment.currentDeparturePlatform}, ` : ""}
                    {formatRelative(x.at, now)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">No trains coming up.</p>
      )}
    </Module>
  );
}

/** Every first train's delay and when we last heard about it. */
function Delays({ journeys, now }: { journeys: JourneySummary[]; now: number }) {
  const ui = useUI();
  const rows = [...journeys].sort((a, b) => b.assessment.arrival.delayMinutes - a.assessment.arrival.delayMinutes);
  return (
    <Module title="Train delays">
      <ul className="flex flex-col">
        {rows.map((s) => {
          const d = s.assessment.arrival.delayMinutes;
          const stale = s.assessment.freshness === "STALE";
          const o = s.latestObservation;
          return (
            <li key={s.journey.id}>
              <button
                type="button"
                onClick={() => ui.setFocusJourneyId(s.journey.id)}
                className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-surface-hover"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    <span className="font-mono tabular">{s.journey.firstTrain.number}</span> {s.journey.firstTrain.name}
                  </span>
                  <span className={cn("block truncate text-xs", stale ? "text-critical" : "text-muted-foreground")}>
                    {o ? `${stale ? "No update for " : "Updated "}${formatRelative(o.receivedAt, now).replace(" ago", stale ? "" : " ago")}` : "No running status yet"}
                  </span>
                </span>
                {d > 0 ? <ArrowUpRight className="size-4 text-watch" /> : <ArrowDownRight className="size-4 text-clear" />}
                <span className={cn("w-[4.5rem] text-right font-mono text-sm font-bold tabular", d > 15 ? "text-risk" : d > 0 ? "text-watch" : "text-clear")}>
                  {o ? (
                    <>
                      <AnimatedNumber value={d} format={signedMinutes} /> min
                    </>
                  ) : (
                    "--"
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Module>
  );
}

/** Unread notifications, newest first. Clicking one opens its journey. */
function Notifications({ alerts, now, label }: { alerts: AlertRecord[]; now: number; label: (id: string) => string | undefined }) {
  const ui = useUI();
  const router = useRouter();
  const markRead = useMarkAlertsRead();
  const sent = alerts.filter((a) => a.alertStatus === "SENT" && a.alertType !== "MONITORING_STARTED");
  const unread = sent.filter((a) => !a.readAt).length;
  return (
    <Module
      title="Notifications"
      aside={
        <button type="button" onClick={() => ui.setAlertsOpen(true)} className="cursor-pointer text-xs font-semibold text-link hover:underline">
          <AnimatedNumber value={unread} /> unread
        </button>
      }
    >
      <ul className="flex flex-col">
        <AnimatePresence initial={false}>
          {sent.slice(0, 4).map((a) => {
            const m = ALERT_META[a.alertType];
            return (
              <motion.li key={a.alertId} layout initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <button
                  type="button"
                  onClick={() => {
                    if (!a.readAt) markRead.mutate([a.alertId]);
                    router.push(`/journeys/detail/?id=${a.journeyId}`);
                  }}
                  className="group flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-surface-hover"
                >
                  <span className={cn("grid size-7 shrink-0 place-items-center rounded-full", m.tone)}>
                    <m.icon className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-sm", !a.readAt && "font-bold")}>{a.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {label(a.journeyId)}, {formatRelative(a.createdAt, now)}
                    </span>
                  </span>
                  {!a.readAt ? <span className="size-2 rounded-full bg-volt" aria-label="Unread" /> : <ChevronRight className="size-4 text-muted-foreground opacity-0 transition group-hover:opacity-100" />}
                </button>
              </motion.li>
            );
          })}
        </AnimatePresence>
        {!sent.length ? (
          <li className="flex items-center gap-2 px-2 py-2 text-sm text-muted-foreground">
            <BellRing className="size-4" /> Nothing yet.
          </li>
        ) : null}
      </ul>
    </Module>
  );
}

export function DashboardModules({
  journeys,
  alerts,
  now,
}: {
  journeys: JourneySummary[];
  alerts: AlertRecord[];
  now: number;
}) {
  const active = journeys.filter((s) => s.journey.status === "MONITORING");
  const label = (id: string) => {
    const s = journeys.find((x) => x.journey.id === id);
    return s ? `${s.journey.firstTrain.boardingStation.name} to ${s.journey.secondTrain.destination.name}` : undefined;
  };
  return (
    <motion.div initial="hidden" animate="show" variants={stagger(0.08, 0.1)} className="panel grid gap-6 p-4 sm:p-5 lg:grid-cols-3 lg:divide-x lg:divide-border lg:[&>*:not(:first-child)]:pl-6">
      <ComingUp journeys={active} now={now} />
      <Delays journeys={active} now={now} />
      <Notifications alerts={alerts} now={now} label={label} />
    </motion.div>
  );
}
