import { describe, expect, it } from "vitest";
import { placeFloating } from "@/lib/floating";
import { layoutRouteLabels } from "@/lib/label-layout";
import { startClearance, trainGlyphWidth, trainOffset, trainReach } from "@/lib/train-geometry";
import { formatCalendarDate } from "@/lib/format";
import { dismiss, isDismissed, noticeKey, resetDismissals, subscribeDismissals } from "@/lib/dismissals";

describe("train stays on its track", () => {
  it("never puts the nose closer to the start than the train is long", () => {
    const reach = trainReach("horizontal", "md") + startClearance("md");
    expect(trainGlyphWidth(3)).toBe(78);
    expect(trainOffset(0, reach)).toBe("min(100%, max(83px, 0%))");
    expect(trainOffset(0.5, reach)).toBe("min(100%, max(83px, 50%))");
    // Out-of-range positions are clamped, never past the destination.
    expect(trainOffset(1.4, reach)).toBe("min(100%, max(83px, 100%))");
    expect(trainOffset(-1, reach)).toBe("min(100%, max(83px, 0%))");
  });
  it("uses the shorter two-car train on small routes and the tall box on vertical ones", () => {
    expect(trainReach("horizontal", "sm")).toBe(50);
    expect(trainReach("vertical", "md")).toBe(68);
  });
});

describe("station suggestion list placement", () => {
  const viewport = { width: 1280, height: 800 };
  it("opens below the input when there is room", () => {
    const p = placeFloating({ anchor: { top: 200, bottom: 244, left: 600, width: 400 }, viewport, preferredHeight: 300 });
    expect(p.side).toBe("below");
    expect(p.top).toBe(248);
    expect(p.maxHeight).toBe(300);
  });
  it("opens above when the input is near the bottom of the screen", () => {
    const p = placeFloating({ anchor: { top: 680, bottom: 724, left: 600, width: 400 }, viewport, preferredHeight: 300 });
    expect(p.side).toBe("above");
    expect(p.bottom).toBe(800 - 680 + 4);
    expect(p.maxHeight).toBe(300);
  });
  it("keeps clear of the fixed mobile navigation bar and the sticky header", () => {
    const phone = { width: 390, height: 760 };
    // 64 px nav bar at the bottom, 56 px header at the top.
    const p = placeFloating({ anchor: { top: 560, bottom: 604, left: 16, width: 358 }, viewport: phone, guardTop: 56, guardBottom: 696, preferredHeight: 320 });
    expect(p.side).toBe("above");
    expect(p.bottom! ).toBe(760 - 560 + 4);
    // Never taller than the room between the header and the input.
    expect(p.maxHeight).toBeLessThanOrEqual(560 - 56 - 4 - 8);
    const below = placeFloating({ anchor: { top: 200, bottom: 244, left: 16, width: 358 }, viewport: phone, guardTop: 56, guardBottom: 696, preferredHeight: 600 });
    expect(below.side).toBe("below");
    expect(below.top! + below.maxHeight).toBeLessThanOrEqual(696 - 8);
  });
  it("is never narrower than a readable width, and stays on screen", () => {
    const p = placeFloating({ anchor: { top: 100, bottom: 140, left: 300, width: 120 }, viewport: { width: 360, height: 700 } });
    expect(p.width).toBe(280);
    expect(p.left + p.width).toBeLessThanOrEqual(360 - 8);
    expect(p.left).toBeGreaterThanOrEqual(8);
  });
});

describe("station names under the route", () => {
  const anchors = (w: number) => [
    { x: w * 0.03, align: "start" as const },
    { x: w * (0.03 + 0.62 * 0.94), align: "center" as const },
    { x: w * 0.97, align: "end" as const },
  ];
  const noOverlap = (boxes: { left: number; width: number }[], width: number, gap = 8) => {
    for (let i = 1; i < boxes.length; i++) expect(boxes[i]!.left).toBeGreaterThanOrEqual(boxes[i - 1]!.left + boxes[i - 1]!.width + gap - 0.11);
    expect(boxes[0]!.left).toBeGreaterThanOrEqual(0);
    expect(boxes.at(-1)!.left + boxes.at(-1)!.width).toBeLessThanOrEqual(width + 0.11);
  };
  it("keeps names at their stations when they fit", () => {
    const b = layoutRouteLabels({ width: 320, anchors: anchors(320), natural: [90, 80, 70] });
    expect(b.map((x) => x.width)).toEqual([90, 80, 70]);
    noOverlap(b, 320);
  });
  it("separates 'Change station' and 'Destination' in a narrow card (the reported bug)", () => {
    const b = layoutRouteLabels({ width: 280, anchors: anchors(280), natural: [98, 92, 76] });
    noOverlap(b, 280);
  });
  it("narrows the widest names first when nothing fits, so they wrap instead of colliding", () => {
    const b = layoutRouteLabels({ width: 240, anchors: anchors(240), natural: [150, 140, 60] });
    noOverlap(b, 240);
    expect(b[2]!.width).toBe(60);
    expect(b[0]!.width).toBeLessThan(150);
  });
});

describe("dates in the Indian order", () => {
  it("formats the boarding date day first", () => {
    expect(formatCalendarDate("2026-12-20")).toBe("Sun, 20 Dec 2026");
    expect(formatCalendarDate("2026-02-30")).toBeNull();
    expect(formatCalendarDate("20-12-2026")).toBeNull();
  });
});

describe("closing a notice", () => {
  it("closes only that notice, and a new update gets a fresh one", () => {
    resetDismissals();
    let calls = 0;
    const off = subscribeDismissals(() => calls++);
    const a = noticeKey("stale", "jrn_1", "obs_1");
    const b = noticeKey("stale", "jrn_2", "obs_9");
    dismiss(a);
    expect(isDismissed(a)).toBe(true);
    expect(isDismissed(b)).toBe(false);
    expect(isDismissed(noticeKey("stale", "jrn_1", "obs_2"))).toBe(false);
    dismiss(a);
    expect(calls).toBe(1);
    off();
  });
});
