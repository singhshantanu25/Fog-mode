/**
 * Lays out station names under a horizontal route so they never run into
 * each other. Each name wants to sit under its station (the first starts at
 * its station, the last ends at its station, the rest are centred). When the
 * names don't fit side by side at their natural width, the widest ones are
 * narrowed first (they wrap onto a second line) and then pushed apart, so
 * there is always a gap between neighbours and nothing leaves the card.
 */

export interface LabelAnchor {
  /** Station position in px from the left of the label row. */
  x: number;
  align: "start" | "center" | "end";
}

export interface LabelBox {
  left: number;
  width: number;
}

export interface LabelLayoutInput {
  /** Width of the label row in px. */
  width: number;
  anchors: LabelAnchor[];
  /** Each label's width on one line, in px. */
  natural: number[];
  gap?: number;
  /** How far a start or end label may reach past its station (the node's radius). */
  overhang?: number;
}

/** Largest cap c with sum(min(w, c)) <= budget. */
function waterFill(natural: number[], budget: number): number {
  const total = natural.reduce((a, b) => a + b, 0);
  if (total <= budget) return Infinity;
  const sorted = [...natural].sort((a, b) => a - b);
  let left = budget;
  for (let i = 0; i < sorted.length; i++) {
    const remaining = sorted.length - i;
    const even = left / remaining;
    if (sorted[i]! >= even) return Math.max(0, even);
    left -= sorted[i]!;
  }
  return Infinity;
}

export function layoutRouteLabels({ width, anchors, natural, gap = 8, overhang = 8 }: LabelLayoutInput): LabelBox[] {
  const n = anchors.length;
  if (n === 0 || width <= 0) return [];
  const budget = Math.max(0, width - gap * (n - 1));
  const cap = waterFill(natural, budget);
  const widths = natural.map((w) => Math.max(0, Math.min(w, cap)));

  // Where each label would like to start.
  const starts = anchors.map((a, i) => {
    const w = widths[i]!;
    const ideal = a.align === "start" ? a.x - overhang : a.align === "end" ? a.x + overhang - w : a.x - w / 2;
    return Math.min(Math.max(ideal, 0), Math.max(0, width - w));
  });

  // Push apart left to right, then pull back inside the right edge.
  for (let i = 1; i < n; i++) starts[i] = Math.max(starts[i]!, starts[i - 1]! + widths[i - 1]! + gap);
  starts[n - 1] = Math.min(starts[n - 1]!, width - widths[n - 1]!);
  for (let i = n - 2; i >= 0; i--) starts[i] = Math.min(starts[i]!, starts[i + 1]! - gap - widths[i]!);
  for (let i = 0; i < n; i++) starts[i] = Math.max(0, starts[i]!);

  return widths.map((w, i) => ({ left: Math.round(starts[i]! * 10) / 10, width: Math.floor(w * 10) / 10 }));
}
