"use client";

import { motion, useReducedMotion } from "motion/react";
import { EASE_OUT } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * The editorial hero: a serif headline on the left and an original railway
 * landscape on the right (mountains, mist, pines and a stone viaduct with a
 * red train crossing). The train here is decoration, never a train position,
 * so it is hidden from assistive technology and stops for reduced motion.
 */
export function Hero({ className, children }: { className?: string; children?: React.ReactNode }) {
  const reduce = useReducedMotion();
  const enter = (delay: number) =>
    reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, delay, ease: EASE_OUT } };
  return (
    <section aria-labelledby="hero-title" className={cn("relative isolate overflow-hidden rounded-[14px]", className)}>
      <div className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-full opacity-45 md:w-[68%] md:opacity-100">
        <RailwayLandscape />
      </div>
      <div className="flex min-h-[176px] flex-col justify-center gap-3 py-5 pr-4 sm:min-h-[196px] md:max-w-[54%] md:py-6">
        <motion.h1
          id="hero-title"
          {...enter(0)}
          className="font-display text-[2.15rem] font-bold leading-[1.02] tracking-[-0.015em] text-foreground sm:text-[2.6rem] xl:text-[2.9rem]"
        >
          Never Miss
          <br />
          Your Next Train<span className="text-signal">.</span>
        </motion.h1>
        <motion.p {...enter(0.08)} className="max-w-[30rem] text-[0.98rem] leading-relaxed text-muted-foreground">
          Real-time tracking, smart risk analysis, and timely alerts for your train connections.
        </motion.p>
        {children ? <motion.div {...enter(0.16)}>{children}</motion.div> : null}
      </div>
    </section>
  );
}

/** Original SVG scene. Colours come from the warm palette; no raster art. */
export function RailwayLandscape({ className }: { className?: string }) {
  const reduce = useReducedMotion();
  // Viaduct deck line the train runs along (y = 128 in the 640x260 scene).
  const arches = Array.from({ length: 9 }, (_, i) => 150 + i * 56);
  return (
    <svg
      viewBox="0 0 640 260"
      preserveAspectRatio="xMidYMid slice"
      className={cn("h-full w-full [mask-image:linear-gradient(90deg,transparent_0%,#000_26%,#000_100%)]", className)}
      aria-hidden
    >
      <defs>
        <linearGradient id="hx-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#eef0ec" />
          <stop offset="1" stopColor="#f5f3ee" />
        </linearGradient>
        <linearGradient id="hx-far" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#b9bcbd" />
          <stop offset="1" stopColor="#d9d8d2" />
        </linearGradient>
        <linearGradient id="hx-near" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8f9291" />
          <stop offset="1" stopColor="#c9c6bd" />
        </linearGradient>
        <linearGradient id="hx-stone" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#a39c90" />
          <stop offset="1" stopColor="#7f786c" />
        </linearGradient>
        <linearGradient id="hx-mist" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f5f3ee" stopOpacity="0" />
          <stop offset="0.55" stopColor="#f5f3ee" stopOpacity="0.92" />
          <stop offset="1" stopColor="#f5f3ee" />
        </linearGradient>
        <clipPath id="hx-deck">
          <rect x="0" y="96" width="640" height="34" />
        </clipPath>
      </defs>

      <rect width="640" height="260" fill="url(#hx-sky)" />

      {/* Far range with snow caps */}
      <path d="M120 150 L205 70 L238 96 L292 34 L338 82 L372 60 L430 112 L470 84 L540 140 L640 98 L640 170 L120 170 Z" fill="url(#hx-far)" />
      <path d="M292 34 L276 52 L286 50 L294 58 L302 49 L312 56 Z M205 70 L194 81 L203 79 L210 86 L216 79 Z M372 60 L362 71 L371 69 L378 75 L384 70 Z" fill="#fbfbf8" />

      {/* Drifting mist over the valley */}
      <g className={reduce ? undefined : "fog-drift"} opacity="0.85">
        <ellipse cx="300" cy="128" rx="230" ry="20" fill="#f5f3ee" />
        <ellipse cx="520" cy="118" rx="160" ry="14" fill="#f5f3ee" />
      </g>

      {/* Near slopes */}
      <path d="M100 190 L210 120 L300 158 L380 118 L470 150 L560 104 L640 132 L640 260 L100 260 Z" fill="url(#hx-near)" opacity="0.55" />

      {/* Pine forest on the right bank, warm autumn tones */}
      <g>
        {Array.from({ length: 16 }, (_, i) => {
          const x = 470 + i * 11 + (i % 3) * 3;
          const h = 26 + ((i * 7) % 14);
          const base = 150 + ((i * 5) % 12);
          const fill = ["#5a5a3e", "#7a5a32", "#4e5a44", "#8a6a3a"][i % 4];
          return <path key={i} d={`M${x} ${base - h} L${x - 7} ${base} L${x + 7} ${base} Z`} fill={fill} opacity="0.9" />;
        })}
        {Array.from({ length: 9 }, (_, i) => {
          const x = 132 + i * 12 + (i % 2) * 4;
          const h = 20 + ((i * 5) % 10);
          const base = 172 + ((i * 3) % 8);
          return <path key={`l${i}`} d={`M${x} ${base - h} L${x - 6} ${base} L${x + 6} ${base} Z`} fill={i % 2 ? "#6a6a55" : "#80694a"} opacity="0.75" />;
        })}
      </g>

      {/* Stone viaduct */}
      <rect x="120" y="128" width="520" height="7" fill="#8d8679" />
      <rect x="120" y="126" width="520" height="2" fill="#5e584f" />
      <g fill="url(#hx-stone)">
        {arches.map((x) => (
          <path key={x} d={`M${x} 135 h56 v95 h-9 v-52 a19 19 0 0 0 -38 0 v52 h-9 Z`} />
        ))}
      </g>
      <g stroke="#6f685d" strokeWidth="0.6" opacity="0.45">
        {arches.map((x) => (
          <line key={x} x1={x} y1="135" x2={x} y2="230" />
        ))}
      </g>

      {/* The red train crossing the viaduct (illustration, loops slowly) */}
      <g clipPath="url(#hx-deck)">
        <motion.g
          initial={false}
          animate={reduce ? { x: 260 } : { x: [-240, 660] }}
          transition={reduce ? { duration: 0 } : { duration: 26, ease: "linear", repeat: Infinity, repeatDelay: 2 }}
        >
          <SceneTrain />
        </motion.g>
      </g>

      {/* Ground mist so the bridge sits in the scene */}
      <rect x="0" y="196" width="640" height="64" fill="url(#hx-mist)" />
    </svg>
  );
}

function SceneTrain() {
  const cars = 5;
  const w = 38;
  const gap = 2;
  return (
    <g transform="translate(0 106)">
      {Array.from({ length: cars }, (_, i) => {
        const x = i * (w + gap);
        const lead = i === cars - 1;
        return (
          <g key={i} transform={`translate(${x} 0)`}>
            {lead ? (
              <path d={`M0 2 Q0 0 2 0 H${w - 10} Q${w - 1} 1 ${w + 4} 14 Q${w + 4} 18 ${w - 2} 19 H2 Q0 19 0 17 Z`} fill="#d3261e" />
            ) : (
              <rect width={w} height={19} rx={2.5} fill="#d3261e" />
            )}
            <rect x={3} y={4} width={lead ? w - 14 : w - 6} height={5} rx={1.2} fill="#1c1d1f" opacity="0.85" />
            {lead ? <path d={`M${w - 9} 3 H${w - 5} Q${w} 5 ${w + 2} 10 H${w - 9} Z`} fill="#1c1d1f" /> : null}
            <rect y={13} width={lead ? w + 1 : w} height={1.6} fill="#f5f3ee" opacity="0.9" />
            <rect y={17} width={lead ? w + 2 : w} height={2} fill="#8f1a14" />
          </g>
        );
      })}
    </g>
  );
}
