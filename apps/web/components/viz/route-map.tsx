"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowLeftRight, Clock4, MapPin, TrainFront, X } from "lucide-react";
import { useRouteTimetables } from "@/hooks/use-fog-mode";
import { buildRoute, trainProgress, type Journey, type RiskAssessment, type RouteStop } from "@fog-mode/shared";
import { RISK_COLOR, RISK_META } from "@/components/signal/signal";
import { formatRelative, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Railway strip map of the whole journey. The first train's marker moves
 * along leg 1 as time passes and as the reported delay stretches the run;
 * the change station is drawn as an interchange ringed in the risk colour.
 * Intermediate stops and their times are illustrative demo geometry.
 */

interface Props {
  journey: Journey;
  assessment: RiskAssessment;
  now: number;
  className?: string;
}

type StopStatus = "passed" | "next" | "upcoming" | "here";

function statusOf(stop: RouteStop, progress: number, arrived: boolean): StopStatus {
  if (stop.role === "transfer" && arrived) return "here";
  if (stop.leg === 2) return "upcoming";
  if (stop.position <= progress + 0.0001) return "passed";
  return "upcoming";
}

const ROLE_LABEL = {
  origin: "Boarding station",
  intermediate: "On the way",
  transfer: "Change trains here",
  destination: "Destination",
} as const;

export function RouteMap({ journey: j, assessment: a, now, className }: Props) {
  const reduce = useReducedMotion();
  const active = j.status === "MONITORING";
  const timetables = useRouteTimetables(j);
  const route = useMemo(() => buildRoute(j, a.arrival.delayMinutes, timetables), [j, a.arrival.delayMinutes, timetables]);
  const expectedMs = Date.parse(a.arrival.expected);
  const arrived = active && now >= expectedMs;
  const progress = active ? trainProgress(route, a.arrival.expected, now) : j.status === "COMPLETED" ? 1 : 0;
  const [selected, setSelected] = useState<string | null>(null);
  const selectedStop = route.stops.find((s) => `${s.leg}-${s.code}` === selected) ?? null;
  const nextStop = route.stops.find((s) => s.leg === 1 && s.position > progress + 0.0001);
  const color = RISK_COLOR[a.state];
  const pct = (p: number) => `${3 + p * 94}%`;
  const delay = a.arrival.delayMinutes;
  const delayText = a.arrival.basis === "observed" ? (delay === 0 ? "on time" : delay > 0 ? `${delay} min late` : `${-delay} min early`) : "no update yet";

  const stopButton = (s: RouteStop) => {
    const key = `${s.leg}-${s.code}`;
    const status = statusOf(s, progress, arrived);
    const main = s.role !== "intermediate";
    const isSel = selected === key;
    // Codes for stops on the way sit in the first row under the line; the
    // main stations' names sit in a second row, so the two never collide.
    const align = s.role === "origin" ? "left" : s.role === "destination" ? "right" : "center";
    return (
      <button
        key={key}
        type="button"
        onClick={() => setSelected(isSel ? null : key)}
        aria-pressed={isSel}
        aria-label={`${s.name}, ${ROLE_LABEL[s.role]}. Timetable ${formatTime(s.scheduled)}.`}
        className="group absolute top-[86px] z-10 -translate-x-1/2 cursor-pointer outline-none"
        style={{ left: pct(s.position) }}
      >
        <span
          className={cn(
            "mx-auto block rounded-full border-2 transition-[transform,background-color,border-color] duration-200 group-hover:scale-125 group-focus-visible:ring-2 group-focus-visible:ring-ring",
            main ? "size-[18px]" : "size-3",
            s.role === "transfer"
              ? "border-charcoal-900 bg-white"
              : status === "passed"
                ? "border-volt bg-volt"
                : s.leg === 1
                  ? "border-[#a8a295] bg-navy-900"
                  : "border-[#cfc9bd] bg-navy-900",
            isSel && "scale-125 border-signal",
          )}
          style={s.role === "transfer" ? { boxShadow: `0 0 0 4px ${color}, 0 0 18px 4px color-mix(in oklab, ${color} 55%, transparent)` } : undefined}
        />
        <span
          className={cn(
            "absolute whitespace-nowrap text-xs leading-tight transition-colors",
            main ? "top-[42px]" : "top-[22px]",
            align === "left" ? "left-0 -translate-x-[6px] text-left" : align === "right" ? "right-0 translate-x-[6px] text-right" : "left-1/2 -translate-x-1/2 text-center",
          )}
        >
          {main ? (
            <>
              <span className={cn("block font-semibold", s.leg === 2 && s.role === "destination" ? "text-muted-foreground" : "text-foreground", isSel && "text-white")}>
                {s.name}
              </span>
              <span className="block font-mono text-[11px] tabular text-muted-foreground">
                {s.role === "transfer" && s.expected && s.expected !== s.scheduled ? (
                  <>
                    <span className="line-through decoration-1 opacity-70">{formatTime(s.scheduled)}</span>{" "}
                    <span style={{ color }}>{formatTime(s.expected)}</span>
                  </>
                ) : (
                  formatTime(s.scheduled)
                )}
              </span>
            </>
          ) : (
            <span
              className={cn(
                "block font-mono text-[11px] tabular",
                status === "passed" ? "text-volt" : "text-muted-foreground",
                "group-hover:text-foreground",
                isSel && "text-white",
              )}
            >
              {s.code}
            </span>
          )}
        </span>
      </button>
    );
  };

  return (
    <div className={cn("relative", className)}>
      {/* Horizontal strip map (tablet and up) */}
      <div className="relative hidden h-[184px] md:block" role="group" aria-label="Route map">
        {/* Leg captions */}
        <p className="absolute top-0 truncate text-xs text-muted-foreground" style={{ left: pct(0), width: `${route.transferAt * 94 - 2}%` }}>
          <span className="font-mono tabular text-foreground">{j.firstTrain.number}</span> {j.firstTrain.name}
        </p>
        <p className="absolute top-0 truncate pl-3 text-xs text-muted-foreground" style={{ left: pct(route.transferAt), width: `${(1 - route.transferAt) * 94}%` }}>
          <span className="font-mono tabular text-foreground">{j.secondTrain.number}</span> {j.secondTrain.name}
          <span className="ml-1.5">leaves {formatTime(j.secondTrain.scheduledDeparture)}</span>
        </p>

        {/* Track: leg 1 remaining, leg 2, completed overlay */}
        <div className="absolute top-[94px] h-[3px] -translate-y-1/2 rounded-full bg-[#d8d3c8]" style={{ left: pct(0), width: `${route.transferAt * 94}%` }} />
        <div
          className="absolute top-[94px] h-0 -translate-y-1/2 border-t-[3px] border-dashed border-[#cfc9bd]"
          style={{ left: pct(route.transferAt), width: `${(1 - route.transferAt) * 94}%` }}
        />
        <motion.div
          className="absolute top-[94px] h-[3px] -translate-y-1/2 rounded-full bg-volt shadow-[0_0_8px_rgb(211_38_30/0.35)]"
          style={{ left: pct(0) }}
          initial={{ width: "0%" }}
          animate={{ width: `${progress * 94}%` }}
          transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 60, damping: 20 }}
        />

        {route.stops.map(stopButton)}

        {/* Train marker */}
        {active && !arrived ? (
          <motion.div
            className="pointer-events-none absolute top-[40px] z-20 -translate-x-1/2"
            initial={{ left: pct(0) }}
            animate={{ left: pct(progress) }}
            transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 60, damping: 20 }}
          >
            <div className="flex flex-col items-center">
              <span className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-volt/50 bg-navy-800 py-1 pl-1.5 pr-2.5 text-xs shadow-float">
                <span className="grid size-5 place-items-center rounded-full bg-volt text-white">
                  <TrainFront className="size-3" />
                </span>
                <span className="font-mono tabular">{j.firstTrain.number}</span>
                <span className={cn(delay > 0 ? "text-risk" : "text-clear")}>{delayText}</span>
              </span>
              <span className="h-[30px] w-px bg-gradient-to-b from-volt to-transparent" />
              <span className="relative -mt-[3px] grid size-3 place-items-center">
                <span className="live-ping absolute inset-0 rounded-full bg-volt" />
                <span className="relative size-3 rounded-full border-2 border-white bg-volt" />
              </span>
            </div>
          </motion.div>
        ) : null}
        {active && arrived ? (
          <div className="pointer-events-none absolute top-[44px] z-20 -translate-x-1/2" style={{ left: pct(route.transferAt) }}>
            <span className="whitespace-nowrap rounded-full border border-border-strong bg-navy-800 px-2.5 py-1 text-xs shadow-float">
              Train {j.firstTrain.number} should be at {j.transferStation.name}
            </span>
          </div>
        ) : null}
      </div>

      {/* Vertical line map (phones) */}
      <ol className="relative md:hidden" aria-label="Route map">
        <span aria-hidden className="absolute bottom-4 left-[11px] top-4 w-[3px] rounded-full bg-[#d8d3c8]" />
        <motion.span
          aria-hidden
          className="absolute left-[11px] top-4 w-[3px] rounded-full bg-volt"
          initial={{ height: 0 }}
          animate={{ height: `calc(${(verticalShare(route.stops, progress) * 100).toFixed(2)}% - 2rem)` }}
          transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 60, damping: 20 }}
        />
        {route.stops.map((s, i) => {
          const key = `${s.leg}-${s.code}`;
          const status = statusOf(s, progress, arrived);
          const main = s.role !== "intermediate";
          const showTrainAfter = active && !arrived && nextStop && route.stops[i + 1] === nextStop;
          return (
            <li key={key}>
              <button
                type="button"
                onClick={() => setSelected(selected === key ? null : key)}
                aria-pressed={selected === key}
                className={cn("relative flex w-full cursor-pointer items-center gap-3 rounded-lg py-1.5 pl-0 pr-2 text-left transition-colors hover:bg-surface-hover", selected === key && "bg-surface-hover")}
              >
                <span className="grid w-[25px] shrink-0 place-items-center">
                  <span
                    className={cn(
                      "block rounded-full border-2",
                      main ? "size-4" : "size-2.5",
                      s.role === "transfer" ? "border-charcoal-900 bg-white" : status === "passed" ? "border-volt bg-volt" : "border-[#a8a295] bg-navy-900",
                    )}
                    style={s.role === "transfer" ? { boxShadow: `0 0 0 3px ${color}` } : undefined}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate", main ? "text-sm font-semibold" : "text-xs text-muted-foreground")}>{s.name}</span>
                  {s.role === "transfer" ? (
                    <span className="block text-xs text-muted-foreground">Change to {j.secondTrain.number}, leaves {formatTime(j.secondTrain.scheduledDeparture)}</span>
                  ) : null}
                </span>
                <span className={cn("font-mono text-xs tabular", main ? "text-foreground" : "text-muted-foreground")}>
                  {formatTime(s.expected ?? s.scheduled)}
                </span>
              </button>
              {showTrainAfter ? (
                <motion.div
                  layout
                  className="my-1 ml-[3px] flex items-center gap-2 text-xs"
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                >
                  <span className="grid size-5 place-items-center rounded-full bg-volt text-white shadow-[0_0_8px_rgb(211_38_30/0.45)]">
                    <TrainFront className="size-3" />
                  </span>
                  <span className="font-mono tabular">{j.firstTrain.number}</span>
                  <span className={delay > 0 ? "text-risk" : "text-clear"}>{delayText}</span>
                  <span className="text-muted-foreground">heading to {nextStop.name}</span>
                </motion.div>
              ) : null}
            </li>
          );
        })}
      </ol>

      {/* Station details */}
      <AnimatePresence initial={false}>
        {selectedStop ? (
          <motion.div
            key={selected}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <StationDetails
              stop={selectedStop}
              status={statusOf(selectedStop, progress, arrived)}
              journey={j}
              assessment={a}
              now={now}
              onClose={() => setSelected(null)}
            />
          </motion.div>
        ) : null}
      </AnimatePresence>

      <p className="mt-2 text-[11px] text-subtle-foreground">
        Demo route: stations are real places, but stop order, stop times and the train position are illustrative, not live tracking.
      </p>
    </div>
  );
}

/** Share of the vertical list the completed line should fill. */
function verticalShare(stops: RouteStop[], progress: number): number {
  const leg1 = stops.filter((s) => s.leg === 1);
  let idx = 0;
  for (let i = 0; i < leg1.length - 1; i++) {
    const a = leg1[i]!;
    const b = leg1[i + 1]!;
    if (progress >= b.position) idx = i + 1;
    else if (progress > a.position) {
      idx = i + (progress - a.position) / (b.position - a.position);
      break;
    }
  }
  return Math.min(1, (idx + 0.5) / stops.length);
}

function StationDetails({
  stop,
  status,
  journey: j,
  assessment: a,
  now,
  onClose,
}: {
  stop: RouteStop;
  status: StopStatus;
  journey: Journey;
  assessment: RiskAssessment;
  now: number;
  onClose: () => void;
}) {
  const statusText = {
    passed: "Train 1 has passed",
    next: "Next stop",
    upcoming: stop.leg === 2 ? `Served by ${j.secondTrain.number}` : "Train 1 still to arrive",
    here: "Train 1 due here now",
  }[status];
  return (
    <div className="mt-3 rounded-xl border border-border-strong bg-navy-800/70 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{ROLE_LABEL[stop.role]}</p>
          <p className="mt-0.5 flex items-center gap-2 text-base font-bold">
            <MapPin className="size-4 text-volt" />
            {stop.name}
            <span className="font-mono text-xs font-normal text-muted-foreground">{stop.code}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close station details"
          className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95"
        >
          <X className="size-4" />
        </button>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">Timetable</dt>
          <dd className="font-mono tabular">{formatTime(stop.scheduled)}</dd>
        </div>
        {stop.expected ? (
          <div>
            <dt className="text-xs text-muted-foreground">Expected</dt>
            <dd className="font-mono tabular">
              {formatTime(stop.expected)} <span className="text-xs text-muted-foreground">({formatRelative(stop.expected, now)})</span>
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="text-xs text-muted-foreground">Status</dt>
          <dd className="flex items-center gap-1.5">
            <Clock4 className="size-3.5 text-muted-foreground" />
            {statusText}
          </dd>
        </div>
        {stop.role === "transfer" ? (
          <>
            <div>
              <dt className="text-xs text-muted-foreground">Platforms</dt>
              <dd className="flex items-center gap-1.5 font-mono tabular">
                {a.currentArrivalPlatform ?? "?"} <ArrowLeftRight className="size-3.5 text-muted-foreground" /> {a.currentDeparturePlatform ?? "?"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Platform change</dt>
              <dd className="font-mono tabular">{a.transfer.minutes} min</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Connection</dt>
              <dd className={RISK_META[a.state].text}>{RISK_META[a.state].label}</dd>
            </div>
          </>
        ) : null}
      </dl>
      {stop.role === "intermediate" ? (
        <p className="mt-3 text-xs text-subtle-foreground">Stop time is illustrative demo data, worked out from the run time. It is not a timetable.</p>
      ) : null}
    </div>
  );
}
