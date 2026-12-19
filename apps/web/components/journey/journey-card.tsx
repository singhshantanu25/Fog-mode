"use client";

import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, ChevronDown, Footprints, MessageCircleQuestion, TrainFront } from "lucide-react";
import { AnimatedNumber, signedMinutes } from "@/components/motion/animated-number";
import { MiniRoute } from "@/components/rail/journey-route";
import { RiskIndicator } from "@/components/journey/connection-summary";
import { FreshnessMark, RISK_COLOR, RISK_META } from "@/components/signal/signal";
import { Button } from "@/components/ui/button";
import { JourneyActionsMenu } from "@/components/journey/journey-actions";
import { formatDay, formatRelative, formatTime } from "@/lib/format";
import { useUI } from "@/lib/ui-store";
import { cn } from "@/lib/utils";
import { DataStateBadge, displayOf } from "@/components/journey/data-freshness";
import { activeTrain } from "@/lib/home-status";
import type { JourneySummary } from "@/types/api";

const STATUS_LABEL = { MONITORING: "Monitoring", SCHEDULED: "Scheduled", COMPLETED: "Completed", CANCELLED: "Cancelled" };

/**
 * A journey on the overview. Selecting it puts it on the stage; selecting it
 * again expands the card in place with both trains and quick actions.
 */
export function JourneyCard({
  summary,
  now,
  selected,
  expanded,
  onSelect,
}: {
  summary: JourneySummary;
  now: number;
  selected: boolean;
  expanded: boolean;
  onSelect: () => void;
}) {
  const ui = useUI();
  const { journey: j, assessment: a } = summary;
  const active = j.status === "MONITORING";
  const meta = RISK_META[a.state];
  const observed = a.arrival.basis === "observed";
  // Same rule as the overview: once the first train is in, the connecting train's data is what counts.
  const arrived = Boolean(a.arrivalConfirmed);
  const feed = activeTrain(summary.dataStatus);

  return (
    <motion.li
      layout="position"
      className={cn(
        "group relative overflow-hidden rounded-xl border bg-surface transition-[border-color,box-shadow,background-color,transform] duration-200",
        selected
          ? "border-volt/60 bg-navy-800 shadow-[0_0_0_1px_rgb(211_38_30/0.18),0_14px_30px_-18px_rgb(28_29_31/0.3)]"
          : "border-border hover:-translate-y-0.5 hover:border-border-strong hover:bg-surface-raised hover:shadow-[0_14px_30px_-20px_rgb(28_29_31/0.28)]",
      )}
    >
      {/* Risk colour edge */}
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-[3px] transition-colors duration-500"
        style={{ background: active ? RISK_COLOR[a.state] : "var(--border-strong)" }}
      />
      <button
        type="button"
        onClick={onSelect}
        aria-expanded={expanded}
        aria-controls={`card-${j.id}`}
        className="block w-full cursor-pointer px-4 pb-3 pl-5 pt-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <div className="flex items-center justify-between gap-3">
          {active ? (
            <RiskIndicator state={a.state} uncertain={a.uncertain && a.state !== "CLEAR"} size="sm" />
          ) : (
            <span className="inline-flex h-6 items-center rounded-full bg-muted px-2.5 text-xs font-semibold text-muted-foreground">
              {STATUS_LABEL[j.status]}
            </span>
          )}
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            {!active ? (
              formatDay(j.secondTrain.scheduledDeparture)
            ) : feed ? (
              <DataStateBadge state={displayOf(feed)} simulated={j.isDemo} />
            ) : (
              <FreshnessMark freshness={a.freshness} ageMinutes={a.dataAgeMinutes} compact className="text-xs" />
            )}
            <ChevronDown className={cn("size-4 transition-transform duration-300", expanded && "rotate-180")} />
          </span>
        </div>

        <p className="mt-2 truncate text-base font-bold">
          {j.firstTrain.boardingStation.name} <span className="font-normal text-muted-foreground">to</span> {j.secondTrain.destination.name}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {j.label ? `${j.label}, ` : ""}change at {j.transferStation.name}
        </p>
        <div className="mt-3 px-1">
          <MiniRoute journey={j} assessment={a} now={now} location={summary.latestLocation} />
        </div>

        {active ? (
          <dl className="mt-3 grid grid-cols-4 gap-2 text-xs">
            <div className="min-w-0">
              <dt className="text-muted-foreground">{arrived ? "First train" : "Delay"}</dt>
              {arrived ? (
                <dd className="text-sm font-bold text-clear">Arrived</dd>
              ) : (
                <dd className={cn("font-mono text-sm font-bold tabular", a.arrival.delayMinutes > 15 ? "text-risk" : a.arrival.delayMinutes > 0 ? "text-watch" : "text-clear")}>
                  {observed ? <AnimatedNumber value={a.arrival.delayMinutes} format={signedMinutes} /> : "--"}
                </dd>
              )}
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">{arrived ? "Arrived" : "Arrives"}</dt>
              <dd className="font-mono text-sm font-bold tabular">{formatTime(a.arrival.expected)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">Connects</dt>
              <dd className="font-mono text-sm font-bold tabular">{formatTime(j.secondTrain.scheduledDeparture)}</dd>
            </div>
            <div className="min-w-0 text-right">
              <dt className="text-muted-foreground">{a.bufferMinutes < 0 ? "Short" : "Spare"}</dt>
              <dd className={cn("font-mono text-sm font-bold tabular", meta.text)}>
                <AnimatedNumber value={Math.abs(a.bufferMinutes)} /> min
              </dd>
            </div>
          </dl>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">Connection {formatRelative(j.secondTrain.scheduledDeparture, now)}</p>
        )}
      </button>

      <AnimatePresence initial={false}>
        {expanded ? (
          <motion.div
            id={`card-${j.id}`}
            key="more"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 34 }}
            className="overflow-hidden"
          >
            <div className="mx-4 ml-5 border-t border-border pb-3.5 pt-3">
              <ol className="flex flex-col gap-2 text-sm">
                <li className="flex items-center gap-2.5">
                  <TrainFront className="size-4 shrink-0 text-volt" />
                  <span className="font-mono tabular">{j.firstTrain.number}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{j.firstTrain.name}</span>
                  <span className="font-mono text-xs tabular">PF {a.currentArrivalPlatform ?? "?"}</span>
                </li>
                <li className="flex items-center gap-2.5 pl-1 text-xs text-muted-foreground">
                  <Footprints className="size-3.5 shrink-0" />
                  {a.transfer.minutes} min change at {j.transferStation.code}
                  {a.transfer.uncertain ? ", platforms unconfirmed" : ""}
                </li>
                <li className="flex items-center gap-2.5">
                  <TrainFront className="size-4 shrink-0 text-muted-foreground" />
                  <span className="font-mono tabular">{j.secondTrain.number}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{j.secondTrain.name}</span>
                  <span className="font-mono text-xs tabular">PF {a.currentDeparturePlatform ?? "?"}</span>
                </li>
              </ol>
              {active ? <p className="mt-3 text-sm leading-relaxed text-foreground/90">{a.recommendedAction}</p> : null}
              <div className="mt-3 flex items-center gap-2">
                <Button asChild size="sm" className="flex-1">
                  <Link href={`/journeys/detail/?id=${j.id}`}>
                    Full details <ArrowRight />
                  </Link>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    ui.setFocusJourneyId(j.id);
                    ui.setAssistantOpen(true);
                  }}
                >
                  <MessageCircleQuestion /> Ask
                </Button>
                <JourneyActionsMenu journey={j} afterDelete={() => undefined} />
              </div>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.li>
  );
}
