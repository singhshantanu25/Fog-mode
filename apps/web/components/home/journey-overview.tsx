"use client";

import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { ArrowRight, Info, RotateCw, TrainFront } from "lucide-react";
import type { Journey, RiskAssessment, TrainDataStatus, TrainObservation } from "@fog-mode/shared";
import { ConnectionSummary } from "@/components/journey/connection-summary";
import { AlertItem } from "@/components/journey/journey-parts";
import { JourneyRoute, RouteLine, trainStatusText, useTrainLocation, type LineStop } from "@/components/rail/journey-route";
import { RISK_COLOR } from "@/components/signal/signal";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/misc";
import { useState } from "react";
import { useAlerts, useJourney } from "@/hooks/use-fog-mode";
import {
  DataFreshnessPanel,
  DataStateBadge,
  RefreshArea,
  RefreshButton,
  RefreshStatusLine,
  railwayUpdateLine,
  type RefreshOutcomeView,
} from "@/components/journey/data-freshness";
import { apiModeFromEnv } from "@/services/api";
import { formatTime } from "@/lib/format";
import { EASE_OUT } from "@/lib/motion";
import { explainConnection } from "@/lib/passenger";
import { cn } from "@/lib/utils";
import { clockDuration, firstTrainStatus, secondTrainStatus, type StatusTone } from "@/lib/home-status";

type Tone = StatusTone;
const TONE: Record<Tone, string> = {
  clear: "bg-clear-tint text-clear ring-clear/20",
  watch: "bg-watch-tint text-watch ring-watch/25",
  risk: "bg-risk-tint text-risk ring-risk/20",
  neutral: "bg-muted text-muted-foreground ring-border",
};

export { firstTrainStatus, secondTrainStatus };

function Pill({ s }: { s: { label: string; tone: Tone } }) {
  return <span className={cn("inline-flex h-[24px] shrink-0 items-center whitespace-nowrap rounded-md px-2 text-[0.8rem] font-semibold", TONE[s.tone])}>{s.label}</span>;
}

function TrainHead({ number, name, status, align = "left" }: { number: string; name: string; status: { label: string; tone: Tone }; align?: "left" | "right" }) {
  return (
    <div className={cn("flex min-w-0 items-start gap-3", align === "right" && "sm:justify-end sm:text-right")}>
      {align === "left" ? <TrainFront className="mt-1 size-8 shrink-0 text-charcoal-700" strokeWidth={1.5} /> : null}
      <div className="min-w-0">
        <p className={cn("flex flex-wrap items-center gap-x-2.5 gap-y-1", align === "right" && "sm:justify-end")}>
          <span className="text-[1.3rem] font-bold leading-tight tabular">{number}</span>
          <Pill s={status} />
        </p>
        {/* The full name, on two lines if it needs them, never cut to "Gorakhpur Wee…". */}
        <p className="mt-0.5 line-clamp-2 text-[0.88rem] leading-snug text-charcoal-700" title={name}>
          {name}
        </p>
      </div>
    </div>
  );
}

/**
 * The selected journey at a glance: both trains, the change station, the
 * predicted and timetabled times, and the route with the first train moving.
 * Every value comes from the journey and the risk engine's assessment.
 */
export function JourneyOverview({
  journey: j,
  assessment: a,
  now,
  location,
  className,
}: {
  journey: Journey;
  assessment: RiskAssessment;
  now: number;
  location?: TrainObservation;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const detail = useJourney(j.id);
  const [view, setView] = useState<RefreshOutcomeView | null>(null);
  const [pending, setPending] = useState(false);
  const live = apiModeFromEnv() === "live" && !j.isDemo;
  const canRefresh = live && j.status === "MONITORING";
  const data = detail.data?.dataStatus;
  const update = railwayUpdateLine(data);
  const { route, loc } = useTrainLocation(j, a, now, location);
  const progress = loc ? loc.progress : j.status === "COMPLETED" ? 1 : 0;
  const code = j.transferStation.code;
  const departure = a.departure?.planned ?? j.secondTrain.scheduledDeparture;
  const stops: LineStop[] = route.stops
    .filter((s) => s.role !== "intermediate")
    .map((s) => ({ key: s.code + s.leg, name: s.name, kind: s.role === "intermediate" ? "stop" : s.role, position: s.position, passed: s.leg === 1 && s.position <= progress && progress > 0 }));

  return (
    <motion.section
      aria-labelledby="overview-title"
      initial={reduce ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: EASE_OUT, delay: 0.08 }}
      className={cn("stage min-w-0 px-5 pb-3 pt-4 sm:px-6 sm:pt-5", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="overview-title" className="text-[1.45rem] font-bold tracking-[-0.012em] xl:text-[1.375rem]">
          Journey Overview
        </h2>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {/* The railway's own update time, never the time this page was recalculated. */}
          {update && live ? (
            <span className="inline-flex items-center gap-1.5">
              {update.text}
              <DataStateBadge state={update.display} />
            </span>
          ) : (
            <span>
              {j.isDemo ? "Demo data · " : ""}Recalculated <span className="font-mono tabular text-foreground">{formatTime(a.computedAt)}</span> IST
            </span>
          )}
          {canRefresh ? (
            <RefreshButton journeyId={j.id} onResult={setView} onPendingChange={setPending} />
          ) : (
            <button
              type="button"
              onClick={() => {
                void detail.refetch();
                setView({
                  tone: "info",
                  at: Date.now(),
                  text: j.isDemo
                    ? "Demo journey: there's no railway feed to refresh. Use the simulator to send an update."
                    : j.status === "MONITORING"
                      ? "Reloaded the saved journey."
                      : "This journey isn't being monitored, so there's no railway update to fetch.",
                });
              }}
              aria-label="Reload this journey"
              title="Reload this journey"
              className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95"
            >
              <RotateCw className={cn("size-[18px]", detail.isFetching && "animate-spin")} strokeWidth={1.8} />
            </button>
          )}
        </div>
      </div>
      {live ? <RefreshArea dataStatus={data} now={now} arrived={a.arrivalConfirmed} className="mt-2" /> : null}
      <RefreshStatusLine view={view} pending={pending} className="mt-1.5" />

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-start">
        <TrainHead number={j.firstTrain.number} name={j.firstTrain.name} status={firstTrainStatus(j, a, data)} />
        <div className="hidden pt-4 text-center sm:block">
          <p className="text-[1.2rem] font-bold leading-tight">{code}</p>
          <p className="max-w-[12rem] text-[0.88rem] leading-snug text-charcoal-700">{j.transferStation.name}</p>
        </div>
        <TrainHead number={j.secondTrain.number} name={j.secondTrain.name} status={secondTrainStatus(j, a, data)} align="right" />
      </div>

      <div className="mt-2 grid grid-cols-1 items-start gap-4 sm:grid-cols-[10.5rem_minmax(0,1fr)_10.5rem]">
        <div className="sm:pl-10 sm:text-center">
          <p className="text-[0.88rem] text-charcoal-800">Arrives {code}</p>
          <p className="font-mono text-[1.65rem] font-medium leading-tight tabular">{formatTime(a.arrival.expected)}</p>
          <p className="font-mono text-[0.8rem] text-charcoal-600 tabular">(Sch. {formatTime(j.firstTrain.scheduledArrival)})</p>
        </div>
        <div className="min-w-0 pt-3" title={loc ? (loc.source === "reported" ? "Train position from the latest running update." : "Train position estimated from the timetable, not GPS.") : undefined}>
          <RouteLine
            stops={stops}
            progress={progress}
            split={route.transferAt}
            size="sm"
            statusColor={j.status === "MONITORING" ? RISK_COLOR[a.state] : undefined}
            train={{
              number: j.firstTrain.number,
              name: j.firstTrain.name,
              status: trainStatusText(loc, j, a),
              moving: loc?.phase === "running" || loc?.phase === "approaching",
              visible: Boolean(loc) && loc?.phase !== "not-started",
            }}
            className="h-8"
          />
          <div className="mx-auto mt-1.5 w-fit rounded-md border border-border bg-paper-50 px-5 py-1 text-center">
            <p className="text-[0.82rem] text-charcoal-700">Transfer Time</p>
            <p className="font-mono text-[0.98rem] font-semibold tabular">{clockDuration(a.transfer.minutes)} h</p>
          </div>
          <p className="sr-only">
            {loc ? (loc.source === "reported" ? "Train position from the latest running update." : "Train position estimated from the timetable, not GPS.") : trainStatusText(loc, j, a)}
          </p>
        </div>
        <div className="sm:text-left">
          <p className="text-[0.88rem] text-charcoal-800">Departs {code}</p>
          <p className="font-mono text-[1.65rem] font-medium leading-tight tabular">{formatTime(departure)}</p>
          <p className="font-mono text-[0.8rem] text-charcoal-600 tabular">(Sch. {formatTime(j.secondTrain.scheduledDeparture)})</p>
        </div>
      </div>

      <OverviewTabs journey={j} assessment={a} now={now} location={location} dataStatus={data} live={live} />
    </motion.section>
  );
}

function OverviewTabs({
  journey: j,
  assessment: a,
  now,
  location,
  dataStatus,
  live,
}: {
  journey: Journey;
  assessment: RiskAssessment;
  now: number;
  location?: TrainObservation;
  dataStatus?: TrainDataStatus[];
  live: boolean;
}) {
  const alerts = useAlerts({ journeyId: j.id });
  const list = alerts.data ?? [];
  const active = j.status === "MONITORING";
  const reasons = explainConnection(j, a);
  return (
    <Tabs defaultValue="details" className="mt-4">
      <TabsList className="w-full justify-start gap-0 overflow-x-auto rounded-none border-0 border-b border-border bg-transparent p-0 scrollbar-thin">
        {[
          ["details", "Journey Details"],
          ["tracking", "Live Tracking"],
          ["risk", "Risk Analysis"],
          ["alerts", `Alerts History${list.length ? ` (${list.length})` : ""}`],
        ].map(([v, label]) => (
          <TabsTrigger
            key={v}
            value={v!}
            className="relative h-11 shrink-0 rounded-none px-4 text-[0.95rem] text-charcoal-700 sm:min-w-[9.5rem] data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-foreground data-[state=active]:shadow-[inset_0_-3px_0_var(--signal-500)]"
          >
            {label}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="details" className="pt-2">
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full min-w-[34rem] text-sm">
            <thead>
              <tr className="text-left text-[10.5px] font-semibold uppercase tracking-[0.1em] text-charcoal-600">
                <th className="py-2 pr-3 font-semibold">Train</th>
                <th className="py-2 pr-3 font-semibold">Route (selected segment)</th>
                <th className="py-2 pr-3 font-semibold">Arrival / Departure</th>
                <th className="py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border border-t border-border">
              <tr>
                <td className="py-2 pr-3">
                  <span className="inline-flex items-center gap-2 font-mono font-medium tabular">
                    <TrainFront className="size-4 text-muted-foreground" /> {j.firstTrain.number}
                  </span>
                </td>
                <td className="py-2 pr-3 font-mono text-[0.82rem]">
                  {j.firstTrain.boardingStation.code} <ArrowRight className="inline size-3" /> … <ArrowRight className="inline size-3" /> {j.transferStation.code}
                </td>
                <td className="py-2 pr-3 font-mono tabular">Arr. {formatTime(a.arrival.expected)}</td>
                <td className="py-2">
                  <Pill s={firstTrainStatus(j, a, dataStatus)} />
                </td>
              </tr>
              <tr>
                <td className="py-2 pr-3">
                  <span className="inline-flex items-center gap-2 font-mono font-medium tabular">
                    <TrainFront className="size-4 text-muted-foreground" /> {j.secondTrain.number}
                  </span>
                </td>
                <td className="py-2 pr-3 font-mono text-[0.82rem]">
                  {j.transferStation.code} <ArrowRight className="inline size-3" /> … <ArrowRight className="inline size-3" /> {j.secondTrain.destination.code}
                </td>
                <td className="py-2 pr-3 font-mono tabular">Dep. {formatTime(a.departure?.planned ?? j.secondTrain.scheduledDeparture)}</td>
                <td className="py-2">
                  <Pill s={secondTrainStatus(j, a, dataStatus)} />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          {j.isDemo ? "Demo journey: trains and updates are invented." : "Times from RailRadar, an independent service, not Indian Railways. Check NTES or the station before you act."}
        </p>
      </TabsContent>

      <TabsContent value="tracking" className="pt-4">
        <p className="mb-2 text-xs text-muted-foreground">
          The train is placed from its latest running update where there is one, and estimated from the timetable otherwise. It isn&apos;t GPS.
        </p>
        <div className="rounded-xl border border-border bg-paper-50 px-3 pb-3 pt-4 sm:px-5">
          <JourneyRoute journey={j} assessment={a} now={now} location={location} />
        </div>
        <DataFreshnessPanel journeyId={j.id} dataStatus={dataStatus} live={live} monitoring={j.status === "MONITORING"} className="mt-3" />
      </TabsContent>

      <TabsContent value="risk" className="pt-4">
        {active ? (
          <ConnectionSummary journey={j} assessment={a} now={now} context="overview" />
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {reasons.map((r) => (
              <li key={r.key} className="rounded-lg border border-border bg-paper-50 px-3 py-2 text-muted-foreground">
                {r.text}
              </li>
            ))}
          </ul>
        )}
      </TabsContent>

      <TabsContent value="alerts" className="pt-4">
        {list.length ? (
          <ul className="flex flex-col gap-4">
            {list.slice(0, 8).map((al) => (
              <AlertItem key={al.alertId} alert={al} now={now} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No alerts for this journey yet. They appear here as soon as the risk engine raises one.</p>
        )}
        <Link href={`/journeys/detail/?id=${j.id}`} className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-link hover:underline">
          Open the full journey <ArrowRight className="size-3.5" />
        </Link>
      </TabsContent>
    </Tabs>
  );
}
