"use client";

import { useEffect, useMemo, useState } from "react";
import { Controller, useForm, useWatch, type FieldPath } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AnimatePresence, motion } from "motion/react";
import {
  Accessibility,
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  Footprints,
  Loader2,
  MapPin,
  TrainFront,
} from "lucide-react";
import {
  DEFAULT_ENGINE_CONFIG,
  boardingStops,
  classifyRisk,
  estimateTransfer,
  findInterchanges,
  findStop,
  MAX_CONNECTION_GAP_MINUTES,
  planConnection,
  stopsAfter,
  type TrainSchedule,
} from "@fog-mode/shared";
import { RiskIndicator } from "@/components/journey/connection-summary";
import { RouteLine } from "@/components/rail/journey-route";
import { RISK_COLOR } from "@/components/signal/signal";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { Checkbox, Field, Label, Switch } from "@/components/ui/form-controls";
import { Input } from "@/components/ui/input";
import { TrainPicker, stationLabel } from "@/components/journey/train-picker";
import { useTrainLookup } from "@/hooks/use-fog-mode";
import { ApiError } from "@/services/api";
import { journeyInputSchema, type JourneyFormValues, type JourneyInput } from "@/lib/journey-schema";
import { formatCalendarDate, formatDay, formatDuration, formatTime, toLocalInputValue } from "@/lib/format";
import { cn } from "@/lib/utils";
import { apiModeFromEnv } from "@/services/api";

const STEPS: Array<{ id: string; title: string; short: string; icon: typeof TrainFront; fields: Array<FieldPath<JourneyFormValues>> }> = [
  { id: "first", title: "First train", short: "First train", icon: TrainFront, fields: ["firstTrainNumber", "boardingStationCode", "journeyDate"] },
  { id: "second", title: "Connecting train and where you change", short: "Connection", icon: MapPin, fields: ["secondTrainNumber", "transferStationCode", "destinationName", "destinationStationCode"] },
  { id: "walk", title: "How you change trains", short: "Your walk", icon: Footprints, fields: ["expectedArrivalPlatform", "expectedDeparturePlatform", "stepFree", "walkingPace", "safetyBufferMinutes"] },
  { id: "alerts", title: "Alerts", short: "Alerts", icon: Bell, fields: ["emailEnabled", "email", "smsEnabled", "phone", "smsConsent", "label"] },
];

const stopOptions = (stops: Array<{ code: string; name: string; arrival?: string; departure?: string }>, time: "arrival" | "departure"): ComboOption[] =>
  stops.map((st) => ({
    value: st.code,
    label: stationLabel(st),
    sub: st[time] ? `${time === "arrival" ? "Arrives" : "Leaves"} ${st[time]}` : undefined,
  }));

/** Today's date in India, for the date picker. */
function todayIst(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

const slide = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 40 }),
  center: { opacity: 1, x: 0 },
  exit: (dir: number) => ({ opacity: 0, x: dir * -40 }),
};

export function JourneyForm({
  defaultValues,
  submitLabel,
  pendingLabel,
  onSubmit,
  onCancel,
  initialStep = 0,
}: {
  defaultValues: JourneyFormValues;
  submitLabel: string;
  pendingLabel: string;
  onSubmit: (values: JourneyInput) => Promise<void>;
  onCancel: () => void;
  /** Step to open on, e.g. the connecting train when watching a backup. */
  initialStep?: number;
}) {
  const editing = Boolean(defaultValues.firstTrainNumber) && !initialStep;
  const form = useForm<JourneyFormValues, unknown, JourneyInput>({
    resolver: zodResolver(journeyInputSchema),
    defaultValues,
    mode: "onTouched",
  });
  const {
    register,
    control,
    handleSubmit,
    setValue,
    setError,
    trigger,
    formState: { errors, isSubmitting },
  } = form;
  const [step, setStep] = useState(initialStep);
  const [dir, setDir] = useState(1);
  const [reached, setReached] = useState(editing ? STEPS.length - 1 : initialStep);
  // The preview train advances as each step of the journey is filled in.
  const previewProgress = [0, 0.5, 0.82, 1][Math.max(step, 0)] ?? 0;
  const [boardingText, setBoardingText] = useState("");
  const [destinationText, setDestinationText] = useState(defaultValues.destinationName ?? "");

  const v = useWatch({ control });
  const firstLookup = useTrainLookup(v.firstTrainNumber);
  const secondLookup = useTrainLookup(v.secondTrainNumber);
  const first: TrainSchedule | undefined = firstLookup.data?.schedule.number === v.firstTrainNumber ? firstLookup.data?.schedule : undefined;
  const second: TrainSchedule | undefined = secondLookup.data?.schedule.number === v.secondTrainNumber ? secondLookup.data?.schedule : undefined;

  // Real suggestions only: every option below comes from a looked-up timetable.
  const boardingOptions = useMemo(() => (first ? stopOptions(boardingStops(first), "departure") : []), [first]);
  const sharedStations = useMemo(() => (first && second && v.boardingStationCode ? findInterchanges(first, second, v.boardingStationCode) : []), [first, second, v.boardingStationCode]);
  // Only stations where the connecting train leaves within 12 h of arriving are suggested.
  const interchanges = sharedStations.filter((o) => o.clockGapMinutes <= MAX_CONNECTION_GAP_MINUTES);
  const destinationOptions = useMemo(() => (second && v.transferStationCode ? stopOptions(stopsAfter(second, v.transferStationCode), "arrival") : []), [second, v.transferStationCode]);

  // Show the station name once a timetable confirms the saved code (editing).
  useEffect(() => {
    if (first && v.boardingStationCode && !boardingText) {
      const st = findStop(first, v.boardingStationCode);
      if (st) setBoardingText(stationLabel(st));
    }
  }, [first, v.boardingStationCode, boardingText]);

  const plan = useMemo(() => {
    if (!first || !second || !v.boardingStationCode || !v.transferStationCode || !v.journeyDate) return undefined;
    return planConnection({
      first,
      second,
      boardingCode: v.boardingStationCode,
      transferCode: v.transferStationCode,
      destinationCode: v.destinationStationCode || undefined,
      journeyDate: v.journeyDate,
    });
  }, [first, second, v.boardingStationCode, v.transferStationCode, v.destinationStationCode, v.journeyDate]);

  // The server works the times out again from the timetables; these fill the
  // form's own required fields with the same timetable values.
  useEffect(() => {
    if (plan?.plan) {
      setValue("firstTrainArrival", toLocalInputValue(plan.plan.firstArrival));
      setValue("secondTrainDeparture", toLocalInputValue(plan.plan.secondDeparture));
    }
    if (first) setValue("firstTrainName", first.name);
    if (second) setValue("secondTrainName", second.name);
  }, [plan, first, second, setValue]);

  const p = plan?.plan;
  const boardingName = first && v.boardingStationCode ? findStop(first, v.boardingStationCode)?.name : undefined;
  const transferName = first && v.transferStationCode ? findStop(first, v.transferStationCode)?.name : undefined;
  const destinationName = second
    ? (v.destinationStationCode ? findStop(second, v.destinationStationCode)?.name : second.stops[second.stops.length - 1]?.name)
    : undefined;
  useEffect(() => {
    if (destinationName) setValue("destinationName", destinationName);
  }, [destinationName, setValue]);

  const usualArrivalPlatform = first && v.transferStationCode ? findStop(first, v.transferStationCode)?.platform : undefined;
  const usualDeparturePlatform = second && v.transferStationCode ? findStop(second, v.transferStationCode)?.platform : undefined;

  const preview = useMemo(() => {
    // No station map is used here: the same cautious default as the live engine.
    const transfer = estimateTransfer({
      layout: undefined,
      arrivalPlatform: v.expectedArrivalPlatform || undefined,
      departurePlatform: v.expectedDeparturePlatform || undefined,
      stepFree: Boolean(v.stepFree),
      walkingPace: v.walkingPace ?? "normal",
    });
    const safety = Number(v.safetyBufferMinutes) || 0;
    const pl = plan?.plan;
    if (!pl) return { transfer, gap: null, buffer: null, safety };
    const buffer = pl.gapMinutes - transfer.minutes - safety;
    return { transfer, gap: pl.gapMinutes, buffer, safety, state: classifyRisk(buffer, null, DEFAULT_ENGINE_CONFIG) };
  }, [v, plan]);

  /** Checks the timetables before moving on, beyond what the schema can see. */
  const timetableProblem = (at: number): { field: FieldPath<JourneyFormValues>; message: string } | null => {
    if (at === 0) {
      if (!first) return { field: "firstTrainNumber", message: firstLookup.isError ? firstLookup.error.message : "Wait for the train to be identified" };
      if (v.boardingStationCode && !findStop(first, v.boardingStationCode)?.departure) return { field: "boardingStationCode", message: `Pick a station where ${first.number} stops` };
    }
    if (at === 1) {
      if (!second) return { field: "secondTrainNumber", message: secondLookup.isError ? secondLookup.error.message : "Wait for the train to be identified" };
      const issue = plan?.issues[0];
      if (issue) return { field: issue.field === "journeyDate" ? "transferStationCode" : issue.field, message: issue.message };
      if (!plan?.plan) return { field: "transferStationCode", message: "Choose where you change trains" };
    }
    return null;
  };

  const err = (name: FieldPath<JourneyFormValues>) => (errors as Record<string, { message?: string } | undefined>)[name]?.message;
  const aria = (name: FieldPath<JourneyFormValues>) => ({
    "aria-invalid": err(name) ? true : undefined,
    "aria-describedby": err(name) ? `${name}-error` : `${name}-hint`,
  });

  const go = (to: number) => {
    setDir(to > step ? 1 : -1);
    setStep(to);
    setReached((r) => Math.max(r, to));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const next = async () => {
    const ok = await trigger(STEPS[step]!.fields);
    const problem = timetableProblem(step);
    if (problem) setError(problem.field, { message: problem.message });
    if (ok && !problem) go(step + 1);
  };

  const submit = handleSubmit(
    async (values) => {
      try {
        await onSubmit(values);
      } catch (e) {
        if (e instanceof ApiError && e.fieldErrors) {
          for (const [k, message] of Object.entries(e.fieldErrors)) setError(k as FieldPath<JourneyFormValues>, { message });
        } else {
          setError("root", { message: e instanceof Error ? e.message : "Something went wrong. Try again." });
        }
      }
    },
    (errs) => {
      const first = STEPS.findIndex((s) => s.fields.some((f) => f in errs));
      if (first >= 0 && first !== step) go(first);
    },
  );

  const last = step === STEPS.length - 1;
  return (
    <form onSubmit={submit} noValidate className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="min-w-0">
        {/* Stepper */}
        <ol className="mb-5 grid grid-cols-4 gap-1.5" aria-label="Steps">
          {STEPS.map((s, i) => {
            const done = i < step || (i <= reached && i !== step);
            const current = i === step;
            const can = i <= reached;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  disabled={!can}
                  onClick={() => can && go(i)}
                  aria-current={current ? "step" : undefined}
                  className="group w-full cursor-pointer text-left disabled:cursor-default"
                >
                  <span className="relative block h-1 overflow-hidden rounded-full bg-navy-700">
                    <motion.span
                      className="absolute inset-y-0 left-0 rounded-full bg-volt"
                      initial={false}
                      animate={{ width: current || done ? "100%" : "0%" }}
                      transition={{ type: "spring", stiffness: 200, damping: 28 }}
                    />
                  </span>
                  <span className={cn("mt-2 hidden items-center gap-1.5 text-xs font-medium sm:flex", current ? "text-foreground" : can ? "text-muted-foreground group-hover:text-foreground" : "text-subtle-foreground")}>
                    {done && !current ? <Check className="size-3.5 text-volt" /> : <s.icon className="size-3.5" />}
                    {s.short}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className="panel overflow-hidden">
          <div className="flex items-baseline justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
            <h2 className="text-lg font-bold">{STEPS[step]!.title}</h2>
            <span className="font-mono text-xs tabular text-muted-foreground">
              {step + 1} / {STEPS.length}
            </span>
          </div>
          <div className="relative min-h-[23rem] overflow-hidden">
            <AnimatePresence mode="wait" custom={dir} initial={false}>
              <motion.fieldset
                key={step}
                custom={dir}
                variants={slide}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ type: "spring", stiffness: 380, damping: 36 }}
                className="grid gap-5 p-5 sm:grid-cols-2 sm:p-6"
              >
                <legend className="sr-only">{STEPS[step]!.title}</legend>

                {step === 0 ? (
                  <>
                    <p className="text-sm text-muted-foreground sm:col-span-2">The train that takes you to the station where you change. We look it up on RailRadar, so the stations below are its real stops.</p>
                    <Field label="Train number" htmlFor="firstTrainNumber" error={err("firstTrainNumber")}>
                      <Controller
                        control={control}
                        name="firstTrainNumber"
                        render={({ field }) => (
                          <TrainPicker
                            id="firstTrainNumber"
                            ref={field.ref}
                            value={field.value ?? ""}
                            onChange={(n) => {
                              field.onChange(n);
                              setBoardingText("");
                              setValue("boardingStationCode", "");
                              setValue("transferStationCode", "");
                            }}
                            onBlur={field.onBlur}
                            lookup={firstLookup}
                            {...aria("firstTrainNumber")}
                          />
                        )}
                      />
                    </Field>
                    <div className="flex flex-col gap-5">
                      <Field
                        label="Boarding at"
                        htmlFor="boardingStationCode"
                        error={err("boardingStationCode")}
                        hint={first ? `Stops of ${first.number}, with its timetable departure` : "Stations appear once the train is identified"}
                      >
                        <Controller
                          control={control}
                          name="boardingStationCode"
                          render={({ field }) => (
                            <Combobox
                              id="boardingStationCode"
                              value={boardingText}
                              onChange={(t) => {
                                setBoardingText(t);
                                const exact = boardingOptions.find((o) => o.value.toLowerCase() === t.trim().toLowerCase());
                                field.onChange(exact?.value ?? "");
                              }}
                              onBlur={field.onBlur}
                              onPick={(o) => {
                                setBoardingText(o.label);
                                field.onChange(o.value);
                                setValue("transferStationCode", "");
                              }}
                              options={boardingOptions}
                              placeholder={first ? "Search its stops" : "Identify the train first"}
                              icon={<MapPin />}
                              {...aria("boardingStationCode")}
                            />
                          )}
                        />
                      </Field>
                      <Field
                        label="Date you board"
                        htmlFor="journeyDate"
                        error={err("journeyDate")}
                        hint={v.journeyDate && formatCalendarDate(v.journeyDate) ? `${formatCalendarDate(v.journeyDate)}, from your ticket, in India time` : "From your ticket, in India time"}
                      >
                        <Input id="journeyDate" type="date" lang="en-IN" min={todayIst()} className="h-11 tabular" {...register("journeyDate")} {...aria("journeyDate")} />
                      </Field>
                    </div>
                  </>
                ) : null}

                {step === 1 ? (
                  <>
                    <p className="text-sm text-muted-foreground sm:col-span-2">The connection you don&apos;t want to miss. Once both trains are identified we show the stations they share.</p>
                    <Field label="Connecting train number" htmlFor="secondTrainNumber" error={err("secondTrainNumber")} className="sm:col-span-2">
                      <Controller
                        control={control}
                        name="secondTrainNumber"
                        render={({ field }) => (
                          <TrainPicker
                            id="secondTrainNumber"
                            ref={field.ref}
                            value={field.value ?? ""}
                            onChange={(n) => {
                              field.onChange(n);
                              setValue("transferStationCode", "");
                              setValue("destinationStationCode", undefined);
                              setDestinationText("");
                            }}
                            onBlur={field.onBlur}
                            lookup={secondLookup}
                            {...aria("secondTrainNumber")}
                          />
                        )}
                      />
                    </Field>
                    <div className="sm:col-span-2">
                      <span id="transfer-label" className="text-sm font-semibold">
                        Where you change
                      </span>
                      {!first || !second ? (
                        <p className="mt-1 text-sm text-muted-foreground">Stations both trains call at appear here once both are identified.</p>
                      ) : interchanges.length === 0 ? (
                        <p role="status" className="mt-2 rounded-lg border border-lamp-amber/40 bg-navy-900/60 px-3 py-2.5 text-sm">
                          Train {first.number} and train {second.number} share no station after {stationLabel(findStop(first, v.boardingStationCode ?? "") ?? { name: "your boarding station", code: v.boardingStationCode ?? "" })} by their RailRadar timetables. Check both numbers, or pick a different boarding station.
                        </p>
                      ) : (
                        <>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Matched by station code. Times are from the timetables.
                            {sharedStations.length > interchanges.length
                              ? ` ${sharedStations.length - interchanges.length} other shared station${sharedStations.length - interchanges.length === 1 ? " is" : "s are"} left out because train ${second.number} leaves there more than 12 hours after you'd arrive.`
                              : ""}
                          </p>
                          <Controller
                            control={control}
                            name="transferStationCode"
                            render={({ field }) => (
                              <div role="radiogroup" aria-labelledby="transfer-label" className="mt-3 grid gap-2 sm:grid-cols-2">
                                {interchanges.map((o) => {
                                  const on = field.value === o.code;
                                  return (
                                    <button
                                      key={o.code}
                                      type="button"
                                      role="radio"
                                      aria-checked={on}
                                      onClick={() => {
                                        field.onChange(o.code);
                                        setValue("destinationStationCode", undefined);
                                        setDestinationText("");
                                        setValue("expectedArrivalPlatform", undefined);
                                        setValue("expectedDeparturePlatform", undefined);
                                      }}
                                      className={cn(
                                        "relative cursor-pointer rounded-xl border p-3.5 text-left transition-[background-color,border-color,transform] active:scale-[0.98]",
                                        on ? "border-volt bg-volt/10" : "border-border bg-navy-900/60 hover:border-border-strong",
                                      )}
                                    >
                                      <span className="flex items-center justify-between gap-2">
                                        <span className="font-semibold">{o.name}</span>
                                        <span className="font-mono text-xs text-muted-foreground">{o.code}</span>
                                      </span>
                                      <span className="mt-1 block font-mono text-xs tabular text-muted-foreground">
                                        {first.number} arrives {o.firstArrival}, {second.number} leaves {o.secondDeparture}
                                      </span>
                                      <span className="mt-0.5 block text-xs text-muted-foreground">{formatDuration(o.clockGapMinutes)} apart by the clock</span>
                                      {on ? (
                                        <motion.span layoutId="station-check" className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-volt text-navy-950">
                                          <Check className="size-3" strokeWidth={3} />
                                        </motion.span>
                                      ) : null}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          />
                        </>
                      )}
                      {err("transferStationCode") ? <p className="mt-2 text-sm text-critical">{err("transferStationCode")}</p> : null}
                    </div>
                    <Field
                      label="Getting off at"
                      htmlFor="destinationStationCode"
                      optional
                      error={err("destinationStationCode") ?? err("destinationName")}
                      hint={second && v.transferStationCode ? `Later stops of ${second.number}. Leave empty for its last stop.` : "Choose where you change first"}
                      className="sm:col-span-2"
                    >
                      <Combobox
                        id="destinationStationCode"
                        value={destinationText}
                        onChange={(t) => {
                          setDestinationText(t);
                          const exact = destinationOptions.find((o) => o.value.toLowerCase() === t.trim().toLowerCase());
                          setValue("destinationStationCode", exact?.value);
                        }}
                        onPick={(o) => {
                          setDestinationText(o.label);
                          setValue("destinationStationCode", o.value, { shouldValidate: true });
                        }}
                        options={destinationOptions}
                        placeholder={second?.destination ? `${second.destination.name} (last stop)` : "Search its later stops"}
                        icon={<MapPin />}
                      />
                    </Field>
                  </>
                ) : null}

                {step === 2 ? (
                  <>
                    {(["expectedArrivalPlatform", "expectedDeparturePlatform"] as const).map((name) => {
                      const usual = name === "expectedArrivalPlatform" ? usualArrivalPlatform : usualDeparturePlatform;
                      return (
                        <Field
                          key={name}
                          label={name === "expectedArrivalPlatform" ? "First train arrives on platform" : "Connecting train leaves from platform"}
                          htmlFor={name}
                          optional
                          error={err(name)}
                          hint={usual ? `RailRadar's timetable says platform ${usual}. The live platform replaces it on the day.` : "Leave empty if you don't know. The live platform is used when RailRadar reports it."}
                        >
                          <div className="flex gap-2">
                            <Input id={name} inputMode="text" maxLength={3} placeholder="Not known" className="h-11 font-mono tabular" {...register(name)} {...aria(name)} />
                            {usual && v[name] !== usual ? (
                              <Button variant="secondary" onClick={() => setValue(name, usual, { shouldValidate: true })}>
                                Use {usual}
                              </Button>
                            ) : null}
                          </div>
                        </Field>
                      );
                    })}
                    <motion.p
                      key={preview.transfer.minutes}
                      initial={{ opacity: 0.4, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="flex items-start gap-2 rounded-lg border border-border bg-navy-900/60 px-3 py-2.5 text-sm sm:col-span-2"
                    >
                      <Footprints className="mt-0.5 size-4 shrink-0 text-volt" />
                      <span>
                        Allow about <span className="font-mono font-bold tabular">{preview.transfer.minutes} min</span> to change trains.{" "}
                        <span className="text-muted-foreground">
                          {preview.transfer.basis === "platforms"
                            ? "Both trains use the same platform."
                            : "This is an estimate: Fog Mode has no map of this station, so it allows a cautious time."}
                        </span>
                      </span>
                    </motion.p>
                    <div className="flex items-start justify-between gap-4 rounded-xl border border-border bg-navy-900/60 p-4 sm:col-span-2">
                      <div>
                        <Label htmlFor="stepFree" className="flex items-center gap-2">
                          <Accessibility className="size-4 text-volt" /> Step-free route
                        </Label>
                        <p className="mt-0.5 text-sm text-muted-foreground">Lifts and ramps only. Useful with heavy luggage, a wheelchair or older travellers.</p>
                      </div>
                      <Controller control={control} name="stepFree" render={({ field }) => <Switch id="stepFree" checked={field.value} onCheckedChange={field.onChange} />} />
                    </div>
                    <div className="flex flex-col gap-1.5 sm:col-span-2">
                      <span id="pace-label" className="text-sm font-semibold">
                        Walking pace
                      </span>
                      <Controller
                        control={control}
                        name="walkingPace"
                        render={({ field }) => (
                          <div role="radiogroup" aria-labelledby="pace-label" className="relative grid grid-cols-3 gap-1 rounded-lg border border-border bg-navy-900 p-1">
                            {(["relaxed", "normal", "brisk"] as const).map((p) => (
                              <button
                                key={p}
                                type="button"
                                role="radio"
                                aria-checked={field.value === p}
                                onClick={() => field.onChange(p)}
                                className={cn("relative h-9 cursor-pointer rounded-md text-sm font-medium capitalize transition-colors", field.value === p ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
                              >
                                {field.value === p ? <motion.span layoutId="pace" className="absolute inset-0 rounded-md bg-surface-hover ring-1 ring-volt/40" /> : null}
                                <span className="relative">{p}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      />
                      <p className="text-sm text-muted-foreground">Relaxed adds about a third to walking time; brisk takes some off.</p>
                    </div>
                    <div className="flex flex-col gap-2 sm:col-span-2">
                      <div className="flex items-baseline justify-between">
                        <Label htmlFor="safetyBufferMinutes">Safety margin</Label>
                        <span className="font-mono text-lg font-bold tabular">{Number(v.safetyBufferMinutes) || 0} min</span>
                      </div>
                      <input
                        id="safetyBufferMinutes"
                        type="range"
                        min={0}
                        max={30}
                        step={1}
                        className="w-full cursor-pointer accent-[var(--volt-500)]"
                        {...register("safetyBufferMinutes", { valueAsNumber: true })}
                        {...aria("safetyBufferMinutes")}
                      />
                      <p id="safetyBufferMinutes-hint" className="text-sm text-muted-foreground">
                        Minutes you want kept spare on top of the walk.
                      </p>
                      {err("safetyBufferMinutes") ? <p className="text-sm text-critical">{err("safetyBufferMinutes")}</p> : null}
                    </div>
                  </>
                ) : null}

                {step === 3 ? (
                  <>
                    <p className="rounded-lg bg-demo-tint px-3 py-2 text-sm text-demo sm:col-span-2">
                      {apiModeFromEnv() === "live"
                        ? "Email alerts are switched off for now: Fog Mode records each alert on the site but doesn't send it yet."
                        : "Demo mode: alerts are simulated and nothing is sent."}
                    </p>
                    <div className="flex flex-col gap-3 sm:col-span-2">
                      <div className="flex items-center justify-between gap-4">
                        <Label htmlFor="emailEnabled">Email alerts</Label>
                        <Controller control={control} name="emailEnabled" render={({ field }) => <Switch id="emailEnabled" checked={field.value} onCheckedChange={field.onChange} />} />
                      </div>
                      {v.emailEnabled ? (
                        <Field label="Email address" htmlFor="email" error={err("email")}>
                          <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" className="h-11" {...register("email")} {...aria("email")} />
                        </Field>
                      ) : null}
                      {err("emailEnabled") ? (
                        <p role="alert" id="emailEnabled-error" className="text-sm text-critical">
                          {err("emailEnabled")}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-col gap-3 border-t border-border pt-5 sm:col-span-2">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <Label htmlFor="smsEnabled">SMS alerts</Label>
                          <p className="text-sm text-muted-foreground">Only urgent changes, and only with your consent.</p>
                        </div>
                        <Controller control={control} name="smsEnabled" render={({ field }) => <Switch id="smsEnabled" checked={field.value} onCheckedChange={field.onChange} />} />
                      </div>
                      {v.smsEnabled ? (
                        <>
                          <Field label="Mobile number" htmlFor="phone" error={err("phone")}>
                            <Input id="phone" type="tel" autoComplete="tel" placeholder="98765 43210" className="h-11" {...register("phone")} {...aria("phone")} />
                          </Field>
                          <div className="flex items-start gap-3">
                            <Controller
                              control={control}
                              name="smsConsent"
                              render={({ field }) => (
                                <Checkbox id="smsConsent" checked={field.value} onCheckedChange={(c) => field.onChange(c === true)} aria-invalid={err("smsConsent") ? true : undefined} />
                              )}
                            />
                            <div>
                              <Label htmlFor="smsConsent" className="font-normal">
                                I agree to receive SMS alerts about this journey. Standard message rates may apply.
                              </Label>
                              {err("smsConsent") ? (
                                <p role="alert" className="mt-1 text-sm text-critical">
                                  {err("smsConsent")}
                                </p>
                              ) : null}
                            </div>
                          </div>
                        </>
                      ) : null}
                    </div>
                    <Field label="Name this journey" htmlFor="label" optional hint="So you can tell journeys apart, like “Home for Diwali”" error={err("label")} className="border-t border-border pt-5 sm:col-span-2">
                      <Input id="label" placeholder="Home for the wedding" className="h-11" {...register("label")} />
                    </Field>
                  </>
                ) : null}
              </motion.fieldset>
            </AnimatePresence>
          </div>

          {errors.root?.message ? (
            <p role="alert" className="mx-5 mb-4 rounded-lg border border-lamp-red/35 bg-critical-tint px-4 py-3 text-sm text-critical sm:mx-6">
              {errors.root.message}
            </p>
          ) : null}

          <div className="flex items-center justify-between gap-2 border-t border-border px-5 py-4 sm:px-6">
            <Button variant="ghost" onClick={step === 0 ? onCancel : () => go(step - 1)} disabled={isSubmitting}>
              {step === 0 ? (
                "Cancel"
              ) : (
                <>
                  <ArrowLeft /> Back
                </>
              )}
            </Button>
            {last ? (
              <Button type="submit" size="lg" disabled={isSubmitting}>
                {isSubmitting ? (
                  <>
                    <Loader2 className="animate-spin" /> {pendingLabel}
                  </>
                ) : (
                  submitLabel
                )}
              </Button>
            ) : (
              <Button size="lg" onClick={next}>
                Continue <ArrowRight />
              </Button>
            )}
          </div>
        </div>
      </div>

      <aside aria-labelledby="preview-title" className="lg:sticky lg:top-20">
        <div className="stage p-5">
          <h2 id="preview-title" className="text-sm font-semibold text-muted-foreground">
            Check your connection
          </h2>
          <div className="mt-4 rounded-xl border border-border bg-navy-950/40 px-3 pb-2 pt-3">
            <RouteLine
              stops={[
                { key: "o", name: boardingName || "Boarding station", kind: "origin", position: 0, passed: previewProgress > 0 },
                { key: "t", name: transferName || "Change station", kind: "transfer", position: 0.62, passed: previewProgress >= 0.62 },
                { key: "d", name: destinationName || "Destination", kind: "destination", position: 1, passed: previewProgress >= 1 },
              ]}
              progress={previewProgress}
              split={0.62}
              reserveLabelSpace
              statusColor={preview.state ? RISK_COLOR[preview.state] : undefined}
              train={{
                number: v.firstTrainNumber || "-----",
                name: first?.name || "First train",
                moving: false,
                visible: true,
                interactive: false,
              }}
              renderLabel={(st) => (
                <span className="block max-w-[9rem] text-xs font-semibold leading-snug">{st.name}</span>
              )}
            />
          </div>
          <ul className="mt-3 flex flex-col gap-1.5 text-xs text-muted-foreground">
            <li>
              <span className="font-mono tabular text-foreground">{v.firstTrainNumber || "-----"}</span> {first?.name ?? "First train"}
              {p ? `: leaves ${v.boardingStationCode} ${formatDay(p.firstDeparture)} ${formatTime(p.firstDeparture)}, arrives ${v.transferStationCode} ${formatTime(p.firstArrival)}` : ""}
            </li>
            <li>
              <span className="font-mono tabular text-foreground">{v.secondTrainNumber || "-----"}</span> {second?.name ?? "Connecting train"}
              {p ? `: leaves ${v.transferStationCode} ${formatDay(p.secondDeparture)} ${formatTime(p.secondDeparture)}` : ""}
            </li>
          </ul>
          <div className="mt-4 border-t border-border pt-4">
            {preview.buffer !== null && preview.state ? (
              <>
                <RiskIndicator state={preview.state} />
                <p className="mt-2 text-sm leading-relaxed">
                  {preview.buffer + preview.safety < 0
                    ? `Even if both trains run on time, you'd miss the connection by about ${-(preview.buffer + preview.safety)} min.`
                    : preview.buffer < 0
                      ? `On time, you'd have ${preview.buffer + preview.safety} min on the platform, less than your ${preview.safety} min margin.`
                      : `If both trains run on time, you'll have about ${preview.buffer} min to spare.`}
                </p>
              </>
            ) : plan?.issues[0] ? (
              <p className="py-2 text-sm text-critical">{plan.issues[0].message}</p>
            ) : (
              <p className="py-2 text-sm text-muted-foreground">Add both trains, where you board, the date and where you change to see whether the connection works.</p>
            )}
          </div>
          <dl className="mt-4 flex flex-col gap-2 border-t border-border pt-4 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Time between trains</dt>
              <dd className="font-mono tabular">{preview.gap === null ? "--" : formatDuration(preview.gap)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Changing trains</dt>
              <dd className="font-mono tabular">
                {preview.transfer.minutes} min{preview.transfer.basis === "platforms" ? "" : "*"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Safety margin</dt>
              <dd className="font-mono tabular">{preview.safety} min</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            {preview.transfer.basis === "platforms" ? "" : "* An estimate: Fog Mode has no map of this station. "}
            Times are RailRadar&apos;s timetable, so this is the plan if both trains run on time. Once you start, we watch both trains live.
            {p && !p.runDaysChecked ? " RailRadar didn't give run days for one of the trains, so check it runs on this date." : ""}
          </p>
        </div>
      </aside>
    </form>
  );
}
