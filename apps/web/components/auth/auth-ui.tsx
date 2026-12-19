"use client";

import { forwardRef, useId, useState } from "react";
import Link from "next/link";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/*
 * "Swiss Precision" palette for the sign-in pages, as specified:
 *   #F6F6F3 background, #FFFFFF form surface, #181A1B text, #686D73
 *   secondary text, #E2E2DC borders, #D91E18 only for the main action
 *   and for validation. The rest of the app keeps its dark theme.
 */
export const SWISS = {
  bg: "#F6F6F3",
  surface: "#FFFFFF",
  ink: "#181A1B",
  muted: "#686D73",
  line: "#E2E2DC",
  red: "#D91E18",
};

const font = '"Helvetica Neue", Helvetica, Arial, system-ui, sans-serif';

export function AuthFrame({ title, lead, children, footer }: { title: string; lead?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="min-h-dvh" style={{ background: SWISS.bg, color: SWISS.ink, fontFamily: font, colorScheme: "light" }}>
      <div className="mx-auto grid min-h-dvh w-full max-w-[1120px] grid-cols-1 gap-10 px-5 py-8 sm:px-8 md:grid-cols-12 md:py-16">
        <header className="md:col-span-5 md:pt-2">
          <Link href="/" className="inline-flex items-center gap-2 text-sm font-bold tracking-tight" style={{ color: SWISS.ink }}>
            <span aria-hidden className="inline-block size-2.5" style={{ background: SWISS.red }} />
            Fog Mode
          </Link>
          <h1 className="mt-10 text-[2.25rem] font-bold leading-[1.05] tracking-[-0.02em] md:mt-24 md:text-[3rem]">{title}</h1>
          {lead ? (
            <p className="mt-4 max-w-sm text-base leading-relaxed" style={{ color: SWISS.muted }}>
              {lead}
            </p>
          ) : null}
        </header>
        <main className="md:col-span-6 md:col-start-7 md:pt-2">
          <div className="border p-6 sm:p-8" style={{ background: SWISS.surface, borderColor: SWISS.line }}>
            {children}
          </div>
          {footer ? (
            <div className="mt-5 text-sm" style={{ color: SWISS.muted }}>
              {footer}
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}

export function SwissLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="font-semibold underline underline-offset-4 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2" style={{ color: SWISS.ink, outlineColor: SWISS.ink }}>
      {children}
    </Link>
  );
}

export function FieldShell({ id, label, hint, error, children, optional }: { id: string; label: string; hint?: React.ReactNode; error?: string; children: React.ReactNode; optional?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-bold uppercase tracking-[0.06em]">
        {label}
        {optional ? <span className="ml-2 font-normal normal-case tracking-normal" style={{ color: SWISS.muted }}>optional</span> : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm font-medium" style={{ color: SWISS.red }}>
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-sm" style={{ color: SWISS.muted }}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const inputClass = "h-12 w-full min-w-0 border bg-white px-3.5 text-base outline-none transition-[border-color,box-shadow] focus-visible:shadow-[0_0_0_2px_#181A1B]";

export const SwissInput = forwardRef<HTMLInputElement, React.ComponentProps<"input"> & { invalid?: boolean }>(function SwissInput({ invalid, className, style, ...props }, ref) {
  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(inputClass, className)}
      style={{ borderColor: invalid ? SWISS.red : SWISS.line, color: SWISS.ink, ...style }}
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
        className="absolute right-1 top-1 grid size-10 cursor-pointer place-items-center outline-none focus-visible:shadow-[0_0_0_2px_#181A1B]"
        style={{ color: SWISS.muted }}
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
      className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 text-base font-bold text-white outline-none transition-opacity hover:opacity-90 focus-visible:shadow-[0_0_0_2px_#FFFFFF,0_0_0_4px_#D91E18] disabled:cursor-default disabled:opacity-60"
      style={{ background: SWISS.red }}
      {...props}
    >
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
      {children}
    </button>
  );
}

export function QuietButton({ children, ...props }: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className="inline-flex h-11 cursor-pointer items-center justify-center border px-4 text-sm font-bold outline-none hover:bg-[#F6F6F3] focus-visible:shadow-[0_0_0_2px_#181A1B] disabled:cursor-default disabled:opacity-50"
      style={{ borderColor: SWISS.ink, color: SWISS.ink }}
      {...props}
    >
      {children}
    </button>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "ok"; children: React.ReactNode }) {
  const color = tone === "error" ? SWISS.red : SWISS.ink;
  return (
    <div role={tone === "error" ? "alert" : "status"} className="border-l-[3px] py-2 pl-3 text-sm leading-relaxed" style={{ borderColor: color, color: tone === "error" ? SWISS.red : SWISS.ink }}>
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
