import {
  DEMO_BOARDING_STATIONS,
  DEMO_STATIONS,
  istLocalToIso,
  type Journey,
  type JourneyInput,
  type JourneyStatus,
} from "@fog-mode/shared";
import { HttpError } from "../lib/http";

/** Station names we can show without a lookup. Unknown codes show as the code. */
const KNOWN_STATIONS = [
  ...DEMO_BOARDING_STATIONS,
  ...DEMO_STATIONS.map((s) => ({ code: s.code, name: s.name })),
];

function stationName(code: string): string {
  return KNOWN_STATIONS.find((s) => s.code === code)?.name ?? code;
}

function destinationRef(name: string) {
  const n = name.trim().toLowerCase();
  const known = KNOWN_STATIONS.find((s) => s.name.toLowerCase() === n || s.code.toLowerCase() === n);
  return known ?? { code: name.replace(/[^A-Za-z]/g, "").slice(0, 4).toUpperCase(), name: name.trim() };
}

/**
 * Build a Journey from validated form input. Times entered in the form are
 * India Standard Time; they are stored as UTC ISO instants.
 * Live journeys are never demo data (isDemo: false).
 */
export function buildJourney(input: JourneyInput, ctx: { id: string; now: string; base?: Journey }): Journey {
  const { base, now } = ctx;
  const boarding = input.boardingStationCode.trim().toUpperCase();
  const transfer = input.transferStationCode.trim().toUpperCase();
  return {
    id: ctx.id,
    label: input.label || undefined,
    firstTrain: {
      number: input.firstTrainNumber,
      name: input.firstTrainName || `Train ${input.firstTrainNumber}`,
      boardingStation: { code: boarding, name: stationName(boarding) },
      scheduledArrival: istLocalToIso(input.firstTrainArrival),
    },
    transferStation: { code: transfer, name: stationName(transfer) },
    secondTrain: {
      number: input.secondTrainNumber,
      name: input.secondTrainName || `Train ${input.secondTrainNumber}`,
      destination: destinationRef(input.destinationName),
      scheduledDeparture: istLocalToIso(input.secondTrainDeparture),
    },
    expectedArrivalPlatform: input.expectedArrivalPlatform,
    expectedDeparturePlatform: input.expectedDeparturePlatform,
    preferences: {
      stepFree: input.stepFree,
      walkingPace: input.walkingPace,
      safetyBufferMinutes: input.safetyBufferMinutes,
      notifications: {
        emailEnabled: input.emailEnabled,
        email: input.emailEnabled ? input.email?.trim() : undefined,
        smsEnabled: input.smsEnabled,
        phone: input.smsEnabled ? input.phone?.replace(/[\s-]/g, "") : undefined,
        smsConsent: input.smsEnabled && input.smsConsent,
      },
    },
    status: base?.status ?? "MONITORING",
    createdAt: base?.createdAt ?? now,
    updatedAt: now,
    isDemo: false,
    transferDelayMinutes: base?.transferDelayMinutes,
  };
}

/** Allowed status changes. Finished journeys can't be edited or reopened. */
export function assertEditable(status: JourneyStatus): void {
  if (status === "CANCELLED" || status === "COMPLETED") {
    throw new HttpError(409, `This journey is ${status.toLowerCase()} and can't be changed.`);
  }
}

/** Monitoring ends this long after the connecting train's scheduled departure. */
export const COMPLETE_AFTER_DEPARTURE_MINUTES = 30;

export function shouldComplete(journey: Journey, now: string, plannedDeparture?: string): boolean {
  return (
    journey.status === "MONITORING" &&
    Date.parse(now) > Date.parse(effectiveDeparture(journey, plannedDeparture)) + COMPLETE_AFTER_DEPARTURE_MINUTES * 60_000
  );
}

/**
 * The later of the timetable departure and the one the last assessment
 * planned on, so a connecting train that is running late keeps being
 * watched until it has actually had time to leave.
 */
export function effectiveDeparture(journey: Journey, plannedDeparture?: string): string {
  const scheduled = journey.secondTrain.scheduledDeparture;
  return plannedDeparture && Date.parse(plannedDeparture) > Date.parse(scheduled) ? plannedDeparture : scheduled;
}

/** Fields whose change needs a fresh risk evaluation. */
export function changedFields(before: Journey, after: Journey): string[] {
  const pick = (j: Journey) => ({
    firstTrain: j.firstTrain,
    transferStation: j.transferStation,
    secondTrain: j.secondTrain,
    expectedArrivalPlatform: j.expectedArrivalPlatform,
    expectedDeparturePlatform: j.expectedDeparturePlatform,
    preferences: j.preferences,
    label: j.label,
  });
  const a = pick(before) as Record<string, unknown>;
  const b = pick(after) as Record<string, unknown>;
  return Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}
