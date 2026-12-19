"use client";

import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import { DetailSkeleton, JourneyDetailScreen } from "@/components/journey/journey-detail";
import { JourneyOverview } from "@/components/home/journey-overview";
import { ActiveAlerts } from "@/components/home/side-panels";
import { StatusPanel } from "@/components/home/status-panel";
import { useAlerts, useJourney, useNow } from "@/hooks/use-fog-mode";
import { DEMO_JOURNEY_ID } from "@/services/demo/demo-journey";

/** The Plan Journey panels, fed by the demo journey only. */
function DemoPanels() {
  const now = useNow(1_000);
  const detail = useJourney(DEMO_JOURNEY_ID);
  const alerts = useAlerts({ journeyId: DEMO_JOURNEY_ID });
  const d = detail.data;
  if (!d) return null;
  return (
    <div className="mb-6 grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(22rem,26rem)]">
      <JourneyOverview journey={d.journey} assessment={d.assessment} now={now} location={d.latestLocation} />
      <div className="flex min-w-0 flex-col gap-5">
        <StatusPanel journey={d.journey} assessment={d.assessment} dataStatus={d.dataStatus} />
        <ActiveAlerts alerts={alerts.data ?? []} journeys={[d.journey]} now={now} />
      </div>
    </div>
  );
}

/**
 * The single demo journey. Rendered in the browser only, from invented data
 * that never reaches the backend. Shown after mount so nothing on this page
 * is ever rendered with the live API.
 */
export default function DemoPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <>
      <div role="note" className="mb-5 flex items-start gap-3 rounded-xl border border-demo/25 bg-demo-tint px-4 py-3 text-sm text-demo">
        <FlaskConical className="mt-0.5 size-4 shrink-0" />
        <p>
          <strong className="font-bold">DEMO.</strong> This journey is invented: trains 00001 and 00002 don&apos;t exist, and every delay
          and platform is simulated. Nothing here is sent anywhere or mixed with real journeys. Use the simulator to see how Fog Mode reacts.
        </p>
      </div>
      {mounted ? <DemoPanels /> : null}
      {mounted ? <JourneyDetailScreen id={DEMO_JOURNEY_ID} /> : <DetailSkeleton />}
    </>
  );
}
