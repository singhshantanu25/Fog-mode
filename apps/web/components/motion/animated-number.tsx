"use client";

import { useEffect, useRef } from "react";
import { animate, useReducedMotion } from "motion/react";

/**
 * A number that rolls to its new value, so a change in delay or spare time
 * is seen as a change rather than a silent swap. Text stays real (not
 * canvas) so screen readers and copy-paste get the final value.
 */
export function AnimatedNumber({
  value,
  format = (n) => String(Math.round(n)),
  className,
  duration = 0.7,
}: {
  value: number;
  format?: (n: number) => string;
  className?: string;
  duration?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const from = useRef(value);
  const reduce = useReducedMotion();
  const fmt = useRef(format);
  fmt.current = format;

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const start = from.current;
    from.current = value;
    if (reduce || start === value) {
      node.textContent = fmt.current(value);
      return;
    }
    const controls = animate(start, value, {
      duration,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (n) => {
        node.textContent = fmt.current(n);
      },
    });
    return () => controls.stop();
  }, [value, reduce, duration]);

  return (
    <span ref={ref} className={className}>
      {format(value)}
    </span>
  );
}

/** Signed minutes: "+12", "−4", "0". */
export const signedMinutes = (n: number) => {
  const r = Math.round(n);
  return r > 0 ? `+${r}` : r < 0 ? `−${Math.abs(r)}` : "0";
};
