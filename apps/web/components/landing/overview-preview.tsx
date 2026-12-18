"use client";

import { useEffect, useState } from "react";
import { RISK_ORDER } from "@fog-mode/shared";
import { JourneyRow } from "@/components/journey/journey-parts";
import { Skeleton } from "@/components/ui/misc";
import { assess, latestArrival } from "@/services/mock/pipeline";
import { createSeedState } from "@/services/mock/seed";
import type { JourneySummary } from "@/types/api";

/** Renders the real overview rows from a fresh demo seed (client only). */
export function OverviewPreview() {
  const [rows, setRows] = useState<JourneySummary[] | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    const t = new Date().toISOString();
    const state = createSeedState(t);
    setNow(Date.parse(t));
    setRows(
      state.journeys
        .filter((j) => j.status === "MONITORING")
        .map((j) => ({ journey: j, assessment: assess(state, j, t), latestObservation: latestArrival(state, j.id) }))
        .sort((a, b) => RISK_ORDER[b.assessment.state] - RISK_ORDER[a.assessment.state]),
    );
  }, []);

  return (
    <div className="rounded-2xl border border-border bg-mist-200/50 p-3 sm:p-4">
      <div className="mb-3 flex items-center justify-between px-1">
        <p className="text-sm font-semibold">Monitoring now</p>
        <span className="rounded-full bg-demo-tint px-2.5 py-0.5 text-xs font-semibold text-demo">Demo data</span>
      </div>
      <ul className="flex flex-col gap-2" inert>
        {rows
          ? rows.map((s) => <JourneyRow key={s.journey.id} summary={s} now={now} />)
          : [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[74px] w-full rounded-lg" />)}
      </ul>
    </div>
  );
}
