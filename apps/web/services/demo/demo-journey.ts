import { addMinutes, findStation, type Journey } from "@fog-mode/shared";

/**
 * THE ONE DEMO JOURNEY. This is the only invented journey in the product.
 *
 * - Train numbers 00001 and 00002 don't exist, so it can't be mistaken for a
 *   real train. Station names are real places, used only to draw the demo.
 * - Every delay and platform is invented and tagged DEMO_SIMULATOR.
 * - It lives in the browser only, on the /demo/ page (and the landing-page
 *   illustration). It never goes to the backend, never enters live risk
 *   calculations, never sends an alert and is never a fallback when a real
 *   call fails.
 */
export const DEMO_JOURNEY_ID = "jrn_demo";

export const DEMO_SPEC = {
  id: DEMO_JOURNEY_ID,
  label: "DEMO journey (invented data)",
  t1: { number: "00001", name: "Demo Express One", from: { code: "NDLS", name: "New Delhi" }, arrive: 58 },
  transfer: "PRYJ",
  t2: { number: "00002", name: "Demo Express Two", to: { code: "BSB", name: "Varanasi Jn" }, depart: 108 },
  arrivalPlatform: "4",
  departurePlatform: "7",
  /** [minutes from when the demo starts, delay in minutes] */
  delays: [[-420, 5], [-300, 12], [-180, 18], [-70, 24], [-34, 29], [-13, 32], [-3, 34]] as Array<[number, number]>,
} as const;

/** The demo journey with its times placed around `at`. */
export function demoJourney(at: string): Journey {
  const s = DEMO_SPEC;
  return {
    id: s.id,
    label: s.label,
    firstTrain: { number: s.t1.number, name: s.t1.name, boardingStation: s.t1.from, scheduledArrival: addMinutes(at, s.t1.arrive) },
    transferStation: { code: s.transfer, name: findStation(s.transfer)?.name ?? s.transfer },
    secondTrain: { number: s.t2.number, name: s.t2.name, destination: s.t2.to, scheduledDeparture: addMinutes(at, s.t2.depart) },
    expectedArrivalPlatform: s.arrivalPlatform,
    expectedDeparturePlatform: s.departurePlatform,
    preferences: {
      stepFree: false,
      walkingPace: "normal",
      safetyBufferMinutes: 5,
      // No address: the demo never sends anything.
      notifications: { emailEnabled: false, smsEnabled: false, smsConsent: false },
    },
    status: "MONITORING",
    createdAt: addMinutes(at, s.delays[0]![0] - 30),
    updatedAt: addMinutes(at, s.delays[0]![0]),
    isDemo: true,
  };
}

/** True on the demo page, where the browser-only demo API is used. */
export function isDemoRoute(): boolean {
  return typeof window !== "undefined" && window.location.pathname.startsWith("/demo");
}
