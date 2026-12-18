"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, TrendingDown, TrendingUp, X } from "lucide-react";
import { RISK_META, SignalDots } from "@/components/signal/signal";
import { dismissRiskChange, type RiskTransition } from "@/hooks/use-risk-change";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Explains the latest risk transition seen in this session. */
export function RiskChangeBanner({ journeyId, transition, now }: { journeyId: string; transition: RiskTransition | null; now: number }) {
  const [hidden, setHidden] = useState<number | null>(null);
  useEffect(() => setHidden(null), [transition?.at]);
  const show = transition && hidden !== transition.at;
  const worse = transition?.direction === "worse";
  return (
    <AnimatePresence initial={false}>
      {show ? (
        <motion.div
          key={transition.at}
          initial={{ opacity: 0, y: -8, height: 0 }}
          animate={{ opacity: 1, y: 0, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
          className="overflow-hidden"
          role="status"
        >
          <div
            className={cn(
              "relative flex gap-3 rounded-xl border p-3.5 pr-11",
              worse ? "border-lamp-amber/35 bg-risk-tint" : "border-lamp-green/35 bg-clear-tint",
            )}
          >
            <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-full", worse ? "bg-lamp-amber/20 text-risk" : "bg-lamp-green/20 text-clear")}>
              {worse ? <TrendingDown className="size-4" /> : <TrendingUp className="size-4" />}
            </span>
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <SignalDots state={transition.from} />
                  {RISK_META[transition.from].label}
                </span>
                <ArrowRight className="size-3.5 text-muted-foreground" />
                <span className={cn("inline-flex items-center gap-1.5", RISK_META[transition.to].text)}>
                  <SignalDots state={transition.to} />
                  {RISK_META[transition.to].label}
                </span>
                <span className="text-xs font-normal text-muted-foreground">{formatRelative(new Date(transition.at).toISOString(), now)}</span>
              </p>
              <ul className="mt-1 flex flex-col gap-0.5 text-sm text-foreground/90">
                {transition.causes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => {
                dismissRiskChange(journeyId);
                setHidden(transition.at);
              }}
              className="absolute right-2 top-2 grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95"
            >
              <X className="size-4" />
            </button>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
