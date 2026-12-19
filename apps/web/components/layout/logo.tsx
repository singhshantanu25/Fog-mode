import { cn } from "@/lib/utils";

/*
 * Fog Mode's logo, from the artwork she supplied: a train coming out of fog
 * onto a red track, "Fog Mode" with Mode in red, and "RAIL CONNECTION
 * INTELLIGENCE" in spaced capitals below. The mark is her PNG with its beige
 * background made transparent (public/brand). The words are live text in her
 * logo's lettering (Avenir Next where the computer has it, otherwise Nunito
 * Sans, its closest free match) and colours (#242527 and the app's #d3261e,
 * the same red as the logo), so they stay sharp and readable at small sizes.
 */
export const BRAND = {
  full: "/brand/logo-full.png", // the whole artwork, 1000 x 297, for places that need one image
  mark: "/brand/logo-mark.png", // mark only, 333 x 300
} as const;

export const LOGO_FONT = '"Avenir Next", Avenir, "Nunito Sans Variable", "Nunito Sans", ui-sans-serif, system-ui, sans-serif';

/* eslint-disable @next/next/no-img-element -- static export, no image optimiser */

/** The train-in-fog mark on its own. Set the height; the width follows. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <img
      src={BRAND.mark}
      alt=""
      aria-hidden
      width={333}
      height={300}
      decoding="async"
      draggable={false}
      className={cn("h-[30px] w-auto shrink-0 select-none", className)}
    />
  );
}

const SIZES = {
  // mark height, "Fog Mode" size, tagline size, gap
  sm: { mark: "h-[42px]", word: "text-[1.5rem]", tag: "text-[7.5px]", gap: "gap-2" },
  md: { mark: "h-[56px]", word: "text-[1.95rem]", tag: "text-[9.5px]", gap: "gap-2.5" },
  lg: { mark: "h-[62px]", word: "text-[2.05rem]", tag: "text-[9.5px]", gap: "gap-2.5" },
  xl: { mark: "h-[72px]", word: "text-[2.45rem]", tag: "text-[11px]", gap: "gap-3" },
} as const;

/** Mark, "Fog Mode" and (optionally) the tagline, laid out like her logo. */
export function BrandLockup({ size = "lg", tagline = true, className }: { size?: keyof typeof SIZES; tagline?: boolean; className?: string }) {
  const s = SIZES[size];
  return (
    <span className={cn("inline-flex items-center", s.gap, className)}>
      <LogoMark className={s.mark} />
      <span className="flex flex-col" style={{ fontFamily: LOGO_FONT }}>
        <span className={cn("font-bold leading-[0.95] tracking-[-0.01em] text-[#242527]", s.word)}>
          Fog <span className="text-[#d3261e]">Mode</span>
        </span>
        {tagline ? <span className={cn("mt-[0.45em] whitespace-nowrap font-semibold uppercase leading-none tracking-[0.06em] text-[#242527]", s.tag)}>Rail Connection Intelligence</span> : null}
      </span>
    </span>
  );
}
