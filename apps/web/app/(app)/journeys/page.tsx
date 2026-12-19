"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { ArrowRight, FlaskConical, Plus, Route, Search, X } from "lucide-react";
import { RISK_ORDER, type RiskState } from "@fog-mode/shared";
import { PageHeader } from "@/components/layout/app-shell";
import { ConnectionSummary } from "@/components/journey/connection-summary";
import { DashboardModules } from "@/components/journey/dashboard-modules";
import { JourneyCard } from "@/components/journey/journey-card";
import { EmptyState } from "@/components/journey/journey-parts";
import { JourneyRoute } from "@/components/rail/journey-route";
import { RiskChangeBanner } from "@/components/journey/risk-change";
import { Simulator } from "@/components/journey/simulator";
import { AnimatedNumber } from "@/components/motion/animated-number";
import { RISK_META, SignalDots } from "@/components/signal/signal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { Sheet } from "@/components/ui/sheet";
import { useAlerts, useJourney, useJourneys, useNow } from "@/hooks/use-fog-mode";
import { useRiskChange } from "@/hooks/use-risk-change";
import { useUI } from "@/lib/ui-store";
import { cn } from "@/lib/utils";
import type { JourneySummary } from "@/types/api";
import { apiModeFromEnv } from "@/services/api";

type Filter = "monitoring" | "attention" | "finished" | "all";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "monitoring", label: "Monitoring" },
  { id: "attention", label: "At risk" },
  { id: "finished", label: "Finished" },
  { id: "all", label: "All" },
];

function matches(s: JourneySummary, filter: Filter, q: string) {
  const j = s.journey;
  const inFilter =
    filter === "all" ||
    (filter === "monitoring" && j.status === "MONITORING") ||
    (filter === "attention" && j.status === "MONITORING" && RISK_ORDER[s.assessment.state] >= RISK_ORDER.AT_RISK) ||
    (filter === "finished" && (j.status === "COMPLETED" || j.status === "CANCELLED"));
  if (!inFilter) return false;
  if (!q) return true;
  const hay = [
    j.label,
    j.firstTrain.number,
    j.firstTrain.name,
    j.secondTrain.number,
    j.secondTrain.name,
    j.firstTrain.boardingStation.name,
    j.transferStation.name,
    j.transferStation.code,
    j.secondTrain.destination.name,
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(q.toLowerCase());
}

/** The selected journey: the route with its train, then the answer. */
function Stage({ summary, now }: { summary: JourneySummary; now: number }) {
  const { journey: j, assessment: a } = summary;
  const detail = useJourney(j.id);
  const transition = useRiskChange(j.id, a);
  const [simOpen, setSimOpen] = useState(false);
  const active = j.status === "MONITORING";

  return (
    <section aria-labelledby="stage-title" className="stage relative overflow-hidden">
      <div aria-hidden className="track-grid pointer-events-none absolute inset-0" />
      <div className="relative flex flex-col gap-5 p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 id="stage-title" className="text-xl font-extrabold tracking-[-0.015em] sm:text-2xl">
              {j.firstTrain.boardingStation.name} to {j.secondTrain.destination.name}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Change at {j.transferStation.name}
              {j.label ? `. ${j.label}` : ""}
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            {active && apiModeFromEnv() === "demo" ? (
              <Button variant="secondary" onClick={() => setSimOpen(true)}>
                <FlaskConical className="text-demo" /> Simulate
              </Button>
            ) : null}
            <Button asChild variant="secondary">
              <Link href={`/journeys/detail/?id=${j.id}`}>
                Open journey <ArrowRight />
              </Link>
            </Button>
          </div>
        </div>

        <RiskChangeBanner journeyId={j.id} transition={transition} now={now} />

        <div className="rounded-xl border border-border bg-paper-50 px-3 pb-3 pt-4 sm:px-5">
          <JourneyRoute journey={j} assessment={a} now={now} location={summary.latestLocation} />
        </div>

        {active ? <ConnectionSummary journey={j} assessment={a} now={now} context="overview" /> : null}
      </div>

      <Sheet
        open={simOpen}
        onOpenChange={setSimOpen}
        title="Simulate railway updates"
        description={`${j.firstTrain.boardingStation.name} to ${j.secondTrain.destination.name}`}
      >
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin p-4">
          <Simulator
            journeyId={j.id}
            layout={detail.data?.layout}
            arrivalPlatform={a.currentArrivalPlatform}
            departurePlatform={a.currentDeparturePlatform}
            currentState={a.state}
            compact
          />
        </div>
      </Sheet>
    </section>
  );
}

export default function MyJourneysPage() {
  const ui = useUI();
  const now = useNow(1_000);
  const journeys = useJourneys();
  const alerts = useAlerts();
  const [filter, setFilter] = useState<Filter>("monitoring");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);

  const all = useMemo(() => journeys.data ?? [], [journeys.data]);
  const active = all.filter((s) => s.journey.status === "MONITORING");
  const ranked = [...active].sort(
    (a, b) =>
      RISK_ORDER[b.assessment.state] - RISK_ORDER[a.assessment.state] ||
      a.assessment.minutesToDeparture - b.assessment.minutesToDeparture,
  );
  const visible = useMemo(
    () =>
      all
        .filter((s) => matches(s, filter, query.trim()))
        .sort(
          (a, b) =>
            Number(b.journey.status === "MONITORING") - Number(a.journey.status === "MONITORING") ||
            RISK_ORDER[b.assessment.state] - RISK_ORDER[a.assessment.state] ||
            a.journey.secondTrain.scheduledDeparture.localeCompare(b.journey.secondTrain.scheduledDeparture),
        ),
    [all, filter, query],
  );

  const selectedId = all.some((s) => s.journey.id === ui.focusJourneyId) ? ui.focusJourneyId : (ranked[0] ?? all[0])?.journey.id ?? null;
  const selected = all.find((s) => s.journey.id === selectedId);

  useEffect(() => {
    if (selectedId && selectedId !== ui.focusJourneyId) ui.setFocusJourneyId(selectedId);
  }, [selectedId, ui]);

  const counts = (["CRITICAL", "AT_RISK", "WATCH", "CLEAR"] as RiskState[]).map((s) => [s, active.filter((x) => x.assessment.state === s).length] as const);

  const select = (id: string) => {
    if (id === selectedId) setExpanded((e) => (e === id ? null : id));
    else {
      ui.setFocusJourneyId(id);
      setExpanded(id);
    }
  };

  return (
    <>
      <PageHeader
        title="My Journeys"
        description={
          journeys.isPending ? (
            <Skeleton className="mt-1 h-6 w-80" />
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              <span>
                Watching <AnimatedNumber value={active.length} className="font-semibold text-foreground" /> {active.length === 1 ? "connection" : "connections"}
              </span>
              {counts.map(([s, n]) => (
                <span
                  key={s}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-full border px-1.5 pr-2.5 text-xs font-semibold transition-opacity",
                    RISK_META[s].tint,
                    RISK_META[s].border,
                    RISK_META[s].text,
                    n === 0 && "opacity-40",
                  )}
                >
                  <SignalDots state={s} className="scale-90" />
                  <AnimatedNumber value={n} /> {RISK_META[s].label.toLowerCase()}
                </span>
              ))}
            </span>
          )
        }
        actions={
          <Button asChild>
            <Link href="/journeys/new/">
              <Plus /> Plan a journey
            </Link>
          </Button>
        }
      />

      {journeys.isError ? (
        <div role="alert" className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-lamp-red/35 bg-critical-tint px-4 py-3 text-sm">
          <span className="text-critical">Journeys couldn&apos;t be loaded. {(journeys.error as Error).message}</span>
          <Button size="sm" variant="secondary" onClick={() => journeys.refetch()}>
            Try again
          </Button>
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[23rem_minmax(0,1fr)]">
        <section aria-labelledby="journeys-title" className="order-2 min-w-0 xl:order-1">
          <div className="flex items-center justify-between gap-3">
            <h2 id="journeys-title" className="text-base font-bold">
              Your journeys
            </h2>
            <span className="text-xs text-muted-foreground">Select one to watch it live</span>
          </div>
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Train, station or name"
              aria-label="Search journeys"
              className="h-10 pl-9 pr-9 text-sm [&::-webkit-search-cancel-button]:hidden"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>
          <LayoutGroup id="filters">
            <div role="tablist" aria-label="Filter journeys" className="mt-3 flex gap-1 overflow-x-auto pb-1 scrollbar-thin">
              {FILTERS.map((f) => {
                const n = all.filter((s) => matches(s, f.id, "")).length;
                const on = filter === f.id;
                return (
                  <button
                    key={f.id}
                    role="tab"
                    aria-selected={on}
                    onClick={() => setFilter(f.id)}
                    className={cn(
                      "relative inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm font-medium whitespace-nowrap transition-colors active:scale-95",
                      on ? "text-white" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {on ? <motion.span layoutId="filter-pill" className="absolute inset-0 rounded-full bg-primary" transition={{ type: "spring", stiffness: 500, damping: 36 }} /> : null}
                    <span className="relative">{f.label}</span>
                    <span className={cn("relative font-mono text-xs tabular", on ? "text-white/75" : "text-subtle-foreground")}>{n}</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          <ul className="mt-3 flex flex-col gap-2.5">
            {journeys.isPending ? (
              [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[138px] w-full rounded-xl" />)
            ) : (
              <AnimatePresence initial={false}>
                {visible.map((s) => (
                  <JourneyCard
                    key={s.journey.id}
                    summary={s}
                    now={now}
                    selected={s.journey.id === selectedId}
                    expanded={expanded === s.journey.id}
                    onSelect={() => select(s.journey.id)}
                  />
                ))}
              </AnimatePresence>
            )}
          </ul>
          {!journeys.isPending && visible.length === 0 && all.length > 0 ? (
            <EmptyState
              icon={Search}
              title="No journeys match"
              body={query ? `Nothing matches “${query}” in this view.` : "There are no journeys in this view yet."}
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery("");
                    setFilter("all");
                  }}
                >
                  Show all journeys
                </Button>
              }
            />
          ) : null}
        </section>

        <div className="order-1 min-w-0 xl:order-2">
          {ranked.length > 1 ? (
            <div role="tablist" aria-label="Switch journey" className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-thin sm:mx-0 sm:px-0 xl:hidden">
              {ranked.map((s) => {
                const on = s.journey.id === selectedId;
                return (
                  <button
                    key={s.journey.id}
                    role="tab"
                    aria-selected={on}
                    onClick={() => ui.setFocusJourneyId(s.journey.id)}
                    className={cn(
                      "flex shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition active:scale-95",
                      on ? "border-volt/60 bg-navy-800 text-foreground" : "border-border bg-surface text-muted-foreground",
                    )}
                  >
                    <SignalDots state={s.assessment.state} />
                    <span className="whitespace-nowrap">{s.journey.secondTrain.destination.name}</span>
                    <span className={cn("font-mono text-xs tabular", RISK_META[s.assessment.state].text)}>
                      {s.assessment.bufferMinutes < 0 ? "−" : ""}
                      {Math.abs(s.assessment.bufferMinutes)}m
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
          {journeys.isPending ? (
            <Skeleton className="h-[640px] w-full rounded-2xl" />
          ) : selected ? (
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={selected.journey.id}
                initial={{ opacity: 0, y: 12, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.99 }}
                transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              >
                <Stage summary={selected} now={now} />
              </motion.div>
            </AnimatePresence>
          ) : (
            <EmptyState
              icon={Route}
              title="Add your first connection"
              body="Tell us both trains and where you change. We'll watch the first train and warn you if the connection gets tight."
              action={
                <Button asChild>
                  <Link href="/journeys/new/">
                    <Plus /> Plan a journey
                  </Link>
                </Button>
              }
            />
          )}
        </div>
      </div>

      {!journeys.isPending && all.length ? (
        <div className="mt-6">
          <DashboardModules journeys={all} alerts={alerts.data ?? []} now={now} />
        </div>
      ) : null}
    </>
  );
}
