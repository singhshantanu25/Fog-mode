"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { ArrowRight, History, Mail, MessageSquareText, PauseCircle } from "lucide-react";
import type { AlertRecord } from "@fog-mode/shared";
import { ALERT_META } from "@/components/journey/journey-parts";
import { RISK_META, SignalDots } from "@/components/signal/signal";
import { formatDay, formatRelative, formatTime, isSameDay } from "@/lib/format";
import { cn } from "@/lib/utils";

export type AlertCategory = "all" | "critical" | "delayed" | "risk" | "platform" | "stale" | "recovered" | "held";

export const ALERT_CATEGORIES: Array<{ id: AlertCategory; label: string }> = [
  { id: "all", label: "All" },
  { id: "critical", label: "Critical" },
  { id: "delayed", label: "Train delayed" },
  { id: "risk", label: "Connection at risk" },
  { id: "platform", label: "Platform changes" },
  { id: "stale", label: "Stale data" },
  { id: "recovered", label: "Recovered" },
  { id: "held", label: "Held, not sent" },
];

export function inCategory(a: AlertRecord, c: AlertCategory): boolean {
  if (c === "held") return a.alertStatus === "SUPPRESSED";
  if (a.alertStatus === "SUPPRESSED") return false;
  switch (c) {
    case "all":
      return true;
    case "critical":
      return a.alertType === "CONNECTION_INFEASIBLE" || (a.alertType === "RISK_ESCALATED" && a.riskState === "CRITICAL");
    case "delayed":
      return a.alertType === "TRAIN_DELAYED";
    case "risk":
      return a.alertType === "RISK_ESCALATED";
    case "platform":
      return a.alertType === "PLATFORM_CHANGED";
    case "stale":
      return a.alertType === "DATA_STALE";
    case "recovered":
      return a.alertType === "CONNECTION_RECOVERED";
  }
}

export function AlertTime({ iso, now }: { iso: string; now: number }) {
  return (
    <time dateTime={iso} className="shrink-0 text-xs text-muted-foreground" title={iso}>
      <span className="font-mono tabular">{formatTime(iso)}</span>
      {isSameDay(iso, new Date(now).toISOString()) ? "" : `, ${formatDay(iso)}`}
      <span className="ml-1 hidden sm:inline">({formatRelative(iso, now)})</span>
    </time>
  );
}

/** A clickable alert in a list. Unread alerts carry a blue dot. */
export function AlertRow({
  alert,
  now,
  journeyLabel,
  onOpen,
  onHistory,
  selected,
}: {
  alert: AlertRecord;
  now: number;
  journeyLabel?: string;
  /** Primary action: go to the journey. */
  onOpen: () => void;
  /** Secondary: show this journey's event history. */
  onHistory?: () => void;
  selected?: boolean;
}) {
  const meta = ALERT_META[alert.alertType];
  const held = alert.alertStatus === "SUPPRESSED";
  const unread = !held && !alert.readAt;
  const Icon = held ? PauseCircle : meta.icon;
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: -10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 20 }}
      transition={{ type: "spring", stiffness: 380, damping: 32 }}
      className="relative"
    >
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "group relative flex w-full cursor-pointer gap-3 rounded-xl border px-3 py-3 text-left transition-colors",
          selected ? "border-volt/50 bg-navy-800" : "border-transparent hover:border-border hover:bg-surface-hover",
          unread && !selected && "bg-navy-850",
        )}
      >
        <span
          className={cn(
            "mt-0.5 grid size-8 shrink-0 place-items-center rounded-full",
            held ? "border border-dashed border-border-strong text-muted-foreground" : meta.tone,
          )}
        >
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-3">
            <span className={cn("text-sm", unread ? "font-bold" : "font-semibold text-foreground/90")}>
              {held ? <span className="font-normal text-muted-foreground">Held: </span> : null}
              {alert.title}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <AlertTime iso={alert.createdAt} now={now} />
              {unread ? <span aria-label="Unread" className="size-2 shrink-0 rounded-full bg-volt shadow-[0_0_6px_rgb(211_38_30/0.45)]" /> : null}
            </span>
          </span>
          <span className="mt-0.5 line-clamp-2 block text-sm text-muted-foreground">{alert.message}</span>
          {journeyLabel ? <span className="mt-1 block truncate pr-20 text-xs text-link">{journeyLabel}</span> : null}
        </span>
      </button>
      {onHistory ? (
        <button
          type="button"
          onClick={onHistory}
          aria-label={`Event history for ${journeyLabel ?? "this journey"}`}
          className="absolute bottom-2 right-2 inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95"
        >
          <History className="size-3.5" /> History
        </button>
      ) : null}
    </motion.li>
  );
}

/** Full alert, with the journey's event history around it. */
export function AlertDetail({
  alert,
  history,
  now,
  journeyLabel,
  onNavigate,
}: {
  alert: AlertRecord;
  history: AlertRecord[];
  now: number;
  journeyLabel?: string;
  onNavigate?: () => void;
}) {
  const meta = ALERT_META[alert.alertType];
  const held = alert.alertStatus === "SUPPRESSED";
  const chain = [...history].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return (
    <div>
      <div className="flex items-start gap-3">
        <span className={cn("grid size-10 shrink-0 place-items-center rounded-full", held ? "border border-dashed border-border-strong text-muted-foreground" : meta.tone)}>
          <meta.icon className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{held ? "Held decision, not sent" : meta.label}</p>
          <h3 className="text-lg font-bold leading-snug">{alert.title}</h3>
          <AlertTime iso={alert.createdAt} now={now} />
        </div>
      </div>
      <p className="mt-3 text-[0.9375rem] leading-relaxed">{alert.message}</p>
      {held && alert.suppressedReason ? <p className="mt-2 text-sm text-muted-foreground">Why it was held: {alert.suppressedReason}</p> : null}

      <dl className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-border bg-navy-900/60 p-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Risk</dt>
          <dd className="mt-0.5 flex items-center gap-1.5">
            {alert.previousRiskState && alert.previousRiskState !== alert.riskState ? (
              <>
                <SignalDots state={alert.previousRiskState} />
                <ArrowRight className="size-3 text-muted-foreground" />
              </>
            ) : null}
            <SignalDots state={alert.riskState} />
            <span className={RISK_META[alert.riskState].text}>{RISK_META[alert.riskState].label}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Delivered by</dt>
          <dd className="mt-0.5 flex items-center gap-1.5">
            {held ? (
              "Not sent"
            ) : (
              <>
                {alert.notificationChannels.includes("EMAIL") ? <Mail className="size-3.5 text-muted-foreground" /> : null}
                {alert.notificationChannels.includes("SMS") ? <MessageSquareText className="size-3.5 text-muted-foreground" /> : null}
                {alert.notificationChannels.map((c) => (c === "EMAIL" ? "Email" : "SMS")).join(" and ")} (simulated)
              </>
            )}
          </dd>
        </div>
      </dl>

      {journeyLabel ? (
        <Link
          href={`/journeys/detail/?id=${alert.journeyId}`}
          onClick={onNavigate}
          className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm transition hover:border-volt/40 hover:bg-surface-hover active:scale-[0.99]"
        >
          <span className="min-w-0">
            <span className="block text-xs text-muted-foreground">Journey</span>
            <span className="block truncate font-semibold">{journeyLabel}</span>
          </span>
          <ArrowRight className="size-4 shrink-0 text-volt" />
        </Link>
      ) : null}

      <h4 className="mt-6 text-sm font-bold">Event history for this journey</h4>
      <ol className="relative mt-3 flex flex-col gap-3 pl-5">
        <span aria-hidden className="absolute bottom-1 left-[5px] top-1 w-px bg-border-strong" />
        {chain.map((h) => {
          const m = ALERT_META[h.alertType];
          const isThis = h.alertId === alert.alertId;
          const hHeld = h.alertStatus === "SUPPRESSED";
          return (
            <li key={h.alertId} className="relative">
              <span
                aria-hidden
                className={cn(
                  "absolute -left-5 top-1 size-[11px] rounded-full border-2",
                  isThis ? "border-volt bg-volt" : hHeld ? "border-border-strong bg-navy-900" : "border-[#a8a295] bg-navy-900",
                )}
              />
              <p className={cn("text-sm", isThis ? "font-bold" : hHeld ? "text-muted-foreground" : "font-medium")}>
                {hHeld ? "Held: " : ""}
                {h.title}
              </p>
              <p className="text-xs text-muted-foreground">
                <span className="font-mono tabular">{formatTime(h.createdAt)}</span>, {m.label.toLowerCase()}
              </p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
