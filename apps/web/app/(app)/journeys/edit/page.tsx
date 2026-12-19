"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, SearchX } from "lucide-react";
import { toast } from "sonner";
import { istDate, type Journey } from "@fog-mode/shared";
import { PageHeader } from "@/components/layout/app-shell";
import { EmptyState } from "@/components/journey/journey-parts";
import { JourneyForm } from "@/components/journey/journey-form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { useJourney, useUpdateJourney } from "@/hooks/use-fog-mode";
import { toLocalInputValue } from "@/lib/format";
import type { JourneyFormValues } from "@/lib/journey-schema";

function toFormValues(j: Journey): JourneyFormValues {
  const n = j.preferences.notifications;
  return {
    label: j.label ?? "",
    firstTrainNumber: j.firstTrain.number,
    firstTrainName: j.firstTrain.name,
    boardingStationCode: j.firstTrain.boardingStation.code,
    transferStationCode: j.transferStation.code,
    firstTrainArrival: toLocalInputValue(j.firstTrain.scheduledArrival),
    secondTrainNumber: j.secondTrain.number,
    secondTrainName: j.secondTrain.name,
    destinationName: j.secondTrain.destination.name,
    destinationStationCode: j.secondTrain.destination.code || undefined,
    journeyDate: istDate(j.firstTrain.scheduledDeparture ?? j.firstTrain.scheduledArrival),
    secondTrainDeparture: toLocalInputValue(j.secondTrain.scheduledDeparture),
    expectedArrivalPlatform: j.expectedArrivalPlatform,
    expectedDeparturePlatform: j.expectedDeparturePlatform,
    stepFree: j.preferences.stepFree,
    walkingPace: j.preferences.walkingPace,
    safetyBufferMinutes: j.preferences.safetyBufferMinutes,
    emailEnabled: n.emailEnabled,
    email: n.email ?? "",
    smsEnabled: n.smsEnabled,
    phone: n.phone ?? "",
    smsConsent: n.smsConsent,
  };
}

function EditJourney() {
  const id = useSearchParams().get("id");
  const router = useRouter();
  const query = useJourney(id);
  const update = useUpdateJourney(id ?? "");

  if (!id || query.isError) {
    return (
      <EmptyState
        icon={SearchX}
        title="Journey not found"
        body="It may have been deleted, or the link is incomplete."
        action={
          <Button asChild variant="secondary">
            <Link href="/dashboard/">Back to overview</Link>
          </Button>
        }
      />
    );
  }

  if (query.isPending || !query.data) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  const j = query.data.journey;
  const back = `/journeys/detail/?id=${j.id}`;
  return (
    <>
      <PageHeader title="Edit journey" description={`${j.firstTrain.boardingStation.name} to ${j.secondTrain.destination.name}, change at ${j.transferStation.name}`}>
        <Link href={back} className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Back to journey
        </Link>
      </PageHeader>
      <JourneyForm
        key={j.id}
        defaultValues={toFormValues(j)}
        submitLabel="Save changes"
        pendingLabel="Saving"
        onCancel={() => router.push(back)}
        onSubmit={async (values) => {
          await update.mutateAsync(values);
          toast.success("Changes saved", { description: "Risk has been recalculated with your new details." });
          router.push(back);
        }}
      />
    </>
  );
}

export default function EditJourneyPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full rounded-xl" />}>
      <EditJourney />
    </Suspense>
  );
}
