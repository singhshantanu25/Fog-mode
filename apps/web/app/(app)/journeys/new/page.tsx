"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { getApi } from "@/services/api";
import { Skeleton } from "@/components/ui/misc";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/app-shell";
import { JourneyForm } from "@/components/journey/journey-form";
import { useCreateJourney } from "@/hooks/use-fog-mode";
import { toLocalInputValue } from "@/lib/format";
import type { JourneyFormValues } from "@/lib/journey-schema";

function defaults(): JourneyFormValues {
  const fiveMin = 5 * 60_000;
  const arrival = new Date(Math.ceil((Date.now() + 3 * 3_600_000) / fiveMin) * fiveMin).toISOString();
  const departure = new Date(Date.parse(arrival) + 50 * 60_000).toISOString();
  return {
    label: "",
    firstTrainNumber: "",
    firstTrainName: "",
    boardingStationCode: "NDLS",
    transferStationCode: "PRYJ",
    firstTrainArrival: toLocalInputValue(arrival),
    secondTrainNumber: "",
    secondTrainName: "",
    destinationName: "",
    secondTrainDeparture: toLocalInputValue(departure),
    expectedArrivalPlatform: undefined,
    expectedDeparturePlatform: undefined,
    stepFree: false,
    walkingPace: "normal",
    safetyBufferMinutes: 5,
    emailEnabled: true,
    email: "",
    smsEnabled: false,
    phone: "",
    smsConsent: false,
  };
}

/** A backup connection: same first train and change station, new second train. */
async function backupDefaults(id: string): Promise<JourneyFormValues | null> {
  try {
    const { journey: j } = await (await getApi()).getJourney(id);
    const base = defaults();
    return {
      ...base,
      label: `Backup for ${j.label ?? `${j.firstTrain.boardingStation.name} to ${j.secondTrain.destination.name}`}`.slice(0, 60),
      firstTrainNumber: j.firstTrain.number,
      firstTrainName: j.firstTrain.name,
      boardingStationCode: j.firstTrain.boardingStation.code,
      transferStationCode: j.transferStation.code,
      firstTrainArrival: toLocalInputValue(j.firstTrain.scheduledArrival),
      expectedArrivalPlatform: j.expectedArrivalPlatform,
      destinationName: j.secondTrain.destination.name,
      secondTrainDeparture: toLocalInputValue(new Date(Date.parse(j.secondTrain.scheduledDeparture) + 60 * 60_000).toISOString()),
      stepFree: j.preferences.stepFree,
      walkingPace: j.preferences.walkingPace,
      safetyBufferMinutes: j.preferences.safetyBufferMinutes,
      emailEnabled: j.preferences.notifications.emailEnabled,
      email: j.preferences.notifications.email ?? "",
    };
  } catch {
    return null;
  }
}

function NewJourney() {
  const router = useRouter();
  const like = useSearchParams().get("like");
  const create = useCreateJourney();
  const [initial, setInitial] = useState<JourneyFormValues | null>(null);
  useEffect(() => {
    let live = true;
    if (like) void backupDefaults(like).then((v) => live && setInitial(v ?? defaults()));
    else setInitial(defaults());
    return () => {
      live = false;
    };
  }, [like]);
  return (
    <>
      <PageHeader
        title={like ? "Watch a backup connection" : "Plan a journey"}
        description={
          like
            ? "Your first train and change station are filled in. Add the later train you'd take instead, and we'll watch it too."
            : "Add both trains and where you change. We'll watch the first train and tell you early if the connection gets tight."
        }
      />
      {initial ? (
        <JourneyForm
          defaultValues={initial}
          initialStep={like ? 2 : 0}
          submitLabel="Start monitoring"
          pendingLabel="Starting monitoring"
          onCancel={() => router.push("/dashboard/")}
          onSubmit={async (values) => {
            const journey = await create.mutateAsync(values);
            toast.success("Monitoring started", {
              description: `We're watching train ${journey.firstTrain.number} into ${journey.transferStation.name}.`,
            });
            router.push(`/journeys/detail/?id=${journey.id}`);
          }}
        />
      ) : (
        <Skeleton className="h-[32rem] w-full rounded-2xl" />
      )}
    </>
  );
}

export default function NewJourneyPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem] w-full rounded-2xl" />}>
      <NewJourney />
    </Suspense>
  );
}
