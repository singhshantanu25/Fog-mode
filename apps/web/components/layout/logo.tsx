import { cn } from "@/lib/utils";

/** The red railway mark: a slanted plate with crossed rails, as on the reference. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 44 26" className={cn("h-[26px] w-[44px] shrink-0", className)} aria-hidden>
      <path d="M8 1 H43 L36 25 H1 Z" fill="var(--signal-500)" />
      <g stroke="#fff" strokeWidth="2.2" strokeLinecap="round" fill="none">
        <path d="M12 13 H32" />
        <path d="M16.5 8.5 L27.5 17.5 M27.5 8.5 L16.5 17.5" strokeWidth="1.8" />
      </g>
    </svg>
  );
}

