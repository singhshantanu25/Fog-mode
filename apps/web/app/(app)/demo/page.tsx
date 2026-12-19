"use client";

import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import { DetailSkeleton, JourneyDetailScreen } from "@/components/journey/journey-detail";
import { DEMO_JOURNEY_ID } from "@/services/demo/demo-journey";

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
      <div role="note" className="mb-5 flex items-start gap-3 rounded-xl border border-demo/40 bg-demo-tint px-4 py-3 text-sm text-demo">
        <FlaskConical className="mt-0.5 size-4 shrink-0" />
        <p>
          <strong className="font-bold">DEMO.</strong> This journey is invented: trains 00001 and 00002 don&apos;t exist, and every delay
          and platform is simulated. Nothing here is sent anywhere or mixed with real journeys. Use the simulator to see how Fog Mode reacts.
        </p>
      </div>
      {mounted ? <JourneyDetailScreen id={DEMO_JOURNEY_ID} /> : <DetailSkeleton />}
    </>
  );
}
