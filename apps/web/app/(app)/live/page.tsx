"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { ArrowRight, Radio } from "lucide-react";
import { RISK_ORDER } from "@fog-mode/shared";
import { PageHeader } from "@/components/layout/app-shell";
import { EmptyState } from "@/components/journey/journey-parts";
import { firstTrainStatus } from "@/lib/home-status";
import { formatDuration } from "@/lib/format";
import { JourneyRoute } from "@/components/rail/journey-route";
import { RISK_META, SignalDots } from "@/components/signal/signal";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { useJourneys, useNow } from "@/hooks/use-fog-mode";
import { cn } from "@/lib/utils";

/** Live Tracking: every journey being monitored, each with its moving train. */
export default function LiveTrackingPage() {
  const now = useNow(1_000);
  const journeys = useJourneys();
  const active = (journeys.data ?? [])
    .filter((s) => s.journey.status === "MONITORING")
    .sort((a, b) => RISK_ORDER[b.assessment.state] - RISK_ORDER[a.assessment.state] || a.assessment.minutesToDeparture - b.assessment.minutesToDeparture);
  return (
    <>
      <PageHeader
        title="Live Tracking"
        description="Where each first train is on its way to your change, with the risk engine's latest state. Positions come from running updates where RailRadar gives them, otherwise from the timetable, and say which."
      />
      {journeys.isPending ? (
        <div className="flex flex-col gap-4">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-56 rounded-[14px]" />
          ))}
        </div>
      ) : active.length === 0 ? (
        <EmptyState
          icon={Radio}
          title="Nothing is being tracked right now"
          body="Live tracking starts 12 hours before a connecting train leaves. Plan a journey and it shows here when monitoring begins."
          action={
            <Button asChild>
              <Link href="/journeys/new/">Plan a journey</Link>
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-4">
          {active.map((s, i) => {
            const j = s.journey;
            const a = s.assessment;
            const st = firstTrainStatus(j, a);
            return (
              <motion.li key={j.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05, duration: 0.35 }} className="stage p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold">
                      {j.firstTrain.boardingStation.name} to {j.secondTrain.destination.name}
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      <span className="font-mono tabular">{j.firstTrain.number}</span> {j.firstTrain.name}, change at {j.transferStation.name} to{" "}
                      <span className="font-mono tabular">{j.secondTrain.number}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={cn("inline-flex h-7 items-center gap-1.5 rounded-full border px-2 pr-3 text-xs font-semibold", RISK_META[a.state].tint, RISK_META[a.state].border, RISK_META[a.state].text)}>
                      <SignalDots state={a.state} /> {RISK_META[a.state].label}, {a.bufferMinutes < 0 ? `${formatDuration(a.bufferMinutes)} short` : `${formatDuration(a.bufferMinutes)} spare`}
                    </span>
                    <span className="rounded-md bg-muted px-2 py-1 text-xs font-semibold text-muted-foreground">{st.label}</span>
                  </div>
                </div>
                <div className="mt-4 rounded-xl border border-border bg-paper-50 px-3 pb-3 pt-4 sm:px-5">
                  <JourneyRoute journey={j} assessment={a} now={now} location={s.latestLocation} />
                </div>
                <Link href={`/journeys/detail/?id=${j.id}`} className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-link hover:underline">
                  Open journey <ArrowRight className="size-3.5" />
                </Link>
              </motion.li>
            );
          })}
        </ul>
      )}
    </>
  );
}
