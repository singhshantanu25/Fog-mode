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

/** India Standard Time has no daylight saving, so a fixed offset is exact. */
export const IST_OFFSET = "+05:30";

/**
 * Convert a datetime-local value ("2026-12-20T06:30") entered by a passenger
 * in India to an ISO instant. Lambda runs in UTC, so we never rely on the
 * host time zone. Values that already carry an offset or "Z" pass through.
 */
export function istLocalToIso(value: string): string {
  const v = value.trim();
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(v)) return new Date(toMs(v)).toISOString();
  const withSeconds = /T\d{2}:\d{2}$/.test(v) ? `${v}:00` : v;
  return new Date(toMs(`${withSeconds}${IST_OFFSET}`)).toISOString();
}

/** Calendar date (YYYY-MM-DD) of an instant, in India Standard Time. */
export function istDate(iso: string): string {
  return new Date(toMs(iso) + 330 * MINUTE_MS).toISOString().slice(0, 10);
}
