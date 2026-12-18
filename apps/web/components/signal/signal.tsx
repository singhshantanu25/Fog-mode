import type { Confidence, FreshnessState, RiskState } from "@fog-mode/shared";
import { cn } from "@/lib/utils";

/**
 * Risk is shown as an Indian Railways colour-light signal: green (clear),
 * double yellow (watch), single yellow (at risk), red (critical). The lamp
 * count and position carry the state as well as colour, so it reads without
 * colour vision, and the text label is always present beside it.
 */

type Lamp = "y1" | "g" | "y2" | "r";
const LIT: Record<RiskState, Lamp[]> = {
  CLEAR: ["g"],
  WATCH: ["y1", "y2"],
  AT_RISK: ["y2"],
  CRITICAL: ["r"],
};
const LAMP_COLOR: Record<Lamp, string> = {
  y1: "var(--lamp-yellow)",
  g: "var(--lamp-green)",
  y2: "var(--lamp-amber)",
  r: "var(--lamp-red)",
};
const ORDER: Lamp[] = ["y1", "g", "y2", "r"];

/** The lamp colour that stands for each state, for charts and accents. */
export const RISK_COLOR: Record<RiskState, string> = {
  CLEAR: "var(--status-clear)",
  WATCH: "var(--status-watch)",
  AT_RISK: "var(--status-risk)",
  CRITICAL: "var(--status-critical)",
};

export const RISK_META: Record<
  RiskState,
  { label: string; aspect: string; meaning: string; text: string; tint: string; border: string }
> = {
  CLEAR: {
    label: "Clear",
    aspect: "Green",
    meaning: "You have enough time to catch your connecting train.",
    text: "text-clear",
    tint: "bg-clear-tint",
    border: "border-clear/30",
  },
  WATCH: {
    label: "Watch",
    aspect: "Double yellow",
    meaning: "Your connection time is getting shorter. We keep watching.",
    text: "text-watch",
    tint: "bg-watch-tint",
    border: "border-watch/30",
  },
  AT_RISK: {
    label: "At risk",
    aspect: "Single yellow",
    meaning: "You may miss your connecting train. Consider an alternative.",
    text: "text-risk",
    tint: "bg-risk-tint",
    border: "border-risk/30",
  },
  CRITICAL: {
    label: "Critical",
    aspect: "Red",
    meaning: "Your connection is unlikely to be possible. Check another train.",
    text: "text-critical",
    tint: "bg-critical-tint",
    border: "border-critical/30",
  },
};

export function SignalHead({
  state,
  size = "md",
  className,
  dimmed = false,
}: {
  state: RiskState;
  size?: "sm" | "md" | "lg";
  className?: string;
  /** Dim the lit lamp when the reading is uncertain (stale data). */
  dimmed?: boolean;
}) {
  const lit = LIT[state];
  const dims = { sm: { w: 14, h: 44 }, md: { w: 28, h: 84 }, lg: { w: 48, h: 144 } }[size];
  const pad = size === "sm" ? 2.5 : dims.w * 0.16;
  const gap = (dims.h - pad * 2) / 4;
  const lampR = size === "sm" ? dims.w / 2 - 2.5 : Math.min(dims.w / 2 - pad, gap / 2) * 0.86;
  // Double yellow shows two yellow lamps; a single yellow uses the lower lamp.
  const colorFor = (lamp: Lamp) => (state === "WATCH" && lamp === "y2" ? "var(--lamp-yellow)" : LAMP_COLOR[lamp]);
  return (
    <svg
      width={dims.w}
      height={dims.h}
      viewBox={`0 0 ${dims.w} ${dims.h}`}
      role="img"
      aria-label={`Signal showing ${RISK_META[state].aspect.toLowerCase()}: ${RISK_META[state].label}`}
      className={cn("shrink-0", className)}
    >
      <rect x="0.5" y="0.5" width={dims.w - 1} height={dims.h - 1} rx={size === "sm" ? 5 : dims.w * 0.3} fill="var(--signal-housing)" stroke="#263142" />
      {ORDER.map((lamp, i) => {
        const cy = pad + gap * i + gap / 2;
        const on = lit.includes(lamp);
        return (
          <g key={lamp}>
            {size !== "sm" ? (
              <circle
                cx={dims.w / 2}
                cy={cy}
                r={lampR + pad * 0.7}
                fill={colorFor(lamp)}
                opacity={on ? (dimmed ? 0.1 : 0.28) : 0}
                style={{ transition: "opacity 450ms ease-out", filter: "blur(2px)" }}
              />
            ) : null}
            <circle
              cx={dims.w / 2}
              cy={cy}
              r={lampR}
              fill={on ? colorFor(lamp) : "var(--lamp-off)"}
              opacity={on && dimmed ? 0.55 : 1}
              style={{ transition: "fill 450ms ease-out, opacity 450ms ease-out" }}
            />
            {on ? (
              <circle cx={dims.w / 2 - lampR * 0.3} cy={cy - lampR * 0.3} r={lampR * 0.28} fill="white" opacity={0.35} />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/** Compact horizontal signal for rows and chips. */
export function SignalDots({ state, className }: { state: RiskState; className?: string }) {
  const lit = LIT[state];
  return (
    <span
      aria-hidden
      className={cn("inline-flex items-center gap-[3px] rounded-full bg-housing px-[5px] py-[4px]", className)}
    >
      {ORDER.map((lamp) => (
        <span
          key={lamp}
          className="block size-[7px] rounded-full transition-colors duration-500"
          style={{
            background: lit.includes(lamp)
              ? state === "WATCH" && lamp === "y2"
                ? "var(--lamp-yellow)"
                : LAMP_COLOR[lamp]
              : "var(--lamp-off)",
          }}
        />
      ))}
    </span>
  );
}

export function RiskBadge({
  state,
  uncertain,
  size = "md",
  className,
}: {
  state: RiskState;
  uncertain?: boolean;
  size?: "sm" | "md";
  className?: string;
}) {
  const meta = RISK_META[state];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 whitespace-nowrap rounded-full border font-semibold",
        meta.tint,
        meta.text,
        meta.border,
        size === "sm" ? "h-7 pl-1 pr-2.5 text-xs" : "h-8 pl-1 pr-3 text-sm",
        className,
      )}
    >
      <SignalDots state={state} />
      {meta.label}
      {uncertain ? <span className="font-normal opacity-80">(uncertain)</span> : null}
    </span>
  );
}

const FRESH_META: Record<FreshnessState, { label: string; bars: number; text: string }> = {
  FRESH: { label: "Fresh", bars: 3, text: "text-clear" },
  AGING: { label: "Ageing", bars: 2, text: "text-watch" },
  STALE: { label: "Stale", bars: 1, text: "text-critical" },
};

export function FreshnessMark({
  freshness,
  ageMinutes,
  className,
  compact,
}: {
  freshness: FreshnessState;
  ageMinutes: number | null;
  className?: string;
  compact?: boolean;
}) {
  const meta = FRESH_META[freshness];
  const age =
    ageMinutes === null ? "no update yet" : ageMinutes < 1 ? "updated just now" : `updated ${ageMinutes} min ago`;
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm", className)}>
      <span aria-hidden className={cn("inline-flex h-3.5 items-end gap-[2px]", meta.text)}>
        {[1, 2, 3].map((b) => (
          <span
            key={b}
            className={cn("w-[3px] rounded-[1px]", b <= meta.bars ? "bg-current" : "bg-mist-300")}
            style={{ height: `${b * 4 + 2}px` }}
          />
        ))}
      </span>
      <span className={cn("font-semibold", meta.text)}>{ageMinutes === null ? "No data" : meta.label}</span>
      {compact ? null : <span className="text-muted-foreground">{age}</span>}
    </span>
  );
}

export const CONFIDENCE_LABEL: Record<Confidence, string> = {
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
};
