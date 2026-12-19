/**
 * RailRadar request estimate: the v16 polling (before) against v17's
 * quota-aware, shared, adaptive polling (after), for a few journey shapes.
 *
 * A model, not a measurement: it ticks the dispatcher every 2 minutes from
 * the window opening to the connecting train's departure and counts the
 * live-status calls each version would make. Assumptions, all on the
 * expensive side for v17:
 * - RailRadar's update time changes on every call (no "unchanged" backoff).
 * - No quota pressure (factor 1).
 * - Timetable lookups (2 per new train, cached 7 days) are the same in both
 *   and left out.
 * - v16: one journey's two trains are fetched on every poll of that journey;
 *   journeys created at different times don't share a poll.
 *
 * Run: npx tsx scripts/quota-estimate.ts
 */
import { DEFAULT_POLLING_POLICY, pollDecision, pollingPolicyWithOverrides, type PollingPolicy, type RiskState } from "@fog-mode/shared";

/** A lighter preset for RailRadar's free plan, set with the railPollingPolicy CDK context. */
export const FREE_PLAN_PRESET = '{"windowStartMinutes":240,"firstTrain":{"near":10,"imminent":5},"secondTrain":{"mid":45,"near":15,"imminent":10},"highRisk":{"everyMinutes":5}}';

interface Scenario {
  name: string;
  /** Minutes between the first train's arrival and the connecting train's departure. */
  gap: number;
  state: RiskState;
  buffer: number;
  /** Journeys (people) on the same two trains. */
  journeys: number;
}

const TICK = 2;

/** v16: window 240 min, every 15 min until the last hour, then every 5; both trains each poll; per journey. */
function legacy(s: Scenario): number {
  let calls = 0;
  let next = 240;
  for (let m = 240; m >= 0; m -= TICK) {
    if (m > next) continue;
    calls += 2;
    next = m - (m > 60 ? 15 : 5);
  }
  return calls * s.journeys;
}

/** v17: each train run on its own adaptive clock, shared by every journey on it. */
function v17(s: Scenario, p: PollingPolicy = DEFAULT_POLLING_POLICY): { calls: number; first: number; second: number } {
  let first = 0;
  let second = 0;
  let lastFirst: number | null = null;
  let lastSecond: number | null = null;
  for (let m = p.windowStartMinutes; m >= 0; m -= TICK) {
    const common = { minutesToSecondDeparture: m, riskState: s.state, bufferMinutes: s.buffer, uncertain: false };
    // Arrival is only known once a poll after it has seen it.
    const d1 = pollDecision({ ...common, role: "FIRST", minutesToEvent: m - s.gap, arrived: lastFirst !== null && lastFirst <= s.gap }, p);
    const d2 = pollDecision({ ...common, role: "SECOND", minutesToEvent: m }, p);
    if (d1.poll && (lastFirst === null || lastFirst - m >= d1.everyMinutes - 0.75)) {
      first++;
      lastFirst = m;
    }
    if (d2.poll && (lastSecond === null || lastSecond - m >= d2.everyMinutes - 0.75)) {
      second++;
      lastSecond = m;
    }
  }
  return { calls: first + second, first, second };
}

const scenarios: Scenario[] = [
  { name: "Comfortable change (e.g. 12424 -> 14006 at PRYJ, 4 h apart)", gap: 252, state: "CLEAR", buffer: 220, journeys: 1 },
  { name: "Typical change, 50 min apart, 25 min spare", gap: 50, state: "CLEAR", buffer: 25, journeys: 1 },
  { name: "Tight change, 30 min apart, at risk all the way", gap: 30, state: "AT_RISK", buffer: 3, journeys: 1 },
  { name: "Typical change, 5 travellers on the same two trains", gap: 50, state: "CLEAR", buffer: 25, journeys: 5 },
  { name: "Tight change, 5 travellers on the same two trains", gap: 30, state: "AT_RISK", buffer: 3, journeys: 5 },
];

console.log("RailRadar live-status calls per connection (model, see header)\n");
const preset = pollingPolicyWithOverrides(DEFAULT_POLLING_POLICY, FREE_PLAN_PRESET);
console.log(["Scenario", "v16", "v17 default", "change", "v17 free-plan preset", "change"].join(" | "));
const pct = (a: number, b: number) => `${a <= b ? "-" : "+"}${Math.abs(Math.round((a / b - 1) * 100))}%`;
for (const s of scenarios) {
  const before = legacy(s);
  const after = v17(s);
  const lite = v17(s, preset);
  console.log([s.name, before, `${after.calls} (${after.first}+${after.second})`, pct(after.calls, before), `${lite.calls} (${lite.first}+${lite.second})`, pct(lite.calls, before)].join(" | "));
}
const free = 500;
const reserve = 100;
console.log(`\nFree plan: ${free} calls a month, ${reserve} kept back by the quota manager for connections under 2 hours.`);
for (const s of scenarios.filter((x) => x.journeys === 1)) {
  console.log(`  ${s.name}: about ${Math.floor((free - reserve) / legacy(s))} a month with v16, ${Math.floor((free - reserve) / v17(s).calls)} with the v17 default, ${Math.floor((free - reserve) / v17(s, preset).calls)} with the free-plan preset.`);
}
