"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ArrowRight, FlaskConical, MessageCircleQuestion, Pencil, SearchX, TrainFront } from "lucide-react";
import { DEFAULT_ENGINE_CONFIG, RISK_ORDER, freshnessLimits } from "@fog-mode/shared";
import { JourneyActionsMenu } from "@/components/journey/journey-actions";
import { AlertItem, EmptyState, ObservationLog, TransferRoute } from "@/components/journey/journey-parts";
import { MonitoringPanel, buildEvents } from "@/components/journey/monitoring-panel";
import { RiskChangeBanner } from "@/components/journey/risk-change";
import { ConnectionSummary } from "@/components/journey/connection-summary";
import { JourneyRoute } from "@/components/rail/journey-route";
import { Simulator } from "@/components/journey/simulator";
import { AnimatedNumber, signedMinutes } from "@/components/motion/animated-number";
import { RISK_META, SignalDots, SignalHead } from "@/components/signal/signal";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/form-controls";
import { Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/misc";
import { useJourney, useJourneys, useNow } from "@/hooks/use-fog-mode";
import { useRiskChange } from "@/hooks/use-risk-change";
import { formatDay, formatDuration, formatRelative, formatTime } from "@/lib/format";
import { useUI } from "@/lib/ui-store";
import { cn } from "@/lib/utils";
import type { JourneyDetail } from "@/types/api";
import { apiModeFromEnv } from "@/services/api";
import { DataFreshnessPanel } from "@/components/journey/data-freshness";
import { RecoveryPanel } from "@/components/journey/recovery-panel";

function Card({ title, children, className, aside }: { title: string; children: React.ReactNode; className?: string; aside?: React.ReactNode }) {
  return (
    <section className={cn("panel p-5", className)}>
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="text-base font-bold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function TrainCard({
  role,
  number,
  name,
  from,
  to,
  time,
  timeLabel,
  platform,
  platformSource,
  live,
}: {
  role: string;
  number: string;
  name: string;
  from: string;
  to: string;
  time: string;
  timeLabel: string;
  platform?: string;
  platformSource: string;
  live?: boolean;
}) {
  return (
    <div className="panel min-w-0 flex-1 p-4">
      <p className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
        {role}
        {live ? <span className="rounded-full bg-volt/15 px-2 py-0.5 text-[11px] text-link">being watched</span> : null}
      </p>
      <p className="mt-1.5 flex items-center gap-2 text-base font-bold">
        <TrainFront className={cn("size-4", live ? "text-volt" : "text-muted-foreground")} />
        <span className="font-mono tabular">{number}</span>
        <span className="truncate">{name}</span>
      </p>
      <p className="mt-0.5 truncate text-sm text-muted-foreground">
        {from} to {to}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">{timeLabel}</dt>
          <dd className="font-mono text-lg font-bold tabular">{time}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Platform</dt>
          <dd className="text-lg font-bold">
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={platform ?? "none"}
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                className="inline-block"
              >
                {platform ? <span className="font-mono tabular">{platform}</span> : <span className="text-base font-semibold text-muted-foreground">Not known</span>}
              </motion.span>
            </AnimatePresence>
          </dd>
          <dd className="text-xs text-muted-foreground">{platformSource}</dd>
        </div>
      </dl>
    </div>
  );
}

function JourneySwitcher({ currentId }: { currentId: string }) {
  const router = useRouter();
  const { data } = useJourneys();
  const options = (data ?? [])
    .filter((s) => s.journey.status === "MONITORING" || s.journey.id === currentId)
    .sort((a, b) => RISK_ORDER[b.assessment.state] - RISK_ORDER[a.assessment.state]);
  if (options.length < 2) return null;
  const current = options.find((s) => s.journey.id === currentId);
  return (
    <Select value={currentId} onValueChange={(id) => router.push(`/journeys/detail/?id=${id}`)}>
      <SelectTrigger aria-label="Switch journey" className="h-10 w-full text-sm sm:w-80">
        <span className="flex min-w-0 items-center gap-2">
          {current ? <SignalDots state={current.assessment.state} /> : null}
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent>
        {options.map((s) => (
          <SelectItem key={s.journey.id} value={s.journey.id}>
            {RISK_META[s.assessment.state].label}: {s.journey.firstTrain.boardingStation.name} to {s.journey.secondTrain.destination.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Detail({ data, now }: { data: JourneyDetail; now: number }) {
  const ui = useUI();
  const router = useRouter();
  const { journey: j, assessment: a, observations, alerts, layout, activity } = data;
  const active = j.status === "MONITORING";
  const meta = RISK_META[a.state];
  const transition = useRiskChange(j.id, active ? a : undefined);
  const [showHeld, setShowHeld] = useState(false);
  const shownAlerts = alerts.filter((al) => showHeld || al.alertStatus === "SENT");
  const sentCount = alerts.filter((al) => al.alertStatus === "SENT").length;
  const heldCount = alerts.length - sentCount;
  const events = buildEvents(observations, activity, j);

  useEffect(() => {
    if (ui.focusJourneyId !== j.id) ui.setFocusJourneyId(j.id);
  }, [j.id, ui]);

  const arrivalSource = observations.some((o) => o.kind === "ARRIVAL_STATUS" && o.platform && !o.ignoredReason)
    ? "Reported by railway update"
    : j.expectedArrivalPlatform
      ? "Your expectation, not yet confirmed"
      : "Waiting for an update";
  const departureSource = observations.some((o) => o.kind === "DEPARTURE_PLATFORM" && !o.ignoredReason)
    ? "Reported by railway update"
    : j.expectedDeparturePlatform
      ? "Your expectation, not yet confirmed"
      : "Waiting for an update";

  return (
    <>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link href="/dashboard/" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition hover:text-foreground">
          <ArrowLeft className="size-4" /> {j.isDemo ? "Leave the demo" : "Overview"}
        </Link>
        {j.isDemo ? null : <JourneySwitcher currentId={j.id} />}
      </div>

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-[-0.02em] sm:text-3xl">
            {j.firstTrain.boardingStation.name} to {j.secondTrain.destination.name}
          </h1>
          <p className="mt-1 text-base text-muted-foreground">
            {j.label ? `${j.label}. ` : ""}Change at {j.transferStation.name} ({j.transferStation.code}) on {formatDay(j.firstTrain.scheduledArrival)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              ui.setFocusJourneyId(j.id);
              ui.setAssistantOpen(true);
            }}
          >
            <MessageCircleQuestion /> Ask the assistant
          </Button>
          {j.isDemo ? null : (
            <Button asChild variant="secondary" size="sm">
              <Link href={`/journeys/edit/?id=${j.id}`}>
                <Pencil /> Edit
              </Link>
            </Button>
          )}
          {active && apiModeFromEnv() === "demo" ? (
            <Button asChild variant="secondary" size="sm" className="xl:hidden">
              <a href="#simulator">
                <FlaskConical className="text-demo" /> Simulate
              </a>
            </Button>
          ) : null}
          {j.isDemo ? null : <JourneyActionsMenu journey={j} showOpen={false} afterDelete={() => router.push("/dashboard/")} />}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-label="Your journey" className="stage relative overflow-hidden">
            <div aria-hidden className="track-grid pointer-events-none absolute inset-0" />
            <div className="relative flex flex-col gap-5 p-4 sm:p-6">
              <RiskChangeBanner journeyId={j.id} transition={transition} now={now} />
              <JourneyRoute journey={j} assessment={a} now={now} location={data.latestLocation} />
              {active ? (
                <div className="border-t border-border pt-5">
                  <ConnectionSummary journey={j} assessment={a} now={now} context="detail" />
                </div>
              ) : (
                <div className="border-t border-border pt-5">
                  <p className="text-sm text-muted-foreground">{j.status === "CANCELLED" ? "Monitoring cancelled" : "Journey finished"}</p>
                  <h2 className="mt-1 text-2xl font-extrabold">
                    {j.status === "CANCELLED" ? "We've stopped watching this connection." : "Monitoring has finished for this journey."}
                  </h2>
                  <p className="mt-2 text-muted-foreground">
                    {j.secondTrain.number} {j.secondTrain.name} was due to leave {j.transferStation.name} at{" "}
                    <span className="font-mono tabular text-foreground">{formatTime(j.secondTrain.scheduledDeparture)}</span> on{" "}
                    {formatDay(j.secondTrain.scheduledDeparture)}. The alert history and train updates below are kept for reference.
                  </p>
                </div>
              )}
            </div>
          </section>

          <div className="flex flex-col items-stretch gap-3 md:flex-row md:items-center">
            <TrainCard
              role="First train"
              live={active}
              number={j.firstTrain.number}
              name={j.firstTrain.name}
              from={j.firstTrain.boardingStation.name}
              to={j.transferStation.name}
              timeLabel="Expected arrival"
              time={formatTime(a.arrival.expected)}
              platform={a.currentArrivalPlatform}
              platformSource={arrivalSource}
            />
            <ArrowRight className="mx-auto size-5 shrink-0 rotate-90 text-muted-foreground md:rotate-0" />
            <TrainCard
              role="Connecting train"
              number={j.secondTrain.number}
              name={j.secondTrain.name}
              from={j.transferStation.name}
              to={j.secondTrain.destination.name}
              timeLabel="Departs"
              time={formatTime(j.secondTrain.scheduledDeparture)}
              platform={a.currentDeparturePlatform}
              platformSource={departureSource}
            />
          </div>

          {active ? (
            <Card title={`Your change at ${j.transferStation.name}`}>
              <TransferRoute assessment={a} layout={layout} />
            </Card>
          ) : null}

          {active ? <RecoveryPanel journeyId={j.id} assessment={a} live={apiModeFromEnv() === "live" && !j.isDemo} /> : null}
          <DataFreshnessPanel journeyId={j.id} dataStatus={data.dataStatus} live={apiModeFromEnv() === "live" && !j.isDemo} monitoring={active} />
          <Tabs defaultValue="alerts" className="panel min-w-0 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <TabsList className="max-w-full overflow-x-auto scrollbar-thin">
                <TabsTrigger value="alerts">Alert history ({sentCount})</TabsTrigger>
                <TabsTrigger value="updates">Train updates ({observations.length})</TabsTrigger>
                <TabsTrigger value="activity">Activity ({activity.length})</TabsTrigger>
                {active ? <TabsTrigger value="monitoring">Monitoring</TabsTrigger> : null}
              </TabsList>
              {heldCount ? (
                <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                  <input type="checkbox" checked={showHeld} onChange={(e) => setShowHeld(e.target.checked)} className="size-4 accent-[var(--volt-500)]" />
                  Show {heldCount} held {heldCount === 1 ? "decision" : "decisions"}
                </label>
              ) : null}
            </div>
            <TabsContent value="alerts" className="mt-5">
              {shownAlerts.length ? (
                <ul className="flex flex-col gap-5">
                  {shownAlerts.map((al) => (
                    <AlertItem key={al.alertId} alert={al} now={now} />
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No alerts for this journey yet.</p>
              )}
            </TabsContent>
            <TabsContent value="updates" className="mt-4">
              <ObservationLog observations={observations} now={now} />
            </TabsContent>
            {active ? (
              <TabsContent value="monitoring" className="mt-4">
                <MonitoringPanel journey={j} assessment={a} events={events} now={now} limit={8} />
              </TabsContent>
            ) : null}
            <TabsContent value="activity" className="mt-4">
              {activity.length ? (
                <ol className="flex flex-col divide-y divide-border">
                  {activity.map((e) => (
                    <li key={e.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:gap-4">
                      <time className="w-14 shrink-0 font-mono text-sm tabular text-muted-foreground">{formatTime(e.at)}</time>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">
                          {e.label}
                          <span className="ml-2 rounded-full bg-demo-tint px-2 py-0.5 text-[11px] font-semibold text-demo">
                            {e.source === "DEMO_FEED" ? "demo feed" : "simulator"}
                          </span>
                        </p>
                        <p className="text-xs text-muted-foreground">{e.outcome}</p>
                      </div>
                      {e.riskBefore && e.riskAfter ? (
                        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                          <SignalDots state={e.riskBefore} />
                          <ArrowRight className="size-3" />
                          <SignalDots state={e.riskAfter} />
                          <span className="font-mono tabular">
                            {e.bufferBefore} → {e.bufferAfter} min
                          </span>
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <FlaskConical className="size-4" />{" "}
                  {apiModeFromEnv() === "live"
                    ? "No train updates yet. They start 12 hours before your connecting train leaves."
                    : "Nothing simulated yet. Use the demo simulator to send an update."}
                </p>
              )}
            </TabsContent>
          </Tabs>
        </div>

        <div id="simulator" className="scroll-mt-20 xl:sticky xl:top-20 xl:self-start">
          <Simulator
            journeyId={j.id}
            layout={layout}
            arrivalPlatform={a.currentArrivalPlatform}
            departurePlatform={a.currentDeparturePlatform}
            currentState={a.state}
            disabled={!active}
          />
        </div>
      </div>
    </>
  );
}

export function JourneyDetailScreen({ id }: { id: string | null }) {
  const now = useNow(1_000);
  const query = useJourney(id);

  if (!id || query.isError) {
    return (
      <EmptyState
        icon={SearchX}
        title="Journey not found"
        body={
          id
            ? "This journey may have been deleted, or the demo data was reset. Your other journeys are on the overview."
            : "The link is missing a journey. Pick one from the overview."
        }
        action={
          <Button asChild variant="secondary">
            <Link href="/dashboard/">Back to overview</Link>
          </Button>
        }
      />
    );
  }
  if (query.isPending || !query.data) return <DetailSkeleton />;
  return <Detail data={query.data} now={now} />;
}

export function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading journey">
      <Skeleton className="h-5 w-28" />
      <Skeleton className="h-9 w-96 max-w-full" />
      <Skeleton className="h-[520px] w-full rounded-2xl" />
      <div className="grid gap-6 md:grid-cols-2">
        <Skeleton className="h-48 rounded-xl" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
    </div>
  );
}

