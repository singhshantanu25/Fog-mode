"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiModeFromEnv, getApi, type FogModeApi } from "@/services/api";
import { isDemoRoute } from "@/services/demo/demo-journey";
import type { JourneyInput } from "@/lib/journey-schema";
import type { AlertQuery, JourneyDetail, SimulationAction, SimulationSource } from "@/types/api";

/** Demo and live data never share a cache entry. */
const scope = () => (isDemoRoute() ? "demo" : "live");

export const queryKeys = {
  get journeys() {
    return [scope(), "journeys"] as const;
  },
  journey: (id: string) => [scope(), "journeys", id] as const,
  alerts: (q: AlertQuery = {}) => [scope(), "alerts", q] as const,
  allJourneys: () => [scope(), "journeys"] as const,
  allAlerts: () => [scope(), "alerts"] as const,
  alternatives: (id: string) => [scope(), "alternatives", id] as const,
};

/** Re-read data on this interval so freshness, ages and risk stay current. */
const LIVE_REFRESH_MS = 30_000;

export function useJourneys() {
  return useQuery({
    queryKey: queryKeys.journeys,
    queryFn: async () => (await getApi()).listJourneys(),
    refetchInterval: LIVE_REFRESH_MS,
  });
}

export function useJourney(id: string | null) {
  return useQuery({
    queryKey: queryKeys.journey(id ?? "none"),
    queryFn: async () => (await getApi()).getJourney(id!),
    enabled: Boolean(id),
    refetchInterval: LIVE_REFRESH_MS,
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2,
  });
}

export function useAlerts(query: AlertQuery = {}) {
  return useQuery({
    queryKey: queryKeys.alerts(query),
    queryFn: async () => (await getApi()).listAlerts(query),
    refetchInterval: LIVE_REFRESH_MS,
  });
}

function useInvalidateAll() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.allJourneys() }),
      qc.invalidateQueries({ queryKey: queryKeys.allAlerts() }),
    ]);
}

export function useCreateJourney() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: async (input: JourneyInput) => (await getApi()).createJourney(input),
    onSuccess: invalidate,
  });
}

export function useUpdateJourney(id: string) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: async (input: JourneyInput) => (await getApi()).updateJourney(id, input),
    onSuccess: invalidate,
  });
}

export function useCancelJourney() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: async (id: string) => (await getApi()).cancelJourney(id),
    onSuccess: invalidate,
  });
}

/**
 * The refresh button. The backend does the whole check before it answers
 * (30-minute cooldown per train run, quota, one RailRadar call at most, risk
 * recalculated), so on return the journey and the journey list are read
 * again at once and show what was stored. Reading never calls RailRadar.
 */
export function useRefreshJourney() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await getApi()).refreshJourney(id),
    onSuccess: async (r, id) => {
      if (r.summary) {
        // Show the stored result straight away, then re-read everything that depends on it.
        qc.setQueryData(queryKeys.journey(id), (old: JourneyDetail | undefined) => (old ? { ...old, ...r.summary } : old));
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.journey(id) }),
        qc.invalidateQueries({ queryKey: queryKeys.journeys, exact: true }),
        qc.invalidateQueries({ queryKey: queryKeys.allAlerts() }),
      ]);
    },
  });
}

/**
 * The stored alternative-connection result. Reading it never calls RailRadar
 * (searches run on risk events or the button below), so it can follow the
 * journey's own refresh interval.
 */
export function useAlternatives(id: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.alternatives(id),
    queryFn: async () => (await getApi()).getAlternatives(id),
    enabled,
    refetchInterval: enabled ? LIVE_REFRESH_MS : false,
  });
}

/** "Find alternatives": one search on the server, approved by its quota manager. */
export function useFindAlternatives(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await getApi()).findAlternatives(id),
    onSuccess: (r) => {
      qc.setQueryData(queryKeys.alternatives(id), { result: r.result });
      void qc.invalidateQueries({ queryKey: queryKeys.allAlerts() });
    },
  });
}

export function useDeleteJourney() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await getApi()).deleteJourney(id),
    onSuccess: (_d, id) => {
      qc.removeQueries({ queryKey: queryKeys.journey(id) });
      return Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.allJourneys() }),
        qc.invalidateQueries({ queryKey: queryKeys.allAlerts() }),
      ]);
    },
  });
}

export function useSimulate(journeyId: string, source: SimulationSource = "DEMO_SIMULATOR") {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: async (action: SimulationAction) => (await getApi()).simulate(journeyId, action, source),
    onSuccess: invalidate,
  });
}

export function useMarkAlertsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids?: string[]) => (await getApi()).markAlertsRead(ids),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.allAlerts() }),
  });
}

/**
 * Demo feed: while switched on, a simulated railway update arrives for one
 * monitored journey every `everyMs`. Delays drift around where they started
 * so the demo stays watchable. Everything it sends is tagged DEMO_FEED.
 */
export function useDemoFeed(enabled: boolean, everyMs = 20_000) {
  const qc = useQueryClient();
  const anchors = useRef<Record<string, number>>({});
  const turn = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const step = async () => {
      if (document.visibilityState !== "visible") return;
      const api = await getApi();
      if (cancelled || !api.supportsSimulation) return;
      const list = (await api.listJourneys()).filter(
        (s) => s.journey.status === "MONITORING" && s.assessment.minutesToDeparture > 5,
      );
      if (!list.length) return;
      const pick = list[turn.current % list.length]!;
      turn.current += 1;
      const current = pick.latestObservation?.delayMinutes ?? 0;
      const anchor = (anchors.current[pick.journey.id] ??= current);
      // Mean-reverting drift: pulled back toward where the journey started.
      const pull = (anchor - current) * 0.35;
      const noise = Math.round(Math.random() * 6 - 2.5);
      const delta = Math.max(-4, Math.min(5, Math.round(pull + noise)));
      await api.simulate(pick.journey.id, delta === 0 ? { type: "CONFIRM_UPDATE" } : { type: "DELAY_CHANGE", deltaMinutes: delta }, "DEMO_FEED");
      if (cancelled) return;
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.allJourneys() }),
        qc.invalidateQueries({ queryKey: queryKeys.allAlerts() }),
      ]);
    };
    const first = window.setTimeout(step, 6_000);
    const id = window.setInterval(step, everyMs);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [enabled, everyMs, qc]);
}

export function useResetDemo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await getApi()).resetDemo(),
    onSuccess: () => qc.invalidateQueries(),
  });
}

/** Resolves the API once, for components that need mode flags. */
export function useApi(): FogModeApi | null {
  const [api, setApi] = useState<FogModeApi | null>(null);
  useEffect(() => {
    let live = true;
    getApi().then((a) => live && setApi(a));
    return () => {
      live = false;
    };
  }, []);
  return api;
}

/**
 * Stand-in for the EventBridge Scheduler dispatcher in demo mode: evaluates
 * every monitored journey on an interval so stale-data warnings and
 * completions happen on their own.
 */
export function useMonitoringTicker() {
  const qc = useQueryClient();
  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      const api = await getApi();
      if (cancelled || !api.supportsSimulation) return;
      await api.monitoringTick();
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.allJourneys() }),
        qc.invalidateQueries({ queryKey: queryKeys.allAlerts() }),
      ]);
    };
    void tick();
    const id = window.setInterval(tick, LIVE_REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [qc]);
}

/** A clock that re-renders every `ms`, for "x min ago" labels. */
export function useNow(ms = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

/**
 * Identify a train from RailRadar's timetable. Fires only for a full
 * 5-digit number, after typing pauses, and caches the answer for the
 * session, so retyping a number never costs another provider call.
 */
export function useTrainLookup(trainNumber: string | undefined) {
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const n = (trainNumber ?? "").trim();
    const t = setTimeout(() => setDebounced(/^\d{5}$/.test(n) ? n : ""), 400);
    return () => clearTimeout(t);
  }, [trainNumber]);
  return useQuery({
    queryKey: ["train", debounced],
    queryFn: async () => (await getApi()).lookupTrain(debounced),
    enabled: debounced !== "",
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: false,
  });
}

/**
 * Both trains' timetables for drawing a journey's route. Live journeys only:
 * the backend serves them from its cache, so a page view rarely costs a
 * RailRadar call. Undefined until both are loaded (or if either fails).
 */
export function useRouteTimetables(journey: { isDemo: boolean; firstTrain: { number: string }; secondTrain: { number: string } }) {
  const enabled = !journey.isDemo && apiModeFromEnv() === "live";
  const opts = (n: string) => ({
    queryKey: ["train", n],
    queryFn: async () => (await getApi()).lookupTrain(n),
    enabled,
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: 1,
  });
  const a = useQuery(opts(journey.firstTrain.number));
  const b = useQuery(opts(journey.secondTrain.number));
  return a.data && b.data ? { first: a.data.schedule, second: b.data.schedule } : undefined;
}
