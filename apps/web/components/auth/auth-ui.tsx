"use client";

import { forwardRef, useId, useState } from "react";
import Link from "next/link";
import { ArrowRight, Bell, Eye, EyeOff, Loader2, Radio, Sparkles, TrainFront } from "lucide-react";
import { RailwayLandscape } from "@/components/home/scenery";
import { HeroFootage } from "@/components/home/real-media";
import { BrandLockup } from "@/components/layout/logo";
import { cn } from "@/lib/utils";

/*
 * The sign-in pages use the same warm railway look as the app: a warm
 * off-white page, white cards, charcoal text, a serif headline and the
 * railway scenery, with red kept for focus, links in context and errors.
 * The names below are kept so the pages that import them stay unchanged.
 */
export const SWISS = {
  bg: "#f5f3ee",
  surface: "#FFFFFF",
  ink: "#1c1d1f",
  muted: "#63676d",
  line: "#e2ded5",
  red: "#d3261e",
};

const FEATURES = [
  {
    icon: TrainFront,
    title: "Two-train connection check",
    text: "Enter both trains and where you change. The risk engine works out whether the change still fits.",
  },
  {
    icon: Radio,
    title: "Live running updates",
    text: "Automatic checks start 12 hours before your connecting train and speed up as it gets close, using RailRadar, an independent train data service.",
  },
  {
    icon: Bell,
    title: "Alerts when it matters",
    text: "An email when the risk changes, a platform moves or a train runs late. You choose when alerts are on.",
  },
  {
    icon: Sparkles,
    title: "Ask Fog Mode",
    text: "An AI assistant explains the estimate in plain words. It never decides the risk itself.",
  },
];

/** What Fog Mode is, beside the sign-in form. */
function Overview({ className }: { className?: string }) {
  return (
    <section aria-labelledby="overview-heading" className={className}>
      <h2 id="overview-heading" className="text-[0.8rem] font-semibold uppercase tracking-[0.12em] text-charcoal-600">
        What Fog Mode does
      </h2>
      <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {FEATURES.map((f) => (
          <li key={f.title} className="flex gap-3 rounded-[12px] border border-border bg-white/80 p-4 shadow-[0_1px_2px_rgb(28_29_31/0.04)] backdrop-blur-sm">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#fbe1df] text-signal">
              <f.icon className="size-[18px]" strokeWidth={1.9} />
            </span>
            <span className="min-w-0">
              <span className="block text-[0.98rem] font-semibold text-foreground">{f.title}</span>
              <span className="mt-0.5 block text-[0.88rem] leading-snug text-charcoal-700">{f.text}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 flex flex-wrap items-center gap-x-2 text-[0.9rem] text-charcoal-700">
        Fog Mode isn&apos;t an Indian Railways service. Always check NTES or the station before you act.
        <Link href="/demo/" className="inline-flex items-center gap-1 font-semibold text-foreground underline underline-offset-4 hover:no-underline">
          See the demo journey <ArrowRight className="size-4" />
        </Link>
      </p>
    </section>
  );
}

/**
 * The real viaduct footage for the sign-in pages. On a wide screen it fills a
 * framed panel on the right, cropped so the viaduct and the red train sit in
 * the middle; on a phone it is a band across the top.
 */
function AuthFootage({ panel }: { panel?: boolean }) {
  return (
    <HeroFootage
      fallback={<RailwayLandscape fade="none" />}
      mask={panel ? "none" : "bottom"}
      focus={panel ? "62% 50%" : "58% 64%"}
    />
  );
}

export function AuthFrame({ title, lead, children, footer }: { title: string; lead?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="relative min-h-dvh bg-background text-foreground" style={{ colorScheme: "light" }}>
      {/* Phones and tablets: the footage as a band across the top */}
      <div aria-hidden className="pointer-events-none relative h-[200px] overflow-hidden sm:h-[260px] lg:hidden">
        <AuthFootage />
      </div>
      <div className="lg:grid lg:min-h-dvh lg:grid-cols-[minmax(0,1fr)_44%]">
        <div className="mx-auto w-full max-w-[620px] px-5 pb-12 pt-6 sm:px-8 lg:px-12 lg:pt-9">
          <header>
            <Link href="/" aria-label="Fog Mode home" className="inline-flex rounded-lg">
              <BrandLockup size="md" />
            </Link>
            <p className="mt-8 font-display text-[2.3rem] font-bold leading-[1.04] tracking-[-0.012em] sm:text-[2.7rem] lg:mt-10 lg:text-[2.9rem]">
              Never Miss
              <br />
              Your Next Train<span className="text-signal">.</span>
            </p>
            <p className="mt-3 max-w-[32rem] text-[1.04rem] leading-snug text-charcoal-700">
              Fog Mode watches the two trains of your journey and tells you early when the change between them is at risk, so you can plan before you reach the station.
            </p>
          </header>

          <main className="mt-8">
            <div className="rounded-[14px] border border-border bg-white p-6 shadow-[0_1px_2px_rgb(28_29_31/0.06),0_20px_44px_-26px_rgb(28_29_31/0.35)] sm:p-8">
              <h1 className="font-display text-[1.9rem] font-bold leading-tight tracking-[-0.01em]">{title}</h1>
              {lead ? <p className="mt-2 text-[0.95rem] leading-relaxed text-charcoal-700">{lead}</p> : null}
              <div className="mt-6">{children}</div>
            </div>
            {footer ? <div className="mt-5 px-1 text-[0.92rem] leading-relaxed text-charcoal-700">{footer}</div> : null}
          </main>

          <Overview className="mt-10" />
        </div>

        {/* Wide screens: the footage in a framed panel that stays in view while the form scrolls */}
        <aside aria-hidden className="relative hidden lg:block">
          <div className="sticky top-0 h-dvh p-3 pl-0">
            <div className="relative h-full overflow-hidden rounded-[22px] bg-charcoal-900 shadow-[0_24px_60px_-30px_rgb(28_29_31/0.55)]">
              <AuthFootage panel />
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

export function SwissLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="font-semibold text-foreground underline underline-offset-4 hover:text-signal-600 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal">
      {children}
    </Link>
  );
}

export function FieldShell({ id, label, hint, error, children, optional }: { id: string; label: string; hint?: React.ReactNode; error?: string; children: React.ReactNode; optional?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[0.95rem] font-medium text-charcoal-800">
        {label}
        {optional ? <span className="ml-2 font-normal text-charcoal-600">optional</span> : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm font-medium text-signal-600">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-sm text-charcoal-600">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const inputClass =
  "h-11 w-full min-w-0 rounded-lg border bg-white px-3.5 text-[0.98rem] text-foreground outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-charcoal-500 focus-visible:shadow-[0_0_0_3px_rgb(211_38_30/0.15)]";

export const SwissInput = forwardRef<HTMLInputElement, React.ComponentProps<"input"> & { invalid?: boolean }>(function SwissInput({ invalid, className, style, ...props }, ref) {
  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(inputClass, invalid ? "border-signal" : "border-[#d3cec3]", className)}
      style={style}
      {...props}
    />
  );
});

export const PasswordInput = forwardRef<HTMLInputElement, React.ComponentProps<"input"> & { invalid?: boolean }>(function PasswordInput({ invalid, ...props }, ref) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <SwissInput ref={ref} type={show ? "text" : "password"} invalid={invalid} className="pr-12" {...props} />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? "Hide password" : "Show password"}
        aria-pressed={show}
        className="absolute right-1 top-0.5 grid size-10 cursor-pointer place-items-center rounded-md text-charcoal-600 outline-none hover:text-foreground focus-visible:shadow-[0_0_0_2px_var(--signal-500)]"
      >
        {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
      </button>
    </div>
  );
});

export function PrimaryButton({ busy, children, ...props }: React.ComponentProps<"button"> & { busy?: boolean }) {
  return (
    <button
      type="submit"
      disabled={busy || props.disabled}
      className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2.5 rounded-lg bg-primary text-[1.02rem] font-semibold text-white shadow-[0_1px_2px_rgb(28_29_31/0.2),0_8px_18px_-10px_rgb(28_29_31/0.6)] outline-none transition hover:bg-primary-hover active:scale-[0.99] focus-visible:shadow-[0_0_0_2px_#fff,0_0_0_4px_var(--signal-500)] disabled:cursor-default disabled:opacity-55"
      {...props}
    >
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
      {children}
      {busy ? null : <ArrowRight className="size-5" aria-hidden />}
    </button>
  );
}

export function QuietButton({ children, ...props }: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className="inline-flex h-11 cursor-pointer items-center justify-center rounded-lg border border-[#d3cec3] bg-white px-4 text-sm font-semibold text-foreground outline-none transition hover:bg-paper-50 focus-visible:shadow-[0_0_0_2px_var(--signal-500)] disabled:cursor-default disabled:opacity-50"
      {...props}
    >
      {children}
    </button>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "ok"; children: React.ReactNode }) {
  const look = tone === "error" ? "border-[#f3cfcb] bg-[#fdecea] text-[#b81f18]" : tone === "ok" ? "border-clear/20 bg-clear-tint text-clear" : "border-border bg-paper-50 text-foreground";
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cn("rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed", look)}>
      {children}
    </div>
  );
}

export function useFieldId(name: string) {
  return `${name}-${useId().replace(/:/g, "")}`;
}

/** Common dialling codes; India first and preselected. */
export const DIAL_CODES = [
  { code: "+91", country: "India" },
  { code: "+977", country: "Nepal" },
  { code: "+880", country: "Bangladesh" },
  { code: "+94", country: "Sri Lanka" },
  { code: "+971", country: "United Arab Emirates" },
  { code: "+966", country: "Saudi Arabia" },
  { code: "+974", country: "Qatar" },
  { code: "+65", country: "Singapore" },
  { code: "+60", country: "Malaysia" },
  { code: "+1", country: "United States or Canada" },
  { code: "+44", country: "United Kingdom" },
  { code: "+61", country: "Australia" },
  { code: "+49", country: "Germany" },
  { code: "+33", country: "France" },
  { code: "+81", country: "Japan" },
];
