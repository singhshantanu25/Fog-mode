"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useUI } from "@/lib/ui-store";

export const SHORTCUTS: Array<{ keys: string[]; label: string; group: string }> = [
  { keys: ["⌘", "K"], label: "Search journeys and actions", group: "Anywhere" },
  { keys: ["/"], label: "Search journeys and actions", group: "Anywhere" },
  { keys: ["?"], label: "Show these shortcuts", group: "Anywhere" },
  { keys: ["A"], label: "Open the alerts panel", group: "Panels" },
  { keys: ["."], label: "Ask the assistant", group: "Panels" },
  { keys: ["["], label: "Collapse or expand the sidebar", group: "Panels" },
  { keys: ["F"], label: "Pause or resume the demo feed", group: "Panels" },
  { keys: ["N"], label: "Plan a journey", group: "Go to" },
  { keys: ["G", "O"], label: "Overview", group: "Go to" },
  { keys: ["G", "A"], label: "Alert centre", group: "Go to" },
  { keys: ["G", "I"], label: "Assistant page", group: "Go to" },
];

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.getAttribute("role") === "combobox";
}

export function useKeyboardShortcuts() {
  const router = useRouter();
  const ui = useUI();
  const pendingG = useRef<number | null>(null);
  const uiRef = useRef(ui);
  uiRef.current = ui;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const u = uiRef.current;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        u.setPaletteOpen(!u.paletteOpen);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      // Leave keys alone while a dialog or panel has focus trapped.
      if (document.querySelector("[role=dialog][data-state=open]:not([data-assistant])")) return;

      if (pendingG.current) {
        window.clearTimeout(pendingG.current);
        pendingG.current = null;
        const to = { o: "/dashboard/", a: "/alerts/", i: "/assistant/", n: "/journeys/new/" }[e.key.toLowerCase()];
        if (to) {
          e.preventDefault();
          router.push(to);
        }
        return;
      }
      switch (e.key) {
        case "/":
          e.preventDefault();
          u.setPaletteOpen(true);
          break;
        case "?":
          e.preventDefault();
          u.setShortcutsOpen(true);
          break;
        case "a":
        case "A":
          u.setAlertsOpen(true);
          break;
        case ".":
          u.setAssistantOpen(true);
          break;
        case "[":
          u.toggleSidebar();
          break;
        case "f":
        case "F":
          u.setDemoFeed(!u.demoFeed);
          break;
        case "n":
        case "N":
          router.push("/journeys/new/");
          break;
        case "g":
        case "G":
          pendingG.current = window.setTimeout(() => (pendingG.current = null), 900);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);
}

export function ShortcutsDialog() {
  const ui = useUI();
  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  return (
    <DialogPrimitive.Root open={ui.shortcutsOpen} onOpenChange={ui.setShortcutsOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-charcoal-900/35 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-[60] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border-strong bg-surface-raised p-6 shadow-float data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95">
          <DialogPrimitive.Title className="text-lg font-bold">Keyboard shortcuts</DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-1 text-sm text-muted-foreground">They work anywhere except while you&apos;re typing.</DialogPrimitive.Description>
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            {groups.map((g) => (
              <section key={g}>
                <h3 className="text-xs font-semibold text-muted-foreground">{g}</h3>
                <ul className="mt-2 flex flex-col gap-2">
                  {SHORTCUTS.filter((s) => s.group === g).map((s) => (
                    <li key={s.label + s.keys.join()} className="flex items-center justify-between gap-3 text-sm">
                      {s.label}
                      <span className="flex shrink-0 gap-1">
                        {s.keys.map((k) => (
                          <span key={k} className="kbd">
                            {k}
                          </span>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <DialogPrimitive.Close className="absolute right-3 top-3 grid size-8 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground" aria-label="Close">
            <X className="size-4" />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
