import {
  addMinutes,
  checkCandidate,
  earliestAlternativeDeparture,
  type Journey,
  type RecoveryResult,
  type RiskAssessment,
  type TrainDataStatus,
} from "@fog-mode/shared";
import { LATER_CHANGE_MINUTES } from "../services/recovery";

/**
 * Backend tools the assistant may call (Gemini function calling).
 *
 * Every tool is read-only and answers from what the backend already holds:
 * the journey, the deterministic engine's assessment, each train's data
 * status, and the stored result of the last recovery search. No tool calls
 * RailRadar, so an assistant message never spends railway quota; searches
 * run only on risk events or the passenger's "Find alternatives" button.
 * The model chooses which tools to call; the backend runs them and decides
 * what they return.
 */

export interface ToolContext {
  journey: Journey;
  assessment: RiskAssessment;
  trains: TrainDataStatus[];
  recovery: RecoveryResult | undefined;
  now: string;
}

export interface ToolDeclaration {
  name: string;
  description: string;
  parametersJsonSchema: object;
}

export interface ToolCall {
  name: string;
  args?: Record<string, unknown>;
}

const none = { type: "object", properties: {}, additionalProperties: false } as const;
const train = {
  type: "object",
  properties: { trainNumber: { type: "string", description: "A train number exactly as returned by searchAlternativeItineraries." } },
  required: ["trainNumber"],
  additionalProperties: false,
} as const;

export const TOOL_DECLARATIONS: ToolDeclaration[] = [
  { name: "getCurrentJourneySnapshot", description: "The passenger's two trains, change station, destination and scheduled times.", parametersJsonSchema: none },
  { name: "getConnectionRisk", description: "The deterministic risk engine's current verdict on the planned connection: state, spare minutes, predicted arrival, recommended action.", parametersJsonSchema: none },
  { name: "getDataFreshness", description: "How old each train's railway data is, when RailRadar last updated it, and when the next automatic check is.", parametersJsonSchema: none },
  { name: "getStationTransferEstimate", description: "The engine's estimate of the time needed to change trains at the change station, and what it is based on.", parametersJsonSchema: none },
  {
    name: "searchAlternativeItineraries",
    description: "The stored result of the last alternative-connection search from the change station to the destination, ranked by the backend's feasibility rules. Does not start a new search.",
    parametersJsonSchema: none,
  },
  { name: "getAlternativeTrainLiveStatus", description: "What the last selective live check found for one alternative train.", parametersJsonSchema: train },
  {
    name: "validateAlternativeConnection",
    description: "Re-run the backend's feasibility rules now for the stored alternative that starts with this train, against the latest predicted arrival.",
    parametersJsonSchema: train,
  },
];

const ist = (iso: string) => addMinutes(iso, 330).slice(11, 16);

function findOption(ctx: ToolContext, trainNumber: unknown) {
  const n = String(trainNumber ?? "").trim();
  if (!ctx.recovery || !/^[0-9A-Za-z]{1,10}$/.test(n)) return undefined;
  return ctx.recovery.candidates.find((c) => c.legs.some((l) => l.trainNumber === n));
}

/** Runs one tool. Unknown tools and bad arguments get an error object, never an exception. */
export function runTool(call: ToolCall, ctx: ToolContext): unknown {
  const { journey: j, assessment: a } = ctx;
  switch (call.name) {
    case "getCurrentJourneySnapshot":
      return {
        firstTrain: { number: j.firstTrain.number, name: j.firstTrain.name, from: j.firstTrain.boardingStation.name, scheduledArrivalAtChangeIST: ist(j.firstTrain.scheduledArrival) },
        changeStation: j.transferStation.name,
        connectingTrain: { number: j.secondTrain.number, name: j.secondTrain.name, scheduledDepartureIST: ist(j.secondTrain.scheduledDeparture) },
        destination: j.secondTrain.destination.name,
        isDemo: j.isDemo,
      };
    case "getConnectionRisk":
      return {
        state: a.state, confidence: a.confidence, spareMinutes: a.bufferMinutes, safetyMarginMinutes: a.safetyBufferMinutes,
        predictedArrivalIST: ist(a.planningArrival === "latest" ? a.arrival.latest : a.arrival.expected), arrivalBasis: a.arrival.basis,
        delayMinutes: a.arrival.delayMinutes, uncertain: a.uncertain, headline: a.headline, recommendedAction: a.recommendedAction,
        disruption: a.disruption ? { kind: a.disruption.kind, train: a.disruption.train, whatWasReported: a.disruption.message } : null,
      };
    case "getDataFreshness":
      return ctx.trains.map((t) => ({
        train: t.trainNumber, role: t.role === "FIRST" ? "first train" : "connecting train", freshness: t.freshness,
        railRadarUpdatedIST: t.providerUpdatedAt ? ist(t.providerUpdatedAt) : null, ageMinutes: t.ageMinutes ?? null,
        nextAutomaticCheckIST: t.nextCheckAt ? ist(t.nextCheckAt) : null,
      }));
    case "getStationTransferEstimate":
      return {
        minutes: a.transfer.minutes, basis: a.transfer.basis, platformsConfirmed: !a.transfer.uncertain,
        fromPlatform: a.transfer.fromPlatform ?? null, toPlatform: a.transfer.toPlatform ?? null, stepFree: a.transfer.stepFree,
      };
    case "searchAlternativeItineraries": {
      const r = ctx.recovery;
      const earliest = earliestAlternativeDeparture(a);
      if (!r) {
        return {
          searched: false,
          earliestYouCouldBoardIST: ist(earliest.at),
          note: "No alternative search has run for this journey. The backend searches automatically when the connection becomes at risk, or when the passenger presses Find alternatives on the journey page.",
        };
      }
      return {
        searched: true,
        searchedAtIST: ist(r.searchedAt),
        outcome: r.outcome,
        note: r.note ?? null,
        earliestYouCouldBoardIST: ist(r.earliest.at),
        rule: `predicted arrival ${ist(r.earliest.predictedArrival)} + ${r.earliest.transferMinutes} min change + ${r.earliest.safetyBufferMinutes} min safety margin`,
        options: r.checks.slice(0, 5).map((c) => {
          const cand = r.candidates.find((x) => x.id === c.candidateId)!;
          return {
            status: c.status,
            trains: cand.legs.map((l) => ({
              number: l.trainNumber, name: l.trainName, from: l.from.name || l.from.code, departsIST: ist(l.departure),
              to: l.to.name || l.to.code, arrivesIST: ist(l.arrival),
            })),
            arrivesDestinationIST: ist(c.finalArrival),
            arrivalBasis: c.finalArrivalBasis,
            dataKind: c.dataKind,
            reasons: c.reasons,
            railRadarLabels: cand.provider ?? null,
          };
        }),
        seatsOrTicketsChecked: false,
      };
    }
    case "getAlternativeTrainLiveStatus": {
      const opt = findOption(ctx, call.args?.trainNumber);
      if (!opt) return { error: "That train isn't in the stored alternatives." };
      const leg = opt.legs.find((l) => l.trainNumber === String(call.args?.trainNumber).trim())!;
      if (!leg.live) return { train: leg.trainNumber, liveChecked: false, note: "Not live-checked: only the timetable is known." };
      return {
        train: leg.trainNumber, liveChecked: true, status: leg.live.status, delayMinutes: leg.live.delayMinutes ?? null,
        checkedAtIST: ist(leg.live.checkedAt), railRadarUpdatedIST: leg.live.providerUpdatedAt ? ist(leg.live.providerUpdatedAt) : null, note: leg.live.note ?? null,
      };
    }
    case "validateAlternativeConnection": {
      const opt = findOption(ctx, call.args?.trainNumber);
      if (!opt || !ctx.recovery) return { error: "That train isn't in the stored alternatives." };
      const earliest = earliestAlternativeDeparture(a);
      const check = checkCandidate(opt, {
        now: ctx.now, earliestDeparture: earliest.at, interchangeCode: ctx.recovery.from.code, destinationCode: ctx.recovery.to.code,
        laterChangeMinutes: LATER_CHANGE_MINUTES,
      });
      return { status: check.status, reasons: check.reasons, boardingMarginMinutes: check.boardingMarginMinutes, earliestYouCouldBoardIST: ist(earliest.at) };
    }
    default:
      return { error: `Unknown tool ${call.name}` };
  }
}

/** Every train number the assistant may name: the journey's own and the stored alternatives'. */
export function allowedTrainNumbers(ctx: ToolContext): Set<string> {
  const out = new Set([ctx.journey.firstTrain.number, ctx.journey.secondTrain.number]);
  for (const c of ctx.recovery?.candidates ?? []) for (const l of c.legs) out.add(l.trainNumber);
  return out;
}

/** Five-digit numbers in an answer that aren't known trains. Indian train numbers are five digits. */
export function unknownTrainNumbers(text: string, allowed: Set<string>): string[] {
  return [...new Set(text.match(/\b\d{5}\b/g) ?? [])].filter((n) => !allowed.has(n));
}

export const RECOVERY_QUESTION = /\b(alternative|alternatives|other train|another train|next train|later train|backup|back-up|instead|miss(ed)?|plan b|options?)\b/i;
