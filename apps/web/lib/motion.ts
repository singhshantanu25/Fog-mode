import type { Transition, Variants } from "motion/react";

/**
 * Shared motion language. Components pick from these instead of inventing
 * their own timings, so the whole app moves the same way.
 */
export const EASE_OUT: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const springs = {
  /** Panels, cards, drawers. */
  snappy: { type: "spring", stiffness: 420, damping: 34 } satisfies Transition,
  /** Values that settle: needles, bars, counters. */
  gentle: { type: "spring", stiffness: 130, damping: 22 } satisfies Transition,
  /** Trains: heavy, no overshoot. */
  train: { type: "spring", stiffness: 38, damping: 18, mass: 1.4 } satisfies Transition,
} as const;

export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: EASE_OUT } },
};

export const stagger = (gap = 0.06, delay = 0): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: gap, delayChildren: delay } },
});

export const expand: Variants = {
  collapsed: { height: 0, opacity: 0, transition: { duration: 0.25, ease: EASE_OUT } },
  open: { height: "auto", opacity: 1, transition: { duration: 0.35, ease: EASE_OUT } },
};

export const pop: Variants = {
  hidden: { opacity: 0, scale: 0.85, y: 4 },
  show: { opacity: 1, scale: 1, y: 0, transition: springs.snappy },
  exit: { opacity: 0, scale: 0.9, transition: { duration: 0.18 } },
};

export const slideFrom = (dir: "left" | "right" | "up" | "down", distance = 24): Variants => {
  const d = dir === "left" || dir === "up" ? -distance : distance;
  const off = dir === "left" || dir === "right" ? { x: d } : { y: d };
  const exit = dir === "left" || dir === "right" ? { x: d * 0.6 } : { y: d * 0.6 };
  return {
    hidden: { opacity: 0, ...off },
    show: { opacity: 1, x: 0, y: 0, transition: springs.snappy },
    exit: { opacity: 0, ...exit, transition: { duration: 0.18 } },
  };
};
