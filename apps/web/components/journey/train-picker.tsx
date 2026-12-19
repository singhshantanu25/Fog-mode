"use client";

import { forwardRef } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RotateCw, Search } from "lucide-react";
import type { TrainSchedule } from "@fog-mode/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatRelative } from "@/lib/format";
import type { TrainLookup } from "@/types/api";

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function runDaysLabel(s: TrainSchedule): string {
  if (!s.runDays) return "Run days not given by RailRadar";
  if (s.runDays.length === 7) return "Runs daily";
  return `Runs ${s.runDays.map((d) => DAY[d]).join(", ")}`;
}

export function stationLabel(stop: { name: string; code: string }) {
  return `${stop.name} (${stop.code})`;
}

/**
 * A train number box that identifies the train from RailRadar's timetable
 * as the passenger types. Nothing is suggested before a real answer comes
 * back: while loading it says so, and on failure it says why and offers a
 * retry, never a made-up train.
 */
export const TrainPicker = forwardRef<
  HTMLInputElement,
  {
    id: string;
    value: string;
    onChange: (v: string) => void;
    onBlur?: () => void;
    lookup: UseQueryResult<TrainLookup, Error>;
    "aria-invalid"?: boolean;
    "aria-describedby"?: string;
  }
>(function TrainPicker({ id, value, onChange, onBlur, lookup, ...aria }, ref) {
  const complete = /^\d{5}$/.test(value.trim());
  const s = lookup.data?.schedule;
  const matches = s && s.number === value.trim();
  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={ref}
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 5))}
          onBlur={onBlur}
          inputMode="numeric"
          autoComplete="off"
          placeholder="5-digit number"
          className="h-11 pl-9 font-mono tabular tracking-wider"
          {...aria}
        />
      </div>
      <div aria-live="polite" className="min-h-[3.25rem]">
        {!complete ? (
          <p className="text-sm text-muted-foreground">Type the 5-digit number from your ticket and we&apos;ll look it up on RailRadar.</p>
        ) : lookup.isFetching && !matches ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Looking up train {value} on RailRadar…
          </p>
        ) : lookup.isError ? (
          <div className="flex items-start justify-between gap-3 rounded-lg border border-lamp-red/35 bg-critical-tint px-3 py-2.5 text-sm">
            <span className="flex items-start gap-2 text-critical">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {lookup.error.message}
            </span>
            {(lookup.error as { status?: number }).status !== 404 ? (
              <Button variant="ghost" size="sm" onClick={() => void lookup.refetch()}>
                <RotateCw /> Retry
              </Button>
            ) : null}
          </div>
        ) : matches ? (
          <div className="rounded-lg border border-border bg-navy-900/60 px-3 py-2.5 text-sm">
            <p className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="size-4 text-clear" />
              <span className="font-mono tabular">{s.number}</span> {s.name}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              {s.source && s.destination ? `${stationLabel(s.source)} to ${stationLabel(s.destination)}. ` : ""}
              {s.stops.length} stops. {runDaysLabel(s)}.
            </p>
            <p className="mt-0.5 text-xs text-subtle-foreground">
              Timetable from RailRadar{lookup.data?.cached ? `, saved ${formatRelative(lookup.data.fetchedAt)}` : ""}. Not live running status.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
});
