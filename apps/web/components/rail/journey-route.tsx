"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Info, TrainFront } from "lucide-react";
import {
  buildRoute,
  locateTrain,
  type Journey,
  type RiskAssessment,
  type RouteStop,
  type TrainLocation,
  type TrainObservation,
} from "@fog-mode/shared";
import { AnimatedTrain, RailwayTrack, StationNode, TrainEventBadge, trainReach, useTrainEvents, type StationKind } from "@/components/rail/rail";
import { RISK_COLOR } from "@/components/signal/signal";
import { formatDuration, formatRelative, formatTime } from "@/lib/format";
import { layoutRouteLabels, type LabelBox } from "@/lib/label-layout";
import { expand } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { apiModeFromEnv } from "@/services/api";
import { useRouteTimetables } from "@/hooks/use-fog-mode";

/* Generic line -------------------------------------------------------------- */

export interface LineStop {
  key: string;
  name: string;
  kind: StationKind;
  /** 0 to 1 along the drawn route. */
  position: number;
  passed: boolean;
  current?: boolean;
}

/** Piecewise-linear map from route position to an evenly spaced layout. */
function remap(p: number, stops: LineStop[]): number {
  if (stops.length < 2) return p;
  const n = stops.length - 1;
  for (let i = 0; i < n; i++) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    if (p <= b.position) {
      const t = b.position === a.position ? 0 : (p - a.position) / (b.position - a.position);
      return (i + Math.max(0, Math.min(1, t))) / n;
    }
  }
  return 1;
}

/**
 * Draws a route: rails, stations and the train. Horizontal lines use true
 * route positions; vertical lines (phones) space stations evenly and map
 * the train between them so names never collide.
 */
export function RouteLine({
  stops,
  progress,
  split,
  activeFrom,
  train,
  orientation = "horizontal",
  size = "md",
  statusColor,
  className,
  renderLabel,
  onStopClick,
  selectedKey,
  reserveLabelSpace = false,
  leadIn = 0,
}: {
  stops: LineStop[];
  progress: number;
  split: number;
  activeFrom?: number;
  train?: { number: string; name: string; status?: string; moving: boolean; visible: boolean; interactive?: boolean };
  orientation?: "horizontal" | "vertical";
  size?: "sm" | "md";
  statusColor?: string;
  className?: string;
  renderLabel?: (s: LineStop) => React.ReactNode;
  onStopClick?: (s: LineStop) => void;
  selectedKey?: string | null;
  /** Reserve room below the line for the names (they may wrap to two lines). */
  reserveLabelSpace?: boolean;
  /**
   * Vertical lines only: room in px above the first station, where the
   * train's carriages sit while it's near the start, so it never pokes out
   * above the card.
   */
  leadIn?: number;
}) {
  const [selectedTrain, setSelectedTrain] = useState(false);
  const vertical = orientation === "vertical";
  const at = (p: number) => (vertical ? remap(p, stops) : p);
  const pad = (p: number) => `calc(${size === "sm" ? 6 : 3}% + ${p} * ${size === "sm" ? 88 : 94}%)`;

  // Station names under a horizontal line: measured, then laid out so that
  // neighbours never touch (see lib/label-layout).
  const labelStops = stops.filter((s) => s.kind !== "stop");
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [boxes, setBoxes] = useState<LabelBox[] | null>(null);
  const labelRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [labelHeight, setLabelHeight] = useState(0);
  const labelKey = labelStops.map((s) => `${s.key}:${s.kind}:${s.position}`).join("|");
  const hasLabels = Boolean(renderLabel) && !vertical;
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!hasLabels || !row) return;
    const [lead, span] = size === "sm" ? [0.06, 0.88] : [0.03, 0.94];
    const kinds = labelKey ? labelKey.split("|").map((k) => k.split(":")) : [];
    const run = () => {
      const width = row.clientWidth;
      if (!width) return;
      const anchors = kinds.map(([, kind, pos]) => {
        const p = kind === "origin" ? 0 : kind === "destination" ? 1 : Number(pos);
        return { x: width * (lead + p * span), align: kind === "origin" ? ("start" as const) : kind === "destination" ? ("end" as const) : ("center" as const) };
      });
      const natural = kinds.map((_, i) => Math.ceil(measureRefs.current[i]?.getBoundingClientRect().width ?? 0));
      setBoxes(layoutRouteLabels({ width, anchors, natural }));
    };
    run();
    const ro = new ResizeObserver(run);
    ro.observe(row);
    measureRefs.current.forEach((el) => el && ro.observe(el));
    return () => ro.disconnect();
  }, [hasLabels, labelKey, size]);

  useLayoutEffect(() => {
    if (!hasLabels || !reserveLabelSpace) return;
    const run = () => setLabelHeight(Math.max(0, ...labelRefs.current.map((el) => el?.offsetHeight ?? 0)));
    run();
    const ro = new ResizeObserver(run);
    labelRefs.current.forEach((el) => el && ro.observe(el));
    return () => ro.disconnect();
  }, [hasLabels, reserveLabelSpace, labelKey, boxes]);

  return (
    <div className={cn("relative", className)}>
      <div
        className={cn("absolute", vertical ? "inset-y-3 left-0 w-8" : size === "sm" ? "inset-x-0 top-0 h-7" : "inset-x-0 top-0 h-12")}
        style={vertical && leadIn ? { top: 12 + leadIn } : undefined}
      >
        <div className="absolute" style={vertical ? { top: 0, bottom: 0, left: 0, right: 0 } : { left: pad(0), right: `calc(100% - ${pad(1)})`, top: 0, bottom: 0 }}>
          <RailwayTrack
            orientation={orientation}
            progress={at(progress)}
            split={at(split)}
            activeFrom={activeFrom === undefined ? undefined : at(activeFrom)}
            compact={size === "sm"}
          />
          {stops.map((s) => (
            <span
              key={s.key}
              className={cn("absolute z-10", vertical ? "left-1/2 -translate-x-1/2 -translate-y-1/2" : "top-1/2 -translate-x-1/2 -translate-y-1/2")}
              style={vertical ? { top: `${at(s.position) * 100}%` } : { left: `${s.position * 100}%` }}
            >
              <StationNode
                kind={s.kind}
                passed={s.passed}
                current={s.current}
                statusColor={statusColor}
                size={size}
                label={s.name}
                selected={selectedKey === s.key}
                onClick={onStopClick ? () => onStopClick(s) : undefined}
              />
            </span>
          ))}
          {train?.visible ? (
            <AnimatedTrain
              position={at(progress)}
              orientation={orientation}
              number={train.number}
              name={train.name}
              status={train.status}
              moving={train.moving}
              size={size}
              interactive={train.interactive}
              clampToTrack={!vertical || !leadIn}
              selected={selectedTrain}
              onSelect={() => setSelectedTrain((v) => !v)}
            />
          ) : null}
        </div>
      </div>
      {renderLabel && !vertical ? (
        <div ref={rowRef} className={cn("relative", size === "sm" ? "pt-7" : "pt-12")} style={reserveLabelSpace ? { marginBottom: labelHeight } : undefined}>
          {/* Natural width of each name, measured off-screen. */}
          <div aria-hidden className="pointer-events-none invisible absolute left-0 top-0">
            {labelStops.map((s, i) => (
              <div
                key={s.key}
                ref={(el) => {
                  measureRefs.current[i] = el;
                }}
                className="absolute left-0 top-0 w-max"
              >
                {renderLabel(s)}
              </div>
            ))}
          </div>
          {labelStops.map((s, i) => {
            const box = boxes?.[i];
            return (
              <div
                key={s.key}
                ref={(el) => {
                  labelRefs.current[i] = el;
                }}
                className={cn(
                  "absolute top-full min-w-0 break-words pt-1",
                  s.kind === "origin" ? "text-left" : s.kind === "destination" ? "text-right" : "text-center",
                  !box && s.kind !== "origin" && s.kind !== "destination" && "-translate-x-1/2",
                )}
                style={
                  box
                    ? { left: box.left, width: box.width }
                    : s.kind === "origin"
                      ? { left: pad(0), transform: "translateX(-8px)" }
                      : s.kind === "destination"
                        ? { right: `calc(100% - ${pad(1)})`, transform: "translateX(8px)" }
                        : { left: pad(s.position) }
                }
              >
                {renderLabel(s)}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/* Journey route -------------------------------------------------------------- */

const PHASE_TEXT = {
  "not-started": "Not left yet",
  running: "On the way",
  approaching: "Approaching",
  "at-station": "Standing at",
  arrived: "Due at",
} as const;

export function useTrainLocation(journey: Journey, a: RiskAssessment, now: number, location?: TrainObservation) {
  const timetables = useRouteTimetables(journey);
  const route = useMemo(() => buildRoute(journey, a.arrival.delayMinutes, timetables), [journey, a.arrival.delayMinutes, timetables]);
  const loc: TrainLocation | null = useMemo(() => {
    // No position without the timetable: we'd only be guessing.
    if (journey.status !== "MONITORING" || route.basis === "unknown") return null;
    return locateTrain(route, a.arrival.expected, now, location?.stationCode ? { stationCode: location.stationCode, locationStatus: location.locationStatus, observedAt: location.observedAt } : undefined);
    // `now` ticks every second; position is cheap to compute.
  }, [route, a.arrival.expected, now, location, journey.status]);
  return { route, loc };
}

/** One plain sentence about where the first train is. */
export function trainStatusText(loc: TrainLocation | null, journey: Journey, a: RiskAssessment): string {
  if (!loc) {
    if (journey.status === "MONITORING") return "Position not shown until the timetable loads";
    return journey.status === "COMPLETED" ? "Journey finished" : "Not being monitored";
  }
  const late =
    a.arrival.basis !== "observed"
      ? "no running status yet"
      : a.arrival.delayMinutes > 0
        ? `${a.arrival.delayMinutes} min late`
        : a.arrival.delayMinutes < 0
          ? `${-a.arrival.delayMinutes} min early`
          : "on time";
  switch (loc.phase) {
    case "not-started":
      return `Leaves ${journey.firstTrain.boardingStation.name} soon, ${late}`;
    case "running":
      return `On the way to ${loc.nextStop?.name}, about ${formatDuration(loc.minutesToNext ?? 0)} away, ${late}`;
    case "approaching":
      return `Approaching ${loc.nextStop?.name}, ${late}`;
    case "at-station":
      return `Standing at ${loc.lastStop?.name}, ${late}`;
    case "arrived":
      return `Should now be at ${journey.transferStation.name}, ${late}`;
  }
}

/**
 * The passenger's route at a glance: where you start, where you change and
 * where you end up, with the first train moving between them. Every other
 * stop is one tap away under "View all stops".
 */
export function JourneyRoute({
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
  const [showAll, setShowAll] = useState(false);
  const { route, loc } = useTrainLocation(j, a, now, location);
  const event = useTrainEvents(loc);
  const active = j.status === "MONITORING";
  const progress = loc ? loc.progress : j.status === "COMPLETED" ? 1 : 0;
  const statusColor = active ? RISK_COLOR[a.state] : undefined;
  const intermediates = route.stops.filter((s) => s.role === "intermediate");
  const leg1Share = route.transferAt > 0 ? Math.round((progress / route.transferAt) * 100) : 0;
  const late = a.arrival.basis === "observed" && a.arrival.delayMinutes > 0;
  const firstDep = route.stops[0]!;
  const transfer = route.stops.find((s) => s.role === "transfer")!;
  const dest = route.stops.at(-1)!;

  const lineStops: LineStop[] = route.stops
    .filter((s) => showAll || s.role !== "intermediate")
    .map((s) => ({
      key: `${s.leg}-${s.code}`,
      name: s.name,
      kind: s.role === "intermediate" ? "stop" : s.role,
      position: s.position,
      passed: s.leg === 1 && s.position <= progress + 0.0001 && progress > 0,
      current: loc?.phase === "at-station" && loc.lastStop?.code === s.code,
    }));

  const label = (s: LineStop, vertical = false) => {
    if (s.kind === "origin") {
      const left = now >= Date.parse(firstDep.scheduled);
      const known = route.basis !== "unknown" || Boolean(j.firstTrain.scheduledDeparture);
      return (
        <>
          <p className="text-sm font-bold">{s.name}</p>
          {known ? (
            <p className="text-xs text-muted-foreground">
              {left ? "Departed" : "Departs"} <span className="font-mono tabular text-foreground">{formatTime(firstDep.scheduled)}</span>
            </p>
          ) : null}
        </>
      );
    }
    if (s.kind === "transfer") {
      return (
        <>
          <p className={cn("flex items-center gap-1.5 text-sm font-bold", vertical ? "flex-wrap" : "flex-wrap justify-center")}>
            {s.name}
            <span className="rounded-full bg-charcoal-900 px-1.5 py-0.5 text-[10px] font-semibold text-white">Change</span>
          </p>
          <p className="text-xs text-muted-foreground">
            Arrives{" "}
            <motion.span key={a.arrival.expected} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="inline-block font-mono font-bold tabular" style={{ color: late ? statusColor : undefined }}>
              {formatTime(a.arrival.expected)}
            </motion.span>
            {late ? <span className="ml-1 font-mono tabular line-through decoration-1 opacity-70">{formatTime(transfer.scheduled)}</span> : null}
          </p>
          <p className="text-xs text-muted-foreground">
            <span className="font-mono tabular text-foreground">{j.secondTrain.number}</span> leaves{" "}
            <span className="font-mono tabular text-foreground">{formatTime(j.secondTrain.scheduledDeparture)}</span>
            {a.currentDeparturePlatform ? `, platform ${a.currentDeparturePlatform}` : ""}
          </p>
        </>
      );
    }
    return (
      <>
        <p className="text-sm font-bold">{s.name}</p>
        {route.basis !== "unknown" || j.secondTrain.scheduledArrival ? (
          <p className="text-xs text-muted-foreground">
            Arrives <span className="font-mono tabular text-foreground">{formatTime(dest.scheduled)}</span>
          </p>
        ) : null}
      </>
    );
  };

  const trainProps = {
    number: j.firstTrain.number,
    name: j.firstTrain.name,
    status: loc ? trainStatusText(loc, j, a) : undefined,
    moving: loc?.phase === "running" || loc?.phase === "approaching",
    visible: Boolean(loc) && loc?.phase !== "not-started",
  };
  // Room above the first station on the phone line for the train's length.
  const verticalLeadIn = trainProps.visible ? trainReach("vertical", "md") : 0;

  return (
    <section aria-label="Your route" className={cn("relative", className)}>
      {/* What the first train is doing */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="flex min-w-0 items-center gap-2 text-sm">
          <span className="relative grid size-7 shrink-0 place-items-center rounded-full bg-volt/15 text-volt">
            <TrainFront className="size-4" />
            {trainProps.moving ? <span className="live-ping absolute inset-0 rounded-full border border-volt/60" /> : null}
          </span>
          <span className="min-w-0">
            <span className="font-mono font-bold tabular">{j.firstTrain.number}</span> <span className="font-semibold">{j.firstTrain.name}</span>
            <span className="block truncate text-muted-foreground sm:inline">
              <span className="hidden sm:inline">: </span>
              {trainStatusText(loc, j, a)}
            </span>
          </span>
        </p>
        <TrainEventBadge event={event} />
      </div>

      {/* Horizontal line, tablets and up */}
      <div className="mt-5 hidden pb-16 md:block">
        <RouteLine
          stops={lineStops}
          progress={progress}
          split={route.transferAt}
          activeFrom={loc?.lastStop?.position}
          train={trainProps}
          statusColor={statusColor}
          renderLabel={label}
        />
      </div>

      {/* Vertical line, phones */}
      <div className="mt-4 flex gap-3 md:hidden">
        <RouteLine
          stops={lineStops}
          progress={progress}
          split={route.transferAt}
          activeFrom={loc?.lastStop?.position}
          train={trainProps}
          statusColor={statusColor}
          orientation="vertical"
          leadIn={verticalLeadIn}
          className="w-8 shrink-0"
        />
        <ol className="flex min-w-0 flex-1 flex-col" style={verticalLeadIn ? { paddingTop: verticalLeadIn } : undefined}>
          {lineStops.map((s) => {
            const stop = route.stops.find((r) => `${r.leg}-${r.code}` === s.key)!;
            return (
              <li key={s.key} className={cn("flex min-h-[4.25rem] flex-col justify-center py-1", s.kind === "stop" && "min-h-9 py-0")}>
                {s.kind === "stop" ? (
                  <p className="flex justify-between gap-2 text-xs text-muted-foreground">
                    <span className="truncate">{s.name}</span>
                    <span className="font-mono tabular">{formatTime(loc?.etas[stop.code] ?? stop.scheduled)}</span>
                  </p>
                ) : (
                  label(s, true)
                )}
              </li>
            );
          })}
        </ol>
      </div>

      {/* Progress and the full stop list */}
      <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="relative h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-navy-700" aria-hidden>
            <motion.span className="absolute inset-y-0 left-0 rounded-full bg-volt" animate={{ width: `${leg1Share}%` }} initial={false} transition={{ type: "spring", stiffness: 60, damping: 20 }} />
          </span>
          <p className="min-w-0 text-xs text-muted-foreground">
            {active ? (
              <>
                <span className="font-semibold text-foreground">{leg1Share}%</span> of the way to {j.transferStation.name}
                {loc?.phase !== "arrived" ? `, expected ${formatRelative(a.arrival.expected, now)}` : ""}
              </>
            ) : (
              "Monitoring has ended for this journey"
            )}
          </p>
        </div>
        {intermediates.length ? (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-expanded={showAll}
            className="inline-flex cursor-pointer items-center gap-1.5 self-start rounded-lg px-2.5 py-1.5 text-sm font-medium text-link transition hover:bg-surface-hover active:scale-95 sm:self-auto"
          >
            {showAll ? "Hide stops" : `View all stops (${intermediates.length})`}
            <ChevronDown className={cn("size-4 transition-transform duration-300", showAll && "rotate-180")} />
          </button>
        ) : null}
      </div>

      <AnimatePresence initial={false}>
        {showAll ? (
          <motion.div key="stops" variants={expand} initial="collapsed" animate="open" exit="collapsed" className="overflow-hidden">
            <AllStops stops={route.stops} basis={route.basis} loc={loc} now={now} journey={j} />
          </motion.div>
        ) : null}
      </AnimatePresence>

      <p className="mt-2 flex items-start gap-1.5 text-[11px] text-subtle-foreground">
        <Info className="mt-px size-3 shrink-0" />
        {apiModeFromEnv() === "live"
          ? route.basis === "unknown"
            ? "No position is shown because the timetable couldn't be loaded."
            : "The train's position is estimated from the timetable and the latest RailRadar update. It is not GPS tracking."
          : "Demo data: the train's position is estimated from the timetable and simulated updates. It is not live tracking."}
      </p>
    </section>
  );
}

function AllStops({ stops, basis, loc, journey: j }: { stops: RouteStop[]; basis: "timetable" | "demo" | "unknown"; loc: TrainLocation | null; now: number; journey: Journey }) {
  return (
    <div className="mt-3 grid gap-4 rounded-xl border border-border bg-navy-950/40 p-4 sm:grid-cols-2">
      {[1, 2].map((leg) => (
        <div key={leg}>
          <p className="mb-2 text-xs font-semibold text-muted-foreground">
            {leg === 1 ? `Train ${j.firstTrain.number} ${j.firstTrain.name}` : `Train ${j.secondTrain.number} ${j.secondTrain.name}`}
          </p>
          <motion.ol initial="hidden" animate="show" variants={{ show: { transition: { staggerChildren: 0.03 } } }} className="flex flex-col">
            {stops
              .filter((s) => (leg === 1 ? s.leg === 1 : s.leg === 2 || s.role === "transfer"))
              .map((s) => {
                const eta = leg === 1 ? loc?.etas[s.code] : undefined;
                const passed = leg === 1 && loc ? s.position <= loc.progress + 0.0001 && loc.progress > 0 : false;
                const here = leg === 1 && loc?.phase === "at-station" && loc.lastStop?.code === s.code;
                const next = leg === 1 && loc?.nextStop?.code === s.code && !here;
                return (
                  <motion.li
                    key={`${leg}-${s.code}`}
                    variants={{ hidden: { opacity: 0, x: -6 }, show: { opacity: 1, x: 0 } }}
                    className="flex items-center gap-3 border-b border-border/60 py-1.5 text-sm last:border-0"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        here ? "bg-volt shadow-[0_0_6px_rgb(211_38_30/0.45)]" : passed ? "bg-volt/70" : s.role === "transfer" ? "bg-white ring-2 ring-charcoal-900" : "border border-[#a8a295]",
                      )}
                    />
                    <span className={cn("min-w-0 flex-1 truncate", s.role !== "intermediate" && "font-semibold", passed && !here && "text-muted-foreground")}>{s.name}</span>
                    {here ? <span className="text-xs font-semibold text-volt">Here now</span> : next ? <span className="text-xs text-link">Next</span> : passed ? <span className="text-xs text-subtle-foreground">Passed</span> : null}
                    <span className="w-12 text-right font-mono text-xs tabular text-muted-foreground">
                      {leg === 2 && s.role === "transfer" ? formatTime(j.secondTrain.scheduledDeparture) : formatTime(eta ?? s.expected ?? s.scheduled)}
                    </span>
                  </motion.li>
                );
              })}
          </motion.ol>
        </div>
      ))}
      <p className="text-[11px] text-subtle-foreground sm:col-span-2">
        {basis === "timetable"
          ? "Stops and times are RailRadar's timetable, with the first train's reported delay added where it is running late."
          : basis === "demo"
            ? "Demo data: times at stops on the way are illustrative, not a timetable."
            : "The timetable couldn't be loaded, so only your own stations are shown."}
      </p>
    </div>
  );
}

/** A small route for journey cards: start, change, end, and the train. */
export function MiniRoute({ journey: j, assessment: a, now, location }: { journey: Journey; assessment: RiskAssessment; now: number; location?: TrainObservation }) {
  const { route, loc } = useTrainLocation(j, a, now, location);
  const progress = loc ? loc.progress : j.status === "COMPLETED" ? 1 : 0;
  const stops: LineStop[] = route.stops
    .filter((s) => s.role !== "intermediate")
    .map((s) => ({ key: s.code + s.leg, name: s.name, kind: s.role === "intermediate" ? "stop" : s.role, position: s.position, passed: s.leg === 1 && s.position <= progress && progress > 0 }));
  return (
    <RouteLine
      stops={stops}
      progress={progress}
      split={route.transferAt}
      size="sm"
      statusColor={j.status === "MONITORING" ? RISK_COLOR[a.state] : undefined}
      train={{
        number: j.firstTrain.number,
        name: j.firstTrain.name,
        moving: loc?.phase === "running" || loc?.phase === "approaching",
        visible: Boolean(loc) && loc?.phase !== "not-started",
        interactive: false,
      }}
      className="h-7"
    />
  );
}
