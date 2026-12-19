"use client";

import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import { Hero } from "@/components/home/hero";
import { DetailSkeleton, JourneyDetailScreen } from "@/components/journey/journey-detail";
import { JourneyOverview } from "@/components/home/journey-overview";
import { PlannerPreview } from "@/components/home/planner-card";
import { ActiveAlerts, AskPanel } from "@/components/home/side-panels";
import { StatusPanel } from "@/components/home/status-panel";
import { HomeActions } from "@/components/layout/app-shell";
import { Skeleton } from "@/components/ui/misc";
import { useAlerts, useJourney, useNow } from "@/hooks/use-fog-mode";
import { DEMO_JOURNEY_ID } from "@/services/demo/demo-journey";

function istDate(iso: string): string {
  return new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);
}

/** The Plan Journey composition, fed by the invented demo journey only. */
function DemoHome() {
  const now = useNow(1_000);
  const detail = useJourney(DEMO_JOURNEY_ID);
  const alerts = useAlerts({ journeyId: DEMO_JOURNEY_ID });
  const d = detail.data;
  if (!d) {
    return (
      <div className="relative -mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <Skeleton className="h-[290px] rounded-[14px]" />
        <Skeleton className="h-[290px] rounded-[14px]" />
      </div>
    );
  }
  const j = d.journey;
  return (
    <>
      <div className="relative -mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <PlannerPreview
          first={{ number: j.firstTrain.number, name: j.firstTrain.name }}
          second={{ number: j.secondTrain.number, name: j.secondTrain.name }}
          board={`${j.firstTrain.boardingStation.name} (${j.firstTrain.boardingStation.code})`}
          via={`${j.transferStation.name} (${j.transferStation.code})`}
          date={istDate(j.firstTrain.scheduledArrival)}
        />
        <StatusPanel journey={j} assessment={d.assessment} dataStatus={d.dataStatus} />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <JourneyOverview journey={j} assessment={d.assessment} now={now} location={d.latestLocation} />
        <div className="flex min-w-0 flex-col gap-4">
          <ActiveAlerts alerts={alerts.data ?? []} journeys={[j]} now={now} />
          <AskPanel journey={j} />
        </div>
      </div>
    </>
  );
}

/**
 * The single demo journey, laid out like Plan Journey. Rendered in the
 * browser only, from invented data that never reaches the backend. Shown
 * after mount so nothing on this page is ever rendered with the live API.
 */
export default function DemoPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <div className="flex flex-col gap-4">
      <Hero actions={<HomeActions />}>
        <p className="inline-flex items-center gap-2 rounded-full border border-demo/25 bg-demo-tint/90 px-3 py-1 text-[0.85rem] font-semibold text-demo">
          <FlaskConical className="size-4" /> DEMO: invented trains and simulated updates
        </p>
      </Hero>
      {mounted ? <DemoHome /> : <Skeleton className="-mt-4 h-[290px] rounded-[14px]" />}
      <div role="note" className="mt-2 flex items-start gap-3 rounded-xl border border-demo/25 bg-demo-tint px-4 py-3 text-sm text-demo">
        <FlaskConical className="mt-0.5 size-4 shrink-0" />
        <p>
          <strong className="font-bold">DEMO.</strong> This journey is invented: trains 00001 and 00002 don&apos;t exist, and every delay
          and platform is simulated. Nothing here is sent anywhere or mixed with real journeys. Use the simulator below to see how Fog Mode reacts.
        </p>
      </div>
      {mounted ? <JourneyDetailScreen id={DEMO_JOURNEY_ID} /> : <DetailSkeleton />}
    </div>
  );
}
