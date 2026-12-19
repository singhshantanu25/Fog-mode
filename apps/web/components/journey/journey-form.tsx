"use client";

import { useMemo, useState } from "react";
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
  Search,
  TrainFront,
} from "lucide-react";
import {
  DEFAULT_ENGINE_CONFIG,
  DEMO_BOARDING_STATIONS,
  DEMO_STATIONS,
  DEMO_TRAINS,
  classifyRisk,
  estimateTransfer,
  findStation,
  platformNodes,
} from "@fog-mode/shared";
import { RiskIndicator } from "@/components/journey/connection-summary";
import { RouteLine } from "@/components/rail/journey-route";
import { RISK_COLOR } from "@/components/signal/signal";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { Checkbox, Field, Label, Switch } from "@/components/ui/form-controls";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/services/api";
import { journeyInputSchema, type JourneyFormValues, type JourneyInput } from "@/lib/journey-schema";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import { apiModeFromEnv } from "@/services/api";

const STEPS: Array<{ id: string; title: string; short: string; icon: typeof TrainFront; fields: Array<FieldPath<JourneyFormValues>> }> = [
  { id: "first", title: "First train", short: "First train", icon: TrainFront, fields: ["firstTrainNumber", "firstTrainName", "boardingStationCode", "firstTrainArrival"] },
  { id: "change", title: "Where you change", short: "Change", icon: MapPin, fields: ["transferStationCode", "expectedArrivalPlatform", "expectedDeparturePlatform"] },
  { id: "second", title: "Connecting train", short: "Connection", icon: TrainFront, fields: ["secondTrainNumber", "secondTrainName", "destinationName", "secondTrainDeparture"] },
  { id: "walk", title: "How you change trains", short: "Your walk", icon: Footprints, fields: ["stepFree", "walkingPace", "safetyBufferMinutes"] },
  { id: "alerts", title: "Alerts", short: "Alerts", icon: Bell, fields: ["emailEnabled", "email", "smsEnabled", "phone", "smsConsent", "label"] },
];

const TRAIN_OPTIONS: ComboOption[] = DEMO_TRAINS.map((t) => ({ value: t.number, label: `${t.number} ${t.name}`, sub: "Demo catalogue" }));
const STATION_LIST = [
  ...DEMO_BOARDING_STATIONS,
  ...DEMO_STATIONS.map((s) => ({ code: s.code, name: s.name })),
].filter((s, i, arr) => arr.findIndex((x) => x.code === s.code) === i);
const STATION_OPTIONS: ComboOption[] = STATION_LIST.map((s) => ({ value: s.code, label: `${s.name} (${s.code})` }));
const stationLabel = (code?: string) => {
  const s = STATION_LIST.find((x) => x.code === code);
  return s ? `${s.name} (${s.code})` : (code ?? "");
};

function PlatformChips({
  value,
  onChange,
  platforms,
  label,
  disabled,
}: {
  value?: string;
  onChange: (v?: string) => void;
  platforms: string[];
  label: string;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {[undefined, ...platforms].map((p) => {
        const on = value === p;
        return (
          <button
            key={p ?? "unknown"}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(p)}
            className={cn(
              "h-9 min-w-9 cursor-pointer rounded-lg border px-2.5 text-sm font-medium transition-[background-color,border-color,transform] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40",
              p ? "font-mono tabular" : "",
              on ? "border-volt bg-volt/15 text-foreground" : "border-border bg-navy-900/60 text-muted-foreground hover:border-border-strong hover:text-foreground",
            )}
          >
            {p ?? "Not known"}
          </button>
        );
      })}
    </div>
  );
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
  const previewProgress = [0, 0.32, 0.62, 0.82, 1][Math.max(step, 0)] ?? 0;
  const [boardingText, setBoardingText] = useState(stationLabel(defaultValues.boardingStationCode));

  const v = useWatch({ control });
  const station = findStation(v.transferStationCode);
  const platforms = station ? platformNodes(station) : [];

  const preview = useMemo(() => {
    const arr = v.firstTrainArrival ? Date.parse(v.firstTrainArrival) : NaN;
    const dep = v.secondTrainDeparture ? Date.parse(v.secondTrainDeparture) : NaN;
    const transfer = estimateTransfer({
      layout: station,
      arrivalPlatform: v.expectedArrivalPlatform || undefined,
      departurePlatform: v.expectedDeparturePlatform || undefined,
      stepFree: Boolean(v.stepFree),
      walkingPace: v.walkingPace ?? "normal",
    });
    const safety = Number(v.safetyBufferMinutes) || 0;
    if (Number.isNaN(arr) || Number.isNaN(dep) || dep <= arr) return { transfer, gap: null, buffer: null, safety };
    const gap = Math.round((dep - arr) / 60_000);
    const buffer = gap - transfer.minutes - safety;
    return { transfer, gap, buffer, safety, state: classifyRisk(buffer, null, DEFAULT_ENGINE_CONFIG) };
  }, [v, station]);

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
    if (ok) go(step + 1);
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
  const trainPick = (numberField: "firstTrainNumber" | "secondTrainNumber", nameField: "firstTrainName" | "secondTrainName") => (o: ComboOption) => {
    setValue(numberField, o.value, { shouldDirty: true, shouldValidate: true });
    const t = DEMO_TRAINS.find((x) => x.number === o.value);
    if (t) setValue(nameField, t.name, { shouldDirty: true });
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="min-w-0">
        {/* Stepper */}
        <ol className="mb-5 grid grid-cols-5 gap-1.5" aria-label="Steps">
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
                    <p className="text-sm text-muted-foreground sm:col-span-2">The train that takes you to the station where you change. Start typing a number or name.</p>
                    <Field label="Train number" htmlFor="firstTrainNumber" error={err("firstTrainNumber")} hint="5 digits, from your ticket">
                      <Controller
                        control={control}
                        name="firstTrainNumber"
                        render={({ field }) => (
                          <Combobox
                            id="firstTrainNumber"
                            ref={field.ref}
                            value={field.value ?? ""}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            onPick={trainPick("firstTrainNumber", "firstTrainName")}
                            options={TRAIN_OPTIONS}
                            placeholder="12417 or Prayagraj"
                            inputMode="search"
                            mono
                            icon={<Search />}
                            {...aria("firstTrainNumber")}
                          />
                        )}
                      />
                    </Field>
                    <Field label="Train name" htmlFor="firstTrainName" optional error={err("firstTrainName")}>
                      <Input id="firstTrainName" placeholder="Prayagraj Express" className="h-11" {...register("firstTrainName")} />
                    </Field>
                    <Field label="Boarding at" htmlFor="boardingStationCode" error={err("boardingStationCode")} hint="Search by name or station code">
                      <Controller
                        control={control}
                        name="boardingStationCode"
                        render={({ field }) => (
                          <Combobox
                            id="boardingStationCode"
                            value={boardingText}
                            onChange={(t) => {
                              setBoardingText(t);
                              const exact = STATION_LIST.find((s) => s.code.toLowerCase() === t.trim().toLowerCase());
                              field.onChange(exact?.code ?? "");
                            }}
                            onBlur={field.onBlur}
                            onPick={(o) => {
                              setBoardingText(o.label);
                              field.onChange(o.value);
                            }}
                            options={STATION_OPTIONS}
                            placeholder="New Delhi"
                            icon={<MapPin />}
                            {...aria("boardingStationCode")}
                          />
                        )}
                      />
                    </Field>
                    <Field label="Arrives at the change station" htmlFor="firstTrainArrival" error={err("firstTrainArrival")} hint="Timetable time, IST">
                      <Input id="firstTrainArrival" type="datetime-local" className="h-11 tabular" {...register("firstTrainArrival")} {...aria("firstTrainArrival")} />
                    </Field>
                  </>
                ) : null}

                {step === 1 ? (
                  <>
                    <div className="sm:col-span-2">
                      <span id="transfer-label" className="text-sm font-semibold">
                        Change station
                      </span>
                      <p className="text-sm text-muted-foreground">The demo has illustrative layouts for these four junctions.</p>
                      <Controller
                        control={control}
                        name="transferStationCode"
                        render={({ field }) => (
                          <div role="radiogroup" aria-labelledby="transfer-label" className="mt-3 grid gap-2 sm:grid-cols-2">
                            {DEMO_STATIONS.map((s) => {
                              const on = field.value === s.code;
                              return (
                                <button
                                  key={s.code}
                                  type="button"
                                  role="radio"
                                  aria-checked={on}
                                  onClick={() => {
                                    field.onChange(s.code);
                                    setValue("expectedArrivalPlatform", undefined);
                                    setValue("expectedDeparturePlatform", undefined);
                                  }}
                                  className={cn(
                                    "relative cursor-pointer rounded-xl border p-3.5 text-left transition-[background-color,border-color,transform] active:scale-[0.98]",
                                    on ? "border-volt bg-volt/10" : "border-border bg-navy-900/60 hover:border-border-strong",
                                  )}
                                >
                                  <span className="flex items-center justify-between gap-2">
                                    <span className="font-semibold">{s.name}</span>
                                    <span className="font-mono text-xs text-muted-foreground">{s.code}</span>
                                  </span>
                                  <span className="mt-1 block text-xs text-muted-foreground">
                                    {platformNodes(s).length} platforms{s.accessibilityNote ? `. ${s.accessibilityNote.replace("Demo layout: ", "")}` : ". Lifts on every platform"}
                                  </span>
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
                      {err("transferStationCode") ? <p className="mt-2 text-sm text-critical">{err("transferStationCode")}</p> : null}
                    </div>
                    {(["expectedArrivalPlatform", "expectedDeparturePlatform"] as const).map((name) => (
                      <div key={name} className="flex flex-col gap-2 sm:col-span-2">
                        <Label>{name === "expectedArrivalPlatform" ? "First train arrives on platform" : "Connecting train leaves from platform"}</Label>
                        <Controller
                          control={control}
                          name={name}
                          render={({ field }) => (
                            <PlatformChips
                              value={field.value ?? undefined}
                              onChange={field.onChange}
                              platforms={platforms}
                              disabled={!station}
                              label={name === "expectedArrivalPlatform" ? "Arrival platform" : "Departure platform"}
                            />
                          )}
                        />
                      </div>
                    ))}
                    <motion.p
                      key={preview.transfer.minutes}
                      initial={{ opacity: 0.4, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="flex items-center gap-2 rounded-lg border border-border bg-navy-900/60 px-3 py-2.5 text-sm sm:col-span-2"
                    >
                      <Footprints className="size-4 text-volt" />
                      Platform change about <span className="font-mono font-bold tabular">{preview.transfer.minutes} min</span>
                      <span className="text-muted-foreground">{preview.transfer.uncertain ? "(longest likely, platforms not set)" : `(PF ${preview.transfer.fromPlatform} to PF ${preview.transfer.toPlatform})`}</span>
                    </motion.p>
                  </>
                ) : null}

                {step === 2 ? (
                  <>
                    <p className="text-sm text-muted-foreground sm:col-span-2">The connection you don&apos;t want to miss.</p>
                    <Field label="Train number" htmlFor="secondTrainNumber" error={err("secondTrainNumber")} hint="5 digits, from your ticket">
                      <Controller
                        control={control}
                        name="secondTrainNumber"
                        render={({ field }) => (
                          <Combobox
                            id="secondTrainNumber"
                            ref={field.ref}
                            value={field.value ?? ""}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            onPick={trainPick("secondTrainNumber", "secondTrainName")}
                            options={TRAIN_OPTIONS.filter((o) => o.value !== v.firstTrainNumber)}
                            placeholder="15159 or Sarnath"
                            inputMode="search"
                            mono
                            icon={<Search />}
                            {...aria("secondTrainNumber")}
                          />
                        )}
                      />
                    </Field>
                    <Field label="Train name" htmlFor="secondTrainName" optional>
                      <Input id="secondTrainName" placeholder="Sarnath Express" className="h-11" {...register("secondTrainName")} />
                    </Field>
                    <Field label="Going to" htmlFor="destinationName" error={err("destinationName")}>
                      <Controller
                        control={control}
                        name="destinationName"
                        render={({ field }) => (
                          <Combobox
                            id="destinationName"
                            value={field.value ?? ""}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            onPick={(o) => field.onChange(STATION_LIST.find((s) => s.code === o.value)?.name ?? o.label)}
                            options={STATION_OPTIONS.filter((o) => o.value !== v.transferStationCode)}
                            placeholder="Varanasi Jn"
                            icon={<MapPin />}
                            {...aria("destinationName")}
                          />
                        )}
                      />
                    </Field>
                    <Field label="Leaves the change station" htmlFor="secondTrainDeparture" error={err("secondTrainDeparture")} hint="Timetable time, IST">
                      <Input id="secondTrainDeparture" type="datetime-local" className="h-11 tabular" {...register("secondTrainDeparture")} {...aria("secondTrainDeparture")} />
                    </Field>
                  </>
                ) : null}

                {step === 3 ? (
                  <>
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

                {step === 4 ? (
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
            Your journey so far
          </h2>
          <div className="mt-4 rounded-xl border border-border bg-navy-950/40 px-3 pb-2 pt-3">
            <RouteLine
              stops={[
                { key: "o", name: stationLabel(v.boardingStationCode) || "Boarding station", kind: "origin", position: 0, passed: previewProgress > 0 },
                { key: "t", name: station?.name ?? "Change station", kind: "transfer", position: 0.62, passed: previewProgress >= 0.62 },
                { key: "d", name: v.destinationName || "Destination", kind: "destination", position: 1, passed: previewProgress >= 1 },
              ]}
              progress={previewProgress}
              split={0.62}
              statusColor={preview.state ? RISK_COLOR[preview.state] : undefined}
              train={{
                number: v.firstTrainNumber || "-----",
                name: v.firstTrainName || "First train",
                moving: false,
                visible: true,
                interactive: false,
              }}
              renderLabel={(s) => (
                <span className={cn("block max-w-[7.5rem] truncate text-xs font-semibold", s.kind === "transfer" && "max-w-[8rem]")}>{s.name}</span>
              )}
            />
            <div className="h-6" />
          </div>
          <ul className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
            <li>
              <span className="font-mono tabular text-foreground">{v.firstTrainNumber || "-----"}</span> {v.firstTrainName || "First train"}
              {v.firstTrainArrival ? `, arrives ${v.firstTrainArrival.slice(11, 16)}` : ""}
            </li>
            <li>
              <span className="font-mono tabular text-foreground">{v.secondTrainNumber || "-----"}</span> {v.secondTrainName || "Connecting train"}
              {v.secondTrainDeparture ? `, leaves ${v.secondTrainDeparture.slice(11, 16)}` : ""}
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
            ) : (
              <p className="py-2 text-sm text-muted-foreground">Add both times to see whether the connection works.</p>
            )}
          </div>
          <dl className="mt-4 flex flex-col gap-2 border-t border-border pt-4 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Time between trains</dt>
              <dd className="font-mono tabular">{preview.gap === null ? "--" : formatDuration(preview.gap)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Platform change</dt>
              <dd className="font-mono tabular">
                {preview.transfer.minutes} min{preview.transfer.uncertain ? "*" : ""}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Safety margin</dt>
              <dd className="font-mono tabular">{preview.safety} min</dd>
            </div>
          </dl>
          {preview.transfer.uncertain ? (
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              * Platforms aren&apos;t set, so this is the longest change at {station?.name ?? "the station"}.
            </p>
          ) : null}
        </div>
      </aside>
    </form>
  );
}
