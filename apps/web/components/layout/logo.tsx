import { cn } from "@/lib/utils";

/*
 * Fog Mode's logo: logo 01 "Forward" from her sheet. A black train nose with
 * a red speed line, then "Fog Mode" in charcoal. The mark is an SVG traced
 * from her artwork (public/brand/fog-mode-mark.svg), in the site's own
 * charcoal #1c1d1f and red #d3261e, so it stays sharp at every size. The
 * words are live text in the sheet's lettering (Avenir Next where the
 * computer has it, otherwise Nunito Sans, its closest free match), with the
 * sheet's proportions: the mark is 0.88 of the text size tall and sits 0.42
 * of it before the words.
 */
export const BRAND = {
  mark: "/brand/fog-mode-mark.svg", // 212 x 124
} as const;

export const LOGO_FONT = '"Avenir Next", Avenir, "Nunito Sans Variable", "Nunito Sans", ui-sans-serif, system-ui, sans-serif';

/* eslint-disable @next/next/no-img-element -- static export, no image optimiser */

/** The train mark on its own. Set the height; the width follows. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <img
      src={BRAND.mark}
      alt=""
      aria-hidden
      width={212}
      height={124}
      decoding="async"
      draggable={false}
      className={cn("h-[30px] w-auto shrink-0 select-none", className)}
    />
  );
}

/** "Fog Mode" text size for each lockup size; the mark and gap scale from it. */
const SIZES = {
  sm: "text-[1.6rem]",
  md: "text-[1.95rem]",
  lg: "text-[2.15rem]",
  xl: "text-[2.6rem]",
} as const;

/** Mark and "Fog Mode", laid out like logo 01. */
export function BrandLockup({ size = "lg", className }: { size?: keyof typeof SIZES; tagline?: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-[0.4em] leading-none", SIZES[size], className)} style={{ fontFamily: LOGO_FONT }}>
      <LogoMark className="h-[0.9em] translate-y-[0.02em]" />
      <span className="whitespace-nowrap font-[650] tracking-[-0.015em] text-[#1c1d1f]">Fog Mode</span>
    </span>
  );
}
