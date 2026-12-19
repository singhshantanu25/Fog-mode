"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { AlertTriangle, ArrowLeftRight, ArrowRight, CalendarDays, ChevronDown, Loader2, MapPin, TrainFront, X } from "lucide-react";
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
      className={cn("stage min-w-0 px-5 pb-5 pt-4 sm:px-7 sm:pb-6 sm:pt-5 xl:pb-5 xl:pt-4", className)}
    >
      <PlannerHeader step={step} />

      <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:gap-y-3.5 xl:mt-5 xl:gap-y-[7px]">
        <TrainField id="plan-first" label="First Train" value={firstNo} onChange={(v) => { setFirstNo(v); setBoardCode(""); setBoardText(""); setViaCode(""); setViaText(""); }} schedule={first} lookup={firstLookup} />
        <div className="flex items-center justify-center md:items-end md:pb-0.5">
          <button
            type="button"
            onClick={swap}
            disabled={!firstNo && !secondNo}
            aria-label="Swap the two trains"
            className="grid size-9 cursor-pointer place-items-center rounded-full text-charcoal-800 transition hover:bg-surface-hover active:scale-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ArrowLeftRight className="size-5" strokeWidth={1.8} />
          </button>
        </div>
        <TrainField id="plan-second" label="Connecting Train" value={secondNo} onChange={(v) => { setSecondNo(v); setViaCode(""); setViaText(""); }} schedule={second} lookup={secondLookup} />

        <StationPicker
          id="plan-board"
          label="Boarding Station"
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
        />
        <span aria-hidden className="hidden md:block" />
        <StationPicker
          id="plan-via"
          label="Boarding at (Interchange)"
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
        />

        <div>
          <label htmlFor="plan-date" className="text-[0.95rem] font-medium text-charcoal-800">
            Date of Journey
          </label>
          <div className="relative mt-1.5">
            <CalendarDays className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-charcoal-600" strokeWidth={1.7} />
            <input
              id="plan-date"
              type="date"
              lang="en-IN"
              min={todayIst()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              aria-describedby="plan-date-hint"
              className="block h-10 w-full rounded-lg border border-input bg-white pl-11 xl:h-9 pr-3 font-mono text-[0.98rem] tabular transition focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/20 [&::-webkit-calendar-picker-indicator]:ml-auto"
            />
          </div>
          <p id="plan-date-hint" className="sr-only">{formatCalendarDate(date) ?? "Pick the date you board"}, in India time</p>
        </div>
        <span aria-hidden className="hidden md:block" />
        <div className="flex items-end justify-end">
          <button
            type="button"
            onClick={go}
            disabled={!ready}
            className="inline-flex h-[42px] w-full cursor-pointer items-center justify-center gap-2.5 whitespace-nowrap rounded-lg bg-primary px-5 text-[1.02rem] font-semibold text-white shadow-[0_1px_2px_rgb(28_29_31/0.2),0_8px_18px_-10px_rgb(28_29_31/0.6)] transition hover:bg-primary-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-[#e8e4dc] disabled:text-[#7d8086] disabled:shadow-none md:w-full"
          >
            Check Connection <ArrowRight className="size-5" />
          </button>
        </div>
      </div>

      <div aria-live="polite" className="text-sm">
        {issue ? (
          <p className="mt-3.5 flex items-start gap-2 text-critical">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {issue.message}
          </p>
        ) : preview ? (
          <p className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
            <span className={cn("inline-flex h-6 items-center rounded-md px-2 text-xs font-semibold", RISK_META[preview.state].tint, RISK_META[preview.state].text)}>
              Timetable check: {RISK_META[preview.state].label}
            </span>
            <span>
              Arrive <span className="font-mono tabular text-foreground">{formatTime(preview.p.firstArrival)}</span>, leave{" "}
              <span className="font-mono tabular text-foreground">{formatTime(preview.p.secondDeparture)}</span>, about{" "}
              <span className="font-mono tabular text-foreground">{clockDuration(preview.buffer)} h</span> spare after a {preview.transfer.minutes} min change and 5 min margin.
            </span>
          </p>
        ) : null}
      </div>
    </motion.section>
  );
}

function PlannerHeader({ step }: { step: number }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="planner-title" className="flex items-center gap-3.5 text-[1.45rem] font-bold tracking-[-0.012em] xl:text-[1.375rem]">
        <TrainFront className="size-[26px] text-signal" strokeWidth={1.9} /> Plan a Journey
      </h2>
      <ol className="flex items-center gap-5 text-[0.9rem]" aria-label="Planning steps">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2" aria-current={i === step ? "step" : undefined}>
            <span
              className={cn(
                "grid size-6 place-items-center rounded-full text-xs font-semibold transition-colors duration-300",
                i <= step ? "bg-signal text-white" : "bg-paper-200 text-muted-foreground",
              )}
            >
              {i + 1}
            </span>
            <span className={cn(i <= step ? "text-foreground" : "text-charcoal-600")}>{s}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function StationPicker({
  id,
  label,
  value,
  onChange,
  onPick,
  options,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (t: string) => void;
  onPick: (o: ComboOption) => void;
  options: ComboOption[];
  placeholder: string;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-[0.95rem] font-medium text-charcoal-800">
        {label}
      </label>
      <div className="relative mt-1.5">
        <Combobox id={id} icon={<MapPin />} value={value} onChange={onChange} onPick={onPick} options={options} placeholder={placeholder} className="h-10 bg-white pl-10 pr-10 text-[0.98rem] xl:h-9" />
        <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 size-[18px] -translate-y-1/2 text-charcoal-700" strokeWidth={1.8} />
      </div>
    </div>
  );
}

/**
 * The same planner, filled with the invented demo journey and read-only, for
 * the public demo page. It never looks anything up; its button opens the
 * real planner.
 */
export function PlannerPreview({
  first,
  second,
  board,
  via,
  date,
  className,
}: {
  first: { number: string; name: string };
  second: { number: string; name: string };
  board: string;
  via: string;
  date: string;
  className?: string;
}) {
  const box = "flex h-10 items-center gap-3 rounded-lg border border-input bg-white px-3.5 text-[0.98rem] xl:h-9";
  const Label = ({ children }: { children: React.ReactNode }) => <p className="text-[0.95rem] font-medium text-charcoal-800">{children}</p>;
  return (
    <section aria-labelledby="planner-title" className={cn("stage min-w-0 px-5 pb-5 pt-4 sm:px-7 sm:pb-6 sm:pt-5 xl:pb-5 xl:pt-4", className)}>
      <PlannerHeader step={2} />
      <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:gap-y-3.5 xl:mt-5 xl:gap-y-[7px]">
        {[first, null, second].map((t, i) =>
          t ? (
            <div key={i} className="min-w-0">
              <Label>{i === 0 ? "First Train" : "Connecting Train"}</Label>
              <div className={cn(box, "mt-1.5")}>
                <TrainFront className="size-[18px] shrink-0 text-charcoal-600" strokeWidth={1.7} />
                <span className="min-w-0 truncate">
                  <span className="font-semibold tabular">{t.number}</span> – {t.name}
                </span>
              </div>
            </div>
          ) : (
            <div key={i} className="flex items-center justify-center md:items-end md:pb-2.5">
              <ArrowLeftRight aria-hidden className="size-5 text-charcoal-800" strokeWidth={1.8} />
            </div>
          ),
        )}
        {[board, null, via].map((v, i) =>
          v === null ? (
            <span key={i} aria-hidden className="hidden md:block" />
          ) : (
            <div key={i} className="min-w-0">
              <Label>{i === 0 ? "Boarding Station" : "Boarding at (Interchange)"}</Label>
              <div className={cn(box, "mt-1.5")}>
                <MapPin className="size-[18px] shrink-0 text-charcoal-600" strokeWidth={1.7} />
                <span className="min-w-0 flex-1 truncate">{v}</span>
                <ChevronDown aria-hidden className="size-[18px] shrink-0 text-charcoal-700" strokeWidth={1.8} />
              </div>
            </div>
          ),
        )}
        <div>
          <Label>Date of Journey</Label>
          <div className={cn(box, "mt-1.5 font-mono tabular")}>
            <CalendarDays className="size-[18px] shrink-0 text-charcoal-600" strokeWidth={1.7} />
            {formatCalendarDate(date) ?? date}
          </div>
        </div>
        <span aria-hidden className="hidden md:block" />
        <div className="flex items-end justify-end">
          <a
            href="/dashboard/"
            className="inline-flex h-[42px] w-full items-center justify-center gap-2.5 whitespace-nowrap rounded-lg bg-primary px-5 text-[1.02rem] font-semibold text-white shadow-[0_1px_2px_rgb(28_29_31/0.2),0_8px_18px_-10px_rgb(28_29_31/0.6)] transition hover:bg-primary-hover active:scale-[0.98] md:w-full"
          >
            Plan a real journey <ArrowRight className="size-5" />
          </a>
        </div>
      </div>
    </section>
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
      <label htmlFor={id} className="text-[0.95rem] font-medium text-charcoal-800">
        {label}
      </label>
      <div className="relative mt-1.5 flex h-10 items-center rounded-lg xl:h-9 border border-input bg-white transition focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20">
        <TrainFront className="ml-3.5 size-[18px] shrink-0 text-charcoal-600" strokeWidth={1.7} />
        <input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 5))}
          inputMode="numeric"
          autoComplete="off"
          placeholder="5-digit train number"
          aria-describedby={`${id}-status`}
          className={cn("h-full min-w-0 bg-transparent pl-3 text-[0.98rem] font-semibold tabular outline-none placeholder:font-sans placeholder:font-normal placeholder:text-muted-foreground", schedule ? "w-[3.9rem] shrink-0" : "flex-1")}
        />
        {schedule ? <span className="min-w-0 flex-1 truncate pr-2 text-[0.98rem] text-foreground">– {schedule.name}</span> : null}
        {complete && lookup.isFetching && !schedule ? <Loader2 className="mr-2 size-4 shrink-0 animate-spin text-muted-foreground" /> : null}
        {value ? (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label={`Clear ${label.toLowerCase()}`}
            className="mr-1.5 grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground transition hover:bg-surface-hover hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        ) : null}
      </div>
      <p id={`${id}-status`} aria-live="polite" className={cn("truncate text-xs text-muted-foreground", complete ? "mt-1" : "sr-only")}>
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
