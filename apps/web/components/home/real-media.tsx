"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

/*
 * Real footage and photographs for the hero, the sidebar, the status panel
 * and the sign-in pages. The files are free stock media from Pexels (Pexels
 * License: free for commercial use, no attribution required; credits are in
 * apps/web/public/media/CREDITS.md). They live in apps/web/public/media and
 * are not in the repository until you download them, so every piece falls
 * back to the drawn scenery when its file is missing. Nothing here is a train
 * position: the footage is decoration and is hidden from assistive technology.
 */

export const MEDIA = {
  heroVideo: "/media/hero.mp4",
  heroPoster: "/media/hero-poster.jpg",
  viaduct: "/media/viaduct.jpg",
  stationClock: "/media/station-clock.jpg",
} as const;

type Load = "loading" | "ready" | "missing";

/** Fades the hero footage into the page on the left and at the bottom, like the reference. */
const HERO_MASK =
  "linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.55) 16%, #000 34%), linear-gradient(180deg, #000 74%, transparent 100%)";
const heroMask: CSSProperties = {
  WebkitMaskImage: HERO_MASK,
  maskImage: HERO_MASK,
  WebkitMaskComposite: "source-in",
  maskComposite: "intersect",
};
/** Only a soft fade at the bottom, for a band across the top of a narrow screen. */
const BOTTOM_FADE = "linear-gradient(180deg, #000 70%, transparent 100%)";
const MASKS: Record<"hero" | "bottom" | "none", CSSProperties> = {
  hero: heroMask,
  bottom: { WebkitMaskImage: BOTTOM_FADE, maskImage: BOTTOM_FADE },
  none: {},
};

/**
 * A real video of a red train crossing a stone viaduct, muted and looping.
 * People who ask for reduced motion see a still frame. If the file isn't
 * there, `fallback` (the drawn landscape) is shown instead.
 */
export function HeroFootage({
  fallback,
  className,
  focus = "50% 55%",
  mask = "hero",
}: {
  fallback: ReactNode;
  className?: string;
  focus?: string;
  /** hero: fades into the page on the left and at the bottom; bottom: at the bottom only; none: a framed panel. */
  mask?: "hero" | "bottom" | "none";
}) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLVideoElement>(null);
  const [load, setLoad] = useState<Load>("loading");

  // An error or a loaded frame can happen before React attaches its handlers.
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    // networkState reads NO_SOURCE while the browser is still choosing the file, so only a real error counts.
    if (v.error) setLoad("missing");
    else if (v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) setLoad("ready");
  }, []);

  useEffect(() => {
    const v = ref.current;
    if (!v || load === "missing") return;
    v.muted = true;
    if (reduce) v.pause();
    else void v.play().catch(() => undefined);
  }, [reduce, load]);

  return (
    <div aria-hidden className={cn("absolute inset-0", className)}>
      {load === "missing" ? fallback : null}
      {/* A still from the video, shown at once while the video itself loads. */}
      {load === "missing" ? null : <Photo src={MEDIA.heroPoster} className="absolute inset-0" style={{ ...MASKS[mask], objectPosition: focus }} />}
      {load === "missing" ? null : (
        <video
          ref={ref}
          src={MEDIA.heroVideo}
          poster={MEDIA.heroPoster}
          muted
          loop
          playsInline
          autoPlay={!reduce}
          preload="auto"
          disablePictureInPicture
          tabIndex={-1}
          onLoadedData={() => setLoad("ready")}
          onError={() => setLoad("missing")}
          style={{ ...MASKS[mask], objectPosition: focus }}
          className={cn("relative h-full w-full object-cover transition-opacity duration-1000", load === "ready" ? "opacity-100" : "opacity-0")}
        />
      )}
    </div>
  );
}

/**
 * A real photograph used as background. Shows `fallback` when the file is
 * missing, and fades in once it has loaded.
 */
export function Photo({
  src,
  fallback,
  className,
  style,
}: {
  src: string;
  fallback?: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLImageElement>(null);
  const [load, setLoad] = useState<Load>("loading");
  useEffect(() => {
    const img = ref.current;
    if (img?.complete) setLoad(img.naturalWidth > 0 ? "ready" : "missing");
  }, []);
  if (load === "missing") return <>{fallback ?? null}</>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- static export, no image optimiser
    <img
      ref={ref}
      src={src}
      alt=""
      aria-hidden
      decoding="async"
      draggable={false}
      onLoad={() => setLoad("ready")}
      onError={() => setLoad("missing")}
      style={style}
      className={cn("h-full w-full object-cover transition-opacity duration-700", load === "ready" ? "opacity-100" : "opacity-0", className)}
    />
  );
}

/** True once a photo has loaded, so a panel can switch its own styling to match it. */
export function usePhotoReady(src: string): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let live = true;
    const img = new Image();
    img.onload = () => live && setOk(img.naturalWidth > 0);
    img.onerror = () => live && setOk(false);
    img.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  return ok;
}
