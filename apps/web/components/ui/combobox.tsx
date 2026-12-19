"use client";

import { forwardRef, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check } from "lucide-react";
import { placeFloating, readGuards, type FloatingPlacement } from "@/lib/floating";
import { cn } from "@/lib/utils";

/** Rows shown at most; the list scrolls inside itself beyond its height. */
const MAX_OPTIONS = 80;
const ROW_ESTIMATE = 58;

export interface ComboOption {
  value: string;
  label: string;
  sub?: string;
}

/**
 * Text input with suggestions (ARIA 1.2 combobox). Typing filters by value
 * or label; arrow keys move, Enter picks, Escape closes.
 *
 * The list renders in a portal with fixed positioning, so the form's
 * clipping containers (the sliding step panel) can't cut it off. It opens
 * below the input, or above it when there isn't room, keeping clear of the
 * sticky header and the fixed mobile navigation bar, and scrolls inside
 * itself when there are many stations.
 */
export const Combobox = forwardRef<
  HTMLInputElement,
  {
    id: string;
    value: string;
    onChange: (text: string) => void;
    onPick: (option: ComboOption) => void;
    onBlur?: () => void;
    options: ComboOption[];
    placeholder?: string;
    className?: string;
    inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
    mono?: boolean;
    icon?: React.ReactNode;
    "aria-invalid"?: boolean;
    "aria-describedby"?: string;
  }
>(function Combobox({ id, value, onChange, onPick, onBlur, options, placeholder, className, inputMode, mono, icon, ...aria }, ref) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<FloatingPlacement | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const filtered = useMemo(() => {
    const q = value.trim().toLowerCase();
    const list = q ? options.filter((o) => o.value.toLowerCase().includes(q) || o.label.toLowerCase().includes(q)) : options;
    return list.slice(0, MAX_OPTIONS);
  }, [options, value]);
  const show = open && filtered.length > 0;

  const pick = (o: ComboOption) => {
    onPick(o);
    setOpen(false);
  };

  const measure = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const guards = readGuards(vh);
    // Input scrolled out of sight: close rather than float over other content.
    if (r.bottom < guards.top || r.top > guards.bottom) {
      setOpen(false);
      return;
    }
    setPlace(
      placeFloating({
        anchor: { top: r.top, bottom: r.bottom, left: r.left, width: r.width },
        viewport: { width: document.documentElement.clientWidth, height: vh },
        guardTop: guards.top,
        guardBottom: guards.bottom,
        preferredHeight: Math.min(320, filtered.length * ROW_ESTIMATE + 10),
      }),
    );
  }, [filtered.length]);

  useLayoutEffect(() => {
    if (show) measure();
  }, [show, measure]);

  useEffect(() => {
    if (!show) return;
    const onMove = () => measure();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    const ro = new ResizeObserver(onMove);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
      ro.disconnect();
    };
  }, [show, measure]);

  // Keep the highlighted row in view while moving with the arrow keys.
  useEffect(() => {
    if (!show) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, show]);

  const above = place?.side === "above";
  const list =
    show && place ? (
      <motion.ul
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label="Suggestions"
        initial={{ opacity: 0, y: above ? 4 : -4, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: above ? 4 : -4 }}
        transition={{ duration: 0.14 }}
        // Keep focus in the input when the list (or its scrollbar) is pressed.
        onMouseDown={(e) => e.preventDefault()}
        style={{
          position: "fixed",
          left: place.left,
          width: place.width,
          maxHeight: place.maxHeight,
          ...(above ? { bottom: place.bottom } : { top: place.top }),
          transformOrigin: above ? "bottom" : "top",
        }}
        className="z-[45] overflow-y-auto overscroll-contain rounded-xl border border-border-strong bg-navy-800 p-1 shadow-float scrollbar-thin"
      >
        {filtered.map((o, i) => (
          <li
            key={o.value + o.label}
            id={`${listId}-${i}`}
            data-index={i}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => {
              e.preventDefault();
              pick(o);
            }}
            onMouseEnter={() => setActive(i)}
            className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm", i === active && "bg-surface-hover")}
          >
            <span className="min-w-0 flex-1">
              <span className="block break-words">{o.label}</span>
              {o.sub ? <span className="block break-words text-xs text-muted-foreground">{o.sub}</span> : null}
            </span>
            {o.value === value ? <Check className="size-4 shrink-0 text-volt" /> : null}
          </li>
        ))}
      </motion.ul>
    ) : null;

  return (
    <div ref={wrapRef} className="relative">
      {icon ? <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground [&_svg]:size-4">{icon}</span> : null}
      <input
        ref={ref}
        id={id}
        role="combobox"
        aria-expanded={show}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={show ? `${listId}-${active}` : undefined}
        autoComplete="off"
        inputMode={inputMode}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          window.setTimeout(() => setOpen(false), 120);
          onBlur?.();
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(filtered.length - 1, i + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === "Enter" && show) {
            e.preventDefault();
            const o = filtered[active];
            if (o) pick(o);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        className={cn(
          "flex h-11 w-full min-w-0 rounded-lg border border-input bg-navy-950/60 px-3 text-base text-foreground transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground",
          "hover:border-[#3a5684] focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/25 aria-invalid:border-critical",
          icon && "pl-9",
          mono && "font-mono tabular",
          className,
        )}
        {...aria}
      />
      {mounted ? createPortal(<AnimatePresence>{list}</AnimatePresence>, document.body) : null}
    </div>
  );
});
