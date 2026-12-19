"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  BotMessageSquare,
  ChevronDown,
  Clock4,
  ExternalLink,
  Footprints,
  PlusCircle,
  Route,
  ShieldCheck,
  TrainFront,
} from "lucide-react";
import { DEFAULT_ENGINE_CONFIG, freshnessLimits, type Journey, type RiskAssessment, type RiskState } from "@fog-mode/shared";
import { ConnectionTimeline, TimelineLegend } from "@/components/journey/connection-timeline";
import { AnimatedNumber, signedMinutes } from "@/components/motion/animated-number";
import { TrainGlyph } from "@/components/rail/rail";
import { CONFIDENCE_LABEL, RISK_COLOR, SignalDots } from "@/components/signal/signal";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { sendChat } from "@/lib/chat-store";
import { formatDuration, formatRelative, formatTime } from "@/lib/format";
import { EASE_OUT, expand, springs } from "@/lib/motion";
import { PASSENGER_STATUS, connectionVerdict, explainConnection, needsAlternative } from "@/lib/passenger";
import { useUI } from "@/lib/ui-store";
import { cn } from "@/lib/utils";

/* Risk indicator -------------------------------------------------------------- */

/** The status pill. Colour and label cross-fade when the state changes; it never flashes. */
export function RiskIndicator({ state, uncertain, size = "md" }: { state: RiskState; uncertain?: boolean; size?: "sm" | "md" }) {
  const color = RISK_COLOR[state];
  return (
    <motion.span
      layout
      className={cn(
        "inline-flex items-center gap-2 rounded-full border font-semibold transition-colors duration-500",
        size === "sm" ? "h-6 pl-1.5 pr-2.5 text-xs" : "h-8 pl-2 pr-3.5 text-sm",
      )}
      style={{ color, borderColor: `color-mix(in oklab, ${color} 40%, transparent)`, background: `color-mix(in oklab, ${color} 13%, var(--navy-850))` }}
    >
      <SignalDots state={state} className={size === "sm" ? "scale-90" : undefined} />
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={state} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }}>
          {PASSENGER_STATUS[state].label}
        </motion.span>
      </AnimatePresence>
      {uncertain ? <span className="font-normal opacity-75">estimate</span> : null}
    </motion.span>
  );
}

/* Platform with change highlight ---------------------------------------------- */

function Platform({ value }: { value?: string }) {
  const prev = useRef(value);
  const [changedFrom, setChangedFrom] = useState<string | undefined>();
  useEffect(() => {
    if (prev.current !== undefined && value !== undefined && prev.current !== value) {
      setChangedFrom(prev.current);
      const t = window.setTimeout(() => setChangedFrom(undefined), 6000);
      prev.current = value;
      return () => window.clearTimeout(t);
    }
    prev.current = value;
  }, [value]);
  if (!value) return <span className="text-muted-foreground">platform not confirmed</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      {changedFrom ? <span className="font-mono text-muted-foreground line-through decoration-1">{changedFrom}</span> : null}
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={value}
          initial={{ opacity: 0, y: -8, scale: 0.8 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8 }}
          transition={springs.snappy}
          className={cn(
            "inline-grid min-w-6 place-items-center rounded-md px-1.5 font-mono text-sm font-bold tabular transition-[background-color,box-shadow] duration-700",
            changedFrom ? "bg-volt text-white shadow-[0_0_10px_rgb(211_38_30/0.4)]" : "bg-muted text-foreground",
          )}
        >
          {value}
        </motion.span>
      </AnimatePresence>
      {changedFrom ? <span className="text-xs font-semibold text-link">new platform</span> : null}
    </span>
  );
}

/* Connection gap: one picture ---------------------------------------------------- */

/**
 * Arrival against departure on one line: the train pulls in, you walk, you
 * keep your margin, and either there's time left before the departure line
 * or the walk runs past it.
 */
export function ConnectionGap({ journey: j, assessment: a }: { journey: Journey; assessment: RiskAssessment }) {
  const v = connectionVerdict(a);
  const arrive = Date.parse(v.planningArrival);
  const depart = Date.parse(j.secondTrain.scheduledDeparture);
  const walkEnd = arrive + a.transfer.minutes * 60_000;
  const marginEnd = walkEnd + a.safetyBufferMinutes * 60_000;
  const start = Math.min(arrive, depart) - 6 * 60_000;
  const end = Math.max(depart, marginEnd) + 6 * 60_000;
  const pct = (t: number) => ((t - start) / (end - start)) * 100;
  // Labels hang off their marker on the side with room, so they stay inside.
  const anchor = (p: number) => (p > 62 ? "-100%" : p < 38 ? "0%" : "-50%");
  const color = RISK_COLOR[a.state];
  const short = v.slack < 0;
  const spring = springs.gentle;
  return (
    <figure className="relative">
      <figcaption className="sr-only">
        Arrives {formatTime(v.planningArrival)}, needs {a.transfer.minutes} minutes to change and {a.safetyBufferMinutes} minutes margin; connecting train leaves{" "}
        {formatTime(j.secondTrain.scheduledDeparture)}. {v.sentence}
      </figcaption>
      <div aria-hidden className="relative h-[68px]">
        {/* track */}
        <span className="rail-track absolute inset-x-0 top-[34px] h-[8px] -translate-y-1/2" />
        {/* walk + margin */}
        <motion.span
          className="absolute top-[34px] h-[10px] -translate-y-1/2 rounded-l-full bg-charcoal-700"
          initial={false}
          animate={{ left: `${pct(arrive)}%`, width: `${pct(walkEnd) - pct(arrive)}%` }}
          transition={spring}
        />
        <motion.span
          className="hatch absolute top-[34px] h-[10px] -translate-y-1/2 rounded-r-full text-volt"
          initial={false}
          animate={{ left: `${pct(walkEnd)}%`, width: `${pct(marginEnd) - pct(walkEnd)}%` }}
          transition={spring}
        />
        {/* spare or overrun */}
        {short ? (
          <motion.span
            className="absolute top-[34px] h-[16px] -translate-y-1/2 rounded-sm border border-dashed"
            style={{ borderColor: color, background: `color-mix(in oklab, ${color} 18%, transparent)` }}
            initial={false}
            animate={{ left: `${pct(depart)}%`, width: `${pct(walkEnd) - pct(depart)}%` }}
            transition={spring}
          />
        ) : a.bufferMinutes > 0 ? (
          <motion.span
            className="absolute top-[34px] h-[4px] -translate-y-1/2 rounded-full bg-lamp-green/70"
            initial={false}
            animate={{ left: `${pct(marginEnd)}%`, width: `${pct(depart) - pct(marginEnd)}%` }}
            transition={spring}
          />
        ) : null}
        {/* arriving train */}
        <motion.span className="absolute top-[34px] -translate-x-[calc(100%-4px)] -translate-y-1/2" initial={false} animate={{ left: `${pct(arrive)}%` }} transition={springs.train}>
          <TrainGlyph cars={2} />
        </motion.span>
        <motion.span className="absolute top-0 whitespace-nowrap text-xs" initial={false} animate={{ left: `${pct(arrive)}%`, x: anchor(pct(arrive)) }} transition={spring}>
          <span className="text-muted-foreground">You arrive </span>
          <span className="font-mono font-bold tabular">{formatTime(v.planningArrival)}</span>
        </motion.span>
        {/* departure line */}
        <motion.span className="absolute bottom-0 top-[18px] w-[2px] -translate-x-1/2 bg-foreground" initial={false} animate={{ left: `${pct(depart)}%` }} transition={spring} />
        <motion.span className="absolute bottom-0 whitespace-nowrap text-xs" initial={false} animate={{ left: `${pct(depart)}%`, x: depart < arrive ? "-100%" : anchor(pct(depart)) }} transition={spring}>
          <span className="px-1.5 text-muted-foreground">next train leaves</span>
          <span className="font-mono font-bold tabular">{formatTime(j.secondTrain.scheduledDeparture)}</span>
          <span className="px-1" />
        </motion.span>
      </div>
    </figure>
  );
}

/* Find another connection ---------------------------------------------------------- */

export function FindAnotherConnection({ journey: j, open, onOpenChange }: { journey: Journey; open: boolean; onOpenChange: (o: boolean) => void }) {
  const ui = useUI();
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Find another connection" description={`From ${j.transferStation.name} to ${j.secondTrain.destination.name}`}>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-5">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Fog Mode doesn&apos;t have a list of later trains in demo mode, and it won&apos;t make one up. These are the quickest ways to find a real
          backup.
        </p>
        <a
          href="https://enquiry.indianrail.gov.in/mntes/"
          target="_blank"
          rel="noreferrer"
          className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4 transition hover:border-volt/40 hover:bg-surface-hover active:scale-[0.99]"
        >
          <TrainFront className="mt-0.5 size-5 shrink-0 text-volt" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Check later trains on NTES</span>
            <span className="block text-sm text-muted-foreground">Indian Railways&apos; official running and timetable enquiry. Opens in a new tab.</span>
          </span>
          <ExternalLink className="size-4 shrink-0 text-muted-foreground" />
        </a>
        <button
          type="button"
          onClick={() => {
            onOpenChange(false);
            ui.setFocusJourneyId(j.id);
            ui.setAssistantOpen(true);
            void sendChat(j.id, "What should I do now?");
          }}
          className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface p-4 text-left transition hover:border-volt/40 hover:bg-surface-hover active:scale-[0.99]"
        >
          <BotMessageSquare className="mt-0.5 size-5 shrink-0 text-volt" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Ask the assistant what to do</span>
            <span className="block text-sm text-muted-foreground">It explains your options from this journey&apos;s numbers.</span>
          </span>
        </button>
        <Link
          href={`/journeys/new/?like=${j.id}`}
          onClick={() => onOpenChange(false)}
          className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4 transition hover:border-volt/40 hover:bg-surface-hover active:scale-[0.99]"
        >
          <PlusCircle className="mt-0.5 size-5 shrink-0 text-volt" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Watch a backup connection</span>
            <span className="block text-sm text-muted-foreground">
              Starts a new journey with your first train and {j.transferStation.name} filled in. Just add the later train.
            </span>
          </span>
        </Link>
        <p className="mt-1 rounded-lg bg-navy-900 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          Keep your ticket. If a delay on train {j.firstTrain.number} makes you miss the connection, the refund (TDR) rules on your booking decide
          what you can claim.
        </p>
      </div>
    </Sheet>
  );
}

/* The summary ----------------------------------------------------------------------- */

function Fact({ label, children, tone }: { label: string; children: React.ReactNode; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-mono text-2xl font-bold tabular leading-tight sm:text-3xl" style={tone ? { color: tone } : undefined}>
        {children}
      </dd>
    </div>
  );
}

const EXPLAIN_ICON = { train: Clock4, departure: Clock4, walk: Footprints, margin: ShieldCheck } as const;

/**
 * "Will I catch my connecting train?" answered first: status, the two times
 * that matter, one sentence and three plain reasons. Everything the engine
 * used sits under "Why is my connection at risk?".
 */
export function ConnectionSummary({
  journey: j,
  assessment: a,
  now,
  context = "detail",
  className,
}: {
  journey: Journey;
  assessment: RiskAssessment;
  now: number;
  /** On the overview the safe-state action opens the journey; on the journey page it opens the assistant. */
  context?: "overview" | "detail";
  className?: string;
}) {
  const ui = useUI();
  const [openWhy, setOpenWhy] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const v = connectionVerdict(a);
  const reasons = explainConnection(j, a);
  const color = RISK_COLOR[a.state];
  const status = PASSENGER_STATUS[a.state];
  const alt = needsAlternative(a.state);
  const limits = freshnessLimits(a.checkIntervalMinutes);

  return (
    <section aria-labelledby={`summary-${j.id}`} className={cn("relative", className)}>
      <div className="flex flex-wrap items-center gap-3">
        <RiskIndicator state={a.state} uncertain={a.uncertain} />
        <span className="text-xs text-muted-foreground">
          {a.arrival.basis === "observed" ? `Updated ${formatRelative(new Date(now - (a.dataAgeMinutes ?? 0) * 60_000).toISOString(), now)}` : "No running status yet"}
        </span>
      </div>

      <h2 id={`summary-${j.id}`} className="sr-only">
        Will I catch my connecting train?
      </h2>
      <AnimatePresence mode="wait" initial={false}>
        <motion.p
          key={a.state}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.3, ease: EASE_OUT }}
          className="mt-3 max-w-[40ch] text-2xl font-extrabold leading-tight tracking-[-0.015em] sm:text-[1.75rem] sm:leading-[2.1rem]"
        >
          {status.message}
        </motion.p>
      </AnimatePresence>

      <dl className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Fact label={a.planningArrival === "expected" ? "Expected arrival" : "Latest likely arrival"}>
          <motion.span key={v.planningArrival} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="inline-block">
            {formatTime(v.planningArrival)}
          </motion.span>
        </Fact>
        <Fact label="Next train departs">{formatTime(j.secondTrain.scheduledDeparture)}</Fact>
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <dt className="text-xs text-muted-foreground">{v.slack < 0 ? "You'd be late by" : a.bufferMinutes < 0 ? "Time on the platform" : "Time to spare"}</dt>
          <dd className="mt-0.5 font-mono text-2xl font-bold tabular leading-tight sm:text-3xl" style={{ color }}>
            <AnimatedNumber value={v.slack < 0 ? -v.slack : a.bufferMinutes < 0 ? v.slack : a.bufferMinutes} /> <span className="text-base">min</span>
          </dd>
        </div>
      </dl>

      <p className="mt-4 text-base leading-relaxed">
        <span className="font-semibold" style={{ color }}>
          {v.sentence}
        </span>{" "}
        {v.caveat ? <span className="text-muted-foreground">{v.caveat}</span> : null}
      </p>

      <div className="mt-5 rounded-xl border border-border bg-navy-950/40 px-4 pb-3 pt-4">
        <ConnectionGap journey={j} assessment={a} />
      </div>

      <motion.ul initial="hidden" animate="show" variants={{ show: { transition: { staggerChildren: 0.06 } } }} className="mt-5 flex flex-col gap-2.5">
        {reasons.map((r) => {
          const Icon = EXPLAIN_ICON[r.key];
          return (
            <motion.li key={r.key} variants={{ hidden: { opacity: 0, x: -8 }, show: { opacity: 1, x: 0 } }} className="flex gap-3 text-[0.9375rem] leading-relaxed">
              <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-signal-tint text-volt">
                <Icon className="size-3.5" />
              </span>
              <span className="min-w-0">
                {r.text}
                {r.key === "walk" ? (
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                    Arrive on <Platform value={a.currentArrivalPlatform} /> <ArrowRight className="size-3.5" /> leave from <Platform value={a.currentDeparturePlatform} />
                  </span>
                ) : null}
              </span>
            </motion.li>
          );
        })}
      </motion.ul>

      <div className="mt-6 flex flex-wrap gap-2">
        {alt ? (
          <Button size="lg" onClick={() => setFindOpen(true)} className="bg-[color:var(--status-risk)] text-white shadow-none hover:bg-[#9a3412]">
            <Route /> Find another connection
          </Button>
        ) : context === "overview" ? (
          <Button asChild size="lg">
            <Link href={`/journeys/detail/?id=${j.id}`}>
              View journey details <ArrowRight />
            </Link>
          </Button>
        ) : (
          <Button
            size="lg"
            onClick={() => {
              ui.setFocusJourneyId(j.id);
              ui.setAssistantOpen(true);
            }}
          >
            <BotMessageSquare /> Ask about this journey
          </Button>
        )}
        {alt && context === "overview" ? (
          <Button asChild size="lg" variant="secondary">
            <Link href={`/journeys/detail/?id=${j.id}`}>View journey details</Link>
          </Button>
        ) : null}
      </div>

      {/* Progressive disclosure: the engineering, one tap away */}
      <div className="mt-6 overflow-hidden rounded-xl border border-border">
        <button
          type="button"
          onClick={() => setOpenWhy((o) => !o)}
          aria-expanded={openWhy}
          aria-controls={`why-${j.id}`}
          className="flex w-full cursor-pointer items-center justify-between gap-3 bg-navy-900/60 px-4 py-3 text-left text-sm font-semibold transition hover:bg-surface-hover"
        >
          {a.state === "AT_RISK" || a.state === "CRITICAL" ? "Why is my connection at risk?" : "How did we work this out?"}
          <ChevronDown className={cn("size-4 transition-transform duration-300", openWhy && "rotate-180")} />
        </button>
        <AnimatePresence initial={false}>
          {openWhy ? (
            <motion.div id={`why-${j.id}`} key="why" variants={expand} initial="collapsed" animate="open" exit="collapsed" className="overflow-hidden">
              <div className="flex flex-col gap-5 border-t border-border p-4">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
                  {[
                    ["Scheduled arrival", formatTime(a.arrival.scheduled)],
                    ["Predicted arrival", formatTime(a.arrival.expected)],
                    ["Train delay", a.arrival.basis === "observed" ? `${signedMinutes(a.arrival.delayMinutes)} min` : "no update yet"],
                    ["Second train departs", formatTime(j.secondTrain.scheduledDeparture)],
                    ["Platform change", `${a.transfer.minutes} min${a.transfer.uncertain ? " (longest likely)" : ""}`],
                    ["Safety margin", `${a.safetyBufferMinutes} min`],
                    ["Likely arrival range", `${formatTime(a.arrival.earliest)} to ${formatTime(a.arrival.latest)}`],
                    ["Last updated", a.dataAgeMinutes === null ? "no update yet" : `${a.dataAgeMinutes} min ago`],
                    ["Confidence", `${CONFIDENCE_LABEL[a.confidence]}, data ${a.freshness === "FRESH" ? "fresh" : a.freshness === "AGING" ? "ageing" : "stale"}`],
                  ].map(([k, val]) => (
                    <div key={k}>
                      <dt className="text-xs text-muted-foreground">{k}</dt>
                      <dd className="font-mono tabular">{val}</dd>
                    </div>
                  ))}
                </dl>
                <div className="rounded-lg bg-navy-950/60 p-3 font-mono text-xs leading-relaxed tabular text-muted-foreground">
                  <p className="mb-1 font-sans text-xs font-semibold text-foreground">Connection calculation</p>
                  {formatTime(j.secondTrain.scheduledDeparture)} departure − {formatTime(v.planningArrival)} {a.planningArrival === "expected" ? "expected" : "latest likely"} arrival ={" "}
                  {Math.round((Date.parse(j.secondTrain.scheduledDeparture) - Date.parse(v.planningArrival)) / 60_000)} min
                  <br />− {a.transfer.minutes} min platform change − {a.safetyBufferMinutes} min margin ={" "}
                  <span style={{ color }}>
                    {a.bufferMinutes} min {a.bufferMinutes < 0 ? "short" : "spare"}
                  </span>
                </div>
                <div>
                  <p className="mb-3 text-xs font-semibold text-muted-foreground">Likely arrival window against the departure</p>
                  <ConnectionTimeline journey={j} assessment={a} now={now} />
                  <div className="mt-3">
                    <TimelineLegend uncertain={a.transfer.uncertain} />
                  </div>
                </div>
                <ul className="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
                  {a.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                  <li>
                    Data counts as fresh under {limits.fresh} min old and stale after {limits.aging} min; we check every {a.checkIntervalMinutes} min at this
                    stage. Status levels: clear at {DEFAULT_ENGINE_CONFIG.risk.clearMinBuffer}+ min spare, watch from {DEFAULT_ENGINE_CONFIG.risk.watchMinBuffer}, at
                    risk from {DEFAULT_ENGINE_CONFIG.risk.atRiskMinBuffer}, critical below that. The arrival window is{" "}
                    {formatDuration((Date.parse(a.arrival.latest) - Date.parse(a.arrival.earliest)) / 60_000)} wide.
                  </li>
                </ul>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <FindAnotherConnection journey={j} open={findOpen} onOpenChange={setFindOpen} />
    </section>
  );
}
