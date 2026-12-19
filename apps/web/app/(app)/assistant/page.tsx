"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { Info, Route } from "lucide-react";
import { RISK_ORDER } from "@fog-mode/shared";
import { Chat } from "@/components/assistant/chat";
import { PageHeader } from "@/components/layout/app-shell";
import { EmptyState } from "@/components/journey/journey-parts";
import { AnimatedNumber } from "@/components/motion/animated-number";
import { CONFIDENCE_LABEL, RISK_META, SignalDots, SignalHead } from "@/components/signal/signal";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/form-controls";
import { Skeleton } from "@/components/ui/misc";
import { useJourneys } from "@/hooks/use-fog-mode";
import { apiModeFromEnv } from "@/services/api";
import { formatTime } from "@/lib/format";
import { useUI } from "@/lib/ui-store";

function Assistant() {
  const params = useSearchParams();
  const router = useRouter();
  const ui = useUI();
  const journeys = useJourneys();
  const all = journeys.data ?? [];
  const active = all.filter((s) => s.journey.status === "MONITORING").sort((a, b) => RISK_ORDER[b.assessment.state] - RISK_ORDER[a.assessment.state]);
  const requested = params.get("journey");
  const journeyId =
    [requested, ui.focusJourneyId].find((x) => x && all.some((s) => s.journey.id === x)) ?? active[0]?.journey.id ?? null;
  const current = all.find((s) => s.journey.id === journeyId);

  useEffect(() => {
    if (journeyId && journeyId !== ui.focusJourneyId) ui.setFocusJourneyId(journeyId);
  }, [journeyId, ui]);

  if (journeys.isPending) return <Skeleton className="h-[32rem] w-full rounded-2xl" />;
  if (!journeyId || !current) {
    return (
      <EmptyState
        icon={Route}
        title="No journeys to ask about"
        body="The assistant answers questions about a journey you're monitoring. Add one first."
        action={
          <Button asChild>
            <Link href="/journeys/new/">Plan a journey</Link>
          </Button>
        }
      />
    );
  }
  const { journey: j, assessment: a } = current;
  const options = active.some((s) => s.journey.id === journeyId) ? active : [current, ...active];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section aria-label="Conversation" className="panel flex h-[calc(100dvh-14rem)] min-h-[26rem] flex-col overflow-hidden lg:h-[calc(100dvh-13rem)]">
        <div className="flex shrink-0 flex-col gap-2 border-b border-border p-3 sm:flex-row sm:items-center sm:justify-between">
          <Select
            value={journeyId}
            onValueChange={(id) => {
              ui.setFocusJourneyId(id);
              router.replace(`/assistant/?journey=${id}`);
            }}
          >
            <SelectTrigger aria-label="Journey to ask about" className="h-10 min-w-0 text-sm sm:w-80">
              <span className="flex min-w-0 items-center gap-2">
                <SignalDots state={a.state} className="shrink-0" />
                <span className="min-w-0 truncate">
                  <SelectValue />
                </span>
              </span>
            </SelectTrigger>
            <SelectContent>
              {options.map((s) => (
                <SelectItem key={s.journey.id} value={s.journey.id}>
                  {s.journey.firstTrain.boardingStation.name} to {s.journey.secondTrain.destination.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Info className="size-3.5 shrink-0" /> {j.isDemo || apiModeFromEnv() === "demo" ? "Demo journey: mock answers, not AI" : "Answers use Fog Mode\u2019s own risk estimate"}
          </p>
        </div>
        <Chat journeyId={journeyId} />
      </section>

      <aside className="flex flex-col gap-4">
        <section className="stage p-5">
          <h2 className="text-sm font-semibold text-muted-foreground">What the assistant can see</h2>
          <div className="mt-4 flex gap-4">
            <SignalHead state={a.state} dimmed={a.uncertain} />
            <div className="min-w-0">
              <p className={`font-semibold ${RISK_META[a.state].text}`}>{RISK_META[a.state].label}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{a.headline}</p>
            </div>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Expected arrival</dt>
              <dd className="font-mono font-bold tabular">{formatTime(a.arrival.expected)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Connection</dt>
              <dd className="font-mono font-bold tabular">{formatTime(j.secondTrain.scheduledDeparture)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{a.bufferMinutes < 0 ? "Short by" : "Spare time"}</dt>
              <dd className="font-mono font-bold tabular">
                <AnimatedNumber value={Math.abs(a.bufferMinutes)} /> min
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Confidence</dt>
              <dd className="font-bold">{CONFIDENCE_LABEL[a.confidence]}</dd>
            </div>
          </dl>
          <Button asChild variant="secondary" size="sm" className="mt-4">
            <Link href={`/journeys/detail/?id=${j.id}`}>Open journey details</Link>
          </Button>
        </section>
        <p className="panel p-4 text-sm leading-relaxed text-muted-foreground">
          On the demo journey these are mock answers built from the risk engine&apos;s output, and each one is labelled. On your own journeys Gemini
          answers from the same structured data. It explains the risk engine&apos;s result and is never asked to invent delays, platforms or trains.
        </p>
      </aside>
    </div>
  );
}

export default function AssistantPage() {
  return (
    <>
      <PageHeader title="Travel assistant" description="Ask plain questions about a journey you're monitoring." />
      <Suspense fallback={<Skeleton className="h-[32rem] w-full rounded-2xl" />}>
        <Assistant />
      </Suspense>
    </>
  );
}
