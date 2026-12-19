/**
 * Placement for floating lists (station suggestions). The list is rendered
 * in a portal with fixed positioning, so no parent's overflow can clip it.
 * This works out which side of the input it opens on and how tall it may be,
 * keeping clear of the sticky header and the fixed mobile navigation bar.
 */

export interface AnchorRect {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

export interface FloatingPlacement {
  side: "below" | "above";
  /** Fixed `top` in px when opening below. */
  top?: number;
  /** Fixed `bottom` in px when opening above. */
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

export interface PlacementInput {
  anchor: AnchorRect;
  viewport: { width: number; height: number };
  /** Lowest edge of anything fixed or sticky along the top (the header). */
  guardTop?: number;
  /** Highest edge of anything fixed along the bottom (the mobile nav). */
  guardBottom?: number;
  /** Height the list would like (its content, capped). */
  preferredHeight?: number;
  /** Below this much room, try the other side. */
  minUsefulHeight?: number;
  /** Narrow inputs still get a readable list. */
  minWidth?: number;
  gap?: number;
  margin?: number;
}

export function placeFloating({
  anchor,
  viewport,
  guardTop = 0,
  guardBottom = viewport.height,
  preferredHeight = 320,
  minUsefulHeight = 180,
  minWidth = 280,
  gap = 4,
  margin = 8,
}: PlacementInput): FloatingPlacement {
  const spaceBelow = Math.max(0, guardBottom - anchor.bottom - gap - margin);
  const spaceAbove = Math.max(0, anchor.top - guardTop - gap - margin);
  const want = Math.max(0, preferredHeight);
  const below = spaceBelow >= Math.min(want, minUsefulHeight) || spaceBelow >= spaceAbove;
  const room = below ? spaceBelow : spaceAbove;
  const maxHeight = Math.floor(Math.min(want, room));

  const maxWidth = Math.max(0, viewport.width - margin * 2);
  const width = Math.min(maxWidth, Math.max(anchor.width, Math.min(minWidth, maxWidth)));
  const left = Math.min(Math.max(anchor.left, margin), Math.max(margin, viewport.width - margin - width));

  return below
    ? { side: "below", top: Math.round(anchor.bottom + gap), left: Math.round(left), width: Math.round(width), maxHeight }
    : { side: "above", bottom: Math.round(viewport.height - anchor.top + gap), left: Math.round(left), width: Math.round(width), maxHeight };
}

/** Reads the guard edges from elements marked `data-float-guard`. */
export function readGuards(viewportHeight: number): { top: number; bottom: number } {
  let top = 0;
  let bottom = viewportHeight;
  if (typeof document === "undefined") return { top, bottom };
  document.querySelectorAll<HTMLElement>("[data-float-guard]").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return; // hidden at this breakpoint
    if (el.dataset.floatGuard === "top") top = Math.max(top, r.bottom);
    else if (el.dataset.floatGuard === "bottom") bottom = Math.min(bottom, r.top);
  });
  return { top, bottom };
}
