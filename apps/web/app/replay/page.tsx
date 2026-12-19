"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, BellRing, Calculator, History, Pause, Play, RotateCcw, Search, TrainFront } from "lucide-react";
import { BrandLockup } from "@/components/layout/logo";
import { RISK_META, SignalHead } from "@/components/signal/signal";
import { Button } from "@/components/ui/button";
import { REPLAY, bufferText, type ReplayStep } from "@/lib/replay-data";
import { cn } from "@/lib/utils";

const ICON: Record<ReplayStep["kind"], typeof TrainFront> = {
  update: TrainFront,
  risk: Calculator,
  search: Search,
  alert: BellRing,
};

const STEP_MS = 3200;

export default function ReplayPage() {
  const steps = REPLAY.steps as readonly ReplayStep[];
  const last = steps.length - 1;
  // Opens on how the night ended; Play runs it from the first update.
  const [index, setIndex] = useState(last);
  const [playing, setPlaying] = useState(false);
  const [played, setPlayed] = useState(false);

  useEffect(() => {
    if (!playing) return;
    if (index >= last) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(() => setIndex((i) => Math.min(last, i + 1)), STEP_MS);
    return () => window.clearTimeout(t);
  }, [playing, index, last]);

  const step = steps[Math.min(index, last)]!;
  const v = step.view;

  const play = () => {
    if (index >= last) setIndex(0);
    setPlayed(true);
    setPlaying(true);
  };

  return (
    <div className="min-h-dvh bg-background">
      <header className="mx-auto flex w-full max-w-[1180px] items-center justify-between gap-4 px-5 py-5 sm:px-8">
        <Link href="/" aria-label="Fog Mode home" className="inline-flex rounded-lg">
          <BrandLockup size="sm" />
        </Link>
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
            <Link href="/login/">Sign in</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/signup/">Create account</Link>
          </Button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1180px] px-5 pb-16 sm:px-8">
        <p className="inline-flex items-center gap-2 rounded-full border border-border bg-white px-3 py-1 text-xs font-semibold text-charcoal-700">
          <History className="size-3.5" aria-hidden />
          Replay of real data from {REPLAY.dateLabel}. Nothing here is live.
        </p>
        <h1 className="mt-4 font-display text-[2.1rem] font-bold leading-[1.08] tracking-[-0.015em] sm:text-[2.7rem]">See Fog Mode in action</h1>
        <p className="mt-3 max-w-2xl text-base leading-relaxed text-muted-foreground">
          One real journey Fog Mode watched overnight: train <span className="font-mono tabular text-foreground">{REPLAY.first.number}</span>, a change at{" "}
          {REPLAY.interchange.name}, then <span className="font-mono tabular text-foreground">{REPLAY.second.number}</span> to {REPLAY.destination.name}. Every time
          and number below was recorded by the deployed backend from RailRadar, an independent service. This page only plays it back.
        </p>

        {/* Player controls */}
        <div className="mt-7 flex flex-wrap items-center gap-3">
          {playing ? (
            <Button variant="secondary" onClick={() => setPlaying(false)}>
              <Pause /> Pause
            </Button>
          ) : (
            <Button onClick={play}>
              <Play /> {!played ? "Play the night from 02:48" : index >= last ? "Play again" : "Resume"}
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={() => {
              setPlaying(false);
              setPlayed(true);
              setIndex(0);
            }}
            disabled={index === 0 && !playing}
          >
            <RotateCcw /> Go to the start
          </Button>
          <p className="text-sm text-muted-foreground">
            Step {index + 1} of {steps.length}
          </p>
        </div>

        <div className="mt-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)]">
          {/* The connection at this step */}
          <section aria-label="The connection at this point" className="rounded-[18px] border border-border bg-white p-5 shadow-[0_1px_2px_rgb(28_29_31/0.05)] sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-mono text-sm tabular text-muted-foreground">
                {step.approx ? "About " : ""}
                {step.at} IST, {REPLAY.dateLabel}
              </p>
              {v.state ? (
                <span className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-semibold", RISK_META[v.state].tint, RISK_META[v.state].border, RISK_META[v.state].text)}>
                  {RISK_META[v.state].label}
                </span>
              ) : (
                <span className="rounded-full bg-paper-200 px-3 py-1 text-sm font-semibold text-charcoal-700">Not worked out yet</span>
              )}
            </div>

            <div className="mt-5 flex items-start gap-4">
              {v.state ? <SignalHead state={v.state} size="md" /> : null}
              <div className="min-w-0">
                <p className="text-2xl font-extrabold leading-tight tracking-[-0.015em] sm:text-[1.7rem]">
                  {v.bufferMinutes === null
                    ? "A new running update for 15030"
                    : v.bufferMinutes < 0
                      ? "You'd likely miss 22490"
                      : "You should make 22490"}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {v.bufferMinutes === null
                    ? "The risk engine runs on it next."
                    : `${bufferText(v.bufferMinutes)} after a ${REPLAY.transferMinutes} min change and ${REPLAY.safetyMinutes} min safety margin.`}
                </p>
              </div>
            </div>

            <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-muted-foreground">15030 at Lucknow</dt>
                <dd className="font-mono text-2xl font-bold tabular">{v.expectedArrival}</dd>
                <dd className="text-xs font-semibold text-critical">{v.firstDelay} min late</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">22490 leaves</dt>
                <dd className="font-mono text-2xl font-bold tabular">{REPLAY.second.departs}</dd>
                <dd className="text-xs text-muted-foreground">timetable time</dd>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <dt className="text-xs text-muted-foreground">Connection</dt>
                <dd className={cn("font-mono text-2xl font-bold tabular", v.bufferMinutes !== null && v.bufferMinutes < 0 && "text-critical")}>
                  {v.bufferMinutes === null ? "..." : `${v.bufferMinutes} min`}
                </dd>
                <dd className="text-xs text-muted-foreground">{v.bufferMinutes === null ? "waiting" : v.bufferMinutes < 0 ? "short" : "spare"}</dd>
              </div>
            </dl>

            <ul className="mt-6 divide-y divide-border rounded-lg border border-border bg-paper-50/70 text-[0.82rem] text-charcoal-700">
              <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2">
                <span className="font-mono font-semibold text-foreground tabular">{REPLAY.first.number}</span>
                {v.firstLabel === "Live" ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-clear-tint px-2 py-0.5 text-[11px] font-semibold text-clear">
                    <span aria-hidden className="size-1.5 rounded-full bg-clear" /> Live
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full bg-watch-tint px-2 py-0.5 text-[11px] font-semibold text-watch">Recent</span>
                )}
                <span>
                  {v.firstDelay} min late · RailRadar update {v.firstUpdate} IST, {v.firstUpdateAge}
                </span>
              </li>
              <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2">
                <span className="font-mono font-semibold text-foreground tabular">{REPLAY.second.number}</span>
                <span className="inline-flex items-center rounded-full bg-critical-tint px-2 py-0.5 text-[11px] font-semibold text-critical">Stale</span>
                <span>Last real update {REPLAY.second.lastUpdate}, so its timetable time is used</span>
              </li>
            </ul>

            {v.showAlternatives ? (
              <div className="mt-7">
                <h2 className="text-base font-bold">Later trains to Varanasi found by the search</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Earliest you could board: <span className="font-mono tabular text-foreground">{REPLAY.earliestBoard}</span>. Timetable times, not live. Seats and tickets
                  were not checked.
                </p>
                <ol className="mt-3 divide-y divide-border rounded-lg border border-border">
                  {REPLAY.options.map((o, i) => (
                    <li key={o.legs.map((l) => l.train).join("-")} className={cn("grid grid-cols-[1.6rem_minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2.5 text-sm", i === 0 && "bg-clear-tint/60")}>
                      <span className="font-mono text-xs font-semibold tabular text-muted-foreground">{i + 1}</span>
                      <span className="min-w-0">
                        {o.legs.map((l, k) => (
                          <span key={l.train} className="block">
                            <span className="font-mono font-semibold tabular">{l.train}</span>
                            {"name" in l && l.name ? <span className="text-muted-foreground"> {l.name}</span> : null}
                            <span className="text-muted-foreground">
                              {" "}
                              {l.from} <span className="font-mono tabular text-foreground">{l.dep}</span> to {l.to}{" "}
                              <span className="font-mono tabular text-foreground">{l.arr}</span>
                              {k === 0 && o.legs.length > 1 ? ", then" : ""}
                            </span>
                          </span>
                        ))}
                      </span>
                      <span className="text-right">
                        <span className="block font-mono font-semibold tabular">
                          {o.expectedArrival}
                          {"nextDay" in o && o.nextDay ? <span className="text-xs font-normal text-muted-foreground"> +1</span> : null}
                        </span>
                        <span className="block text-[11px] text-muted-foreground">expected</span>
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="mt-2 text-xs text-muted-foreground">Expected arrival at Varanasi is RailRadar&apos;s estimate at the time of the search.</p>
              </div>
            ) : null}
          </section>

          {/* What happened, in order */}
          <section aria-label="What happened" className="rounded-[18px] border border-border bg-white p-5 sm:p-6">
            <h2 className="text-base font-bold">What happened</h2>
            <ol className="mt-4 flex flex-col">
              {steps.map((s, i) => {
                const Icon = ICON[s.kind];
                const done = i <= index;
                return (
                  <li key={`${s.at}-${s.title}`} className="relative pb-5 pl-11 last:pb-0">
                    {i < last ? <span aria-hidden className={cn("absolute left-[15px] top-8 h-[calc(100%-2rem)] w-px", done && i < index ? "bg-signal" : "bg-border")} /> : null}
                    <button
                      type="button"
                      onClick={() => {
                        setPlaying(false);
                        setIndex(i);
                      }}
                      aria-current={i === index ? "step" : undefined}
                      className={cn(
                        "absolute left-0 top-0 grid size-8 cursor-pointer place-items-center rounded-full border transition-colors",
                        i === index ? "border-signal bg-signal text-white" : done ? "border-signal/50 bg-signal/10 text-signal" : "border-border bg-paper-50 text-muted-foreground",
                      )}
                      aria-label={`Go to ${s.at} ${s.title}`}
                    >
                      <Icon className="size-4" aria-hidden />
                    </button>
                    <p className={cn("text-sm font-semibold", !done && "text-muted-foreground")}>
                      <span className="font-mono tabular">
                        {s.approx ? "~" : ""}
                        {s.at}
                      </span>{" "}
                      {s.title}
                    </p>
                    {done ? <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{s.body}</p> : null}
                  </li>
                );
              })}
            </ol>
          </section>
        </div>

        <section className="mt-10 rounded-[18px] border border-border bg-surface p-5 text-sm leading-relaxed text-muted-foreground sm:p-6">
          <h2 className="text-base font-bold text-foreground">About this replay</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Recorded on {REPLAY.dateLabel} by Fog Mode on AWS. The times marked ~ are known to the minute from a screenshot of the live site.</li>
            <li>15030&apos;s delay came from RailRadar&apos;s running updates. 22490&apos;s last RailRadar update was {REPLAY.second.lastUpdateAge}, so Fog Mode planned on its timetable departure.</li>
            <li>The later-train search used one call to RailRadar&apos;s journey planner. Its times are timetable times; seats and tickets were not checked.</li>
            <li>RailRadar is not Indian Railways. Always check NTES or the station before you act.</li>
          </ul>
        </section>

        <div className="mt-8 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <Button asChild size="lg">
            <Link href="/signup/">
              Watch your own journey <ArrowRight />
            </Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
            <a href="/demo/">Try the interactive demo</a>
          </Button>
        </div>
      </main>
    </div>
  );
}
