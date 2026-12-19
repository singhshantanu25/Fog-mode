"use client";

import { forwardRef, useId, useState } from "react";
import Link from "next/link";
import { ArrowRight, Bell, Eye, EyeOff, Loader2, Radio, TrainFront } from "lucide-react";
import { BrandLockup } from "@/components/layout/logo";
import { cn } from "@/lib/utils";

/*
 * The sign-in pages use the same warm look as the app: a warm off-white
 * page, a white card, charcoal text and a serif heading, with red kept for
 * focus, links in context and errors.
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
    title: "Both trains, one check",
    text: "Enter your two trains and where you change. Fog Mode works out whether the change still fits.",
  },
  {
    icon: Radio,
    title: "Live running updates",
    text: "Automatic checks from 12 hours before your connecting train, faster as it gets close.",
  },
  {
    icon: Bell,
    title: "Alerts when it matters",
    text: "An email when the risk changes, a platform moves or a later train can still get you there.",
  },
];

/**
 * The sign-in pages: a calm, centred layout. The logo and a demo link sit in
 * a slim header, the form in one white card in the middle of the page, and a
 * short row on what Fog Mode does underneath, with the data disclaimer. No
 * video or photo competes with the form.
 */
export function AuthFrame({ title, lead, children, footer }: { title: string; lead?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-hidden bg-background text-foreground" style={{ colorScheme: "light" }}>
      {/* A soft light behind the card; nothing else on the page moves or competes with the form. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[640px] bg-[radial-gradient(ellipse_60%_60%_at_50%_18%,#ffffff_0%,rgb(255_255_255/0.55)_45%,rgb(255_255_255/0)_75%)]" />

      <header className="relative mx-auto flex w-full max-w-[1120px] items-center justify-between gap-4 px-5 py-5 sm:px-8 sm:py-6">
        <Link href="/" aria-label="Fog Mode home" className="inline-flex rounded-lg outline-none focus-visible:shadow-[0_0_0_2px_var(--signal-500)]">
          <BrandLockup size="sm" />
        </Link>
        <Link
          href="/replay/"
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[0.92rem] font-semibold text-charcoal-800 outline-none hover:text-foreground focus-visible:shadow-[0_0_0_2px_var(--signal-500)]"
        >
          <span className="hidden sm:inline">See it in action</span>
          <span className="sm:hidden">See it work</span>
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </header>

      <main className="relative mx-auto w-full max-w-[452px] flex-1 px-5 pb-12 pt-4 sm:pt-10">
        <p className="mb-4 text-center text-[0.82rem] font-semibold uppercase tracking-[0.14em] text-charcoal-600">Never miss your next train</p>
        <div className="rounded-[18px] border border-border bg-white px-6 py-7 shadow-[0_1px_2px_rgb(28_29_31/0.05),0_24px_48px_-28px_rgb(28_29_31/0.32)] sm:px-9 sm:py-9">
          <h1 className="font-display text-[1.85rem] font-bold leading-tight tracking-[-0.01em]">{title}</h1>
          {lead ? <p className="mt-2 text-[0.95rem] leading-relaxed text-charcoal-700">{lead}</p> : null}
          <div className="mt-7">{children}</div>
        </div>
        {footer ? <div className="mt-6 text-center text-[0.94rem] leading-relaxed text-charcoal-700">{footer}</div> : null}
      </main>

      <footer className="relative mx-auto w-full max-w-[960px] px-5 pb-10 sm:px-8">
        <ul className="grid grid-cols-1 gap-5 border-t border-border pt-8 sm:grid-cols-3 sm:gap-7">
          {FEATURES.map((f) => (
            <li key={f.title} className="flex gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full border border-border bg-white text-signal">
                <f.icon className="size-[17px]" strokeWidth={1.9} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-[0.93rem] font-semibold text-foreground">{f.title}</span>
                <span className="mt-0.5 block text-[0.86rem] leading-snug text-charcoal-700">{f.text}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-8 text-center text-[0.8rem] leading-relaxed text-charcoal-600">
          Fog Mode isn&apos;t an Indian Railways service. Train running data comes from RailRadar, an independent service. Always check NTES or the station before you act.
        </p>
      </footer>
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
