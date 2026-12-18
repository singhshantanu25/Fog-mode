export const MINUTE_MS = 60_000;

export function toMs(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`Invalid timestamp: ${iso}`);
  return ms;
}

export function addMinutes(iso: string, minutes: number): string {
  return new Date(toMs(iso) + minutes * MINUTE_MS).toISOString();
}

/** Whole minutes from a to b (b - a), rounded toward zero. */
export function minutesBetween(a: string, b: string): number {
  return Math.trunc((toMs(b) - toMs(a)) / MINUTE_MS);
}

/** Fractional minutes from a to b. */
export function exactMinutesBetween(a: string, b: string): number {
  return (toMs(b) - toMs(a)) / MINUTE_MS;
}
