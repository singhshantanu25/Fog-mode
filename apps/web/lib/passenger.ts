import type { Journey, RiskAssessment, RiskState } from "@fog-mode/shared";
import { formatTime } from "@/lib/format";

/**
 * Passenger language. Everything here is derived from the risk engine's
 * assessment; nothing is estimated separately, so the words always agree
 * with the numbers behind "Why is my connection at risk?".
 */

export const PASSENGER_STATUS: Record<RiskState, { label: string; message: string }> = {
  CLEAR: { label: "Clear", message: "You have enough time to catch your connecting train." },
  WATCH: { label: "Watch", message: "Your connection time is getting shorter. We're monitoring your journey." },
  AT_RISK: { label: "At risk", message: "You may miss your connecting train. Consider an alternative." },
  CRITICAL: { label: "Critical", message: "Your current connection is unlikely to be possible. Check another train." },
};

export interface Verdict {
  /** Minutes between reaching the platform and departure (negative = late). */
  slack: number;
  sentence: string;
  /** Extra sentence when the estimate is cautious or timetable-only. */
  caveat?: string;
  planningArrival: string;
}

export function connectionVerdict(a: RiskAssessment): Verdict {
  // The engine's buffer already subtracts the walk and your safety margin.
  // Adding the margin back gives the real minutes to spare on the platform.
  const slack = a.bufferMinutes + a.safetyBufferMinutes;
  const planningArrival = a.planningArrival === "expected" ? a.arrival.expected : a.arrival.latest;
  if (a.disruption) {
    return { slack, sentence: a.disruption.message, caveat: "RailRadar is an independent service, so check with the station or NTES before you act.", planningArrival };
  }
  const sentence =
    slack < 0
      ? `You're likely to miss your connecting train by about ${-slack} minute${slack === -1 ? "" : "s"}.`
      : a.bufferMinutes < 0
        ? `You'd reach the platform with only ${slack} minute${slack === 1 ? "" : "s"} to spare, less than the ${a.safetyBufferMinutes} minute safety margin.`
        : `You should have about ${a.bufferMinutes} minute${a.bufferMinutes === 1 ? "" : "s"} to spare after changing platforms.`;
  const caveat =
    a.arrival.basis !== "observed"
      ? "There's no running status for your train yet, so this uses the timetable."
      : a.planningArrival === "latest"
        ? `We haven't heard from the railway for ${a.dataAgeMinutes} minutes, so this allows for more delay than reported.`
        : undefined;
  return { slack, sentence, caveat, planningArrival };
}

export interface Explanation {
  key: "train" | "departure" | "walk" | "margin";
  text: string;
}

export function explainConnection(j: Journey, a: RiskAssessment): Explanation[] {
  const lines = explainTimes(j, a);
  return a.disruption ? [{ key: "train", text: a.disruption.message }, ...lines] : lines;
}

function explainTimes(j: Journey, a: RiskAssessment): Explanation[] {
  const d = a.arrival.delayMinutes;
  const train =
    a.arrival.basis !== "observed"
      ? `We haven't had a running status for train ${j.firstTrain.number} yet, so we're using the timetable.`
      : a.freshness === "STALE"
        ? `We haven't heard from the railway for ${a.dataAgeMinutes} minutes, so we're allowing for extra delay.`
        : d > 0
          ? `Your first train is arriving later than planned: about ${d} minutes late, now due at ${formatTime(a.arrival.expected)}.`
          : d < 0
            ? `Your first train is running about ${-d} minutes early.`
            : "Your first train is running on time.";
  const t = a.transfer;
  const samePlatform = t.basis === "platforms" && t.fromPlatform && t.fromPlatform === t.toPlatform;
  const bothKnown = Boolean(a.currentArrivalPlatform && a.currentDeparturePlatform);
  const walk =
    (samePlatform
      ? `Both trains use platform ${t.fromPlatform}, so there's no platform to cross. We allow ${t.minutes} minutes`
      : `You need about ${t.minutes} minutes to change platforms` + (t.basis === "platforms" ? ` at ${j.transferStation.name}` : "")) +
    (t.basis === "station-default" && bothKnown
      ? `. We don't have a map of ${j.transferStation.name} yet, so we've allowed a cautious time.`
      : t.basis === "station-default"
        ? `. Platforms aren't confirmed and we don't have a map of ${j.transferStation.name} yet, so we've allowed a cautious time.`
        : t.uncertain
          ? ". Platforms aren't confirmed, so we've allowed for the longest walk."
          : ".") +
    (t.stationDelayMinutes ? ` That includes ${t.stationDelayMinutes} minutes for crowding.` : "");
  const margin = `We recommend keeping an extra ${a.safetyBufferMinutes} minutes for safety.`;
  const dep = a.departure;
  return [
    { key: "train", text: train },
    ...(dep && dep.basis === "live-delay"
      ? [{
          key: "departure" as const,
          text: `Train ${j.secondTrain.number} is reported ${dep.reportedDelayMinutes} minutes late. We count on ${dep.creditedDelayMinutes} of those, in case it makes up time.`,
        }]
      : []),
    { key: "walk", text: walk },
    { key: "margin", text: margin },
  ];
}

export function needsAlternative(state: RiskState): boolean {
  return state === "AT_RISK" || state === "CRITICAL";
}
