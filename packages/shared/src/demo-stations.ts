import type { StationLayout, TransferEdge, TransferNode } from "./types";

/**
 * DEMO station layouts. These are illustrative graphs built to exercise the
 * transfer engine. They are NOT surveyed layouts of the real stations and
 * must always be labelled as demo data in the UI.
 */

interface LayoutSpec {
  code: string;
  name: string;
  platforms: string[];
  /** Pairs of platforms that share an island and can be crossed on foot. */
  islands: Array<[string, string]>;
  /** Platforms with a lift up to the main footbridge. */
  lifts: string[];
  /** Platforms joined by an underpass (stairs, plus a ramp on the first). */
  subway?: string[];
  accessibilityNote?: string;
}

function build(spec: LayoutSpec): StationLayout {
  const nodes: TransferNode[] = spec.platforms.map((p) => ({ id: p, label: `Platform ${p}`, isPlatform: true }));
  const edges: TransferEdge[] = [];

  // Main footbridge: one landing per platform, stairs down, a walk between landings.
  spec.platforms.forEach((p, i) => {
    const landing = `FOB-${p}`;
    nodes.push({ id: landing, label: `Footbridge above ${p}`, isPlatform: false });
    edges.push({ from: p, to: landing, minutes: 2, kind: "footbridge", stepFree: false, label: "Stairs to main footbridge" });
    if (spec.lifts.includes(p)) {
      edges.push({ from: p, to: landing, minutes: 3, kind: "lift", stepFree: true, label: "Lift to main footbridge" });
    }
    const next = spec.platforms[i + 1];
    if (next) {
      edges.push({ from: landing, to: `FOB-${next}`, minutes: 1, kind: "walkway", stepFree: true, label: "Along the footbridge" });
    }
  });

  for (const [a, b] of spec.islands) {
    edges.push({ from: a, to: b, minutes: 1, kind: "walkway", stepFree: true, label: "Across the island platform" });
  }

  if (spec.subway?.length) {
    spec.subway.forEach((p, i) => {
      const node = `SUB-${p}`;
      nodes.push({ id: node, label: `Subway below ${p}`, isPlatform: false });
      edges.push({ from: p, to: node, minutes: 2, kind: "underpass", stepFree: false, label: "Steps to subway" });
      if (i === 0) {
        edges.push({ from: p, to: node, minutes: 3, kind: "ramp", stepFree: true, label: "Ramp to subway" });
      }
      const next = spec.subway?.[i + 1];
      if (next) {
        edges.push({ from: node, to: `SUB-${next}`, minutes: 1, kind: "underpass", stepFree: true, label: "Through the subway" });
      }
    });
  }

  return {
    code: spec.code,
    name: spec.name,
    nodes,
    edges,
    isDemoLayout: true,
    accessibilityNote: spec.accessibilityNote,
  };
}

export const DEMO_STATIONS: StationLayout[] = [
  build({
    code: "PRYJ",
    name: "Prayagraj Jn",
    platforms: ["1", "2", "3", "4", "5", "6", "7", "8"],
    islands: [["2", "3"], ["4", "5"], ["6", "7"]],
    lifts: ["1", "2", "3", "6", "7"],
    subway: ["1", "2", "3", "4", "5"],
    accessibilityNote: "Demo layout: no lift on platforms 4, 5 and 8.",
  }),
  build({
    code: "CNB",
    name: "Kanpur Central",
    platforms: ["1", "2", "3", "4", "5", "6", "7", "8", "9"],
    islands: [["2", "3"], ["4", "5"], ["6", "7"], ["8", "9"]],
    lifts: ["1", "2", "3", "4", "5", "8", "9"],
    accessibilityNote: "Demo layout: no lift on platforms 6 and 7.",
  }),
  build({
    code: "DDU",
    name: "Pt. Deen Dayal Upadhyaya Jn",
    platforms: ["1", "2", "3", "4", "5", "6", "7", "8"],
    islands: [["3", "4"], ["5", "6"], ["7", "8"]],
    lifts: ["1", "3", "4"],
    subway: ["1", "2", "3", "4"],
    accessibilityNote: "Demo layout: step-free access only reaches platforms 1 to 4.",
  }),
  build({
    code: "LKO",
    name: "Lucknow Charbagh",
    platforms: ["1", "2", "3", "4", "5", "6", "7"],
    islands: [["2", "3"], ["4", "5"], ["6", "7"]],
    lifts: ["1", "2", "3", "4", "5", "6", "7"],
  }),
];

export function findStation(code: string | undefined): StationLayout | undefined {
  if (!code) return undefined;
  return DEMO_STATIONS.find((s) => s.code === code.toUpperCase());
}

/** A small DEMO catalogue so the journey form can suggest names. */
export const DEMO_TRAINS: Array<{ number: string; name: string }> = [
  { number: "12417", name: "Prayagraj Express" },
  { number: "15159", name: "Sarnath Express" },
  { number: "12034", name: "Kanpur Shatabdi" },
  { number: "15004", name: "Chauri Chaura Express" },
  { number: "12381", name: "Poorva Express" },
  { number: "13009", name: "Doon Express" },
  { number: "12230", name: "Lucknow Mail" },
  { number: "15707", name: "Amrapali Express" },
  { number: "12553", name: "Vaishali Express" },
  { number: "14005", name: "Lichchavi Express" },
];

export const DEMO_BOARDING_STATIONS: Array<{ code: string; name: string }> = [
  { code: "NDLS", name: "New Delhi" },
  { code: "ANVT", name: "Anand Vihar Terminal" },
  { code: "HWH", name: "Howrah Jn" },
  { code: "BSB", name: "Varanasi Jn" },
  { code: "GKP", name: "Gorakhpur Jn" },
  { code: "PNBE", name: "Patna Jn" },
  { code: "JP", name: "Jaipur Jn" },
  { code: "ASR", name: "Amritsar Jn" },
  { code: "DDN", name: "Dehradun" },
  { code: "MFP", name: "Muzaffarpur Jn" },
];
