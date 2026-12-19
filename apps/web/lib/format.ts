/**
 * Railway times in India are 24-hour IST. We always render in Asia/Kolkata so
 * a passenger sees station-board times regardless of their device zone.
 */
const TZ = "Asia/Kolkata";

const timeFmt = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ });
const dayFmt = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: TZ });
const dateKeyFmt = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: TZ });

export function formatTime(iso: string): string {
  return timeFmt.format(new Date(iso));
}

export function formatDay(iso: string): string {
  return dayFmt.format(new Date(iso));
}

const calendarFmt = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * A calendar date ("2026-12-20") in the Indian day-month-year order:
 * "Sun, 20 Dec 2026". No time zone shift: it's a date, not an instant.
 */
export function formatCalendarDate(ymd: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.getUTCDate() !== Number(m[3])) return null;
  const part = (type: Intl.DateTimeFormatPartTypes) => calendarFmt.formatToParts(d).find((x) => x.type === type)?.value ?? "";
  return `${part("weekday")}, ${part("day")} ${part("month")} ${part("year")}`;
}

export function dayKey(iso: string): string {
  return dateKeyFmt.format(new Date(iso));
}

export function isSameDay(a: string, b: string): boolean {
  return dayKey(a) === dayKey(b);
}

export function formatDuration(minutes: number): string {
  const m = Math.round(Math.abs(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/** "in 12 min", "6 min ago", "just now" */
export function formatRelative(iso: string, now: number = Date.now()): string {
  const diff = (new Date(iso).getTime() - now) / 60_000;
  const m = Math.round(Math.abs(diff));
  if (m < 1) return "just now";
  const label = formatDuration(m);
  return diff > 0 ? `in ${label}` : `${label} ago`;
}

export function signed(minutes: number): string {
  if (minutes > 0) return `+${minutes}`;
  if (minutes < 0) return `−${Math.abs(minutes)}`;
  return "0";
}

/** Value for <input type="datetime-local"> in IST. */
export function toLocalInputValue(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 330 * 60_000);
  return d.toISOString().slice(0, 16);
}

/** Parse an IST <input type="datetime-local"> value back to ISO. */
export function fromLocalInputValue(value: string): string {
  return new Date(`${value}:00+05:30`).toISOString();
}

export function route(journey: { firstTrain: { boardingStation: { name: string } }; secondTrain: { destination: { name: string } } }): string {
  return `${journey.firstTrain.boardingStation.name} to ${journey.secondTrain.destination.name}`;
}
