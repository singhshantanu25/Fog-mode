import { DEFAULT_ENGINE_CONFIG } from "@fog-mode/shared";
import { formatDuration, formatTime } from "@/lib/format";
import type { AnswerCard, JourneyDetail } from "@/types/api";

/**
 * MOCK travel assistant. Phase 8 replaces this with Gemini, given the same
 * structured input. Like the real one, it only restates what the risk engine
 * computed: it never invents delays, platforms or schedules, and it never
 * decides feasibility on its own.
 */

const STATE_WORDS = {
  CLEAR: "comfortable",
  WATCH: "tighter than planned",
  AT_RISK: "at risk",
  CRITICAL: "unlikely on the current estimate",
} as const;

export interface AssistantReply {
  content: string;
  grounding: string[];
  cards?: AnswerCard[];
}

const TONE = { CLEAR: "clear", WATCH: "watch", AT_RISK: "risk", CRITICAL: "critical" } as const;

export function answer(question: string, detail: JourneyDetail): AssistantReply {
  const q = question.toLowerCase();
  const { journey: j, assessment: a } = detail;
  const station = j.transferStation.name;
  const t1 = `${j.firstTrain.number} ${j.firstTrain.name}`;
  const t2 = `${j.secondTrain.number} ${j.secondTrain.name}`;

  const grounding = [
    `Risk state: ${a.state} (confidence ${a.confidence.toLowerCase()})`,
    `Data freshness: ${a.freshness}${a.dataAgeMinutes !== null ? `, ${a.dataAgeMinutes} min old` : ""}`,
    `Arrival range: ${formatTime(a.arrival.earliest)}–${formatTime(a.arrival.latest)}, expected ${formatTime(a.arrival.expected)}`,
    `Transfer: ${a.transfer.minutes} min${a.transfer.uncertain ? " (platforms unconfirmed)" : ""}`,
    `Spare time: ${a.bufferMinutes} min after a ${a.safetyBufferMinutes} min safety margin`,
  ];

  const spare: AnswerCard = {
    label: a.bufferMinutes < 0 ? "Short by" : "Spare time",
    value: `${Math.abs(a.bufferMinutes)} min`,
    tone: TONE[a.state],
    note: `after a ${a.safetyBufferMinutes} min margin`,
  };
  const arrivalCard: AnswerCard = {
    label: "Expected arrival",
    value: formatTime(a.arrival.expected),
    tone: "neutral",
    note: `window ${formatTime(a.arrival.earliest)} to ${formatTime(a.arrival.latest)}`,
  };
  const transferCard: AnswerCard = {
    label: "Platform change",
    value: `${a.transfer.minutes} min`,
    tone: "neutral",
    note: a.transfer.basis === "platforms" ? `PF ${a.transfer.fromPlatform} to PF ${a.transfer.toPlatform}` : "platforms not confirmed",
  };

  if (a.minutesToDeparture < 0) {
    return {
      content: `Your connecting train, ${t2}, was due to leave ${station} at ${formatTime(j.secondTrain.scheduledDeparture)}, so monitoring for this journey has finished.`,
      grounding,
    };
  }

  const staleNote =
    a.freshness === "STALE"
      ? ` One caveat: the last confirmed update for ${t1} was ${a.dataAgeMinutes ?? "a while"} min ago, so treat this as a cautious estimate rather than a certainty.`
      : "";

  if (/(alternative|backup|other train|next train|option|if i miss|missed)/.test(q)) {
    return {
      content: `I don't have a list of later trains from ${station} in demo mode, and I won't guess one. ${
        a.state === "CLEAR" || a.state === "WATCH"
          ? "Right now you probably won't need a backup, but it helps to know your options."
          : "Given the current estimate, it's worth lining up a backup now."
      } Check the next services to ${j.secondTrain.destination.name} on NTES or the IRCTC app, ask at the enquiry counter at ${station}, and keep your ticket: if ${t1}'s delay makes you miss ${t2}, the TDR rules on your booking decide what you can claim. I'll keep watching and tell you if the risk changes.`,
      grounding,
      cards: [spare, { label: "Decision point", value: formatTime(j.secondTrain.scheduledDeparture), tone: "neutral", note: `${t2} leaves` }],
    };
  }

  if (/(further|more delay|another|worse|later still|increase|what if|what happens)/.test(q)) {
    const r = DEFAULT_ENGINE_CONFIG.risk;
    const toAtRisk = a.bufferMinutes - r.watchMinBuffer + 1;
    const toCritical = a.bufferMinutes - r.atRiskMinBuffer + 1;
    const parts: string[] = [];
    if (a.state === "CLEAR" || a.state === "WATCH") {
      parts.push(`If ${t1} loses about ${Math.max(1, toAtRisk)} more min, your connection moves to at risk.`);
    }
    if (a.state !== "CRITICAL") {
      parts.push(`Beyond roughly ${Math.max(1, toCritical)} more min of delay, there wouldn't be enough time to change platforms and keep your ${a.safetyBufferMinutes} min margin.`);
    } else {
      parts.push(`You're already short by ${Math.abs(a.bufferMinutes)} min on the current estimate, so any further delay makes the connection less likely. If ${t1} makes up ${Math.abs(a.bufferMinutes) + 1} min, it becomes possible again.`);
    }
    parts.push("These figures come from the current estimate and your settings; they'll change as new updates arrive.");
    const cards: AnswerCard[] =
      a.state === "CRITICAL"
        ? [spare, { label: "Needs to recover", value: `${Math.abs(a.bufferMinutes) + 1} min`, tone: "watch" }]
        : [
            ...(a.state === "CLEAR" || a.state === "WATCH"
              ? [{ label: "At risk after", value: `+${Math.max(1, toAtRisk)} min`, tone: "risk" as const, note: "more delay" }]
              : []),
            { label: "Critical after", value: `+${Math.max(1, toCritical)} min`, tone: "critical", note: "more delay" },
          ];
    return { content: parts.join(" ") + staleNote, grounding, cards };
  }

  if (/(platform).*(chang|moved|differ)|has my platform|which platform/.test(q)) {
    const changes = detail.observations
      .filter((o) => !o.ignoredReason && o.platform && (o.kind === "DEPARTURE_PLATFORM" || o.kind === "ARRIVAL_STATUS"))
      .sort((x, y) => x.receivedAt.localeCompare(y.receivedAt));
    const dep = a.currentDeparturePlatform;
    const arr = a.currentArrivalPlatform;
    const depChanged = Boolean(j.expectedDeparturePlatform && dep && dep !== j.expectedDeparturePlatform);
    const arrChanged = Boolean(j.expectedArrivalPlatform && arr && arr !== j.expectedArrivalPlatform);
    const parts: string[] = [];
    if (depChanged) parts.push(`Yes. ${t2} now leaves from platform ${dep}, not platform ${j.expectedDeparturePlatform} as planned.`);
    if (arrChanged) parts.push(`${depChanged ? "Also, " : "Yes. "}${t1} now arrives on platform ${arr}, not platform ${j.expectedArrivalPlatform}.`);
    if (!parts.length) {
      parts.push(
        dep || arr
          ? `No change so far. ${t1} is due on platform ${arr ?? "(not confirmed)"} and ${t2} leaves from platform ${dep ?? "(not confirmed)"}.`
          : "The railway hasn't confirmed either platform yet, so I can't say. I've allowed for the longest likely walk until it does.",
      );
    }
    parts.push(`Changing at ${station} takes about ${formatDuration(a.transfer.minutes)} on the current route.`);
    if (!changes.length) parts.push("These platforms are from your plan; no platform update has come in from the railway yet.");
    return { content: parts.join(" "), grounding, cards: [transferCard, spare] };
  }

  if (/(how much|how long|need|required|enough time).*(transfer|change|walk|time)|transfer time/.test(q)) {
    const pace = j.preferences.walkingPace;
    return {
      content: `You need about ${formatDuration(a.transfer.minutes)} to change at ${station}: ${a.transfer.walkingMinutes} min of walking${
        a.transfer.paceAdjustmentMinutes ? `, ${a.transfer.paceAdjustmentMinutes} min more at your ${pace} pace` : ""
      }, a ${a.transfer.crowdBufferMinutes} min crowd allowance${
        a.transfer.stationDelayMinutes ? `, and ${a.transfer.stationDelayMinutes} min reported extra at the station` : ""
      }. On top of that you asked to keep ${a.safetyBufferMinutes} min spare, so ${t1} needs to reach ${station} by ${formatTime(
        new Date(Date.parse(j.secondTrain.scheduledDeparture) - (a.transfer.minutes + a.safetyBufferMinutes) * 60_000).toISOString(),
      )} for a comfortable change.${a.transfer.uncertain ? " Platforms aren't confirmed yet, so I've assumed the longest change." : ""}`,
      grounding,
      cards: [transferCard, { label: "Safety margin", value: `${a.safetyBufferMinutes} min`, tone: "neutral" }, spare],
    };
  }

  if (/(why|reason|explain)/.test(q)) {
    return {
      content: `Your connection is ${STATE_WORDS[a.state]} because: ${a.reasons.map((r) => r.replace(/\.$/, "")).join("; ")}.${staleNote}`,
      grounding,
      cards: [spare, arrivalCard, transferCard],
    };
  }

  if (/(what should|do now|next step|advice|what do i)/.test(q)) {
    return { content: a.recommendedAction + staleNote, grounding, cards: [spare] };
  }

  if (/(platform|walk|change|transfer|footbridge|lift)/.test(q)) {
    const route = a.transfer.steps.length
      ? a.transfer.steps.map((s) => s.label ?? `${s.fromLabel} to ${s.toLabel}`).join(", then ")
      : "a conservative station-wide allowance";
    const platforms =
      a.transfer.basis === "platforms"
        ? `from platform ${a.transfer.fromPlatform} to platform ${a.transfer.toPlatform}`
        : "between platforms that aren't confirmed yet, so I've allowed for the longest likely change";
    return {
      cards: [transferCard],
      content: `At ${station} you'll change ${platforms}. The route is ${route.toLowerCase()}, about ${formatDuration(a.transfer.minutes)} at your ${j.preferences.walkingPace} pace including a crowd allowance${j.preferences.stepFree ? ", using step-free connectors only" : ""}.`,
      grounding,
    };
  }

  // Default: will I catch it?
  const arrival =
    a.arrival.basis === "observed"
      ? `${t1} is expected at ${station} around ${formatTime(a.arrival.expected)} (somewhere between ${formatTime(a.arrival.earliest)} and ${formatTime(a.arrival.latest)}).`
      : `There's no live update for ${t1} yet, so I'm using the timetable: ${formatTime(a.arrival.scheduled)} at ${station}.`;
  const verdict =
    a.bufferMinutes >= 0
      ? `With about ${formatDuration(a.transfer.minutes)} to change platforms and your ${a.safetyBufferMinutes} min margin, you'd have ${a.bufferMinutes} min spare before ${t2} leaves at ${formatTime(j.secondTrain.scheduledDeparture)}.`
      : `With about ${formatDuration(a.transfer.minutes)} to change platforms and your ${a.safetyBufferMinutes} min margin, you'd be ${Math.abs(a.bufferMinutes)} min short of ${t2}'s ${formatTime(j.secondTrain.scheduledDeparture)} departure.`;
  return {
    content: `${arrival} ${verdict} Right now the connection looks ${STATE_WORDS[a.state]}.${staleNote}`,
    grounding,
    cards: [arrivalCard, transferCard, spare],
  };
}
