"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  ArrowUpDown,
  CircleCheck,
  Clock4,
  Copy,
  FlaskConical,
  History,
  Loader2,
  Minus,
  OctagonAlert,
  Plus,
  RefreshCw,
  TriangleAlert,
  Users,
  Eye,
  LogIn,
  LogOut,
  Navigation,
} from "lucide-react";
import { toast } from "sonner";
import { platformNodes, type RiskState, type StationLayout } from "@fog-mode/shared";
import { RISK_META, SignalDots } from "@/components/signal/signal";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/form-controls";
import { useSimulate } from "@/hooks/use-fog-mode";
import { cn } from "@/lib/utils";
import type { ActivityEntry, SimulationAction } from "@/types/api";
import { apiModeFromEnv } from "@/services/api";

/**
 * The demo simulator. Every control sends a simulated railway event through
 * the same pipeline the backend will run (normalise, assess, decide alert),
 * so the dashboard, timeline, gauge, alerts and history all update together.
 * Nothing here touches real journey data.
 */

function Action({
  icon: Icon,
  children,
  hint,
  onClick,
  disabled,
  tone,
  active,
}: {
  icon: typeof Plus;
  children: React.ReactNode;
  hint?: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: RiskState;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "group flex w-full cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-navy-900/60 px-3 py-2 text-left text-sm transition-[background-color,border-color,transform] duration-150",
        "hover:border-[#c9c3b6] hover:bg-surface-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45",
        active && "border-volt/50",
      )}
    >
      {tone ? (
        <SignalDots state={tone} className="mt-0.5 shrink-0" />
      ) : (
        <Icon className="mt-0.5 size-4 shrink-0 text-demo transition-transform group-hover:scale-110" />
      )}
      <span className="min-w-0">
        <span className="font-medium">{children}</span>
        {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
    </button>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

/** The demo simulator. With live railway data there is nothing to simulate, so it isn't shown. */
export function Simulator(props: Parameters<typeof SimulatorPanel>[0]) {
  return apiModeFromEnv() === "live" ? null : <SimulatorPanel {...props} />;
}

function SimulatorPanel({
  journeyId,
  layout,
  arrivalPlatform,
  departurePlatform,
  currentState,
  disabled,
  compact,
}: {
  journeyId: string;
  layout?: StationLayout;
  arrivalPlatform?: string;
  departurePlatform?: string;
  currentState: RiskState;
  disabled?: boolean;
  compact?: boolean;
}) {
  const simulate = useSimulate(journeyId);
  const [last, setLast] = useState<{ summary: string; activity?: ActivityEntry } | null>(null);
  const platforms = layout ? platformNodes(layout) : [];
  const busy = simulate.isPending || disabled;

  const run = (action: SimulationAction) =>
    simulate.mutate(action, {
      onSuccess: (r) => {
        setLast({ summary: r.summary, activity: r.activity });
        // Sent alerts are announced by the app-wide alert watcher.
        if (!r.notified) toast(r.summary, { description: "Simulated update. No message was sent." });
      },
      onError: (e) => toast.error((e as Error).message),
    });

  const scenarios: Array<{ target: RiskState; label: string; hint: string }> = [
    { target: "WATCH", label: "Tighten to Watch", hint: "Delay leaves about 10 min spare" },
    { target: "AT_RISK", label: "Push to At risk", hint: "About 3 min spare" },
    { target: "CRITICAL", label: "Make it Critical", hint: "About 7 min short" },
    { target: "CLEAR", label: "Connection recovers", hint: "Back to about 20 min spare" },
  ];

  return (
    <section aria-labelledby={`sim-${journeyId}`} className="panel overflow-hidden border-demo/25">
      <div className="border-b border-demo/20 bg-demo-tint px-4 py-3">
        <h2 id={`sim-${journeyId}`} className="flex items-center gap-2 text-sm font-bold text-demo">
          <FlaskConical className="size-4" /> Demo simulator
        </h2>
        <p className="mt-0.5 text-xs text-demo/85">Feed the engine the updates fog causes. Simulated only, never live data.</p>
      </div>

      {disabled ? (
        <p className="m-4 rounded-lg bg-navy-900 px-3 py-2 text-sm text-muted-foreground">
          This journey isn&apos;t being monitored, so updates can&apos;t be simulated.
        </p>
      ) : null}

      <div className={cn("flex flex-col gap-4 p-4", compact && "gap-3")}>
        <Group title="Train movement">
          <div className="grid grid-cols-3 gap-2">
            {[
              { status: "APPROACHING" as const, label: "Approach", icon: Navigation, hint: "next stop", aria: "Train approaches its next stop" },
              { status: "ARRIVED" as const, label: "Arrive", icon: LogIn, hint: "at next stop", aria: "Train arrives at its next stop" },
              { status: "DEPARTED" as const, label: "Depart", icon: LogOut, hint: "from station", aria: "Train departs from the station" },
            ].map((b) => (
              <button
                key={b.status}
                type="button"
                disabled={busy}
                onClick={() => run({ type: "TRAIN_LOCATION", status: b.status })}
                aria-label={b.aria}
                className="flex cursor-pointer flex-col items-center gap-0.5 rounded-lg border border-border bg-navy-900/60 px-1 py-2 text-sm font-semibold transition-[background-color,border-color,transform] hover:border-[#c9c3b6] hover:bg-surface-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <b.icon className="size-4 text-demo" />
                {b.label}
                <span className="text-[11px] font-normal text-muted-foreground">{b.hint}</span>
              </button>
            ))}
          </div>
        </Group>

        <Group title="First train delay">
          <div className="grid grid-cols-3 gap-2">
            {[
              { d: 5, label: "5 min", icon: Plus },
              { d: 15, label: "15 min", icon: Plus },
              { d: -5, label: "5 min", icon: Minus },
            ].map((b) => (
              <button
                key={b.d}
                type="button"
                disabled={busy}
                onClick={() => run({ type: "DELAY_CHANGE", deltaMinutes: b.d })}
                aria-label={b.d > 0 ? `Delay increases by ${b.d} minutes` : `Delay decreases by ${-b.d} minutes`}
                className="inline-flex h-10 cursor-pointer items-center justify-center gap-1 rounded-lg border border-border bg-navy-900/60 text-sm font-semibold tabular transition-[background-color,border-color,transform] hover:border-[#c9c3b6] hover:bg-surface-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <b.icon className={cn("size-3.5", b.d > 0 ? "text-risk" : "text-clear")} />
                {b.label}
              </button>
            ))}
          </div>
          <Action icon={RefreshCw} disabled={busy} onClick={() => run({ type: "CONFIRM_UPDATE" })} hint="Same delay, freshly confirmed">
            Send a confirmed update
          </Action>
        </Group>

        <Group title="Risk scenarios">
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            {scenarios.map((s) => (
              <Action
                key={s.target}
                icon={Eye}
                tone={s.target}
                disabled={busy}
                active={currentState === s.target}
                onClick={() => run({ type: "SET_RISK", target: s.target })}
                hint={s.hint}
              >
                {s.label}
              </Action>
            ))}
          </div>
        </Group>

        <Group title="At the change station">
          {(["departure", "arrival"] as const).map((which) => {
            const current = which === "arrival" ? arrivalPlatform : departurePlatform;
            return (
              <Select key={which} value="" onValueChange={(p) => run({ type: "PLATFORM_CHANGE", which, platform: p })} disabled={busy || !platforms.length}>
                <SelectTrigger aria-label={`Change ${which} platform`} className="h-10 text-sm data-[placeholder]:text-foreground">
                  <span className="flex items-center gap-2">
                    <ArrowUpDown className="size-4 text-demo" />
                    <SelectValue placeholder={`${which === "arrival" ? "First train arrives" : "Connection leaves"}: PF ${current ?? "?"}`} />
                  </span>
                </SelectTrigger>
                <SelectContent>
                  {platforms
                    .filter((p) => p !== current)
                    .map((p) => (
                      <SelectItem key={p} value={p}>
                        Move to platform {p}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            );
          })}
          <div className="grid grid-cols-2 gap-2">
            <Action icon={Users} disabled={busy} onClick={() => run({ type: "TRANSFER_DELAY", deltaMinutes: 4 })} hint="Transfer takes 4 min longer">
              Crowding
            </Action>
            <Action icon={CircleCheck} disabled={busy} onClick={() => run({ type: "TRANSFER_DELAY", deltaMinutes: -4 })} hint="−4 min">
              Crowd clears
            </Action>
          </div>
        </Group>

        <Group title="Patchy railway data">
          <Action icon={Clock4} disabled={busy} onClick={() => run({ type: "SKIP_AHEAD", minutes: 10 })} hint="The latest update gets 10 min older">
            Feed goes quiet
          </Action>
          <Action icon={History} disabled={busy} onClick={() => run({ type: "LATE_OLD_UPDATE" })} hint="An older reading arrives out of order">
            Out-of-order update
          </Action>
          <Action icon={Copy} disabled={busy} onClick={() => run({ type: "DUPLICATE_EVENT" })} hint="The same event is processed twice">
            Duplicate event
          </Action>
        </Group>

        <div aria-live="polite" className="min-h-16 rounded-lg border border-border bg-navy-950/60 px-3 py-2.5 text-xs">
          <AnimatePresence mode="wait" initial={false}>
            {simulate.isPending ? (
              <motion.p key="busy" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> Engine is processing the update…
              </motion.p>
            ) : last ? (
              <motion.div key={last.activity?.id ?? last.summary} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <p className="font-semibold text-foreground">{last.activity?.label ?? "Engine decision"}</p>
                {last.activity?.riskBefore && last.activity.riskAfter ? (
                  <p className="mt-1 flex flex-wrap items-center gap-1.5 text-muted-foreground">
                    <SignalDots state={last.activity.riskBefore} />
                    {RISK_META[last.activity.riskBefore].label}
                    <ArrowRight className="size-3" />
                    <SignalDots state={last.activity.riskAfter} />
                    <span className={RISK_META[last.activity.riskAfter].text}>{RISK_META[last.activity.riskAfter].label}</span>
                    <span>
                      , spare {last.activity.bufferBefore} → {last.activity.bufferAfter} min
                    </span>
                  </p>
                ) : null}
                <p className="mt-1 flex items-start gap-1.5 text-muted-foreground">
                  {last.summary.startsWith("Alert sent") ? (
                    <OctagonAlert className="mt-px size-3.5 shrink-0 text-risk" />
                  ) : (
                    <TriangleAlert className="mt-px size-3.5 shrink-0 opacity-0" />
                  )}
                  {last.summary}
                </p>
              </motion.div>
            ) : (
              <motion.p key="idle" className="text-muted-foreground">
                The engine&apos;s decision for each update appears here.
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
