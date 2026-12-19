"use client";

import { motion, useReducedMotion } from "motion/react";
import { Footprints, ShieldCheck, Timer } from "lucide-react";
import type { RiskAssessment } from "@fog-mode/shared";
import { AnimatedNumber } from "@/components/motion/animated-number";
import { formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * The connection buffer as one equation you can see: the time between the
 * planning arrival and the departure, split into the platform change, your
 * safety margin and what is left. Segments resize with a spring whenever a
 * delay, platform or crowding update changes any term.
 */
export function BufferBar({ assessment: a, departure, className }: { assessment: RiskAssessment; departure: string; className?: string }) {
  const reduce = useReducedMotion();
  const planning = a.planningArrival === "expected" ? a.arrival.expected : a.arrival.latest;
  const gap = Math.floor((Date.parse(departure) - Date.parse(planning)) / 60_000);
  const walk = a.transfer.minutes;
  const margin = a.safetyBufferMinutes;
  const spare = a.bufferMinutes;
  // Scale: whichever is larger, the window or what the change needs.
  const total = Math.max(gap, walk + margin, 1);
  const w = (m: number) => `${(Math.max(0, m) / total) * 100}%`;
  const spring = reduce ? { duration: 0 } : { type: "spring" as const, stiffness: 140, damping: 22 };
  const short = spare < 0;

  return (
    <div className={className}>
      <div className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
        <span>
          {a.planningArrival === "expected" ? "Expected arrival" : "Latest likely arrival"}{" "}
          <span className="font-mono tabular text-foreground">{formatTime(planning)}</span>
        </span>
        <span>
          Departs <span className="font-mono tabular text-foreground">{formatTime(departure)}</span>
        </span>
      </div>
      <div className="relative mt-2 h-9 overflow-hidden rounded-lg bg-navy-950/70 ring-1 ring-border">
        <div className="absolute inset-0 flex">
          <motion.div
            className="flex h-full items-center justify-center gap-1 overflow-hidden bg-charcoal-700 text-xs font-semibold text-white"
            animate={{ width: w(walk) }}
            initial={false}
            transition={spring}
          >
            <Footprints className="size-3.5 shrink-0" />
            <span className="font-mono tabular">
              <AnimatedNumber value={walk} />
            </span>
          </motion.div>
          <motion.div
            className="hatch flex h-full items-center justify-center overflow-hidden text-xs font-semibold text-volt"
            animate={{ width: w(margin) }}
            initial={false}
            transition={spring}
          >
            <span className="rounded bg-navy-900/80 px-1 font-mono tabular text-foreground">{margin}</span>
          </motion.div>
          {!short ? (
            <motion.div
              className="flex h-full items-center justify-center overflow-hidden bg-lamp-green/25 text-xs font-semibold text-clear"
              animate={{ width: w(spare) }}
              initial={false}
              transition={spring}
            >
              <span className="font-mono tabular">
                <AnimatedNumber value={spare} />
              </span>
            </motion.div>
          ) : null}
        </div>
        {/* Departure line: where the window ends */}
        <motion.div
          className={cn("absolute inset-y-0 w-[2px]", short ? "bg-lamp-red shadow-[0_0_10px_var(--lamp-red)]" : "bg-foreground")}
          animate={{ left: `calc(${(Math.max(0, gap) / total) * 100}% - 1px)` }}
          initial={false}
          transition={spring}
        />
        {short ? (
          <motion.div
            className="absolute inset-y-0 right-0 border-l border-lamp-red/60 bg-lamp-red/15"
            animate={{ width: w(-spare) }}
            initial={false}
            transition={spring}
          />
        ) : null}
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs [&_dd]:whitespace-nowrap">
        <div className="flex items-center gap-1.5">
          <Footprints className="size-3.5 text-volt" />
          <dt className="text-muted-foreground">Change</dt>
          <dd className="ml-1 font-mono tabular">{walk} min</dd>
        </div>
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5 text-volt" />
          <dt className="text-muted-foreground">Margin</dt>
          <dd className="ml-1 font-mono tabular">{margin} min</dd>
        </div>
        <div className="flex items-center gap-1.5">
          <Timer className={cn("size-3.5", short ? "text-critical" : "text-clear")} />
          <dt className="text-muted-foreground">{short ? "Short" : "Spare"}</dt>
          <dd className={cn("ml-1 font-mono font-bold tabular", short ? "text-critical" : "text-clear")}>
            <AnimatedNumber value={Math.abs(spare)} /> min
          </dd>
        </div>
      </dl>
    </div>
  );
}
