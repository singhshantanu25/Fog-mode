"use client";

import type { CSSProperties } from "react";
import type { Journey, RiskAssessment } from "@fog-mode/shared";
import { Footprints } from "lucide-react";
import { formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * The connection timeline: train 1's arrival is drawn as a fog band (the
 * range it could plausibly arrive in), followed by the platform change and
 * safety margin, against train 2's hard departure line. As data ages the
 * band widens on the late side, which is the product's core idea made visible.
 */

interface Props {
  journey: Journey;
  assessment: RiskAssessment;
  now: number;
  variant?: "light" | "board";
  compact?: boolean;
  className?: string;
}

const ms = (iso: string) => new Date(iso).getTime();

function anchor(pct: number): string {
  if (pct < 18) return "translate-x-0";
  if (pct > 82) return "-translate-x-full";
  return "-translate-x-1/2";
}

export function ConnectionTimeline({ journey, assessment: a, now, variant = "light", compact, className }: Props) {
  const board = variant === "board";
  const departure = ms(journey.secondTrain.scheduledDeparture);
  const earliest = ms(a.arrival.earliest);
  const latest = ms(a.arrival.latest);
  const scheduled = ms(a.arrival.scheduled);
  const expected = ms(a.arrival.expected);
  const planning = a.planningArrival === "expected" ? expected : latest;
  const transferEnd = planning + a.transfer.minutes * 60_000;
  const safetyEnd = transferEnd + a.safetyBufferMinutes * 60_000;

  let start = Math.min(earliest, scheduled) - 6 * 60_000;
  let end = Math.max(departure, safetyEnd) + 6 * 60_000;
  const nowVisible = now >= start - 25 * 60_000 && now <= end;
  if (nowVisible) start = Math.min(start, now - 3 * 60_000);
  if (now > end - 2 * 60_000 && now <= end + 20 * 60_000) end = now + 3 * 60_000;
  const span = end - start;
  const pct = (t: number) => Math.max(0, Math.min(100, ((t - start) / span) * 100));

  const spanMin = span / 60_000;
  const step = spanMin > 240 ? 60 : spanMin > 150 ? 30 : spanMin > 70 ? 15 : 10;
  const ticks: number[] = [];
  const firstTick = Math.ceil(start / (step * 60_000)) * step * 60_000;
  for (let t = firstTick; t <= end; t += step * 60_000) {
    const p = ((t - start) / span) * 100;
    if (p > 3 && p < 97) ticks.push(t);
  }

  const spare = a.bufferMinutes;
  const shortfall = spare < 0;
  const labelsMerge = Math.abs(pct(expected) - pct(scheduled)) < 14;
  const stale = a.freshness === "STALE";

  // One dark treatment; `board` only tightens the muted text tone.
  const tone = {
    text: "text-foreground",
    muted: board ? "text-rail-muted" : "text-muted-foreground",
    track: "bg-paper-300",
    axis: "border-border",
    depLine: "bg-foreground",
    walk: "bg-charcoal-700 text-white",
    fog: stale ? "#b4b0a7" : "#8d939b",
  };

  const summary = `Train ${journey.firstTrain.number} likely arrives between ${formatTime(a.arrival.earliest)} and ${formatTime(
    a.arrival.latest,
  )}, expected ${formatTime(a.arrival.expected)}. The change takes about ${a.transfer.minutes} minutes plus a ${
    a.safetyBufferMinutes
  } minute margin. Train ${journey.secondTrain.number} leaves at ${formatTime(journey.secondTrain.scheduledDeparture)}. ${
    shortfall ? `${Math.abs(spare)} minutes short.` : `${spare} minutes spare.`
  }`;

  const rowGap = compact ? "gap-1.5" : "gap-2";

  return (
    <figure className={cn("relative w-full select-none", tone.text, className)}>
      <figcaption className="sr-only">{summary}</figcaption>
      <div aria-hidden className={cn("relative flex flex-col", rowGap)}>
        {/* Top labels: departure and now */}
        <div className="relative h-5 text-xs">
          <span
            className={cn("absolute top-0 whitespace-nowrap font-semibold", anchor(pct(departure)))}
            style={{ left: `${pct(departure)}%` }}
          >
            <span className="font-mono tabular">{formatTime(journey.secondTrain.scheduledDeparture)}</span>{" "}
            {journey.secondTrain.number} leaves
            {a.currentDeparturePlatform ? `, PF ${a.currentDeparturePlatform}` : ""}
          </span>
          {nowVisible && Math.abs(pct(now) - pct(departure)) > 28 ? (
            <span
              className={cn(
                "absolute top-0 whitespace-nowrap rounded px-1 font-semibold",
                anchor(pct(now)),
                "bg-navy-700 text-foreground",
              )}
              style={{ left: `${pct(now)}%` }}
            >
              Now <span className="font-mono tabular font-normal">{formatTime(new Date(now).toISOString())}</span>
            </span>
          ) : null}
        </div>

        {/* Arrival row with fog band */}
        <div className={cn("relative", compact ? "h-7" : "h-10")}>
          <div className={cn("absolute inset-x-0 top-1/2 h-px -translate-y-1/2", tone.track)} />
          <div
            className="fog-band absolute inset-y-0 rounded-full transition-[left,width] duration-500 ease-[var(--ease-out-expo)]"
            style={
              {
                left: `${pct(earliest)}%`,
                width: `${Math.max(1.5, pct(latest) - pct(earliest))}%`,
                "--fog-color": tone.fog,
              } as CSSProperties
            }
          />
          {/* timetable arrival */}
          <span
            className={cn(
              "absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2",
              "border-[#93a6be] bg-navy-900 transition-[left] duration-500",
            )}
            style={{ left: `${pct(scheduled)}%` }}
          />
          {/* expected arrival */}
          <span
            className={cn(
              "absolute inset-y-1 w-[3px] -translate-x-1/2 rounded-full transition-[left] duration-500 ease-[var(--ease-out-expo)]",
              "bg-foreground shadow-[0_0_10px_rgb(238_243_250/0.5)]",
            )}
            style={{ left: `${pct(expected)}%` }}
          />
        </div>

        {/* Arrival labels */}
        {compact ? null : (
          <div className={cn("relative h-4 text-xs", tone.muted)}>
            {labelsMerge ? (
              <span
                className={cn("absolute whitespace-nowrap", anchor(pct(expected)))}
                style={{ left: `${pct(expected)}%` }}
              >
                Expected <span className={cn("font-mono tabular font-semibold", tone.text)}>{formatTime(a.arrival.expected)}</span>
                {a.arrival.delayMinutes !== 0 ? ` (timetable ${formatTime(a.arrival.scheduled)})` : " (on time)"}
              </span>
            ) : (
              <>
                <span
                  className={cn("absolute hidden whitespace-nowrap sm:inline", anchor(pct(scheduled)))}
                  style={{ left: `${pct(scheduled)}%` }}
                >
                  Timetable <span className="font-mono tabular">{formatTime(a.arrival.scheduled)}</span>
                </span>
                <span
                  className={cn("absolute whitespace-nowrap", anchor(pct(expected)))}
                  style={{ left: `${pct(expected)}%` }}
                >
                  Expected <span className={cn("font-mono tabular font-semibold", tone.text)}>{formatTime(a.arrival.expected)}</span>
                </span>
              </>
            )}
          </div>
        )}

        {/* Transfer row */}
        <div className={cn("relative", compact ? "h-5" : "h-7")}>
          <div className={cn("absolute inset-x-0 top-1/2 h-px -translate-y-1/2", tone.track)} />
          <div
            className={cn(
              "absolute inset-y-0 flex items-center justify-center overflow-hidden rounded-l-md transition-[left,width] duration-500 ease-[var(--ease-out-expo)]",
              tone.walk,
            )}
            style={{ left: `${pct(planning)}%`, width: `${pct(transferEnd) - pct(planning)}%` }}
          >
            {compact ? null : <Footprints className="size-3.5 shrink-0" />}
          </div>
          <div
            className={cn(
              "hatch absolute inset-y-0 rounded-r-md transition-[left,width] duration-500 ease-[var(--ease-out-expo)]",
              "text-volt",
            )}
            style={{ left: `${pct(transferEnd)}%`, width: `${pct(safetyEnd) - pct(transferEnd)}%` }}
          />
          {shortfall ? (
            <div
              className="absolute inset-y-[-3px] rounded-sm border-2 border-lamp-red/80 bg-lamp-red/15 transition-[left,width] duration-500"
              style={{ left: `${pct(departure)}%`, width: `${pct(safetyEnd) - pct(departure)}%` }}
            />
          ) : (
            <div
              className="absolute inset-y-1 rounded-sm bg-lamp-green/20 transition-[left,width] duration-500"
              style={{ left: `${pct(safetyEnd)}%`, width: `${pct(departure) - pct(safetyEnd)}%` }}
            />
          )}
        </div>

        {/* Transfer label: one combined line so nothing collides */}
        {compact ? null : (
          <div className={cn("relative h-4 text-xs", tone.muted)}>
            <span
              className="absolute whitespace-nowrap"
              style={
                pct(planning) > 45
                  ? { right: `${100 - Math.min(100, pct(Math.max(safetyEnd, departure)))}%` }
                  : { left: `${pct(planning)}%` }
              }
            >
              Change {a.transfer.minutes} min{a.transfer.uncertain ? "*" : ""} + margin {a.safetyBufferMinutes}:{" "}
              <span className={cn("font-semibold", shortfall ? "text-critical" : "text-clear")}>
                {shortfall ? `${Math.abs(spare)} min short` : `${spare} min spare`}
              </span>
            </span>
          </div>
        )}

        {/* Axis */}
        <div className={cn("relative h-5 border-t text-[11px]", tone.axis, tone.muted)}>
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute top-1 -translate-x-1/2 font-mono tabular"
              style={{ left: `${pct(t)}%` }}
            >
              {formatTime(new Date(t).toISOString())}
            </span>
          ))}
        </div>

        {/* Departure line spans every row */}
        <div
          className={cn("pointer-events-none absolute bottom-5 top-5 w-[2px] -translate-x-1/2 transition-[left] duration-500", tone.depLine)}
          style={{ left: `${pct(departure)}%` }}
        />
        {nowVisible ? (
          <div
            className="pointer-events-none absolute bottom-5 top-0 -translate-x-1/2"
            style={{ left: `${pct(now)}%` }}
          >
            <div className={cn("mx-auto h-full w-0 border-l border-dashed", "border-[#7489a4]")} />
          </div>
        ) : null}
      </div>
    </figure>
  );
}

export function TimelineLegend({ board, uncertain }: { board?: boolean; uncertain?: boolean }) {
  const muted = board ? "text-rail-muted" : "text-muted-foreground";
  return (
    <ul className={cn("flex flex-wrap gap-x-5 gap-y-1.5 text-xs", muted)}>
      <li className="flex items-center gap-1.5">
        <span className="fog-band inline-block h-2.5 w-7 rounded-full" style={{ filter: "none" }} />
        Likely arrival window
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn("inline-block size-2 rotate-45 border-2", "border-[#93a6be]")} />
        Timetable
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn("inline-block h-2.5 w-3 rounded-sm", "bg-charcoal-700")} />
        Platform change
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn("hatch inline-block h-2.5 w-3 rounded-sm", "text-volt")} />
        Your safety margin
      </li>
      {uncertain ? <li>* platforms not confirmed, longest change assumed</li> : null}
    </ul>
  );
}
