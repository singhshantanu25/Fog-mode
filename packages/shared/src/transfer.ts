import { DEFAULT_ENGINE_CONFIG, type EngineConfig } from "./config";
import type {
  StationLayout,
  TransferEdge,
  TransferEstimate,
  TransferStep,
  WalkingPace,
} from "./types";

interface PathResult {
  minutes: number;
  steps: TransferStep[];
}

/**
 * Dijkstra over the station graph. Edges are bidirectional. When stepFree is
 * set, connectors with stairs are excluded so the route uses lifts and ramps.
 * Returns null when no feasible path exists.
 */
export function shortestTransferPath(
  layout: StationLayout,
  from: string,
  to: string,
  options: { stepFree: boolean },
): PathResult | null {
  if (from === to) return { minutes: 0, steps: [] };

  const labels = new Map(layout.nodes.map((n) => [n.id, n.label]));
  if (!labels.has(from) || !labels.has(to)) return null;

  const adjacency = new Map<string, TransferEdge[]>();
  for (const edge of layout.edges) {
    if (options.stepFree && !edge.stepFree) continue;
    const reverse: TransferEdge = { ...edge, from: edge.to, to: edge.from };
    adjacency.set(edge.from, [...(adjacency.get(edge.from) ?? []), edge]);
    adjacency.set(edge.to, [...(adjacency.get(edge.to) ?? []), reverse]);
  }

  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, TransferEdge>();
  const visited = new Set<string>();

  // Station graphs are small (tens of nodes), so a linear scan for the
  // minimum is clearer than a heap and just as fast in practice.
  while (true) {
    let current: string | undefined;
    let best = Number.POSITIVE_INFINITY;
    for (const [node, d] of dist) {
      if (!visited.has(node) && d < best) {
        best = d;
        current = node;
      }
    }
    if (current === undefined) return null;
    if (current === to) break;
    visited.add(current);

    for (const edge of adjacency.get(current) ?? []) {
      if (visited.has(edge.to)) continue;
      const candidate = best + edge.minutes;
      if (candidate < (dist.get(edge.to) ?? Number.POSITIVE_INFINITY)) {
        dist.set(edge.to, candidate);
        prev.set(edge.to, edge);
      }
    }
  }

  const steps: TransferStep[] = [];
  let node = to;
  while (node !== from) {
    const edge = prev.get(node);
    if (!edge) return null;
    steps.unshift({
      from: edge.from,
      to: edge.to,
      fromLabel: labels.get(edge.from) ?? edge.from,
      toLabel: labels.get(edge.to) ?? edge.to,
      kind: edge.kind,
      minutes: edge.minutes,
      label: edge.label,
    });
    node = edge.from;
  }
  return { minutes: dist.get(to) ?? 0, steps };
}

/**
 * Structural checks on a station graph. A layout that fails is not used at
 * all: one bad edge (negative, zero-length between different places, not a
 * number, or pointing at a node that doesn't exist) could make a transfer
 * look shorter than it is. Returns the problems found; empty means valid.
 */
export function validateLayout(layout: StationLayout): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const n of layout.nodes ?? []) {
    if (!n.id) issues.push("A node has no id");
    else if (ids.has(n.id)) issues.push(`Duplicate node ${n.id}`);
    ids.add(n.id);
  }
  if (!layout.nodes?.some((n) => n.isPlatform)) issues.push("No platform nodes");
  for (const e of layout.edges ?? []) {
    const name = `${e.from}->${e.to}`;
    if (!ids.has(e.from) || !ids.has(e.to)) issues.push(`Edge ${name} points at an unknown node`);
    if (typeof e.minutes !== "number" || !Number.isFinite(e.minutes)) issues.push(`Edge ${name} has no valid duration`);
    else if (e.minutes < 0) issues.push(`Edge ${name} has a negative duration`);
    else if (e.minutes === 0 && e.from !== e.to) issues.push(`Edge ${name} has zero duration`);
    if (e.minutes > 60) issues.push(`Edge ${name} is longer than 60 min, which is not a platform change`);
  }
  return issues;
}

export function platformNodes(layout: StationLayout): string[] {
  return layout.nodes.filter((n) => n.isPlatform).map((n) => n.id);
}

export interface TransferInput {
  layout?: StationLayout;
  arrivalPlatform?: string;
  departurePlatform?: string;
  stepFree: boolean;
  walkingPace: WalkingPace;
  /** Reported extra minutes at the station (crowding, closures). */
  stationDelayMinutes?: number;
}

/**
 * Estimate the platform transfer. With both platforms known this is the
 * shortest feasible path. With either unknown we take the worst case across
 * the possible platforms, and mark the estimate uncertain, so an unknown
 * platform never makes a connection look easier than it might be.
 */
export function estimateTransfer(
  input: TransferInput,
  config: EngineConfig = DEFAULT_ENGINE_CONFIG,
): TransferEstimate {
  const multiplier = config.transfer.paceMultiplier[input.walkingPace];
  const crowd = config.transfer.crowdBufferMinutes;
  const stationDelay = Math.max(0, Math.round(input.stationDelayMinutes ?? 0));

  const finish = (
    walking: number,
    steps: TransferStep[],
    basis: TransferEstimate["basis"],
    uncertain: boolean,
    fromPlatform?: string,
    toPlatform?: string,
  ): TransferEstimate => {
    const paced = Math.ceil(walking * multiplier);
    return {
      minutes: paced + crowd + stationDelay,
      walkingMinutes: walking,
      paceAdjustmentMinutes: paced - walking,
      crowdBufferMinutes: crowd,
      stationDelayMinutes: stationDelay,
      uncertain,
      basis,
      fromPlatform,
      toPlatform,
      steps,
      stepFree: input.stepFree,
    };
  };

  // Both trains reported at the same platform: there is nothing to cross,
  // with or without a station map. Only the crowd allowance (and any
  // reported station delay) applies. A platform change later re-runs this.
  const arrivalPf = input.arrivalPlatform?.trim().toUpperCase();
  const departurePf = input.departurePlatform?.trim().toUpperCase();
  if (arrivalPf && departurePf && arrivalPf === departurePf) {
    return finish(0, [], "platforms", false, arrivalPf, departurePf);
  }

  const { layout } = input;
  if (!layout) {
    return finish(config.transfer.defaultStationTransferMinutes, [], "station-default", true);
  }
  const issues = validateLayout(layout);
  if (issues.length > 0) {
    return {
      ...finish(config.transfer.defaultStationTransferMinutes, [], "station-default", true),
      layoutRejected: issues.slice(0, 3).join("; "),
    };
  }

  const platforms = platformNodes(layout);
  const fromSet = input.arrivalPlatform && platforms.includes(input.arrivalPlatform)
    ? [input.arrivalPlatform]
    : platforms;
  const toSet = input.departurePlatform && platforms.includes(input.departurePlatform)
    ? [input.departurePlatform]
    : platforms;
  const bothKnown = fromSet.length === 1 && toSet.length === 1;

  let worst: { result: PathResult; from: string; to: string } | null = null;
  let unreachable = false;
  for (const f of fromSet) {
    for (const t of toSet) {
      const result = shortestTransferPath(layout, f, t, { stepFree: input.stepFree });
      if (!result) {
        unreachable = true;
        continue;
      }
      if (!worst || result.minutes > worst.result.minutes) worst = { result, from: f, to: t };
    }
  }

  // If any possible pair has no route (for example no step-free route), the
  // worst case is "no known route", not the longest route that does exist.
  if (!worst || unreachable) {
    // No feasible route (e.g. step-free requested and no lift). Fall back to a
    // conservative default rather than pretending the transfer is quick.
    return finish(config.transfer.defaultStationTransferMinutes * 2, [], "station-default", true);
  }

  return finish(
    worst.result.minutes,
    worst.result.steps,
    bothKnown ? "platforms" : "station-worst-case",
    !bothKnown,
    worst.from,
    worst.to,
  );
}
