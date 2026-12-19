"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertOctagon, AlertTriangle, Check, Eye, Flag, Plus } from "lucide-react";
import type { Journey, RiskAssessment, RiskState, TrainDataStatus } from "@fog-mode/shared";
import { RISK_META } from "@/components/signal/signal";
import { PASSENGER_STATUS } from "@/lib/passenger";
import { EASE_OUT } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { clockDuration, feedLabel } from "@/lib/home-status";

export { clockDuration } from "@/lib/home-status";

const ICON: Record<RiskState, typeof Check> = { CLEAR: Check, WATCH: Eye, AT_RISK: AlertTriangle, CRITICAL: AlertOctagon };
const BADGE: Record<RiskState, string> = {
  CLEAR: "bg-[#2fb36b] text-white",
  WATCH: "bg-[#e2a400] text-[#1c1d1f]",
  AT_RISK: "bg-[#e0601b] text-white",
  CRITICAL: "bg-[#d3261e] text-white",
};
const LEVELS: RiskState[] = ["CLEAR", "WATCH", "AT_RISK", "CRITICAL"];
const LEVEL_DOT: Record<RiskState, string> = { CLEAR: "#35c27a", WATCH: "#f0b400", AT_RISK: "#f07a2c", CRITICAL: "#ff4a3d" };

/**
 * The focal panel: the connection state from the deterministic risk engine
 * for one journey, on deep forest green with a railway clock.
 */
export function StatusPanel({
  journey,
  assessment,
  dataStatus,
  className,
}: {
  journey?: Journey;
  assessment?: RiskAssessment;
  dataStatus?: TrainDataStatus[];
  className?: string;
}) {
  const reduce = useReducedMotion();
  if (!journey || !assessment) {
    return (
      <section aria-labelledby="status-title" className={cn("forest-panel relative overflow-hidden p-5 sm:p-6", className)}>
        <RailwayClock className="absolute right-4 top-4 size-[92px] opacity-90 sm:size-[104px]" />
        <p className="text-[0.95rem] font-semibold text-white/90" id="status-title">
          Connection Status
        </p>
        <p className="mt-3 max-w-[15rem] font-display text-2xl font-bold leading-tight text-white">No connection watched yet</p>
        <p className="mt-2 max-w-[17rem] text-sm text-white/70">Plan a journey and the risk engine shows here whether you&apos;ll make the change.</p>
        <Link
          href="/journeys/new/"
          className="mt-5 inline-flex h-9 items-center gap-2 rounded-lg bg-white/10 px-3 text-sm font-semibold text-white ring-1 ring-white/20 transition hover:bg-white/15"
        >
          <Plus className="size-4" /> Plan a journey
        </Link>
      </section>
    );
  }
  const a = assessment;
  const feed = feedLabel(journey, a, dataStatus);
  const ended = journey.status !== "MONITORING";
  // Never CLEAR just because recent information is missing: the timetable says
  // there's time, but nothing has confirmed it.
  const unconfirmed = !ended && a.uncertain && a.state === "CLEAR";
  const Icon = ended ? Flag : ICON[a.state];
  const word = ended ? (journey.status === "COMPLETED" ? "ENDED" : "STOPPED") : unconfirmed ? "UNCONFIRMED" : RISK_META[a.state].label.toUpperCase();
  const message = ended
    ? journey.status === "COMPLETED"
      ? "Monitoring has finished for this journey. The figures below are its last estimate."
      : "This journey isn't being monitored. The figures below are its last estimate."
    : unconfirmed
      ? `${a.headline}.`
      : PASSENGER_STATUS[a.state].message;
  const transferMinutes = a.transfer.minutes;

  return (
    <section aria-labelledby="status-title" aria-live="polite" className={cn("forest-panel relative overflow-hidden", className)}>
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:22px_22px]" />
      <div className="relative p-5 sm:p-6">
        <RailwayClock className="absolute right-4 top-4 size-[92px] sm:right-5 sm:top-5 sm:size-[108px]" />
        <span
          className={cn(
            "inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-[11px] font-bold tracking-[0.08em]",
            feed.live ? "bg-[#2fb36b] text-white" : "bg-white/12 text-white/85 ring-1 ring-white/20",
          )}
        >
          {feed.live ? (
            <span className="relative grid size-2 place-items-center">
              <span className="live-ping absolute inset-0 rounded-full bg-white" />
              <span className="relative size-1.5 rounded-full bg-white" />
            </span>
          ) : null}
          {feed.text}
        </span>
        <h2 id="status-title" className="mt-3 text-[1.05rem] font-semibold text-white/95">
          Connection Status
        </h2>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={ended ? "ended" : a.state}
            initial={reduce ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: -8 }}
            transition={{ duration: 0.35, ease: EASE_OUT }}
            className="mt-2 flex items-center gap-3 pr-[100px] sm:pr-[120px]"
          >
            <span className={cn("grid size-11 shrink-0 place-items-center rounded-lg shadow-[0_6px_16px_-8px_rgb(0_0_0/0.6)]", ended ? "bg-white/15 text-white" : BADGE[a.state])}>
              <Icon className="size-6" strokeWidth={3} />
            </span>
            <span className="font-display text-[2.35rem] font-bold leading-none tracking-[0.01em] text-white sm:text-[2.7rem]">{word}</span>
          </motion.div>
        </AnimatePresence>
        <p className="mt-2.5 max-w-[22rem] text-sm leading-snug text-white/80">{message}</p>
        <p className="mt-1 truncate text-xs text-white/55">
          {journey.firstTrain.number} to {journey.secondTrain.number} at {journey.transferStation.name}
        </p>

        <dl className="mt-5 grid grid-cols-3 border-t border-white/15 pt-4">
          <div className="pr-3">
            <dt className="text-xs text-white/65">Connection Buffer</dt>
            <dd className="mt-1.5 font-mono text-[1.45rem] font-medium leading-none tabular text-white sm:text-[1.65rem]">
              {clockDuration(a.bufferMinutes)}
              <span className="ml-1 text-base text-white/70">h</span>
            </dd>
          </div>
          <div className="border-l border-white/15 px-3">
            <dt className="text-xs text-white/65">Transfer Time</dt>
            <dd className="mt-1.5 font-mono text-[1.45rem] font-medium leading-none tabular text-white sm:text-[1.65rem]">
              {clockDuration(transferMinutes)}
              <span className="ml-1 text-base text-white/70">h</span>
            </dd>
          </div>
          <div className="border-l border-white/15 pl-3">
            <dt className="text-xs text-white/65">Risk Level</dt>
            <dd className="mt-2.5 flex items-center gap-2" aria-label={`Risk level: ${RISK_META[a.state].label}`}>
              {LEVELS.map((l) => (
                <span
                  key={l}
                  className="size-3 rounded-full transition-[background-color,box-shadow] duration-500"
                  style={
                    l === a.state && !ended
                      ? { background: LEVEL_DOT[l], boxShadow: `0 0 0 3px color-mix(in oklab, ${LEVEL_DOT[l]} 30%, transparent)` }
                      : { background: "rgb(255 255 255 / 0.22)" }
                  }
                />
              ))}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

/** A station clock showing the time in India, with the red second hand. */
export function RailwayClock({ className }: { className?: string }) {
  const now = useIstClock();
  const reduce = useReducedMotion();
  const h = now ? now.h % 12 : 0;
  const m = now ? now.m : 0;
  const s = now ? now.s : 0;
  const hourDeg = h * 30 + m * 0.5;
  const minDeg = m * 6 + s * 0.1;
  // Seconds since midnight keep the hand turning forwards at the top of the minute.
  const secDeg = now ? (now.h * 3600 + m * 60 + s) * 6 : 0;
  return (
    <svg viewBox="0 0 100 100" className={className} role="img" aria-label={now ? `Time in India ${String(now.h).padStart(2, "0")}:${String(m).padStart(2, "0")}` : "Clock"}>
      <circle cx="50" cy="50" r="48" fill="#2b2f33" />
      <circle cx="50" cy="50" r="44.5" fill="#f8f7f3" />
      {Array.from({ length: 60 }, (_, i) => {
        const major = i % 5 === 0;
        const a = (i * 6 * Math.PI) / 180;
        const r1 = major ? 34 : 38.5;
        return (
          <line
            key={i}
            x1={50 + Math.sin(a) * r1}
            y1={50 - Math.cos(a) * r1}
            x2={50 + Math.sin(a) * 41.5}
            y2={50 - Math.cos(a) * 41.5}
            stroke="#1c1d1f"
            strokeWidth={major ? 3 : 1}
          />
        );
      })}
      <line x1="50" y1="58" x2="50" y2="25" stroke="#1c1d1f" strokeWidth="5" strokeLinecap="square" transform={`rotate(${hourDeg} 50 50)`} />
      <line x1="50" y1="60" x2="50" y2="13" stroke="#1c1d1f" strokeWidth="3.6" strokeLinecap="square" transform={`rotate(${minDeg} 50 50)`} />
      <g transform={`rotate(${secDeg} 50 50)`} style={reduce ? undefined : { transition: "transform 200ms cubic-bezier(0.4, 2.2, 0.6, 1)" }}>
        <line x1="50" y1="64" x2="50" y2="20" stroke="#d3261e" strokeWidth="1.4" />
        <circle cx="50" cy="20" r="4.2" fill="#d3261e" />
      </g>
      <circle cx="50" cy="50" r="1.6" fill="#d3261e" />
    </svg>
  );
}


function useIstClock(): { h: number; m: number; s: number } | null {
  const [t, setT] = useState<{ h: number; m: number; s: number } | null>(null);
  useEffect(() => {
    const tick = () => {
      const d = new Date(Date.now() + 330 * 60_000);
      setT({ h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds() });
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);
  return t;
}
