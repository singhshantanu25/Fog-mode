"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BellRing, PauseCircle } from "lucide-react";
import {
  assessRisk,
  emptyAlertMemory,
  evaluateAlerts,
  findStation,
  type AlertMemory,
  type Journey,
  type TrainObservation,
} from "@fog-mode/shared";
import { ConnectionGap, RiskIndicator } from "@/components/journey/connection-summary";
import { RISK_COLOR, SignalHead } from "@/components/signal/signal";
import { formatTime } from "@/lib/format";
import { PASSENGER_STATUS, connectionVerdict } from "@/lib/passenger";

/* A fixed, simulated example: 06:10 IST, 35 min before arrival. */
const NOW = "2026-12-18T00:40:00.000Z";
const JOURNEY: Journey = {
  id: "landing_demo",
  firstTrain: {
    number: "12417",
    name: "Prayagraj Express",
    boardingStation: { code: "NDLS", name: "New Delhi" },
    scheduledArrival: "2026-12-18T01:15:00.000Z",
  },
  transferStation: { code: "PRYJ", name: "Prayagraj Jn" },
  secondTrain: {
    number: "15159",
    name: "Sarnath Express",
    destination: { code: "BSB", name: "Varanasi Jn" },
    scheduledDeparture: "2026-12-18T02:05:00.000Z",
  },
  expectedArrivalPlatform: "4",
  expectedDeparturePlatform: "7",
  preferences: {
    stepFree: false,
    walkingPace: "normal",
    safetyBufferMinutes: 5,
    notifications: { emailEnabled: true, email: "demo@example.com", smsEnabled: false, smsConsent: false },
  },
  status: "MONITORING",
  createdAt: NOW,
  updatedAt: NOW,
  isDemo: true,
};
const LAYOUT = findStation("PRYJ");

function observation(delay: number, age: number): TrainObservation {
  const at = new Date(Date.parse(NOW) - age * 60_000).toISOString();
  return {
    observationId: `demo_${delay}_${age}`,
    journeyId: JOURNEY.id,
    kind: "ARRIVAL_STATUS",
    trainNumber: "12417",
    stationCode: "PRYJ",
    delayMinutes: delay,
    observedAt: at,
    receivedAt: at,
    dataSource: "DEMO_SIMULATOR",
  };
}

export function HeroDemo() {
  const [delay, setDelay] = useState(24);
  const [age, setAge] = useState(2);
  const memory = useRef<AlertMemory | null>(null);
  const [decision, setDecision] = useState<{ sent: boolean; text: string } | null>(null);

  const assessment = useMemo(
    () =>
      assessRisk({
        journey: JOURNEY,
        observations: [observation(delay, age)],
        layout: LAYOUT,
        now: NOW,
        previousState: memory.current?.lastState ?? null,
      }),
    [delay, age],
  );

  useEffect(() => {
    const result = evaluateAlerts({
      journey: JOURNEY,
      assessment,
      memory: memory.current ?? emptyAlertMemory(),
      now: NOW,
      trigger: "observation",
    });
    const first = memory.current === null;
    memory.current = result.memory;
    if (first) return;
    const sent = result.decisions.find((d) => d.notify);
    const held = result.decisions[0];
    if (sent) setDecision({ sent: true, text: `Alert sent: ${sent.title}. ${sent.message}` });
    else if (held) setDecision({ sent: false, text: held.reason });
  }, [assessment]);

  // One orchestrated moment: updates go quiet and the window widens.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const steps = [5, 9, 13, 17, 21];
    const timers = steps.map((a, i) => window.setTimeout(() => setAge(a), 1100 + i * 520));
    return () => timers.forEach(window.clearTimeout);
  }, []);

  const verdict = connectionVerdict(assessment);

  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-navy-850/80 text-rail-foreground shadow-float backdrop-blur-xl">
      <div className="flex items-center justify-between border-b border-rail-border px-5 py-3 text-sm">
        <span className="font-semibold">
          <span className="font-mono tabular">12417</span> into Prayagraj Jn, then <span className="font-mono tabular">15159</span>
        </span>
        <span className="rounded-full bg-[#2b2550] px-2.5 py-0.5 text-xs font-semibold text-[#cfc4ff]">Simulated example</span>
      </div>

      <div className="px-5 pb-2 pt-5" aria-live="polite">
        <div className="flex items-center gap-3">
          <SignalHead state={assessment.state} size="sm" dimmed={assessment.uncertain} />
          <RiskIndicator state={assessment.state} uncertain={assessment.uncertain} />
        </div>
        <p className="mt-3 text-xl font-extrabold leading-snug tracking-[-0.015em]">{PASSENGER_STATUS[assessment.state].message}</p>
        <dl className="mt-4 grid grid-cols-2 gap-4">
          <div>
            <dt className="text-xs text-rail-muted">{assessment.planningArrival === "expected" ? "Expected arrival" : "Latest likely arrival"}</dt>
            <dd className="font-mono text-2xl font-bold tabular">{formatTime(verdict.planningArrival)}</dd>
          </div>
          <div>
            <dt className="text-xs text-rail-muted">Next train departs</dt>
            <dd className="font-mono text-2xl font-bold tabular">{formatTime(JOURNEY.secondTrain.scheduledDeparture)}</dd>
          </div>
        </dl>
        <p className="mt-3 text-sm font-semibold" style={{ color: RISK_COLOR[assessment.state] }}>
          {verdict.sentence}
        </p>
      </div>

      <div className="px-5 pb-5 pt-3">
        <ConnectionGap journey={JOURNEY} assessment={assessment} />
      </div>

      <div className="grid gap-5 border-t border-rail-border bg-night-950/40 px-5 py-4 sm:grid-cols-2">
        <label className="flex flex-col gap-2 text-sm">
          <span className="flex justify-between">
            <span className="text-rail-muted">Reported delay</span>
            <span className="font-mono font-bold tabular">{delay} min</span>
          </span>
          <input
            type="range"
            min={0}
            max={60}
            value={delay}
            onChange={(e) => setDelay(Number(e.target.value))}
            className="h-2 cursor-pointer accent-[var(--lamp-yellow)]"
          />
        </label>
        <label className="flex flex-col gap-2 text-sm">
          <span className="flex justify-between">
            <span className="text-rail-muted">Since last update</span>
            <span className="font-mono font-bold tabular">{age} min</span>
          </span>
          <input
            type="range"
            min={0}
            max={40}
            value={age}
            onChange={(e) => setAge(Number(e.target.value))}
            className="h-2 cursor-pointer accent-[var(--lamp-yellow)]"
          />
        </label>
        <p className="flex min-h-10 items-start gap-2 text-sm sm:col-span-2" aria-live="polite">
          {decision ? (
            <>
              {decision.sent ? (
                <BellRing className="mt-0.5 size-4 shrink-0 text-lamp-yellow" />
              ) : (
                <PauseCircle className="mt-0.5 size-4 shrink-0 text-rail-muted" />
              )}
              <span className={decision.sent ? "text-rail-foreground" : "text-rail-muted"}>{decision.text}</span>
            </>
          ) : (
            <span className="text-rail-muted">Move the sliders to see when Fog Mode would alert you, and when it would hold back.</span>
          )}
        </p>
      </div>
    </div>
  );
}
