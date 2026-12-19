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

/**
 * Trains, boarding, change station and date carried over from the planner
 * on the Plan Journey page. Only digit train numbers, station codes and an
 * ISO date are taken; the form still looks every value up again.
 */
function plannerDefaults(q: URLSearchParams): JourneyFormValues | null {
  const first = q.get("first") ?? "";
  const second = q.get("second") ?? "";
  const board = (q.get("board") ?? "").toUpperCase();
  const via = (q.get("via") ?? "").toUpperCase();
  const date = q.get("date") ?? "";
  if (!/^\d{5}$/.test(first) || !/^\d{5}$/.test(second) || !/^[A-Z]{1,6}$/.test(board) || !/^[A-Z]{1,6}$/.test(via) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return { ...defaults(), firstTrainNumber: first, secondTrainNumber: second, boardingStationCode: board, transferStationCode: via, journeyDate: date };
}

function NewJourney() {
  const router = useRouter();
  const params = useSearchParams();
  const like = params.get("like");
  const planned = like ? null : plannerDefaults(params);
  const create = useCreateJourney();
  const [initial, setInitial] = useState<JourneyFormValues | null>(null);
  useEffect(() => {
    let live = true;
    if (like) void backupDefaults(like).then((v) => live && setInitial(v ?? defaults()));
    else setInitial(planned ?? defaults());
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
          initialStep={like || planned ? 1 : 0}
          submitLabel="Start monitoring"
          pendingLabel="Starting monitoring"
          onCancel={() => router.push(planned ? "/dashboard/" : "/journeys/")}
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
