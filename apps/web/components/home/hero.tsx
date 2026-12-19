"use client";

import { motion, useReducedMotion } from "motion/react";
import { EASE_OUT } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { RailwayLandscape } from "@/components/home/scenery";

export { RailwayLandscape, SidebarScenery } from "@/components/home/scenery";

/**
 * The editorial hero: a serif headline on the left and an original railway
 * landscape on the right (snow peaks, mist, an autumn forest and a tall stone
 * viaduct with a red train crossing very slowly). The scene runs to the top
 * and right edges of the page, and the bell and account avatar sit over it.
 */
export function Hero({ className, children, actions }: { className?: string; children?: React.ReactNode; actions?: React.ReactNode }) {
  const reduce = useReducedMotion();
  const enter = (delay: number) =>
    reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, delay, ease: EASE_OUT } };
  return (
    <section aria-labelledby="hero-title" className={cn("relative isolate -mx-4 -mt-6 overflow-hidden sm:-mx-6 lg:-mx-8 lg:-mt-7", className)}>
      <div className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-full opacity-35 sm:opacity-60 md:w-[66%] md:opacity-100">
        <RailwayLandscape />
      </div>
      {actions ? <div className="absolute right-6 top-5 z-10 hidden lg:right-8 lg:top-6 lg:block">{actions}</div> : null}
      <div className="flex min-h-[172px] flex-col justify-center gap-3 px-4 pb-8 pt-6 sm:px-6 md:max-w-[52%] lg:min-h-[214px] lg:px-12 lg:pb-12 lg:pt-8">
        <motion.h1
          id="hero-title"
          {...enter(0)}
          className="font-display text-[2.2rem] font-bold leading-[1.04] tracking-[-0.012em] text-foreground sm:text-[2.7rem] xl:text-[3.05rem]"
        >
          Never Miss
          <br />
          Your Next Train<span className="text-signal">.</span>
        </motion.h1>
        <motion.p {...enter(0.08)} className="max-w-[28rem] text-[1.02rem] leading-snug text-charcoal-700 xl:text-[1.08rem]">
          Real-time tracking, smart risk analysis, and timely alerts for your train connections.
        </motion.p>
        {children ? <motion.div {...enter(0.16)}>{children}</motion.div> : null}
      </div>
    </section>
  );
}
