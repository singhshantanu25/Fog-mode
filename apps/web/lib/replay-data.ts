/**
 * A saved replay of one real journey Fog Mode watched on the night of
 * 19 to 20 December 2026: train 15030, a change at Lucknow Charbagh (LKO),
 * then train 22490 to Varanasi Jn (BSB).
 *
 * Every number here was recorded by the deployed Fog Mode backend: RailRadar
 * updates and fetch times from the fetch-train-status logs, the risk result
 * from the evaluate-connection logs, and the later-train options from the
 * POST /journeys/{id}/alternatives response. The page that shows it reads
 * nothing live and makes no RailRadar calls.
 *
 * All times are IST on 20 Dec 2026 unless a date is given.
 */

export interface ReplayStep {
  /** IST clock time of the event. */
  at: string;
  /** "about" when the time is known to the minute only from a screenshot. */
  approx?: boolean;
  kind: "update" | "risk" | "search" | "alert";
  title: string;
  body: string;
  /** What the connection looks like after this step. */
  view: {
    firstDelay: number;
    expectedArrival: string;
    bufferMinutes: number | null;
    state: "CLEAR" | "CRITICAL" | null;
    firstUpdate: string;
    firstUpdateAge: string;
    /** How the site labels 15030's data at this point: Live under 10 min, Recent 10 to 30. */
    firstLabel: "Live" | "Recent";
    showAlternatives: boolean;
  };
}

export interface ReplayOption {
  legs: { train: string; name?: string; from: string; dep: string; to: string; arr: string }[];
  /** RailRadar's expected arrival at Varanasi, as the search returned it. */
  expectedArrival: string;
  nextDay?: boolean;
}

export const REPLAY = {
  dateLabel: "20 Dec 2026",
  interchange: { code: "LKO", name: "Lucknow Charbagh" },
  destination: { code: "BSB", name: "Varanasi Jn" },
  first: { number: "15030", description: "Pune to Gorakhpur weekly express" },
  second: {
    number: "22490",
    name: "Meerut City - Varanasi Vande Bharat",
    departs: "13:50",
    /** RailRadar's last update for 22490 when the night started. */
    lastUpdate: "06:37 IST on 19 Dec",
    lastUpdateAge: "about 20 h old",
  },
  transferMinutes: 14,
  safetyMinutes: 5,
  earliestBoard: "14:00",
  steps: [
    {
      at: "02:48",
      kind: "update",
      title: "RailRadar update for 15030",
      body: "Running 16 min late. Fog Mode fetched it at 02:49 on its scheduled check.",
      view: { firstDelay: 16, expectedArrival: "13:41", bufferMinutes: null, state: null, firstUpdate: "02:48", firstUpdateAge: "1 min ago", firstLabel: "Live", showAlternatives: false },
    },
    {
      at: "02:49",
      kind: "risk",
      title: "Risk engine: critical",
      body: "15030 is expected at Lucknow at 13:41 and 22490 leaves at 13:50. The change needs 14 min plus 5 min safety, so the connection is 10 min short. 22490's last RailRadar update was 20 h old, so its timetable time was used. A critical alert was raised.",
      view: { firstDelay: 16, expectedArrival: "13:41", bufferMinutes: -10, state: "CRITICAL", firstUpdate: "02:48", firstUpdateAge: "1 min ago", firstLabel: "Live", showAlternatives: false },
    },
    {
      at: "03:06",
      approx: true,
      kind: "search",
      title: "Later-train search",
      body: "One RailRadar call to its journey planner. The earliest you could board is 14:00 (13:41 + 14 min change + 5 min safety). Six later options to Varanasi came back, all timetable times.",
      view: { firstDelay: 16, expectedArrival: "13:41", bufferMinutes: -10, state: "CRITICAL", firstUpdate: "02:48", firstUpdateAge: "18 min ago", firstLabel: "Recent", showAlternatives: true },
    },
    {
      at: "03:06",
      approx: true,
      kind: "alert",
      title: "Alert: alternative found",
      body: "If you miss 22490, 12876 Neelachal Express leaves Lucknow Charbagh at 15:10 and reaches Varanasi at 21:40 by the timetable, about 21:48 by RailRadar's estimate. Seats and tickets weren't checked.",
      view: { firstDelay: 16, expectedArrival: "13:41", bufferMinutes: -10, state: "CRITICAL", firstUpdate: "02:48", firstUpdateAge: "18 min ago", firstLabel: "Recent", showAlternatives: true },
    },
    {
      at: "03:18",
      kind: "update",
      title: "RailRadar update for 15030",
      body: "Now 18 min late, expected at Lucknow at 13:43. The connection is 12 min short and stays critical.",
      view: { firstDelay: 18, expectedArrival: "13:43", bufferMinutes: -12, state: "CRITICAL", firstUpdate: "03:18", firstUpdateAge: "1 min ago", firstLabel: "Live", showAlternatives: true },
    },
  ] satisfies ReplayStep[],
  options: [
    { legs: [{ train: "12876", name: "Neelachal Express", from: "LKO", dep: "15:10", to: "BSB", arr: "21:40" }], expectedArrival: "21:48" },
    { legs: [{ train: "14226", from: "LKO", dep: "16:20", to: "BSB", arr: "22:20" }], expectedArrival: "22:48" },
    { legs: [{ train: "20402", from: "LKO", dep: "18:00", to: "BSB", arr: "22:40" }], expectedArrival: "23:00" },
    {
      legs: [
        { train: "64211", from: "LKO", dep: "14:35", to: "CNB", arr: "16:25" },
        { train: "22416", from: "CNB", dep: "19:12", to: "BSB", arr: "23:05" },
      ],
      expectedArrival: "23:08",
    },
    { legs: [{ train: "20506", from: "LKO", dep: "18:50", to: "BSB", arr: "22:50" }], expectedArrival: "23:13" },
    { legs: [{ train: "13152", from: "LKO", dep: "17:10", to: "BSB", arr: "01:00" }], expectedArrival: "01:59", nextDay: true },
  ] satisfies ReplayOption[],
} as const;

/** "-10" -> "10 min short", "4" -> "4 min spare". */
export function bufferText(min: number): string {
  return min < 0 ? `${Math.abs(min)} min short` : `${min} min spare`;
}
