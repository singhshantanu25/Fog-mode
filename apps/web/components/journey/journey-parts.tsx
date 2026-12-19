"use client";

import Link from "next/link";
import type { AlertRecord, AlertType, RiskAssessment, StationLayout, TrainObservation } from "@fog-mode/shared";
import {
  ArrowRight,
  ArrowUpDown,
  BellRing,
  ChevronRight,
  CircleCheck,
  CloudFog,
  Footprints,
  Mail,
  MessageSquareText,
  OctagonAlert,
  PauseCircle,
  Radio,
  TriangleAlert,
  Accessibility,
  Hourglass,
} from "lucide-react";
import { FreshnessMark, RiskBadge, SignalDots } from "@/components/signal/signal";
import { formatDay, formatRelative, formatTime, isSameDay, signed } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { JourneySummary } from "@/types/api";
import { apiModeFromEnv } from "@/services/api";

/* Journey row --------------------------------------------------------- */

const STATUS_LABEL = { MONITORING: "Monitoring", SCHEDULED: "Scheduled", COMPLETED: "Completed", CANCELLED: "Cancelled" };

export function JourneyRow({ summary, now }: { summary: JourneySummary; now: number }) {
  const { journey: j, assessment: a } = summary;
  const active = j.status === "MONITORING";
  return (
    <li>
      <Link
        href={`/journeys/detail/?id=${j.id}`}
        className="group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-surface px-4 py-3.5 transition-colors hover:border-border-strong hover:bg-surface-raised md:grid-cols-[11rem_minmax(0,1.6fr)_minmax(0,1fr)_7.5rem_auto]"
      >
        <div className="col-span-2 flex items-center gap-2 md:col-span-1">
          {active ? (
            <RiskBadge state={a.state} size="sm" uncertain={a.uncertain && a.state !== "CLEAR"} />
          ) : (
            <span className="inline-flex h-7 items-center rounded-full bg-muted px-2.5 text-xs font-semibold text-muted-foreground">
              {STATUS_LABEL[j.status]}
            </span>
          )}
        </div>
        <div className="col-span-2 min-w-0 md:col-span-1">
          <p className="truncate text-base font-semibold">
            {j.firstTrain.boardingStation.name} to {j.secondTrain.destination.name}
          </p>
          <p className="truncate text-sm text-muted-foreground">
            {j.label ? `${j.label}, ` : ""}change at {j.transferStation.name}
          </p>
        </div>
        <div className="min-w-0 text-sm">
          <p className="flex items-center gap-1.5 font-mono tabular">
            {j.firstTrain.number}
            <ArrowRight className="size-3.5 text-muted-foreground" />
            {j.secondTrain.number}
          </p>
          <p className="text-muted-foreground">
            {active ? (
              <>
                Arrives <span className="font-mono tabular text-foreground">{formatTime(a.arrival.expected)}</span>
                {a.arrival.delayMinutes ? ` (${signed(a.arrival.delayMinutes)})` : ""}
              </>
            ) : (
              formatDay(j.secondTrain.scheduledDeparture)
            )}
          </p>
        </div>
        <div className="text-sm max-md:text-right">
          {active ? (
            <>
              <p className={cn("font-semibold tabular", a.bufferMinutes < 0 ? "text-critical" : "text-foreground")}>
                {a.bufferMinutes < 0 ? `${Math.abs(a.bufferMinutes)} min short` : `${a.bufferMinutes} min spare`}
              </p>
              <FreshnessMark freshness={a.freshness} ageMinutes={a.dataAgeMinutes} compact className="text-xs" />
            </>
          ) : (
            <p className="text-muted-foreground">{formatRelative(j.secondTrain.scheduledDeparture, now)}</p>
          )}
        </div>
        <ChevronRight className="hidden size-5 text-muted-foreground transition-transform group-hover:translate-x-0.5 md:block" />
      </Link>
    </li>
  );
}

/* Transfer route ------------------------------------------------------ */

const STEP_ICON = {
  walkway: Footprints,
  footbridge: ArrowUpDown,
  underpass: ArrowUpDown,
  lift: Accessibility,
  ramp: Accessibility,
};

export function TransferRoute({ assessment: a, layout }: { assessment: RiskAssessment; layout?: StationLayout }) {
  const t = a.transfer;
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="font-mono text-2xl font-bold tabular">{t.minutes} min</p>
        <p className="text-sm text-muted-foreground">
          {t.basis === "platforms"
            ? `Platform ${t.fromPlatform} to platform ${t.toPlatform}`
            : t.basis === "station-worst-case"
              ? "Platforms not confirmed: longest change assumed"
              : "No station layout: conservative allowance"}
        </p>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {t.walkingMinutes} min walk
        {t.paceAdjustmentMinutes ? `, +${t.paceAdjustmentMinutes} for your pace` : ""}, +{t.crowdBufferMinutes} crowd allowance
        {t.stepFree ? ", step-free route" : ""}
      </p>
      {t.steps.length ? (
        <ol className="mt-4 flex flex-col">
          {t.steps.map((s, i) => {
            const Icon = STEP_ICON[s.kind];
            return (
              <li key={`${s.from}-${s.to}-${i}`} className="relative flex gap-3 pb-3 last:pb-0">
                {i < t.steps.length - 1 ? (
                  <span aria-hidden className="absolute left-[13px] top-7 h-[calc(100%-1.5rem)] w-px bg-border-strong" />
                ) : null}
                <span className="grid size-7 shrink-0 place-items-center rounded-full border border-border-strong bg-surface-raised">
                  <Icon className="size-3.5 text-night-700" />
                </span>
                <div className="min-w-0 pt-0.5">
                  <p className="text-sm">{s.label ?? `${s.fromLabel} to ${s.toLabel}`}</p>
                  <p className="text-xs text-muted-foreground">
                    {s.fromLabel} to {s.toLabel}, {s.minutes} min
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
      {layout ? (
        <p className="mt-4 rounded-md bg-demo-tint px-3 py-2 text-xs text-demo">
          Demo station layout for {layout.name}, not a surveyed plan. {layout.accessibilityNote ?? ""}
        </p>
      ) : null}
    </div>
  );
}

/* Observation log ----------------------------------------------------- */

export function ObservationLog({ observations, now }: { observations: TrainObservation[]; now: number }) {
  if (!observations.length) {
    return (
      <p className="rounded-md border border-dashed border-border-strong px-4 py-6 text-center text-sm text-muted-foreground">
        No train updates yet. The first check runs as soon as monitoring starts.
      </p>
    );
  }
  return (
    <div className="scrollbar-thin -mx-1 overflow-x-auto px-1">
      <table className="w-full min-w-[520px] text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            <th className="py-2 pr-3 font-semibold">Received</th>
            <th className="py-2 pr-3 font-semibold">Update</th>
            <th className="py-2 pr-3 font-semibold">Observed</th>
            <th className="py-2 font-semibold">Outcome</th>
          </tr>
        </thead>
        <tbody>
          {observations.map((o) => (
            <tr key={o.observationId} className={cn("border-b border-border last:border-0", o.ignoredReason && "text-muted-foreground")}>
              <td className="py-2 pr-3 font-mono tabular">{formatTime(o.receivedAt)}</td>
              <td className="py-2 pr-3">
                <span className="font-mono tabular">{o.trainNumber}</span>{" "}
                {o.kind === "LOCATION"
                  ? `${{ APPROACHING: "approaching", ARRIVED: "arrived at", DEPARTED: "left" }[o.locationStatus ?? "ARRIVED"]} ${o.stationName ?? o.stationCode}`
                  : o.kind === "DEPARTURE_PLATFORM"
                  ? `departs PF ${o.platform}`
                  : `${o.delayMinutes === 0 ? "on time" : `${signed(o.delayMinutes)} min`}${o.platform ? `, PF ${o.platform}` : ""}`}
              </td>
              <td className="py-2 pr-3 whitespace-nowrap">{formatRelative(o.observedAt, now)}</td>
              <td className="py-2">
                {o.ignoredReason ? (
                  <span className="inline-flex items-center gap-1.5 text-xs">
                    <PauseCircle className="size-3.5" />
                    Ignored: {o.ignoredReason.toLowerCase()}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs text-clear">
                    <CircleCheck className="size-3.5" />
                    Accepted
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* Alerts -------------------------------------------------------------- */

export const ALERT_META: Record<AlertType, { label: string; icon: typeof BellRing; tone: string }> = {
  MONITORING_STARTED: { label: "Monitoring started", icon: Radio, tone: "text-link bg-volt/15" },
  RISK_ESCALATED: { label: "Connection at risk", icon: TriangleAlert, tone: "text-risk bg-risk-tint" },
  CONNECTION_INFEASIBLE: { label: "Critical connection", icon: OctagonAlert, tone: "text-critical bg-critical-tint" },
  PLATFORM_CHANGED: { label: "Platform change", icon: ArrowUpDown, tone: "text-watch bg-watch-tint" },
  DATA_STALE: { label: "Railway data stale", icon: CloudFog, tone: "text-mist-800 bg-mist-200" },
  CONNECTION_RECOVERED: { label: "Connection recovered", icon: CircleCheck, tone: "text-clear bg-clear-tint" },
  TRAIN_DELAYED: { label: "Train delayed", icon: Hourglass, tone: "text-watch bg-watch-tint" },
};

export function AlertItem({
  alert,
  now,
  journeyLabel,
  journeyHref,
}: {
  alert: AlertRecord;
  now: number;
  journeyLabel?: string;
  journeyHref?: string;
}) {
  const meta = ALERT_META[alert.alertType];
  const held = alert.alertStatus === "SUPPRESSED";
  const Icon = held ? PauseCircle : meta.icon;
  return (
    <li className={cn("flex gap-3", held && "opacity-80")}>
      <span
        className={cn(
          "mt-0.5 grid size-8 shrink-0 place-items-center rounded-full",
          held ? "border border-dashed border-border-strong text-muted-foreground" : meta.tone,
        )}
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <p className="font-semibold">
            {held ? <span className="font-normal text-muted-foreground">Held, not sent: </span> : null}
            {alert.title}
          </p>
          <time dateTime={alert.createdAt} className="text-xs text-muted-foreground" title={alert.createdAt}>
            <span className="font-mono tabular">{formatTime(alert.createdAt)}</span>
            {isSameDay(alert.createdAt, new Date(now).toISOString()) ? "" : `, ${formatDay(alert.createdAt)}`}
            <span className="ml-1.5">({formatRelative(alert.createdAt, now)})</span>
          </time>
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground">{alert.message}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {alert.previousRiskState && alert.previousRiskState !== alert.riskState ? (
            <span className="inline-flex items-center gap-1.5">
              <SignalDots state={alert.previousRiskState} className="scale-90" />
              <ArrowRight className="size-3" />
              <SignalDots state={alert.riskState} className="scale-90" />
            </span>
          ) : null}
          {!held && alert.notificationChannels.length ? (
            <span className="inline-flex items-center gap-1.5">
              {alert.notificationChannels.includes("EMAIL") ? <Mail className="size-3.5" /> : null}
              {alert.notificationChannels.includes("SMS") ? <MessageSquareText className="size-3.5" /> : null}
              {apiModeFromEnv() === "live"
                ? `For ${alert.notificationChannels.map((c) => (c === "EMAIL" ? "email" : "SMS")).join(" and ")} (not sent: alerts are off)`
                : `Sent by ${alert.notificationChannels.map((c) => (c === "EMAIL" ? "email" : "SMS")).join(" and ")} (simulated)`}
            </span>
          ) : null}
          {journeyLabel && journeyHref ? (
            <Link href={journeyHref} className="font-medium text-night-700 underline-offset-2 hover:underline">
              {journeyLabel}
            </Link>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
}: {
  icon: typeof BellRing;
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-border-strong bg-surface/60 px-6 py-12 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-muted">
        <Icon className="size-5 text-muted-foreground" />
      </span>
      <p className="mt-4 text-lg font-semibold">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{body}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

