"use client";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { Plus } from "lucide-react";
import { RISK_ORDER } from "@fog-mode/shared";
import { Hero } from "@/components/home/hero";
import { HomeActions } from "@/components/layout/app-shell";
import { JourneyOverview } from "@/components/home/journey-overview";
import { PlannerCard } from "@/components/home/planner-card";
import { ActiveAlerts, AskPanel } from "@/components/home/side-panels";
import { StatusPanel } from "@/components/home/status-panel";
import { RiskChangeBanner } from "@/components/journey/risk-change";
import { SignalDots } from "@/components/signal/signal";
import { Skeleton } from "@/components/ui/misc";
import { useAlerts, useJourneys, useNow } from "@/hooks/use-fog-mode";
import { useRiskChange } from "@/hooks/use-risk-change";
import { useUI } from "@/lib/ui-store";
import { cn } from "@/lib/utils";
import type { JourneySummary } from "@/types/api";

/**
 * Plan Journey: the reference composition. Hero, the planner and the
 * connection status side by side, then the journey overview beside the
 * active alerts and the assistant. The featured journey is the one you last
 * picked, or the monitored one most at risk.
 */
export default function PlanJourneyHome() {
  const ui = useUI();
  const now = useNow(1_000);
  const journeys = useJourneys();
  const alerts = useAlerts();
  const all = useMemo(() => journeys.data ?? [], [journeys.data]);
  const active = all.filter((s) => s.journey.status === "MONITORING");
  const ranked = [...active].sort(
    (a, b) => RISK_ORDER[b.assessment.state] - RISK_ORDER[a.assessment.state] || a.assessment.minutesToDeparture - b.assessment.minutesToDeparture,
  );
  const selectedId = all.some((s) => s.journey.id === ui.focusJourneyId) ? ui.focusJourneyId : (ranked[0] ?? all[0])?.journey.id ?? null;
  const selected = all.find((s) => s.journey.id === selectedId);
  useEffect(() => {
    if (selectedId && selectedId !== ui.focusJourneyId) ui.setFocusJourneyId(selectedId);
  }, [selectedId, ui]);

  return (
    <div className="flex flex-col gap-4">
      <Hero actions={<HomeActions />} />
      <div className="relative -mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <PlannerCard />
        {journeys.isPending ? <Skeleton className="h-[290px] rounded-[14px]" /> : <StatusPanel journey={selected?.journey} assessment={selected?.assessment} dataStatus={selected?.dataStatus} />}
      </div>
      {journeys.isError ? (
        <div role="alert" className="rounded-xl border border-critical/20 bg-critical-tint px-4 py-3 text-sm text-critical">
          Journeys couldn&apos;t be loaded. {(journeys.error as Error).message}
        </div>
      ) : null}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          {all.length > 1 ? <JourneySwitch list={[...ranked, ...all.filter((s) => s.journey.status !== "MONITORING")]} selectedId={selectedId} onPick={ui.setFocusJourneyId} /> : null}
          {journeys.isPending ? (
            <Skeleton className="h-[420px] rounded-[14px]" />
          ) : selected ? (
            <Featured summary={selected} now={now} />
          ) : (
            <section className="stage flex flex-col items-start gap-3 p-6">
              <h2 className="text-[1.3rem] font-bold">Journey Overview</h2>
              <p className="max-w-lg text-sm text-muted-foreground">
                Once you plan a journey, both trains, the change and the moving train show here, with the risk engine&apos;s latest estimate.
              </p>
              <Link href="/journeys/new/" className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover">
                <Plus className="size-4" /> Plan a journey
              </Link>
            </section>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <ActiveAlerts alerts={alerts.data ?? []} journeys={all.map((s) => s.journey)} now={now} />
          <AskPanel journey={selected?.journey} />
        </div>
      </div>
    </div>
  );
}

function Featured({ summary, now }: { summary: JourneySummary; now: number }) {
  const transition = useRiskChange(summary.journey.id, summary.assessment);
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={summary.journey.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25 }} className="flex flex-col gap-3">
        <RiskChangeBanner journeyId={summary.journey.id} transition={transition} now={now} />
        <JourneyOverview journey={summary.journey} assessment={summary.assessment} now={now} location={summary.latestLocation} />
      </motion.div>
    </AnimatePresence>
  );
}

function JourneySwitch({ list, selectedId, onPick }: { list: JourneySummary[]; selectedId: string | null; onPick: (id: string) => void }) {
  return (
    <div role="tablist" aria-label="Choose the journey to show" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 scrollbar-thin">
      {list.map((s) => {
        const on = s.journey.id === selectedId;
        return (
          <button
            key={s.journey.id}
            role="tab"
            aria-selected={on}
            onClick={() => onPick(s.journey.id)}
            className={cn(
              "flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm transition active:scale-95",
              on ? "border-charcoal-900 bg-white font-semibold text-foreground shadow-[0_1px_2px_rgb(28_29_31/0.08)]" : "border-border bg-white/60 text-muted-foreground hover:text-foreground",
            )}
          >
            <SignalDots state={s.assessment.state} />
            <span className="font-mono tabular">{s.journey.firstTrain.number}</span>→<span className="font-mono tabular">{s.journey.secondTrain.number}</span>
            <span className="hidden whitespace-nowrap sm:inline">{s.journey.transferStation.code}</span>
          </button>
        );
      })}
    </div>
  );
}
