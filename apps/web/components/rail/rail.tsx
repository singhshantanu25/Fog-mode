"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { ArrowLeftRight, Flag, LogIn, LogOut } from "lucide-react";
import type { TrainLocation } from "@fog-mode/shared";
import { springs } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { COACH_GAP, COACH_W, LOCO_W, startClearance, trainGlyphWidth, trainOffset, trainReach } from "@/lib/train-geometry";

export { trainOffset, trainReach } from "@/lib/train-geometry";

/**
 * Railway animation kit. Every moving part here is driven by data: train
 * position comes from the journey's estimated progress, station nodes light
 * as the train passes them, and arrival or departure badges appear only when
 * the train's phase actually changes.
 */

export { AnimatedNumber as AnimatedCounter } from "@/components/motion/animated-number";

/* Train ------------------------------------------------------------------ */

/** A sleek three-car train, nose to the right. Pure SVG, no raster art. */
export function TrainGlyph({ className, lit = true, cars = 3 }: { className?: string; lit?: boolean; cars?: 1 | 2 | 3 }) {
  const id = useId().replace(/:/g, "");
  const coachW = COACH_W;
  const gap = COACH_GAP;
  const locoW = LOCO_W;
  const width = trainGlyphWidth(cars);
  const lx = (cars - 1) * (coachW + gap);
  return (
    <svg viewBox={`0 0 ${width} 16`} width={width} height={16} className={cn("overflow-visible", className)} aria-hidden>
      <defs>
        <linearGradient id={`body-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f4f8ff" />
          <stop offset="1" stopColor="#b9cdea" />
        </linearGradient>
        <radialGradient id={`lamp-${id}`}>
          <stop offset="0" stopColor="#fff7d6" stopOpacity="0.95" />
          <stop offset="1" stopColor="#fff7d6" stopOpacity="0" />
        </radialGradient>
      </defs>
      {Array.from({ length: cars - 1 }, (_, i) => (
        <g key={i} transform={`translate(${i * (coachW + gap)} 2)`}>
          <rect width={coachW} height={11} rx={3} fill="#2c4f86" />
          <rect x={2.5} y={2.5} width={coachW - 5} height={2.6} rx={1.2} fill="#9cc2ff" opacity={0.85} />
          <rect y={8.6} width={coachW} height={1.2} fill="#5c9dff" opacity={0.8} />
        </g>
      ))}
      <g transform={`translate(${lx} 1)`}>
        <path d={`M0 3 Q0 1 2 1 H${locoW - 10} Q${locoW - 3} 1 ${locoW} 8 Q${locoW - 3} 13 ${locoW - 10} 13 H2 Q0 13 0 11 Z`} fill={`url(#body-${id})`} />
        <path d={`M${locoW - 12} 3.2 H${locoW - 8.5} Q${locoW - 4.5} 3.6 ${locoW - 2.6} 7 H${locoW - 12} Z`} fill="#13223a" />
        <rect x={2.5} y={3.5} width={locoW - 17} height={2.6} rx={1.2} fill="#13223a" opacity={0.85} />
        <rect y={9.6} width={locoW - 4} height={1.2} fill="#3a86ff" />
        {lit ? <circle cx={locoW + 2} cy={9} r={7} fill={`url(#lamp-${id})`} /> : null}
        <circle cx={locoW - 1.2} cy={9.2} r={1.1} fill={lit ? "#fff7d6" : "#7489a4"} />
      </g>
    </svg>
  );
}

/**
 * A train marker placed along a track by `position` (0 to 1). Movement is a
 * heavy spring with no overshoot, so position changes read as travel.
 * Hovering, focusing or selecting shows the train's number and name.
 */
export function AnimatedTrain({
  position,
  orientation = "horizontal",
  number,
  name,
  status,
  selected,
  onSelect,
  moving,
  size = "md",
  interactive = true,
  clampToTrack = true,
}: {
  position: number;
  orientation?: "horizontal" | "vertical";
  number: string;
  name: string;
  status?: string;
  selected?: boolean;
  onSelect?: () => void;
  /** Running between stations: headlight on, wheels hum. */
  moving: boolean;
  size?: "sm" | "md";
  /** False inside other controls (a card button), where it's decoration. */
  interactive?: boolean;
  /**
   * Keep the whole train between the ends of the track (default). Turn off
   * only where the line reserves room before its first station for the
   * train's length (the vertical phone line does).
   */
  clampToTrack?: boolean;
}) {
  const reduce = useReducedMotion();
  const [hover, setHover] = useState(false);
  const Tag = interactive ? "button" : "span";
  const vertical = orientation === "vertical";
  const showLabel = hover || selected;
  // Animate the position itself (0 to 1), then turn it into a clamped CSS
  // offset, so the spring moves smoothly and the train never leaves the track.
  const target = Math.max(0, Math.min(1, position));
  const progress = useMotionValue(0);
  useEffect(() => {
    const controls = animate(progress, target, reduce ? { duration: 0 } : springs.train);
    return () => controls.stop();
  }, [progress, target, reduce]);
  const reach = clampToTrack ? trainReach(orientation, size) + startClearance(size) : 0;
  const offset = useTransform(progress, (v) => trainOffset(v, reach));
  return (
    <motion.div
      className={cn("absolute z-20", vertical ? "left-1/2" : "top-1/2")}
      style={vertical ? { top: offset } : { left: offset }}
    >
      <Tag
        {...(interactive ? { type: "button" as const, onClick: onSelect, "aria-pressed": selected } : { "aria-hidden": true })}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        aria-label={interactive ? `Train ${number} ${name}${status ? `, ${status}` : ""}` : undefined}
        className={cn(
          "relative block cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring",
          // The nose sits on the train's position.
          vertical ? "-translate-x-1/2 -translate-y-[calc(100%-6px)]" : "-translate-x-[calc(100%-6px)] -translate-y-1/2" /* 6px = NOSE_INSET */,
        )}
        style={vertical ? { width: 16, height: size === "sm" ? 52 : 74 } : undefined}
      >
        {/* Glow when selected or hovered */}
        <span
          aria-hidden
          className={cn(
            "absolute -inset-2 rounded-full bg-volt/40 blur-md transition-opacity duration-300",
            selected ? "opacity-100" : hover ? "opacity-70" : "opacity-0",
          )}
        />
        <motion.span
          className={cn("block", vertical ? "absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rotate-90" : "relative")}
          animate={moving && !reduce ? { y: [0, -0.6, 0] } : { y: 0 }}
          transition={moving && !reduce ? { duration: 0.9, repeat: Infinity, ease: "easeInOut" } : { duration: 0.2 }}
        >
          <TrainGlyph lit={moving || selected} cars={size === "sm" ? 2 : 3} />
        </motion.span>
      </Tag>
      <AnimatePresence>
        {showLabel && interactive ? (
          <motion.span
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.15 }}
            role="tooltip"
            className={cn(
              "pointer-events-none absolute z-30 whitespace-nowrap rounded-lg border border-border-strong bg-navy-800 px-2.5 py-1.5 text-xs shadow-float",
              vertical ? "left-6 top-0 -translate-y-1/2" : "bottom-4 right-0 translate-x-1/3",
            )}
          >
            <span className="font-mono font-bold tabular">{number}</span> {name}
            {status ? <span className="block text-muted-foreground">{status}</span> : null}
          </motion.span>
        ) : null}
      </AnimatePresence>
    </motion.div>
  );
}

/* Track ------------------------------------------------------------------ */

/**
 * Two rails with sleepers. The travelled part fills in electric blue, and a
 * soft highlight runs along the segment the train is on now. Leg 2 (the
 * connecting train) is drawn dashed: it's planned, not yet travelled.
 */
export function RailwayTrack({
  orientation = "horizontal",
  progress,
  split,
  activeFrom,
  className,
  compact,
}: {
  orientation?: "horizontal" | "vertical";
  /** Travelled share of the whole route, 0 to 1. */
  progress: number;
  /** Where leg 1 ends (the change station), 0 to 1. */
  split: number;
  /** Start of the segment the train is on, 0 to 1. */
  activeFrom?: number;
  className?: string;
  compact?: boolean;
}) {
  const reduce = useReducedMotion();
  const vertical = orientation === "vertical";
  const size = (from: number, to: number) => `${Math.max(0, to - from) * 100}%`;
  const at = (p: number) => `${p * 100}%`;
  const thick = compact ? 5 : 8;
  const fill = (
    <motion.span
      aria-hidden
      className={cn("absolute rounded-full bg-gradient-to-r from-volt/70 to-volt shadow-[0_0_14px_rgb(92_157_255/0.55)]", vertical && "bg-gradient-to-b")}
      style={vertical ? { left: "50%", width: 3, marginLeft: -1.5, top: 0 } : { top: "50%", height: 3, marginTop: -1.5, left: 0 }}
      initial={false}
      animate={vertical ? { height: at(progress) } : { width: at(progress) }}
      transition={reduce ? { duration: 0 } : springs.train}
    />
  );
  return (
    <div className={cn("absolute", vertical ? "inset-y-0 left-1/2 -translate-x-1/2" : "inset-x-0 top-1/2 -translate-y-1/2", className)} style={vertical ? { width: thick } : { height: thick }}>
      {/* Leg 1 rails */}
      <span
        aria-hidden
        className={cn("absolute", vertical ? "rail-track-v inset-x-0" : "rail-track inset-y-0")}
        style={vertical ? { top: 0, height: size(0, split) } : { left: 0, width: size(0, split) }}
      />
      {/* Leg 2: planned, dashed */}
      <span
        aria-hidden
        className={cn("absolute", vertical ? "inset-x-[3px] border-l-2 border-dashed border-[#2b4268]" : "inset-y-[3px] border-t-2 border-dashed border-[#2b4268]")}
        style={vertical ? { top: at(split), height: size(split, 1) } : { left: at(split), width: size(split, 1) }}
      />
      {fill}
      {/* Active segment highlight */}
      {activeFrom !== undefined && progress > activeFrom && progress < split && !reduce ? (
        <span
          aria-hidden
          className="absolute overflow-hidden rounded-full"
          style={vertical ? { left: "50%", width: 3, marginLeft: -1.5, top: at(activeFrom), height: size(activeFrom, progress) } : { top: "50%", height: 3, marginTop: -1.5, left: at(activeFrom), width: size(activeFrom, progress) }}
        >
          <span
            className={cn(
              "absolute",
              vertical ? "rail-shimmer-v inset-x-0 h-1/3 bg-gradient-to-b from-transparent via-white/90 to-transparent" : "rail-shimmer inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/90 to-transparent",
            )}
          />
        </span>
      ) : null}
    </div>
  );
}

/* Stations ---------------------------------------------------------------- */

export type StationKind = "origin" | "stop" | "transfer" | "destination";

/**
 * A station on the line. It lights up once when the train passes it (a
 * single ring pulse, never a loop). The change station is an interchange
 * ring in the connection's status colour; the destination is a terminus.
 */
export function StationNode({
  kind,
  passed,
  current,
  statusColor,
  size = "md",
  label,
  onClick,
  selected,
}: {
  kind: StationKind;
  passed: boolean;
  current?: boolean;
  statusColor?: string;
  size?: "sm" | "md";
  label: string;
  onClick?: () => void;
  selected?: boolean;
}) {
  const reduce = useReducedMotion();
  const wasPassed = useRef(passed);
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    if (passed && !wasPassed.current) setPulse((p) => p + 1);
    wasPassed.current = passed;
  }, [passed]);

  const dim = kind === "stop" ? (size === "sm" ? 8 : 11) : kind === "transfer" ? (size === "sm" ? 16 : 26) : size === "sm" ? 12 : 18;
  const Tag = onClick ? "button" : "span";
  return (
    <Tag
      {...(onClick ? { type: "button" as const, onClick, "aria-pressed": selected } : {})}
      aria-label={label}
      className={cn(
        "relative grid place-items-center rounded-full outline-none transition-[background-color,border-color,box-shadow,transform] duration-500",
        onClick && "cursor-pointer hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring",
        kind === "transfer"
          ? "border-2 border-white bg-navy-900"
          : kind === "destination"
            ? "border-2 border-[#8ebdff] bg-navy-900"
            : passed
              ? "border-2 border-volt bg-volt shadow-[0_0_12px_rgb(92_157_255/0.7)]"
              : "border-2 border-[#4b6a96] bg-navy-900",
        current && "scale-125",
        selected && "ring-2 ring-white/70 ring-offset-2 ring-offset-navy-900",
      )}
      style={{
        width: dim,
        height: dim,
        ...(kind === "transfer" && statusColor
          ? { boxShadow: `0 0 0 ${size === "sm" ? 2 : 4}px ${statusColor}, 0 0 22px 2px color-mix(in oklab, ${statusColor} 45%, transparent)` }
          : {}),
      }}
    >
      {kind === "transfer" && size === "md" ? <ArrowLeftRight className="size-3 text-white" /> : null}
      {kind === "destination" && size === "md" ? <Flag className="size-2.5 text-[#8ebdff]" /> : null}
      <AnimatePresence>
        {pulse && !reduce ? (
          <motion.span
            key={pulse}
            aria-hidden
            className="absolute inset-0 rounded-full border-2 border-volt"
            initial={{ scale: 1, opacity: 0.9 }}
            animate={{ scale: 2.6, opacity: 0 }}
            transition={{ duration: 1.2, ease: "easeOut" }}
          />
        ) : null}
      </AnimatePresence>
    </Tag>
  );
}

/* Arrival and departure badges --------------------------------------------- */

export interface TrainEvent {
  id: number;
  type: "arrived" | "departed";
  station: string;
}

/**
 * Watches the train's estimated location and emits an event when it reaches
 * or leaves a station. Nothing fires on first render: only real changes.
 */
export function useTrainEvents(location: TrainLocation | null): TrainEvent | null {
  const prev = useRef<{ phase: TrainLocation["phase"]; stop?: string } | null>(null);
  const [event, setEvent] = useState<TrainEvent | null>(null);
  useEffect(() => {
    if (!location) return;
    const cur = { phase: location.phase, stop: location.lastStop?.code };
    const p = prev.current;
    prev.current = cur;
    if (!p) return;
    const stationName = location.lastStop?.name ?? "";
    if ((cur.phase === "at-station" || cur.phase === "arrived") && (p.phase !== cur.phase || p.stop !== cur.stop)) {
      setEvent({ id: Date.now(), type: "arrived", station: stationName });
    } else if (p.phase === "at-station" && (cur.phase === "running" || cur.phase === "approaching")) {
      setEvent({ id: Date.now(), type: "departed", station: location.lastStop?.name ?? "" });
    }
  }, [location]);
  useEffect(() => {
    if (!event) return;
    const t = window.setTimeout(() => setEvent(null), 5000);
    return () => window.clearTimeout(t);
  }, [event]);
  return event;
}

export function TrainArrivalIndicator({ station }: { station: string }) {
  return (
    <motion.span
      initial={{ opacity: 0, y: 6, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -4 }}
      transition={springs.snappy}
      role="status"
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-lamp-green/40 bg-clear-tint px-2.5 py-1 text-xs font-semibold text-clear"
    >
      <LogIn className="size-3.5" /> Arrived at {station}
    </motion.span>
  );
}

export function TrainDepartureIndicator({ station }: { station: string }) {
  return (
    <motion.span
      initial={{ opacity: 0, x: -8 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 8 }}
      transition={springs.snappy}
      role="status"
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-volt/40 bg-volt/10 px-2.5 py-1 text-xs font-semibold text-link"
    >
      <LogOut className="size-3.5" /> Departed {station}
    </motion.span>
  );
}

export function TrainEventBadge({ event }: { event: TrainEvent | null }) {
  return (
    <AnimatePresence mode="wait">
      {event ? (
        event.type === "arrived" ? (
          <TrainArrivalIndicator key={event.id} station={event.station} />
        ) : (
          <TrainDepartureIndicator key={event.id} station={event.station} />
        )
      ) : null}
    </AnimatePresence>
  );
}
