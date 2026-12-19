import Link from "next/link";
import { LandingAccountLink } from "@/components/auth/landing-account-link";
import { ArrowUpDown, CloudFog, Hourglass } from "lucide-react";
import type { RiskState } from "@fog-mode/shared";
import { apiModeFromEnv } from "@/services/api";
import { Wordmark } from "@/components/layout/app-shell";
import { HeroDemo } from "@/components/landing/hero-demo";
import { Reveal } from "@/components/landing/reveal";
import { HeroRailway } from "@/components/landing/hero-railway";
import { OverviewPreview } from "@/components/landing/overview-preview";
import { SessionLink } from "@/components/landing/session-link";
import { RISK_META, SignalHead } from "@/components/signal/signal";
import { Button } from "@/components/ui/button";

const PROBLEMS = [
  {
    icon: Hourglass,
    lead: "Delays grow overnight.",
    body: "In December and January fog, a train running ten minutes late at midnight can be an hour late by dawn, long after you last checked.",
  },
  {
    icon: CloudFog,
    lead: "Updates go quiet.",
    body: "Running status can lag or skip stations. The delay you last saw may be half an hour old, and nothing tells you so.",
  },
  {
    icon: ArrowUpDown,
    lead: "Platforms change late.",
    body: "A move from platform 4 to platform 8 can double the walk, and with luggage, stairs and a festive crowd, minutes matter.",
  },
];

const STEPS = [
  {
    title: "Add both trains",
    body: "Train numbers, the station where you change and when the second train leaves. Platforms too, if you know them.",
  },
  {
    title: "We check more often as it gets close",
    body: "Every 30 minutes when you're more than 6 hours away, every 15 within 6 hours, every 5 within 2 hours, and every 2 in the last half hour.",
  },
  {
    title: "We estimate a window, not a single time",
    body: "When updates are old the arrival window widens, and the walk is worked out platform to platform for your pace.",
  },
  {
    title: "You hear about it only when it changes",
    body: "Alerts go out when the risk moves, with a cooldown, so you aren't buzzed for every extra minute of delay.",
  },
];

const STATES: RiskState[] = ["CLEAR", "WATCH", "AT_RISK", "CRITICAL"];

export default function LandingPage() {
  return (
    <div className="min-h-dvh bg-background">
      <header className="mx-auto flex h-16 max-w-[1240px] items-center justify-between px-5 sm:px-8">
        <Link href="/" aria-label="Fog Mode home">
          <Wordmark tone="ink" />
        </Link>
        <nav aria-label="Site" className="flex items-center gap-1 sm:gap-2">
          <a href="#how" className="hidden rounded-md px-3 py-2 text-sm font-medium hover:bg-surface-hover sm:block">
            How it works
          </a>
          <a href="#signals" className="hidden rounded-md px-3 py-2 text-sm font-medium hover:bg-surface-hover sm:block">
            Risk states
          </a>
          <a href="#architecture" className="hidden rounded-md px-3 py-2 text-sm font-medium hover:bg-surface-hover md:block">
            Architecture
          </a>
          <a href="/replay/" className="hidden rounded-md px-3 py-2 text-sm font-medium hover:bg-surface-hover sm:block">
            See it in action
          </a>
          <LandingAccountLink />
        </nav>
      </header>

      <main>
        <section className="mx-auto grid max-w-[1240px] items-center gap-10 px-5 pb-4 pt-8 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,36rem)] lg:gap-14 lg:pb-6 lg:pt-14">
          <Reveal className="max-w-xl">
            <h1 className="font-display text-[2.6rem] font-bold leading-[1.03] tracking-[-0.015em] sm:text-[3.3rem] lg:text-[3.7rem]">
              Never Miss
              <br />
              Your Next Train<span className="text-signal">.</span>
            </h1>
            <p className="mt-5 max-w-[34rem] text-lg leading-relaxed text-muted-foreground">
              Real-time tracking, smart risk analysis, and timely alerts for your train connections. Fog Mode watches your first train, works out
              how long the platform change really takes, and tells you when your connecting train is at risk, while there&apos;s still time to act.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <SessionLink
                size="lg"
                signedIn={{ href: "/journeys/new/", label: "Plan a journey" }}
                signedOut={{ href: "/demo/", label: "Try the demo" }}
              />
              <Button asChild size="lg" variant="secondary">
                <a href="/replay/">See it in action</a>
              </Button>
            </div>
            <p className="mt-6 text-sm text-muted-foreground">
              &quot;See it in action&quot; replays one real journey Fog Mode watched on 20 Dec 2026. The example on this page is the{" "}
              <a href="/demo/" className="font-medium text-foreground underline underline-offset-2">
                demo journey
              </a>
              , with invented trains 00001 and 00002. Journeys you add are watched with live updates from RailRadar, an independent service, not Indian Railways.
            </p>
          </Reveal>
          <Reveal delay={0.15}>
            <HeroDemo />
          </Reveal>
        </section>
        <HeroRailway />

        <section aria-labelledby="problem-title" className="border-y border-border bg-surface">
          <div className="mx-auto grid max-w-[1240px] gap-10 px-5 py-16 sm:px-8 lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-16 lg:py-20">
            <div>
              <h2 id="problem-title" className="text-3xl font-extrabold leading-tight tracking-[-0.02em]">
                Fog breaks connections in three ways at once
              </h2>
              <p className="mt-3 text-base leading-relaxed text-muted-foreground">
                Checking running status tells you how late the train is. It doesn&apos;t tell you whether you&apos;ll make the next one.
              </p>
            </div>
            <ul className="divide-y divide-border">
              {PROBLEMS.map((p) => (
                <li key={p.lead} className="grid gap-2 py-5 first:pt-0 last:pb-0 sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-8">
                  <p className="flex items-center gap-2.5 text-lg font-bold">
                    <p.icon className="size-5 text-night-700" />
                    {p.lead}
                  </p>
                  <p className="text-base leading-relaxed text-muted-foreground">{p.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="how" aria-labelledby="how-title" className="mx-auto max-w-[1240px] scroll-mt-8 px-5 py-16 sm:px-8 lg:py-24">
          <h2 id="how-title" className="max-w-2xl text-3xl font-extrabold leading-tight tracking-[-0.02em]">
            How Fog Mode decides when to tell you
          </h2>
          <ol className="mt-10 grid gap-x-10 gap-y-8 md:grid-cols-2 xl:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="relative border-t-2 border-foreground pt-4">
                <span className="font-mono text-sm font-bold tabular text-muted-foreground">Step {i + 1}</span>
                <h3 className="mt-1 text-lg font-bold leading-snug">{s.title}</h3>
                <p className="mt-2 text-base leading-relaxed text-muted-foreground">{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="signals" aria-labelledby="signals-title" className="scroll-mt-8 bg-rail text-rail-foreground">
          <div className="mx-auto max-w-[1240px] px-5 py-16 sm:px-8 lg:py-20">
            <div className="grid gap-10 lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-16">
              <div>
                <h2 id="signals-title" className="text-3xl font-extrabold leading-tight tracking-[-0.02em]">
                  Read your connection like a signal
                </h2>
                <p className="mt-3 text-base leading-relaxed text-rail-muted">
                  Four states, shown with the same lamp aspects drivers see on Indian Railways. The number of lamps tells you the state even
                  without colour.
                </p>
              </div>
              <ul className="grid grid-cols-2 gap-x-6 gap-y-10 md:grid-cols-4">
                {STATES.map((s) => (
                  <li key={s} className="flex flex-col items-start">
                    <SignalHead state={s} size="lg" />
                    <p className="mt-4 text-lg font-bold">{RISK_META[s].label}</p>
                    <p className="text-sm text-rail-muted">{RISK_META[s].aspect}</p>
                    <p className="mt-2 text-sm leading-relaxed text-rail-foreground/85">{RISK_META[s].meaning}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section id="architecture" aria-labelledby="arch-title" className="scroll-mt-8 border-b border-border bg-surface">
          <div className="mx-auto max-w-[1240px] px-5 py-16 sm:px-8 lg:py-20">
            <div className="flex flex-col gap-8">
              <div className="max-w-3xl">
                <h2 id="arch-title" className="text-3xl font-extrabold leading-tight tracking-[-0.02em]">
                  Built serverless on AWS
                </h2>
                <p className="mt-3 text-base leading-relaxed text-muted-foreground">
                  Every 2 minutes a scheduler picks only the journeys due for a check. Each step, from fetching the running update to sending the email,
                  is its own Lambda joined by an EventBridge bus, so one slow step never blocks the rest.
                </p>
                <ul className="mt-5 grid gap-2 text-sm leading-relaxed text-muted-foreground md:grid-cols-3 md:gap-6">
                  <li>
                    <span className="font-semibold text-foreground">Quota-aware:</span> RailRadar calls are counted before they&apos;re made.
                  </li>
                  <li>
                    <span className="font-semibold text-foreground">Safe failures:</span> failed events wait in an SQS dead-letter queue with an alarm.
                  </li>
                  <li>
                    <span className="font-semibold text-foreground">Gemini explains, never decides:</span> risk comes from the rules engine.
                  </li>
                </ul>
              </div>
              <div className="overflow-x-auto rounded-2xl border border-border bg-white p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/architecture.svg"
                  alt="Fog Mode on AWS: Amplify, API Gateway with Cognito, Lambda, DynamoDB, EventBridge Scheduler and bus, SNS email, SQS dead-letter queue, SSM, Gemini and RailRadar"
                  width={1220}
                  height={680}
                  loading="lazy"
                  className="h-auto w-full min-w-[720px]"
                />
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="preview-title" className="mx-auto max-w-[1240px] px-5 py-16 sm:px-8 lg:py-24">
          <div className="grid gap-10 lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-16">
            <div>
              <h2 id="preview-title" className="text-3xl font-extrabold leading-tight tracking-[-0.02em]">
                Every connection on one screen
              </h2>
              <p className="mt-3 text-base leading-relaxed text-muted-foreground">
                The one that needs you comes first. Each shows spare time, how fresh the data is, and what to do next.
              </p>
              <SessionLink
                variant="secondary"
                className="mt-6"
                signedIn={{ href: "/dashboard/", label: "Open the overview" }}
                signedOut={{ href: "/demo/", label: "Open the demo overview" }}
              />
            </div>
            <OverviewPreview />
          </div>
        </section>

        <section className="border-t border-border bg-surface">
          <div className="mx-auto flex max-w-[1240px] flex-col items-start gap-6 px-5 py-14 sm:px-8 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="text-2xl font-extrabold tracking-[-0.015em]">Travelling this winter?</h2>
              <p className="mt-1 text-base text-muted-foreground">Add a connection in under a minute and see how it would be watched.</p>
            </div>
            <SessionLink
              size="lg"
              signedIn={{ href: "/journeys/new/", label: "Plan a journey" }}
              signedOut={{ href: "/signup/", label: "Create a free account" }}
            />
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-[1240px] flex-col gap-2 px-5 py-8 text-sm text-muted-foreground sm:flex-row sm:justify-between sm:px-8">
        <p>Fog Mode. Never miss a connection because of uncertainty.</p>
        <p>
          Independent project, not affiliated with Indian Railways.{" "}
          {apiModeFromEnv() === "live" ? "Live train data comes from RailRadar." : "All train data shown is simulated."}
        </p>
      </footer>
    </div>
  );
}
