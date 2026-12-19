"use client";

import { useId } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

/*
 * Original SVG railway scenery for the hero, the sidebar and the sign-in
 * pages: snow peaks, mist, an autumn forest and a tall stone viaduct with a
 * red train crossing it very slowly. The trains are decoration, never a train
 * position, so the scenes are hidden from assistive technology and the trains
 * stand still for people who ask for reduced motion.
 */

/** Small deterministic pseudo-random sequence so the scene is the same on every render. */
function rand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Peak = { x: number; y: number; w: number; cap: number };

function Mountains({ peaks, base, rock, shade, snow, snowShade }: { peaks: Peak[]; base: number; rock: string; shade: string; snow: string; snowShade: string }) {
  return (
    <g>
      {peaks.map((p, i) => {
        const left = p.x - p.w;
        const right = p.x + p.w;
        const capW = (p.w * p.cap) / (base - p.y);
        const cy = p.y + p.cap;
        return (
          <g key={i}>
            <path d={`M${left} ${base} L${p.x} ${p.y} L${right} ${base} Z`} fill={rock} />
            <path d={`M${p.x} ${p.y} L${right} ${base} L${p.x + p.w * 0.18} ${base} Z`} fill={shade} />
            <path
              d={`M${p.x} ${p.y} L${p.x - capW} ${cy} L${p.x - capW * 0.55} ${cy - p.cap * 0.22} L${p.x - capW * 0.2} ${cy + p.cap * 0.12} L${p.x + capW * 0.25} ${cy - p.cap * 0.18} L${p.x + capW} ${cy} Z`}
              fill={snow}
            />
            <path d={`M${p.x} ${p.y} L${p.x + capW} ${cy} L${p.x + capW * 0.25} ${cy - p.cap * 0.18} L${p.x + capW * 0.05} ${cy - p.cap * 0.05} Z`} fill={snowShade} />
          </g>
        );
      })}
    </g>
  );
}

function Pine({ x, y, h, fill }: { x: number; y: number; h: number; fill: string }) {
  const w = h * 0.34;
  return (
    <path
      d={`M${x} ${y - h} L${x - w * 0.55} ${y - h * 0.55} L${x - w * 0.3} ${y - h * 0.55} L${x - w} ${y} L${x + w} ${y} L${x + w * 0.3} ${y - h * 0.55} L${x + w * 0.55} ${y - h * 0.55} Z`}
      fill={fill}
    />
  );
}

function Broadleaf({ x, y, r, fill }: { x: number; y: number; r: number; fill: string }) {
  return (
    <g fill={fill}>
      <circle cx={x} cy={y - r * 1.3} r={r} />
      <circle cx={x - r * 0.7} cy={y - r * 0.8} r={r * 0.8} />
      <circle cx={x + r * 0.7} cy={y - r * 0.85} r={r * 0.78} />
    </g>
  );
}

/** One railway car, drawn pointing right with its floor at y = 0. */
function Car({ x, w, h, lead, body, top, stripe, windows, skirt }: { x: number; w: number; h: number; lead?: boolean; body: string; top: string; stripe: string; windows: string; skirt: string }) {
  const nose = lead ? h * 1.35 : 0;
  const winCount = Math.max(3, Math.floor((w - nose - 6) / 8));
  const winW = (w - nose - 8) / winCount - 2;
  return (
    <g transform={`translate(${x} ${-h - 2})`}>
      {lead ? (
        <path d={`M0 1.5 Q0 0 1.5 0 H${w - nose} Q${w - nose * 0.25} 0.5 ${w} ${h * 0.72} V${h} H0 Z`} fill={body} />
      ) : (
        <rect width={w} height={h} rx={1.6} fill={body} />
      )}
      <rect width={lead ? w - nose : w} height={h * 0.16} rx={1.2} fill={top} opacity={0.9} />
      {Array.from({ length: winCount }, (_, i) => (
        <rect key={i} x={4 + i * (winW + 2)} y={h * 0.27} width={winW} height={h * 0.3} rx={0.8} fill={windows} />
      ))}
      {lead ? <path d={`M${w - nose + 1} ${h * 0.24} H${w - nose * 0.55} Q${w - nose * 0.22} ${h * 0.3} ${w - nose * 0.08} ${h * 0.58} H${w - nose + 1} Z`} fill={windows} /> : null}
      <rect y={h * 0.66} width={w - (lead ? 0.5 : 0)} height={h * 0.09} fill={stripe} />
      <rect y={h * 0.86} width={w} height={h * 0.14} fill={skirt} />
      <rect x={w * 0.12} y={h} width={w * 0.2} height={2} rx={1} fill={skirt} />
      <rect x={w * 0.68} y={h} width={w * 0.2} height={2} rx={1} fill={skirt} />
    </g>
  );
}

/**
 * A train moving very slowly along a straight track that runs from (x0, y0)
 * to (x1, y1). The lead car is at the right; the train is clipped by the
 * caller so it emerges from the mist rather than floating in the air.
 */
function MovingTrain({
  x0,
  y0,
  x1,
  y1,
  cars,
  carW,
  carH,
  seconds,
  restAt,
  colors,
  still,
}: {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cars: number;
  carW: number;
  carH: number;
  seconds: number;
  restAt: number;
  colors: { body: string; top: string; stripe: string; windows: string; skirt: string };
  still?: boolean;
}) {
  const reduce = useReducedMotion() || still;
  const length = cars * (carW + 1.5);
  const angle = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
  const startX = x0;
  const endX = x1 + length;
  const yAt = (x: number) => y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  const restX = x0 + (x1 - x0) * restAt;
  // A plain CSS animation, started part of the way through so the train is
  // already on the bridge when the page opens, and looping without a pause.
  const style = (
    reduce
      ? { transform: `translate(${restX}px, ${yAt(restX)}px)` }
      : {
          "--tx0": `${startX}px`,
          "--ty0": `${yAt(startX)}px`,
          "--tx1": `${endX}px`,
          "--ty1": `${yAt(endX)}px`,
          animation: `train-run ${seconds}s linear ${-seconds * 0.38}s infinite`,
        }
  ) as React.CSSProperties;
  return (
    <g style={style}>
      <g transform={`rotate(${angle})`}>
        {Array.from({ length: cars }, (_, i) => (
          <Car key={i} x={-length + i * (carW + 1.5)} w={carW} h={carH} lead={i === cars - 1} {...colors} />
        ))}
        {/* Pantograph on the second car */}
        <path d={`M${-length + carW + 1.5 + carW * 0.4} ${-carH - 2} l4 -4 l6 0 m-6 0 l4 4`} stroke={colors.skirt} strokeWidth={0.8} fill="none" />
      </g>
    </g>
  );
}

const RED_TRAIN = { body: "#c9231b", top: "#e8e6e1", stripe: "#f4f1ea", windows: "#26292d", skirt: "#5b1410" };

/** The colour scene behind the hero headline and on the sign-in pages. */
export function RailwayLandscape({ className, fade = "left", still }: { className?: string; fade?: "left" | "none"; still?: boolean }) {
  const reduce = useReducedMotion() || still;
  const uid = useId().replace(/:/g, "");
  const id = (s: string) => `${s}-${uid}`;
  // The viaduct recedes to the left: its deck rises to the right and its arches grow.
  const X0 = 330;
  const deck = (x: number) => 200 - ((x - X0) * 84) / 630;
  const piers: Array<{ x: number; w: number }> = [];
  for (let x = X0, w = 20; x < 990; x += w, w *= 1.12) piers.push({ x, w });
  const r = rand(7);
  type Tree = { kind: "pine" | "leaf"; x: number; y: number; s: number; fill: string };
  const autumn = ["#c27628", "#d6913a", "#a9581f", "#dcb04c", "#b8662a", "#c9822f"];
  const green = ["#2e4536", "#3a5242", "#26392d", "#44584a"];
  const pick = (list: string[]) => list[Math.floor(r() * list.length)]!;
  // Hillside behind the bridge, rising steeply to the top right corner.
  const hill = (x: number) => 250 - ((x - 470) * 250) / 490;
  const back: Tree[] = [];
  for (let i = 0; i < 230; i++) {
    const x = 480 + r() * 490;
    const top = Math.max(-10, hill(x));
    const y = top + 8 + r() * (deck(x) + 10 - top);
    if (y > deck(x) + 6) continue;
    const leaf = r() < 0.58;
    const scale = 0.7 + ((x - 480) / 490) * 0.6;
    back.push({ kind: leaf ? "leaf" : "pine", x, y, s: (leaf ? 5 + r() * 5 : 17 + r() * 16) * scale, fill: leaf ? pick(autumn) : pick(green) });
  }
  back.sort((p, q) => p.y - q.y);
  const front: Tree[] = [];
  for (let i = 0; i < 70; i++) {
    const x = 560 + r() * 420;
    const y = 262 + r() * 40;
    const leaf = r() < 0.6;
    front.push({ kind: leaf ? "leaf" : "pine", x, y, s: leaf ? 9 + r() * 7 : 30 + r() * 22, fill: leaf ? pick(autumn) : pick(green) });
  }
  front.sort((p, q) => p.y - q.y);
  const maskStyle =
    fade === "left"
      ? {
          maskImage: "linear-gradient(90deg, transparent 0%, #000 34%), linear-gradient(180deg, #000 62%, transparent 100%)",
          WebkitMaskImage: "linear-gradient(90deg, transparent 0%, #000 34%), linear-gradient(180deg, #000 62%, transparent 100%)",
          maskComposite: "intersect",
          WebkitMaskComposite: "source-in",
        }
      : undefined;
  const tree = (t: Tree, key: string) => (t.kind === "pine" ? <Pine key={key} x={t.x} y={t.y} h={t.s} fill={t.fill} /> : <Broadleaf key={key} x={t.x} y={t.y} r={t.s} fill={t.fill} />);
  return (
    <svg viewBox="0 0 960 300" preserveAspectRatio="xMaxYMid slice" className={cn("h-full w-full", className)} style={maskStyle} aria-hidden>
      <defs>
        <linearGradient id={id("sky")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e9ecec" />
          <stop offset="1" stopColor="#f6f4ef" />
        </linearGradient>
        <linearGradient id={id("rock")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8b9298" />
          <stop offset="1" stopColor="#c8ccce" />
        </linearGradient>
        <linearGradient id={id("hill")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#56644f" />
          <stop offset="1" stopColor="#6f6a52" />
        </linearGradient>
        <linearGradient id={id("stone")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#a0998c" />
          <stop offset="1" stopColor="#7a7368" />
        </linearGradient>
        <linearGradient id={id("haze")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f6f5f1" stopOpacity="0" />
          <stop offset="0.5" stopColor="#f6f5f1" stopOpacity="0.85" />
          <stop offset="1" stopColor="#f6f5f1" />
        </linearGradient>
        <filter id={id("blur")} x="-20%" y="-50%" width="140%" height="200%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
        <mask id={id("arches")}>
          <rect width="960" height="300" fill="#fff" />
          {piers.map(({ x, w }) => {
            const pier = Math.max(3, w * 0.2);
            const rad = (w - pier) / 2;
            const top = deck(x + w / 2) + 6 + w * 0.42;
            return <path key={x} d={`M${x + pier / 2} 300 V${top + rad} A${rad} ${rad} 0 0 1 ${x + w - pier / 2} ${top + rad} V300 Z`} fill="#000" />;
          })}
        </mask>
        <clipPath id={id("track")}>
          <path d={`M${X0} ${deck(X0) - 40} L960 ${deck(960) - 40} L960 ${deck(960) + 1} L${X0} ${deck(X0) + 1} Z`} />
        </clipPath>
      </defs>

      <rect width="960" height="300" fill={`url(#${id("sky")})`} />

      {/* Far snow range fading into mist */}
      <Mountains
        base={225}
        rock={`url(#${id("rock")})`}
        shade="#6e757c"
        snow="#fbfbf9"
        snowShade="#dde2e6"
        peaks={[
          { x: 280, y: 96, w: 95, cap: 32 },
          { x: 375, y: 52, w: 115, cap: 44 },
          { x: 470, y: 80, w: 85, cap: 30 },
          { x: 585, y: 18, w: 130, cap: 56 },
          { x: 700, y: 60, w: 100, cap: 36 },
          { x: 800, y: 30, w: 110, cap: 46 },
        ]}
      />
      <rect x="0" y="120" width="960" height="110" fill={`url(#${id("haze")})`} />
      <g filter={`url(#${id("blur")})`} opacity="0.95">
        <g className={reduce ? undefined : "fog-drift"}>
          <ellipse cx="420" cy="175" rx="230" ry="24" fill="#f7f6f2" />
          <ellipse cx="660" cy="160" rx="170" ry="16" fill="#f7f6f2" />
        </g>
      </g>

      {/* Autumn forest on the steep hillside behind the bridge */}
      <path d={`M470 250 L960 ${hill(960)} V300 H470 Z`} fill={`url(#${id("hill")})`} />
      <g>{back.map((t, i) => tree(t, `b${i}`))}</g>

      {/* Stone viaduct with tall arches, receding to the left */}
      <g mask={`url(#${id("arches")})`}>
        <path d={`M${X0} ${deck(X0)} L960 ${deck(960)} V300 H${X0} Z`} fill={`url(#${id("stone")})`} />
        <g stroke="#5f594f" strokeWidth="0.7" opacity="0.3">
          {[16, 34, 56, 82, 112].map((d) => (
            <path key={d} d={`M${X0} ${deck(X0) + d * 0.55} L960 ${deck(960) + d * 1.15}`} />
          ))}
        </g>
      </g>
      <path d={`M${X0 - 4} ${deck(X0 - 4) - 2} L960 ${deck(960) - 5} L960 ${deck(960) + 7} L${X0 - 4} ${deck(X0 - 4) + 3} Z`} fill="#6f685d" />
      <path d={`M${X0 - 4} ${deck(X0 - 4) - 2.5} L960 ${deck(960) - 5.5}`} stroke="#4c463e" strokeWidth="1.2" />

      {/* The red train, crossing very slowly */}
      <g clipPath={`url(#${id("track")})`}>
        <MovingTrain x0={X0} y0={deck(X0) - 1.5} x1={960} y1={deck(960) - 4.5} cars={6} carW={54} carH={15} seconds={90} restAt={0.72} colors={RED_TRAIN} still={still} />
      </g>

      {/* Treetops in front of the piers, then ground mist */}
      <g>{front.map((t, i) => tree(t, `f${i}`))}</g>
      <rect x="0" y="215" width="960" height="85" fill={`url(#${id("haze")})`} opacity="0.9" />
      <g filter={`url(#${id("blur")})`}>
        <g className={reduce ? undefined : "fog-drift"} style={{ animationDuration: "26s" }}>
          <ellipse cx="520" cy="270" rx="300" ry="26" fill="#f7f6f2" />
          <ellipse cx="840" cy="292" rx="220" ry="22" fill="#f7f6f2" opacity="0.9" />
        </g>
      </g>
    </svg>
  );
}

const GREY_TRAIN = { body: "#d9dad7", top: "#f2f1ee", stripe: "#d3261e", windows: "#5d6166", skirt: "#7c8086" };

/** The grey scene at the foot of the sidebar: mountains, pines, a bridge and a slow train. */
export function SidebarScenery({ className, still }: { className?: string; still?: boolean }) {
  const uid = useId().replace(/:/g, "");
  const id = (s: string) => `${s}-${uid}`;
  const deckY = 120;
  const arches = Array.from({ length: 6 }, (_, i) => 108 + i * 34);
  const r = rand(11);
  const pines = Array.from({ length: 16 }, (_, i) => ({ x: 4 + i * 7 + r() * 4, h: 22 + r() * 22, y: 160 + r() * 10 }));
  return (
    <svg viewBox="0 0 280 180" preserveAspectRatio="xMidYMax slice" className={cn("h-full w-full", className)} aria-hidden>
      <defs>
        <mask id={id("a")}>
          <rect width="280" height="180" fill="#fff" />
          {arches.map((x) => (
            <path key={x} d={`M${x + 6} 180 V${deckY + 26} A11 11 0 0 1 ${x + 28} ${deckY + 26} V180 Z`} fill="#000" />
          ))}
        </mask>
        <clipPath id={id("t")}>
          <rect x="100" y={deckY - 30} width="180" height="30" />
        </clipPath>
      </defs>
      <Mountains
        base={150}
        rock="#c9cbcc"
        shade="#aeb1b4"
        snow="#f5f5f3"
        snowShade="#e2e3e3"
        peaks={[
          { x: 40, y: 60, w: 70, cap: 24 },
          { x: 150, y: 30, w: 90, cap: 34 },
          { x: 250, y: 70, w: 70, cap: 22 },
        ]}
      />
      <g mask={`url(#${id("a")})`}>
        <rect x="100" y={deckY} width="180" height="60" fill="#b9bbbc" />
      </g>
      <rect x="98" y={deckY - 2} width="182" height="5" fill="#8f9295" />
      <g clipPath={`url(#${id("t")})`}>
        <MovingTrain x0={100} y0={deckY - 2} x1={280} y1={deckY - 2} cars={4} carW={30} carH={9} seconds={50} restAt={0.7} colors={GREY_TRAIN} still={still} />
      </g>
      {pines.map((p, i) => (
        <Pine key={i} x={p.x} y={p.y} h={p.h} fill={i % 3 === 0 ? "#6b6f73" : "#7d8185"} />
      ))}
      <rect y="166" width="280" height="14" fill="#9ea1a4" opacity="0.4" />
    </svg>
  );
}
