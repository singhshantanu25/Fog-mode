"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { AlertTriangle, ArrowLeftRight, ArrowRight, CalendarDays, Loader2, MapPin, TrainFront, X } from "lucide-react";
import {
  DEFAULT_ENGINE_CONFIG,
  boardingStops,
  classifyRisk,
  estimateTransfer,
  findInterchanges,
  MAX_CONNECTION_GAP_MINUTES,
  planConnection,
  type TrainSchedule,
} from "@fog-mode/shared";
import { stationLabel } from "@/components/journey/train-picker";
import { RISK_META } from "@/components/signal/signal";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { useTrainLookup } from "@/hooks/use-fog-mode";
import { formatCalendarDate, formatDuration, formatTime } from "@/lib/format";
import { EASE_OUT } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { clockDuration } from "@/lib/home-status";

function todayIst(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

const STEPS = ["Trains", "Details", "Confirm"];

/**
 * Step 1 of planning, as on the reference: both trains side by side, where
 * you board and where you change, and the date. Trains are identified from
 * RailRadar's timetable through the backend; stations come only from those
 * timetables. "Check Connection" carries the choices into the full form for
 * the details (destination, platforms, alerts) and the confirmation.
 */
export function PlannerCard({ className }: { className?: string }) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const [firstNo, setFirstNo] = useState("");
  const [secondNo, setSecondNo] = useState("");
  const [boardCode, setBoardCode] = useState("");
  const [boardText, setBoardText] = useState("");
  const [viaCode, setViaCode] = useState("");
  const [viaText, setViaText] = useState("");
  const [date, setDate] = useState(todayIst());

  const firstLookup = useTrainLookup(firstNo);
  const secondLookup = useTrainLookup(secondNo);
  const first: TrainSchedule | undefined = firstLookup.data?.schedule.number === firstNo ? firstLookup.data.schedule : undefined;
  const second: TrainSchedule | undefined = secondLookup.data?.schedule.number === secondNo ? secondLookup.data.schedule : undefined;

  const boardingOptions: ComboOption[] = useMemo(
    () => (first ? boardingStops(first).map((s) => ({ value: s.code, label: stationLabel(s), sub: s.departure ? `Leaves ${s.departure}` : undefined })) : []),
    [first],
  );
  const interchanges = useMemo(
    () => (first && second && boardCode ? findInterchanges(first, second, boardCode).filter((o) => o.clockGapMinutes <= MAX_CONNECTION_GAP_MINUTES) : []),
    [first, second, boardCode],
  );
  const viaOptions: ComboOption[] = interchanges.map((o) => ({
    value: o.code,
    label: stationLabel(o),
    sub: `Arrive ${o.firstArrival}, leave ${o.secondDeparture} (${formatDuration(o.clockGapMinutes)} between)`,
  }));

  const plan = useMemo(() => {
    if (!first || !second || !boardCode || !viaCode || !date) return undefined;
    return planConnection({ first, second, boardingCode: boardCode, transferCode: viaCode, journeyDate: date });
  }, [first, second, boardCode, viaCode, date]);
  const preview = useMemo(() => {
    const p = plan?.plan;
    if (!p) return null;
    // The same cautious default as the live engine: no platforms known yet.
    const transfer = estimateTransfer({ layout: undefined, stepFree: false, walkingPace: "normal" });
    const buffer = p.gapMinutes - transfer.minutes - 5;
    return { p, transfer, buffer, state: classifyRisk(buffer, null, DEFAULT_ENGINE_CONFIG) };
  }, [plan]);
  const issue = plan?.issues[0];
  const ready = Boolean(preview && !issue);

  const swap = () => {
    setFirstNo(secondNo);
    setSecondNo(firstNo);
    setBoardCode("");
    setBoardText("");
    setViaCode("");
    setViaText("");
  };
  const go = () => {
    if (!ready) return;
    const q = new URLSearchParams({ first: firstNo, second: secondNo, board: boardCode, via: viaCode, date });
    router.push(`/journeys/new/?${q.toString()}`);
  };

  const step = ready ? 1 : 0;
  return (
    <motion.section
      aria-labelledby="planner-title"
      initial={reduce ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: EASE_OUT }}
      className={cn("stage min-w-0 p-5 sm:p-6", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="planner-title" className="flex items-center gap-3 text-[1.3rem] font-bold tracking-[-0.01em]">
          <TrainFront className="size-6 text-signal" strokeWidth={2} /> Plan a Journey
        </h2>
        <ol className="flex items-center gap-4 text-sm" aria-label="Planning steps">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-2" aria-current={i === step ? "step" : undefined}>
              <span
                className={cn(
                  "grid size-6 place-items-center rounded-full font-mono text-xs font-semibold transition-colors duration-300",
                  i <= step ? "bg-signal text-white" : "bg-paper-200 text-muted-foreground",
                )}
              >
                {i + 1}
              </span>
              <span className={cn(i <= step ? "text-foreground" : "text-muted-foreground")}>{s}</span>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-x-3 gap-y-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <TrainField id="plan-first" label="First Train" value={firstNo} onChange={(v) => { setFirstNo(v); setBoardCode(""); setBoardText(""); setViaCode(""); setViaText(""); }} schedule={first} lookup={firstLookup} />
          <div>
            <label htmlFor="plan-board" className="text-sm font-medium">
              Boarding Station
            </label>
            <div className="mt-1.5">
              <Combobox
                id="plan-board"
                icon={<MapPin />}
                value={boardText}
                onChange={(t) => {
                  setBoardText(t);
                  setBoardCode("");
                  setViaCode("");
                  setViaText("");
                }}
                onPick={(o) => {
                  setBoardCode(o.value);
                  setBoardText(o.label);
                  setViaCode("");
                  setViaText("");
                }}
                options={boardingOptions}
                placeholder={first ? "Where you board" : "Enter the first train first"}
                className="bg-white"
              />
            </div>
          </div>
          <div>
            <label htmlFor="plan-date" className="text-sm font-medium">
              Date of Journey
            </label>
            <div className="relative mt-1.5">
              <CalendarDays className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                id="plan-date"
                type="date"
                lang="en-IN"
                min={todayIst()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="block h-11 w-full rounded-lg border border-input bg-white pl-9 pr-3 font-mono text-[0.95rem] tabular transition focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/20 [&::-webkit-calendar-picker-indicator]:ml-auto"
              />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{formatCalendarDate(date) ?? "Pick the date you board"}, in India time</p>
          </div>
        </div>

        <div className="flex items-center justify-center md:pt-7 md:items-start">
          <button
            type="button"
            onClick={swap}
            disabled={!firstNo && !secondNo}
            aria-label="Swap the two trains"
            className="grid size-10 cursor-pointer place-items-center rounded-full text-charcoal-700 transition hover:bg-surface-hover active:scale-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ArrowLeftRight className="size-5" />
          </button>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <TrainField id="plan-second" label="Connecting Train" value={secondNo} onChange={(v) => { setSecondNo(v); setViaCode(""); setViaText(""); }} schedule={second} lookup={secondLookup} />
          <div>
            <label htmlFor="plan-via" className="text-sm font-medium">
              Boarding at (Interchange)
            </label>
            <div className="mt-1.5">
              <Combobox
                id="plan-via"
                icon={<MapPin />}
                value={viaText}
                onChange={(t) => {
                  setViaText(t);
                  setViaCode("");
                }}
                onPick={(o) => {
                  setViaCode(o.value);
                  setViaText(o.label);
                }}
                options={viaOptions}
                placeholder={
                  !first || !second ? "Enter both trains first" : !boardCode ? "Pick where you board first" : viaOptions.length ? "Where you change trains" : "No shared station within 12 hours"
                }
                className="bg-white"
              />
            </div>
          </div>
          <div className="flex min-h-[4.25rem] flex-col justify-end gap-2">
            <button
              type="button"
              onClick={go}
              disabled={!ready}
              className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-5 text-[0.98rem] font-semibold text-white shadow-[0_1px_2px_rgb(28_29_31/0.2),0_8px_18px_-10px_rgb(28_29_31/0.6)] transition hover:bg-primary-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Check Connection <ArrowRight className="size-5" />
            </button>
          </div>
        </div>
      </div>

      <div aria-live="polite" className="mt-4 min-h-6 text-sm">
        {issue ? (
          <p className="flex items-start gap-2 text-critical">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {issue.message}
          </p>
        ) : preview ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
            <span className={cn("inline-flex h-6 items-center rounded-md px-2 text-xs font-semibold", RISK_META[preview.state].tint, RISK_META[preview.state].text)}>
              Timetable check: {RISK_META[preview.state].label}
            </span>
            <span>
              Arrive <span className="font-mono tabular text-foreground">{formatTime(preview.p.firstArrival)}</span>, leave{" "}
              <span className="font-mono tabular text-foreground">{formatTime(preview.p.secondDeparture)}</span>, about{" "}
              <span className="font-mono tabular text-foreground">{clockDuration(preview.buffer)} h</span> spare after a {preview.transfer.minutes} min change and 5 min margin.
            </span>
          </p>
        ) : (
          <p className="text-muted-foreground">Trains are looked up on RailRadar. Live checks start 4 hours before your connecting train leaves.</p>
        )}
      </div>
    </motion.section>
  );
}

function TrainField({
  id,
  label,
  value,
  onChange,
  schedule,
  lookup,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  schedule?: TrainSchedule;
  lookup: ReturnType<typeof useTrainLookup>;
}) {
  const complete = /^\d{5}$/.test(value);
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="relative mt-1.5 flex h-11 items-center rounded-lg border border-input bg-white transition focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20">
        <TrainFront className="ml-3 size-4 shrink-0 text-muted-foreground" />
        <input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 5))}
          inputMode="numeric"
          autoComplete="off"
          placeholder="Train no."
          aria-describedby={`${id}-status`}
          className={cn("h-full min-w-0 bg-transparent pl-2.5 font-mono text-[0.98rem] font-semibold tabular outline-none placeholder:font-sans placeholder:font-normal placeholder:text-muted-foreground", schedule ? "w-[4.6rem] shrink-0" : "flex-1")}
        />
        {schedule ? <span className="min-w-0 flex-1 truncate pr-2 text-[0.95rem] text-foreground">– {schedule.name}</span> : null}
        {complete && lookup.isFetching && !schedule ? <Loader2 className="mr-2 size-4 shrink-0 animate-spin text-muted-foreground" /> : null}
        {value ? (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label={`Clear ${label.toLowerCase()}`}
            className="mr-1.5 grid size-8 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground transition hover:bg-surface-hover hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        ) : null}
      </div>
      <p id={`${id}-status`} aria-live="polite" className="mt-1 min-h-4 truncate text-xs text-muted-foreground">
        {!complete
          ? "5-digit number from your ticket"
          : lookup.isError
            ? <span className="text-critical">{lookup.error.message}</span>
            : schedule
              ? `${stationLabel(schedule.source ?? schedule.stops[0]!)} to ${stationLabel(schedule.destination ?? schedule.stops[schedule.stops.length - 1]!)}, from RailRadar's timetable`
              : "Looking up on RailRadar…"}
      </p>
    </div>
  );
}
