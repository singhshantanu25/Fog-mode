"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

/**
 * App-wide UI state: which panels are open, the collapsed sidebar, the
 * journey the user is focused on (the assistant answers about it) and the
 * demo feed switch. Journey data itself lives in React Query; this is only
 * about the interface.
 */
interface UIState {
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  alertsOpen: boolean;
  setAlertsOpen: (open: boolean) => void;
  assistantOpen: boolean;
  setAssistantOpen: (open: boolean) => void;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  shortcutsOpen: boolean;
  setShortcutsOpen: (open: boolean) => void;
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;
  focusJourneyId: string | null;
  setFocusJourneyId: (id: string | null) => void;
  demoFeed: boolean;
  setDemoFeed: (on: boolean) => void;
}

const Ctx = createContext<UIState | null>(null);

function usePersisted(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) setValue(raw === "1");
    } catch {
      // storage blocked: keep the default
    }
  }, [key]);
  const set = useCallback(
    (v: boolean) => {
      setValue(v);
      try {
        window.localStorage.setItem(key, v ? "1" : "0");
      } catch {
        // in-memory only
      }
    },
    [key],
  );
  return [value, set];
}

export function UIProvider({ children }: { children: React.ReactNode }) {
  const [sidebarCollapsed, setCollapsed] = usePersisted("fog-mode:sidebar-collapsed", false);
  const [demoFeed, setDemoFeed] = usePersisted("fog-mode:demo-feed", true);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [focusJourneyId, setFocusJourneyId] = useState<string | null>(null);

  const value = useMemo<UIState>(
    () => ({
      sidebarCollapsed,
      toggleSidebar: () => setCollapsed(!sidebarCollapsed),
      alertsOpen,
      setAlertsOpen,
      assistantOpen,
      setAssistantOpen,
      paletteOpen,
      setPaletteOpen,
      shortcutsOpen,
      setShortcutsOpen,
      mobileNavOpen,
      setMobileNavOpen,
      focusJourneyId,
      setFocusJourneyId,
      demoFeed,
      setDemoFeed,
    }),
    [sidebarCollapsed, setCollapsed, alertsOpen, assistantOpen, paletteOpen, shortcutsOpen, mobileNavOpen, focusJourneyId, demoFeed, setDemoFeed],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useUI(): UIState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useUI must be used inside UIProvider");
  return v;
}
