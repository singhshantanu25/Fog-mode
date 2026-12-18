/**
 * The journey form schema now lives in @fog-mode/shared so the Lambda
 * handlers validate requests with exactly the same rules as the form.
 */
export { journeyInputSchema, type JourneyFormValues, type JourneyInput } from "@fog-mode/shared";
