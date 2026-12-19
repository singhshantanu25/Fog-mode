/**
 * Geometry of the drawn train (see TrainGlyph in components/rail/rail.tsx).
 * Kept separate so the layout maths can be unit-tested.
 */

export const COACH_W = 20;
export const COACH_GAP = 2;
export const LOCO_W = 28;
/** Width of the drawn train in px (coaches, locomotive, nose lamp room). */
export function trainGlyphWidth(cars: 1 | 2 | 3): number {
  return (cars - 1) * (COACH_W + COACH_GAP) + LOCO_W + 6;
}

/** How far the train reaches back from its nose, which sits on its position. */
export const NOSE_INSET = 6;
export function trainReach(orientation: "horizontal" | "vertical", size: "sm" | "md"): number {
  return orientation === "vertical" ? (size === "sm" ? 52 : 74) - NOSE_INSET : trainGlyphWidth(size === "sm" ? 2 : 3) - NOSE_INSET;
}

/**
 * Room to leave at the start of the track for the boarding station's node
 * (half its size plus a hair), so a train that hasn't left yet sits beside
 * the station instead of on top of it.
 */
export function startClearance(size: "sm" | "md"): number {
  return size === "sm" ? 8 : 11;
}

/**
 * CSS offset for the train's nose along the track. The nose follows the
 * position, but never sits closer to the start than the train's own length,
 * so the whole train (every carriage) stays on the track inside its card.
 * Percentages resolve against the track, so it stays right as the card
 * resizes, with no re-measuring and no jump.
 */
export function trainOffset(position: number, reachPx: number): string {
  const p = Math.max(0, Math.min(1, position));
  return `min(100%, max(${reachPx}px, ${+(p * 100).toFixed(3)}%))`;
}

