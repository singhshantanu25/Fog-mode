"use client";

import { forwardRef, useId, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ComboOption {
  value: string;
  label: string;
  sub?: string;
}

/**
 * Text input with suggestions (ARIA 1.2 combobox). Typing filters by value
 * or label; arrow keys move, Enter picks, Escape closes. Free text stays
 * allowed, so a train missing from the demo catalogue can still be entered.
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

  const filtered = useMemo(() => {
    const q = value.trim().toLowerCase();
    const list = q ? options.filter((o) => o.value.toLowerCase().includes(q) || o.label.toLowerCase().includes(q)) : options;
    return list.slice(0, 8);
  }, [options, value]);
  const show = open && filtered.length > 0;

  const pick = (o: ComboOption) => {
    onPick(o);
    setOpen(false);
  };

  return (
    <div className="relative">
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
      <AnimatePresence>
        {show ? (
          <motion.ul
            id={listId}
            role="listbox"
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14 }}
            className="absolute inset-x-0 top-[calc(100%+4px)] z-40 max-h-72 overflow-y-auto rounded-xl border border-border-strong bg-navy-800 p-1 shadow-float scrollbar-thin"
          >
            {filtered.map((o, i) => (
              <li
                key={o.value + o.label}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(o);
                }}
                onMouseEnter={() => setActive(i)}
                className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm", i === active && "bg-surface-hover")}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{o.label}</span>
                  {o.sub ? <span className="block truncate text-xs text-muted-foreground">{o.sub}</span> : null}
                </span>
                {o.value === value ? <Check className="size-4 text-volt" /> : null}
              </li>
            ))}
          </motion.ul>
        ) : null}
      </AnimatePresence>
    </div>
  );
});
