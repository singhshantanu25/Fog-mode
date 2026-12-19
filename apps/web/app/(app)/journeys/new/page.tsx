"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { getApi } from "@/services/api";
import { Skeleton } from "@/components/ui/misc";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/app-shell";
import { JourneyForm } from "@/components/journey/journey-form";
import { useCreateJourney } from "@/hooks/use-fog-mode";
import { istDate } from "@fog-mode/shared";
import type { JourneyFormValues } from "@/lib/journey-schema";

/**
 * An empty form. No station or train is pre-filled: every value comes from
 * the passenger or from a looked-up timetable. The two times are filled in
 * from the timetables once both trains and the date are known.
 */
function defaults(): JourneyFormValues {
  return {
    label: "",
    firstTrainNumber: "",
    firstTrainName: "",
    boardingStationCode: "",
    transferStationCode: "",
    journeyDate: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10),
    firstTrainArrival: "",
    secondTrainNumber: "",
    secondTrainName: "",
    destinationName: "",
    secondTrainDeparture: "",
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
      journeyDate: istDate(j.firstTrain.scheduledDeparture ?? j.firstTrain.scheduledArrival),
      expectedArrivalPlatform: j.expectedArrivalPlatform,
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
            ? "Your first train is filled in. Add the later train you'd take instead and pick where you change, and we'll watch it too."
            : "Enter both train numbers. We look them up on RailRadar, suggest where you can change, and then watch both trains live."
        }
      />
      {initial ? (
        <JourneyForm
          defaultValues={initial}
          initialStep={like ? 1 : 0}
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
