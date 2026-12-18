"use client";

import { useEffect, useRef } from "react";
import { animate, useMotionValue, useMotionValueEvent, useReducedMotion } from "motion/react";

/**
 * The landing page's railway: a train runs across the hero, slows into two
 * stations, stands, and pulls away. Stations light as it arrives. This is an
 * illustration on the marketing page only; journey screens move trains from
 * journey data, never on a loop.
 */

const STATIONS = [
  { at: 0.38, name: "Prayagraj Jn", sub: "change here" },
  { at: 0.74, name: "Varanasi Jn", sub: "destination" },
];
// Run, stand, run, stand, run off: share of one cycle.
const KEYS = [0, 0.38, 0.38, 0.74, 0.74, 1.08];
const TIMES = [0, 0.34, 0.46, 0.76, 0.88, 1];

export function HeroRailway() {
  const reduce = useReducedMotion();
  const path = useRef<SVGPathElement>(null);
  const trail = useRef<SVGPathElement>(null);
  const train = useRef<SVGGElement>(null);
  const nodes = useRef<Array<SVGGElement | null>>([]);
  const wrap = useRef<HTMLDivElement>(null);
  const progress = useMotionValue(reduce ? 0.38 : 0);

  const place = (p: number) => {
    const el = path.current;
    if (!el) return;
    const len = el.getTotalLength();
    const d = Math.max(0, Math.min(len, p * len));
    const pt = el.getPointAtLength(d);
    const ahead = el.getPointAtLength(Math.min(len, d + 2));
    const angle = (Math.atan2(ahead.y - pt.y, ahead.x - pt.x) * 180) / Math.PI;
    train.current?.setAttribute("transform", `translate(${pt.x} ${pt.y}) rotate(${angle}) translate(-118 -14)`);
    if (trail.current) {
      trail.current.style.strokeDasharray = `${len}`;
      trail.current.style.strokeDashoffset = `${len - d}`;
    }
    STATIONS.forEach((s, i) => {
      const lit = p >= s.at - 0.002;
      nodes.current[i]?.setAttribute("data-lit", lit ? "1" : "0");
    });
  };

  useMotionValueEvent(progress, "change", place);

  useEffect(() => {
    // Position stations on the curve once the path has a length.
    const el = path.current;
    if (!el) return;
    const len = el.getTotalLength();
    STATIONS.forEach((s, i) => {
      const pt = el.getPointAtLength(s.at * len);
      nodes.current[i]?.setAttribute("transform", `translate(${pt.x} ${pt.y})`);
    });
    place(progress.get());
    if (reduce) return;
    const controls = animate(progress, KEYS, {
      duration: 17,
      times: TIMES,
      ease: ["easeOut", "linear", "easeInOut", "linear", "easeIn"],
      repeat: Infinity,
      repeatDelay: 1.2,
    });
    // Pause when the hero is off screen: no work for nobody.
    const io = new IntersectionObserver(([entry]) => (entry?.isIntersecting ? controls.play() : controls.pause()));
    if (wrap.current) io.observe(wrap.current);
    return () => {
      controls.stop();
      io.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduce]);

  const d = "M -80 150 C 220 104, 430 178, 690 148 S 1110 96, 1520 128";
  return (
    <div ref={wrap} aria-hidden className="pointer-events-none relative h-[150px] w-full overflow-hidden sm:h-[190px]">
      {/* Drifting fog layers */}
      <div className="fog-drift absolute -inset-x-20 top-6 h-24 bg-[radial-gradient(closest-side,rgb(125_148_182/0.16),transparent)] blur-2xl" />
      <div className="fog-drift absolute -inset-x-40 top-16 h-20 bg-[radial-gradient(closest-side,rgb(58_134_255/0.12),transparent)] blur-2xl [animation-delay:-7s]" />
      <svg viewBox="0 0 1440 200" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full">
        <defs>
          <linearGradient id="hero-trail" x1="0" x2="1">
            <stop offset="0" stopColor="#3a86ff" stopOpacity="0" />
            <stop offset="0.6" stopColor="#3a86ff" stopOpacity="0.6" />
            <stop offset="1" stopColor="#8ebdff" />
          </linearGradient>
          <linearGradient id="hero-body" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#f4f8ff" />
            <stop offset="1" stopColor="#a9c1e6" />
          </linearGradient>
          <radialGradient id="hero-lamp">
            <stop offset="0" stopColor="#fff7d6" stopOpacity="0.9" />
            <stop offset="1" stopColor="#fff7d6" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* Sleepers and rails */}
        <path d={d} fill="none" stroke="#2d4468" strokeWidth={14} strokeDasharray="2 9" opacity={0.6} />
        <path ref={path} d={d} fill="none" stroke="#2d4468" strokeWidth={1.5} transform="translate(0 -4)" />
        <path d={d} fill="none" stroke="#2d4468" strokeWidth={1.5} transform="translate(0 4)" />
        {/* Travelled trail */}
        <path ref={trail} d={d} fill="none" stroke="url(#hero-trail)" strokeWidth={3} strokeLinecap="round" transform="translate(0 0)" />
        {/* Stations */}
        {STATIONS.map((s, i) => (
          <g key={s.name} ref={(el) => void (nodes.current[i] = el)} data-lit="0" className="group/station">
            <circle r={18} className="fill-volt/0 transition-[fill] duration-700 group-data-[lit=1]/station:fill-volt/20" />
            <circle r={7} fill="#0b1424" strokeWidth={2.5} className="stroke-[#4b6a96] transition-[stroke] duration-500 group-data-[lit=1]/station:stroke-white" />
            <text y={-34} textAnchor="middle" className="fill-[#b4c3d6] text-[15px] font-semibold transition-[fill] duration-500 group-data-[lit=1]/station:fill-white">
              {s.name}
            </text>
            <text y={-18} textAnchor="middle" className="fill-[#7489a4] text-[12px]">
              {s.sub}
            </text>
          </g>
        ))}
        {/* The train: three cars, nose to the right of its anchor */}
        <g ref={train}>
          <circle cx={130} cy={14} r={22} fill="url(#hero-lamp)" />
          {[0, 1].map((i) => (
            <g key={i} transform={`translate(${i * 37} 4)`}>
              <rect width={35} height={20} rx={5} fill="#2c4f86" />
              <rect x={4} y={5} width={27} height={4.5} rx={2} fill="#9cc2ff" opacity={0.9} />
              <rect y={15.5} width={35} height={2} fill="#5c9dff" />
            </g>
          ))}
          <path d="M74 5 H100 Q114 5 120 14 Q114 23 100 23 H74 Z" fill="url(#hero-body)" />
          <path d="M98 7.5 H104 Q111 8.5 114 13 H98 Z" fill="#13223a" />
          <rect x={78} y={8} width={16} height={4.5} rx={2} fill="#13223a" opacity={0.85} />
          <rect x={74} y={18} width={42} height={2} fill="#3a86ff" />
          <circle cx={117} cy={16} r={1.8} fill="#fff7d6" />
        </g>
      </svg>
    </div>
  );
}
