"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { DetailSkeleton, JourneyDetailScreen } from "@/components/journey/journey-detail";

function FromLink() {
  return <JourneyDetailScreen id={useSearchParams().get("id")} />;
}

export default function JourneyDetailPage() {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <FromLink />
    </Suspense>
  );
}
