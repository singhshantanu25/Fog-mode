import { DEFAULT_ENGINE_CONFIG, type EngineConfig } from "./config";
import { RISK_ORDER, checkSchedulePhrase, departureDependence } from "./risk";
import { exactMinutesBetween } from "./time";
import type {
  Disruption,
  AlertMemory,
  AlertType,
  Journey,
  NotificationChannel,
  RiskAssessment,
  RiskState,
} from "./types";

export type EvaluationTrigger = "observation" | "monitoring-tick" | "journey-change";

export interface AlertDecision {
  alertType: AlertType;
  notify: boolean;
  /** Plain-language reason for the decision, shown in the decision log. */
  reason: string;
  title: string;
  message: string;
  urgent: boolean;
  deduplicationKey: string;
  previousRiskState?: RiskState;
}

export function emptyAlertMemory(): AlertMemory {
  return {
    notifiedState: null,
    lastState: null,
    riskVersion: 0,
    lastSentAtByType: {},
    staleWarningActive: false,
  };
}

export function notificationChannels(journey: Journey): NotificationChannel[] {
  const n = journey.preferences.notifications;
  const channels: NotificationChannel[] = [];
  if (n.emailEnabled && (n.toAccount || n.email)) channels.push("EMAIL");
  if (n.smsEnabled && n.smsConsent && n.phone) channels.push("SMS");
  return channels;
}

const STATE_WORD: Record<RiskState, string> = {
  CLEAR: "clear",
  WATCH: "watch",
  AT_RISK: "at risk",
  CRITICAL: "critical",
};

function inCooldown(
  memory: AlertMemory,
  type: AlertType,
  now: string,
  config: EngineConfig,
): number | null {
  const last = memory.lastSentAtByType[type];
  if (!last) return null;
  const since = exactMinutesBetween(last, now);
  return since < config.alerts.cooldownMinutes ? Math.ceil(config.alerts.cooldownMinutes - since) : null;
}

/**
 * A recovery counts once the improved state (or better) has been seen on
 * evaluations spanning at least recoveryConfirmMinutes. The first sighting
 * only starts the clock.
 */
function recoveryConfirmed(memory: AlertMemory, state: RiskState, now: string, config: EngineConfig): boolean {
  const c = memory.recoveryCandidate;
  if (!c || RISK_ORDER[state] > RISK_ORDER[c.state]) {
    // New candidate, or it slipped back part of the way: restart the clock at this state.
    memory.recoveryCandidate = { state, firstSeenAt: now };
    return config.alerts.recoveryConfirmMinutes <= 0;
  }
  if (RISK_ORDER[state] < RISK_ORDER[c.state]) {
    // Improved further: keep the original start, report the better state.
    memory.recoveryCandidate = { state: c.state, firstSeenAt: c.firstSeenAt };
  }
  return exactMinutesBetween(c.firstSeenAt, now) >= config.alerts.recoveryConfirmMinutes;
}

export interface EvaluateInput {
  journey: Journey;
  assessment: RiskAssessment;
  memory: AlertMemory;
  now: string;
  trigger: EvaluationTrigger;
  config?: EngineConfig;
}

/**
 * Decide which notifications a new assessment warrants. Pure: it returns the
 * decisions and the next memory, and the caller persists both. Alerts are
 * driven by state transitions against what the passenger was last told,
 * never by every update.
 */
const DISRUPTION_TITLE: Record<Disruption, string> = {
  FIRST_CANCELLED: "First train cancelled",
  FIRST_SKIPS_STATION: "First train not stopping at your change",
  SECOND_CANCELLED: "Connecting train cancelled",
  SECOND_SKIPS_STATION: "Connecting train not stopping at your change",
  SECOND_DEPARTED: "Connecting train has left",
};

export function evaluateAlerts(input: EvaluateInput): { decisions: AlertDecision[]; memory: AlertMemory } {
  const config = input.config ?? DEFAULT_ENGINE_CONFIG;
  const { journey, assessment: a, now, trigger } = input;
  const memory: AlertMemory = {
    ...input.memory,
    lastSentAtByType: { ...input.memory.lastSentAtByType },
  };
  const decisions: AlertDecision[] = [];
  const t1 = journey.firstTrain.number;
  const station = journey.transferStation.name;
  const departed = a.minutesToDeparture < 0;

  if (memory.lastState !== a.state) memory.riskVersion += 1;
  const version = memory.riskVersion;
  const key = (type: AlertType | "NO_CHANGE", extra = "") => `${journey.id}:${type}:v${version}${extra ? `:${extra}` : ""}`;

  const push = (d: Omit<AlertDecision, "notify" | "reason"> & { bypassCooldown?: boolean; reason: string }) => {
    const wait = d.bypassCooldown ? null : inCooldown(memory, d.alertType, now, config);
    const notify = wait === null;
    decisions.push({
      alertType: d.alertType,
      notify,
      reason: notify ? d.reason : `Held: a ${d.alertType.toLowerCase().replace(/_/g, " ")} alert went out recently (${wait} min cooldown left).`,
      title: d.title,
      message: d.message,
      urgent: d.urgent,
      deduplicationKey: d.deduplicationKey,
      previousRiskState: d.previousRiskState,
    });
    if (notify) memory.lastSentAtByType[d.alertType] = now;
  };

  /**
   * A cancelled or diverted train, or a connecting train that has gone, is
   * told once per kind, straight away, even after the timetable departure
   * (when the connecting train has just left is exactly when it matters).
   */
  const pushDisruption = () => {
    const d = a.disruption;
    if (!d || memory.lastDisruption === d.kind) return;
    push({
      alertType: "CONNECTION_INFEASIBLE",
      title: DISRUPTION_TITLE[d.kind],
      message: `${d.message} Look at later services to ${journey.secondTrain.destination.name} now, and check with the station or NTES before you act.`,
      urgent: true,
      deduplicationKey: key("CONNECTION_INFEASIBLE", d.kind),
      previousRiskState: memory.notifiedState ?? undefined,
      reason: "RailRadar reported a cancellation, a diversion or a departure that breaks the connection. Urgent alerts skip the cooldown.",
      bypassCooldown: true,
    });
    memory.lastDisruption = d.kind;
    memory.notifiedState = "CRITICAL";
    memory.lastState = "CRITICAL";
  };

  if (memory.notifiedState !== null) pushDisruption();
  if (departed) {
    memory.lastState = a.state;
    return { decisions, memory };
  }

  const dependence = departureDependence(journey, a.departure);
  const withDependence = (m: string) => (dependence ? `${m} ${dependence}` : m);

  /* 1. First evaluation: confirm monitoring has started. */
  if (memory.notifiedState === null) {
    push({
      alertType: "MONITORING_STARTED",
      title: "Monitoring started",
      message: `We're watching train ${t1} into ${station}. ${checkSchedulePhrase(a.minutesToDeparture, a.checkIntervalMinutes, config)} Current status: ${STATE_WORD[a.state]}.`,
      urgent: false,
      deduplicationKey: key("MONITORING_STARTED"),
      reason: "First assessment for this journey.",
      bypassCooldown: true,
    });
    memory.notifiedState = a.state;
    memory.lastState = a.state;
    memory.lastArrivalPlatform = a.currentArrivalPlatform;
    memory.lastDeparturePlatform = a.currentDeparturePlatform;
    memory.staleWarningActive = a.freshness === "STALE" && a.arrival.basis === "observed";
    memory.lastNotifiedDelay = a.arrival.basis === "observed" ? a.arrival.delayMinutes : 0;
    pushDisruption();
    return { decisions, memory };
  }

  /* 2. Platform changes always trigger a recalculation and a notice. */
  const arrivalChanged =
    memory.lastArrivalPlatform !== undefined &&
    a.currentArrivalPlatform !== undefined &&
    a.currentArrivalPlatform !== memory.lastArrivalPlatform;
  const departureChanged =
    memory.lastDeparturePlatform !== undefined &&
    a.currentDeparturePlatform !== undefined &&
    a.currentDeparturePlatform !== memory.lastDeparturePlatform;
  if (arrivalChanged || departureChanged) {
    const which = departureChanged
      ? `Your connecting train now leaves from platform ${a.currentDeparturePlatform}.`
      : `Train ${t1} now arrives on platform ${a.currentArrivalPlatform}.`;
    push({
      alertType: "PLATFORM_CHANGED",
      title: "Platform changed",
      message: `${which} We've recalculated your change at ${station}: about ${a.transfer.minutes} min.`,
      urgent: false,
      deduplicationKey: key(
        "PLATFORM_CHANGED",
        `${a.currentArrivalPlatform ?? "-"}-${a.currentDeparturePlatform ?? "-"}`,
      ),
      reason: "Platform assignment changed, which changes the walking route.",
      bypassCooldown: true,
    });
  }
  memory.lastArrivalPlatform = a.currentArrivalPlatform ?? memory.lastArrivalPlatform;
  memory.lastDeparturePlatform = a.currentDeparturePlatform ?? memory.lastDeparturePlatform;

  /* 3. Stale data: warn once per outage, without claiming a missed train. */
  // Once train 1 is confirmed at the station, a quiet feed isn't news to the passenger.
  const likelyArrived = a.arrivalConfirmed === true;
  // When the same evaluation also raises the risk, the escalation message
  // already says updates have stopped, so one message is sent, not two.
  const escalatingOnStaleData = a.uncertain && RISK_ORDER[a.state] > RISK_ORDER[memory.notifiedState];
  if (a.freshness === "STALE" && a.arrival.basis === "observed" && !likelyArrived) {
    if (!memory.staleWarningActive && escalatingOnStaleData) {
      memory.staleWarningActive = true;
    } else if (!memory.staleWarningActive) {
      push({
        alertType: "DATA_STALE",
        title: "No recent update for your train",
        message: `We haven't had a confirmed update for train ${t1} in ${a.dataAgeMinutes} min. Your connection estimate is uncertain until we do. This doesn't mean you'll miss it.`,
        urgent: false,
        // Keyed on the last update we had, not on its age, so two concurrent
        // evaluations of the same outage produce the same key.
        deduplicationKey: key("DATA_STALE", a.latestObservationId ?? "none"),
        reason: "Train data crossed the stale threshold.",
      });
      memory.staleWarningActive = true;
    }
  } else if (memory.staleWarningActive && a.freshness === "FRESH") {
    memory.staleWarningActive = false;
  }

  /* 4. Risk transitions against what the passenger was last told. */
  const told = memory.notifiedState;
  const worse = RISK_ORDER[a.state] > RISK_ORDER[told];
  const better = RISK_ORDER[a.state] < RISK_ORDER[told];

  // Any evaluation that isn't an improvement cancels a pending recovery.
  if (!better) memory.recoveryCandidate = undefined;

  if (worse) {
    if (a.state === "CRITICAL") {
      push({
        alertType: "CONNECTION_INFEASIBLE",
        title: "Connection unlikely",
        message: withDependence(`Train ${t1} is now expected too late to make the change at ${station} (${Math.abs(a.bufferMinutes)} min short). Look at later services to ${journey.secondTrain.destination.name} now.`),
        urgent: true,
        deduplicationKey: key("CONNECTION_INFEASIBLE"),
        previousRiskState: told,
        reason: `Risk rose from ${STATE_WORD[told]} to critical. Urgent alerts skip the cooldown.`,
        bypassCooldown: true,
      });
    } else {
      push({
        alertType: "RISK_ESCALATED",
        title: a.state === "AT_RISK" ? "Connection at risk" : "Connection getting tight",
        message: withDependence(a.uncertain
          ? `We haven't had a confirmed update for train ${t1} in ${a.dataAgeMinutes ?? "some"} min, so we're allowing for more delay. On that cautious estimate you'd have ${a.bufferMinutes} min spare at ${station}. This doesn't mean you'll miss it.`
          : a.state === "AT_RISK"
            ? `Train ${t1} is running ${a.arrival.delayMinutes} min late. Your spare time is down to ${a.bufferMinutes} min for a change of about ${a.transfer.minutes} min at ${station}. Check your backup options.`
            : `Train ${t1} is running ${a.arrival.delayMinutes} min late. You still have ${a.bufferMinutes} min spare at ${station}, but it's tighter than planned.`),
        urgent: false,
        deduplicationKey: key("RISK_ESCALATED"),
        previousRiskState: told,
        reason: `Risk rose from ${STATE_WORD[told]} to ${STATE_WORD[a.state]}.`,
        bypassCooldown: true,
      });
    }
    memory.notifiedState = a.state;
    memory.lastNotifiedDelay = a.arrival.delayMinutes;
  } else if (better) {
    if (a.freshness === "STALE" || a.arrival.basis !== "observed") {
      decisions.push({
        alertType: "CONNECTION_RECOVERED",
        notify: false,
        reason: "Held: the estimate improved but the data isn't confirmed, so we won't say it's better yet.",
        title: "Connection improving",
        message: "",
        urgent: false,
        deduplicationKey: key("CONNECTION_RECOVERED", "unconfirmed"),
        previousRiskState: told,
      });
    } else if (!recoveryConfirmed(memory, a.state, now, config)) {
      decisions.push({
        alertType: "CONNECTION_RECOVERED",
        notify: false,
        reason: `Held: the estimate improved to ${STATE_WORD[a.state]}, but it must hold for ${config.alerts.recoveryConfirmMinutes} min before we say so, so a buffer near a boundary can't flip alerts back and forth.`,
        title: "Connection improving",
        message: "",
        urgent: false,
        deduplicationKey: key("CONNECTION_RECOVERED", `pending-${a.state}`),
        previousRiskState: told,
      });
    } else {
      memory.recoveryCandidate = undefined;
      const before = decisions.length;
      push({
        alertType: "CONNECTION_RECOVERED",
        title: a.state === "CLEAR" ? "Connection back on track" : "Connection improving",
        message: withDependence(
          a.state === "CLEAR"
            ? `Based on the latest confirmed update, you now have ${a.bufferMinutes} min spare at ${station}.`
            : `Based on the latest confirmed update, your spare time at ${station} is up to ${a.bufferMinutes} min. It's still ${STATE_WORD[a.state]}, so stay ready.`,
        ),
        urgent: false,
        deduplicationKey: key("CONNECTION_RECOVERED"),
        previousRiskState: told,
        reason: `Risk eased from ${STATE_WORD[told]} to ${STATE_WORD[a.state]} on confirmed data.`,
      });
      if (decisions[before]?.notify) {
        memory.notifiedState = a.state;
        memory.lastNotifiedDelay = a.arrival.delayMinutes;
      }
    }
  } else if (
    trigger === "observation" &&
    a.arrival.basis === "observed" &&
    a.freshness === "FRESH" &&
    a.arrival.delayMinutes - (memory.lastNotifiedDelay ?? 0) >= config.alerts.delayStepMinutes
  ) {
    /* 5. Same risk, but the train has lost a noticeable amount of time. */
    const was = memory.lastNotifiedDelay ?? 0;
    const before = decisions.length;
    push({
      alertType: "TRAIN_DELAYED",
      title: "Train delayed",
      message: withDependence(`Train ${t1} is now running ${a.arrival.delayMinutes} min late (${was} min when we last told you). Your connection is still ${STATE_WORD[a.state]}: ${
        a.bufferMinutes >= 0 ? `${a.bufferMinutes} min spare` : `${Math.abs(a.bufferMinutes)} min short`
      } at ${station}.`),
      urgent: false,
      deduplicationKey: key("TRAIN_DELAYED", String(a.arrival.delayMinutes)),
      reason: `Delay grew by ${a.arrival.delayMinutes - was} min since the last notice, without changing the risk.`,
    });
    if (decisions[before]?.notify) memory.lastNotifiedDelay = a.arrival.delayMinutes;
  } else if (trigger === "observation" && decisions.length === 0) {
    decisions.push({
      alertType: "RISK_ESCALATED",
      notify: false,
      reason: `Held: still ${STATE_WORD[a.state]} after this update, so there's nothing new to tell you.`,
      title: "No change",
      message: "",
      urgent: false,
      deduplicationKey: key("NO_CHANGE", now),
    });
  }

  memory.lastState = a.state;
  return { decisions, memory };
}
