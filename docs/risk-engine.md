# Risk engine

Source: `packages/shared/src` (tests in `packages/shared/tests`). The engine is
pure TypeScript with no I/O, so the web demo, the Lambdas and the tests all run
the same code. All thresholds live in `config.ts` (`DEFAULT_ENGINE_CONFIG`).

## 1. Observations and ordering (`freshness.ts`)

Each observation has `observedAt` (source time), `receivedAt` (our time),
`dataSource` and an optional provider `sequence`.

- A newer `observedAt` wins; ties break on `sequence`, then `receivedAt`.
- An observation that isn't newer than the latest accepted one is stored with
  `ignoredReason` and never overwrites it (out-of-order delivery).
- An `observationId` already processed is rejected (duplicate delivery).

## 2. Freshness

Freshness is judged against how often we expect updates:

| Time to connection | Check every | Fresh under | Ageing under | Otherwise |
| --- | --- | --- | --- | --- |
| > 4 h | 15 min | 18 min | 33 min | Stale |
| 1 to 4 h | 5 min | 8 min | 18 min | Stale |
| < 1 h | 1 min | 8 min | 18 min | Stale |

(`fresh = max(8, interval + 3)`, `ageing = max(18, 2 × interval + 3)`.)

## 3. Arrival window (`risk.ts › estimateArrival`)

We never store a single predicted time:

- `expected = timetable + latest reported delay`
- `earliest = expected − 3 min`
- `latest = expected + 3 min + 1 min per minute the data is older than the fresh limit` (capped at 45)
- No observation yet: the timetable, with a 10 min late spread

The window only widens on the late side, because trains in fog lose time far
more often than they make it up. No probabilities are invented; confidence is
categorical:

| Confidence | Rule |
| --- | --- |
| High | Fresh data and both platforms known |
| Medium | Fresh data with unknown platforms, or ageing data with known platforms |
| Low | Stale data, no observation, or ageing data with unknown platforms |

## 4. Platform transfer (`transfer.ts`)

Each station is a graph: platforms and footbridge or subway landings are
nodes; walkways, stairs, lifts and ramps are edges weighted by minutes. We run
Dijkstra for the shortest feasible path.

- Step-free mode drops every edge with stairs.
- A platform that isn't known yet means we take the **worst case** across the
  possible platforms and mark the estimate uncertain, so an unknown platform
  never makes the connection look easier.
- Walking pace multiplies walking time (relaxed 1.35, normal 1, brisk 0.85),
  then a 2 min crowd allowance is added.
- The demo layouts are illustrative, not surveyed, and are labelled so.

## 5. Connection feasibility

```
buffer = secondTrainDeparture − planningArrival − transferTime − safetyBuffer
```

`planningArrival` is the expected arrival when data is fresh, and the latest
likely arrival otherwise. Delay alone never sets the state.

| State | Signal aspect | Buffer |
| --- | --- | --- |
| CLEAR | Green | 15 min or more |
| WATCH | Double yellow | 6 to 14 |
| AT_RISK | Single yellow | 0 to 5 |
| CRITICAL | Red | below 0 |

- **Hysteresis:** escalation is immediate; improving needs the buffer to clear
  the threshold by 3 min, so a buffer hovering at a boundary doesn't flap.
- **Stale data never creates false certainty:** if data is stale and only the
  widened late edge makes the buffer negative (the expected arrival still
  works), the state is held at AT_RISK and marked uncertain.

## 6. Alert decisions (`alerts.ts`)

Alerts are driven by transitions against what the passenger was **last told**,
not by every update.

1. First assessment: "Monitoring started".
2. A platform change always triggers recalculation and a notice.
3. Data crossing the stale threshold sends one warning per outage, worded so it
   never claims a missed train; skipped once train 1 has likely arrived.
4. Risk rising sends "Connection getting tight" or "Connection at risk";
   reaching CRITICAL sends an urgent "Connection unlikely" that skips cooldowns.
5. Risk easing sends a recovery only on confirmed (non-stale) data.
6. The same alert type waits at least 5 min before repeating.
7. Every decision carries a deduplication key (`journeyId:type:vN[:extra]`), so
   a repeated event never sends twice. Held decisions are recorded with a
   plain-language reason and shown in the Alert centre.

## Tests

`npm run test` covers freshness classes, out-of-order and duplicate rejection,
Dijkstra and step-free routing, worst-case unknown platforms, hysteresis, risk
not depending on delay alone, stale-data conservatism, transition-only alerts,
infeasible-connection urgency, deduplication and platform-change notices.
