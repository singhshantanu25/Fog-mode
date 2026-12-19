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
/** Three lamps, as on the reference: safe, watch, at risk (at risk and critical share the red lamp). */
const LAMPS: Array<{ states: RiskState[]; color: string }> = [
  { states: ["CLEAR"], color: "#35c27a" },
  { states: ["WATCH"], color: "#f0b400" },
  { states: ["AT_RISK", "CRITICAL"], color: "#ff4a3d" },
];

/** A faint station roof (trusses and glazing) behind the status panel. */
function StationRoof() {
  return (
    <svg aria-hidden viewBox="0 0 400 220" preserveAspectRatio="xMaxYMin slice" className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.13]">
      <g stroke="#e8f1ea" fill="none" strokeWidth="1.2">
        {Array.from({ length: 9 }, (_, i) => {
          const x = 120 + i * 40;
          return <path key={i} d={`M${x} 220 L${x + 60} -10`} />;
        })}
        <path d="M60 120 Q250 -20 430 40" strokeWidth="2" />
        <path d="M60 150 Q250 10 430 70" />
        {Array.from({ length: 14 }, (_, i) => (
          <path key={`g${i}`} d={`M${100 + i * 24} ${118 - i * 7} L${130 + i * 24} ${150 - i * 7}`} />
        ))}
      </g>
    </svg>
  );
}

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
      <StationRoof />
      <div className="relative px-6 pb-5 pt-5 sm:px-7">
        <RailwayClock className="absolute right-4 top-3 size-[96px] drop-shadow-[0_6px_10px_rgb(0_0_0/0.35)] sm:right-5 sm:size-[112px]" />
        <span
          className={cn(
            "inline-flex h-[22px] items-center gap-1.5 rounded-md px-2 text-[10.5px] font-bold tracking-[0.08em]",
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
        <h2 id="status-title" className="mt-2.5 text-[1.28rem] font-semibold tracking-[-0.005em] text-white">
          Connection Status
        </h2>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={ended ? "ended" : a.state}
            initial={reduce ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: -8 }}
            transition={{ duration: 0.35, ease: EASE_OUT }}
            className="mt-2.5 flex items-center gap-3 pr-[100px] sm:pr-[124px]"
          >
            <span className={cn("grid size-[46px] shrink-0 place-items-center rounded-lg shadow-[0_6px_16px_-8px_rgb(0_0_0/0.6)]", ended ? "bg-white/15 text-white" : BADGE[a.state])}>
              <Icon className="size-7" strokeWidth={3} />
            </span>
            <span className={cn("font-bold leading-none tracking-[0.005em] text-white", word.length > 8 ? "text-[1.9rem] sm:text-[2.1rem]" : "text-[2.5rem] sm:text-[2.85rem]")}>{word}</span>
          </motion.div>
        </AnimatePresence>
        <p className="mt-2 max-w-[22rem] pl-[58px] text-[0.95rem] leading-snug text-white/85">{message}</p>
        <p className="sr-only">
          {journey.firstTrain.number} to {journey.secondTrain.number} at {journey.transferStation.name}
        </p>

        <dl className="mt-6 grid grid-cols-3 border-t border-white/20 pt-4">
          <div className="pr-3">
            <dt className="text-[0.85rem] text-white/80">Connection Buffer</dt>
            <dd className="mt-2.5 font-mono text-[1.55rem] font-medium leading-none tabular text-white sm:text-[1.75rem]">
              {clockDuration(a.bufferMinutes)}
              <span className="ml-1 text-base text-white/70">h</span>
            </dd>
          </div>
          <div className="border-l border-white/20 px-4 sm:px-6">
            <dt className="text-[0.85rem] text-white/80">Transfer Time</dt>
            <dd className="mt-2.5 font-mono text-[1.55rem] font-medium leading-none tabular text-white sm:text-[1.75rem]">
              {clockDuration(transferMinutes)}
              <span className="ml-1 text-base text-white/70">h</span>
            </dd>
          </div>
          <div className="border-l border-white/20 pl-4 sm:pl-6">
            <dt className="text-[0.85rem] text-white/80">Risk Level</dt>
            <dd className="mt-3.5 flex items-center gap-3" aria-label={`Risk level: ${RISK_META[a.state].label}`}>
              {LAMPS.map((l) => (
                <span
                  key={l.color}
                  className="size-3 rounded-full transition-[background-color,box-shadow] duration-500"
                  style={
                    l.states.includes(a.state) && !ended
                      ? { background: l.color, boxShadow: `0 0 0 3px color-mix(in oklab, ${l.color} 30%, transparent)` }
                      : { background: "rgb(255 255 255 / 0.25)" }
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
