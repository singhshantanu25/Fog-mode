"use client";

import { useEffect } from "react";
import { motion, useReducedMotion, useSpring, useTransform } from "motion/react";
import { DEFAULT_ENGINE_CONFIG, type RiskAssessment, type RiskState } from "@fog-mode/shared";
import { AnimatedNumber } from "@/components/motion/animated-number";
import { RISK_COLOR, RISK_META, SignalDots } from "@/components/signal/signal";
import { cn } from "@/lib/utils";

/**
 * Spare-time gauge. The arc runs from 20 min short to 30 min spare, split
 * at the engine's real thresholds. The needle springs to the planning
 * buffer; when data is ageing, a fogged span shows how much better things
 * would be if the train arrives as expected.
 */

const MIN = -20;
const MAX = 30;
const CX = 120;
const CY = 118;
const R = 94;

const toAngle = (v: number) => 180 - ((Math.max(MIN, Math.min(MAX, v)) - MIN) / (MAX - MIN)) * 180;
const point = (deg: number, r = R) => {
  const rad = (deg * Math.PI) / 180;
  // Rounded so server and browser render identical SVG.
  return [Math.round((CX + r * Math.cos(rad)) * 100) / 100, Math.round((CY - r * Math.sin(rad)) * 100) / 100] as const;
};
function arc(from: number, to: number, r = R) {
  const a0 = toAngle(from);
  const a1 = toAngle(to);
  const [x0, y0] = point(a0, r);
  const [x1, y1] = point(a1, r);
  const large = Math.abs(a0 - a1) > 180 ? 1 : 0;
  return `M ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1}`;
}

const t = DEFAULT_ENGINE_CONFIG.risk;
const ZONES: Array<{ from: number; to: number; state: RiskState }> = [
  { from: MIN, to: t.atRiskMinBuffer, state: "CRITICAL" },
  { from: t.atRiskMinBuffer, to: t.watchMinBuffer, state: "AT_RISK" },
  { from: t.watchMinBuffer, to: t.clearMinBuffer, state: "WATCH" },
  { from: t.clearMinBuffer, to: MAX, state: "CLEAR" },
];

export function RiskGauge({
  assessment: a,
  size = "md",
  className,
  buffer,
  state,
}: {
  assessment?: RiskAssessment;
  size?: "sm" | "md";
  className?: string;
  /** Override for previews that have no full assessment. */
  buffer?: number;
  state?: RiskState;
}) {
  const reduce = useReducedMotion();
  const value = buffer ?? a?.bufferMinutes ?? 0;
  const s = state ?? a?.state ?? "CLEAR";
  const fogTo = a && a.planningArrival === "latest" ? a.bufferAtExpectedMinutes : null;
  const color = RISK_COLOR[s];
  const short = value < 0;
  // Angle is a spring; the needle tip is computed from it, so no CSS
  // transform-origin quirks on SVG.
  const angle = useSpring(toAngle(MIN), reduce ? { stiffness: 1000, damping: 100 } : { stiffness: 90, damping: 14, mass: 0.8 });
  useEffect(() => {
    angle.set(toAngle(value));
  }, [angle, value]);
  const tipX = useTransform(angle, (d) => CX + (R - 4) * Math.cos((d * Math.PI) / 180));
  const tipY = useTransform(angle, (d) => CY - (R - 4) * Math.sin((d * Math.PI) / 180));

  return (
    <figure className={cn("relative", className)}>
      <svg viewBox="-6 -14 252 152" className={cn("w-full", size === "sm" ? "max-w-[220px]" : "max-w-[300px]", "mx-auto block overflow-visible")} aria-hidden>
        <defs>
          <filter id="gauge-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" />
          </filter>
        </defs>
        {/* Base track */}
        <path d={arc(MIN, MAX)} stroke="#ebe7df" strokeWidth={16} fill="none" strokeLinecap="round" />
        {/* Zones */}
        {ZONES.map((z) => (
          <path
            key={z.state}
            d={arc(z.from + 0.25, z.to - 0.25)}
            stroke={RISK_COLOR[z.state]}
            strokeOpacity={z.state === s ? 0.95 : 0.28}
            strokeWidth={z.state === s ? 12 : 8}
            fill="none"
            style={{ transition: "stroke-opacity 500ms, stroke-width 500ms" }}
          />
        ))}
        {/* Fogged span: expected vs latest-likely arrival */}
        {fogTo !== null && fogTo !== value ? (
          <motion.path
            d={arc(Math.min(value, fogTo), Math.max(value, fogTo), R - 16)}
            stroke="#a8a295"
            strokeOpacity={0.55}
            strokeWidth={6}
            strokeDasharray="2 4"
            fill="none"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduce ? 0 : 0.8 }}
          />
        ) : null}
        {/* Threshold ticks */}
        {[t.atRiskMinBuffer, t.watchMinBuffer, t.clearMinBuffer].map((v) => {
          const [x0, y0] = point(toAngle(v), R + 10);
          const [x1, y1] = point(toAngle(v), R + 16);
          const [lx, ly] = point(toAngle(v), R + 26);
          return (
            <g key={v}>
              <line x1={x0} y1={y0} x2={x1} y2={y1} stroke="#8a8d92" strokeWidth={1.5} />
              <text x={lx} y={ly + 3} textAnchor="middle" fontSize="9" fill="#63676d" fontFamily="var(--font-mono)">
                {v}
              </text>
            </g>
          );
        })}
        {/* Needle */}
        <motion.line x1={CX} y1={CY} x2={tipX} y2={tipY} stroke={color} strokeWidth={6} strokeLinecap="round" filter="url(#gauge-glow)" opacity={0.6} />
        <motion.line x1={CX} y1={CY} x2={tipX} y2={tipY} stroke="#1c1d1f" strokeWidth={3} strokeLinecap="round" />
        <circle cx={CX} cy={CY} r={9} fill="#ffffff" stroke={color} strokeWidth={3} style={{ transition: "stroke 500ms" }} />
      </svg>
      <figcaption className={cn("-mt-1 text-center", size === "sm" && "-mt-2")}>
        <p className={cn("font-mono font-bold tabular leading-none", size === "sm" ? "text-2xl" : "text-4xl")} style={{ color }}>
          <AnimatedNumber value={Math.abs(value)} /> <span className={size === "sm" ? "text-sm" : "text-lg"}>min</span>
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{short ? "short of the connection" : "spare after change and margin"}</p>
        {size === "md" ? (
          <p className={cn("mt-2 inline-flex items-center gap-2 text-sm font-semibold", RISK_META[s].text)}>
            <SignalDots state={s} />
            {RISK_META[s].label}
            {a?.uncertain ? <span className="font-normal text-muted-foreground">(uncertain)</span> : null}
          </p>
        ) : null}
        <span className="sr-only">
          {short ? `${Math.abs(value)} minutes short` : `${value} minutes spare`}. Status {RISK_META[s].label}.
        </span>
      </figcaption>
    </figure>
  );
}
