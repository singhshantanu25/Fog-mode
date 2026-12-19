import { z } from "zod";

const trainNumber = z
  .string()
  .trim()
  .regex(/^\d{5}$/, "Enter the 5-digit train number, like 12417");

const platform = z
  .string()
  .trim()
  .max(3, "Use the platform number only")
  .regex(/^[0-9A-Za-z]*$/, "Use the platform number only")
  .optional()
  .transform((v) => (v ? v.toUpperCase() : undefined));

const localDateTime = z
  .string()
  .min(1, "Pick a date and time")
  .refine((v) => !Number.isNaN(Date.parse(v)), "That date and time isn't valid");

/**
 * Journey form schema. The same schema validates input in the web form, the
 * mock API and the backend's journey API Lambda.
 */
export const journeyInputSchema = z
  .object({
    label: z.string().trim().max(60, "Keep the name under 60 characters").optional(),
    firstTrainNumber: trainNumber,
    firstTrainName: z.string().trim().max(60).optional(),
    boardingStationCode: z.string().trim().min(1, "Choose where you board"),
    transferStationCode: z.string().trim().min(1, "Choose the station where you change"),
    firstTrainArrival: localDateTime,
    secondTrainNumber: trainNumber,
    secondTrainName: z.string().trim().max(60).optional(),
    destinationName: z.string().trim().min(2, "Enter where the second train takes you").max(60),
    /** Station code where the passenger gets off train 2, from its timetable. */
    destinationStationCode: z.string().trim().max(8).optional(),
    /**
     * Date (IST) the first train leaves the boarding station. With it the
     * server works out both trains' exact times from their timetables and
     * ignores the hand-entered times.
     */
    journeyDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date you travel")
      .optional(),
    secondTrainDeparture: localDateTime,
    expectedArrivalPlatform: platform,
    expectedDeparturePlatform: platform,
    stepFree: z.boolean(),
    walkingPace: z.enum(["relaxed", "normal", "brisk"]),
    safetyBufferMinutes: z.coerce.number().int().min(0, "Use 0 or more").max(30, "Use 30 minutes or less"),
    emailEnabled: z.boolean(),
    email: z.string().trim().optional(),
    smsEnabled: z.boolean(),
    phone: z.string().trim().optional(),
    smsConsent: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.firstTrainNumber === v.secondTrainNumber) {
      ctx.addIssue({ code: "custom", path: ["secondTrainNumber"], message: "The two trains need different numbers" });
    }
    const arr = Date.parse(v.firstTrainArrival);
    const dep = Date.parse(v.secondTrainDeparture);
    if (!Number.isNaN(arr) && !Number.isNaN(dep)) {
      if (dep <= arr) {
        ctx.addIssue({ code: "custom", path: ["secondTrainDeparture"], message: "The second train must leave after the first one arrives" });
      } else if (dep - arr > 12 * 60 * 60_000) {
        ctx.addIssue({ code: "custom", path: ["secondTrainDeparture"], message: "Fog Mode watches connections up to 12 hours apart" });
      }
    }
    // Signed-in journeys send no address (alerts go to the account's
    // verified email); an address, if one is sent at all, must be valid.
    if (v.emailEnabled && v.email && !z.email().safeParse(v.email).success) {
      ctx.addIssue({ code: "custom", path: ["email"], message: "Enter an email address for alerts" });
    }
    if (v.smsEnabled) {
      if (!/^(\+?91)?[6-9]\d{9}$/.test((v.phone ?? "").replace(/[\s-]/g, ""))) {
        ctx.addIssue({ code: "custom", path: ["phone"], message: "Enter a 10-digit Indian mobile number" });
      }
      if (!v.smsConsent) {
        ctx.addIssue({ code: "custom", path: ["smsConsent"], message: "Tick this to receive SMS alerts" });
      }
    }
    // Email can be off for a journey: its alerts still show in the app.
  });

export type JourneyFormValues = z.input<typeof journeyInputSchema>;
export type JourneyInput = z.output<typeof journeyInputSchema>;
