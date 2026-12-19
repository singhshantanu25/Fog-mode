"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, motion } from "motion/react";
import { Bot, Maximize2, X } from "lucide-react";
import { RISK_ORDER } from "@fog-mode/shared";
import { Chat } from "@/components/assistant/chat";
import { RISK_META, SignalDots } from "@/components/signal/signal";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/form-controls";
import { useJourneys } from "@/hooks/use-fog-mode";
import { apiModeFromEnv } from "@/services/api";
import { useUI } from "@/lib/ui-store";

/** Chooses the journey the assistant talks about: the one in view first. */
export function useAssistantJourney() {
  const ui = useUI();
  const pathname = usePathname();
  const params = useSearchParams();
  const journeys = useJourneys();
  const list = useMemo(
    () =>
      (journeys.data ?? [])
        .filter((s) => s.journey.status === "MONITORING")
        .sort((a, b) => RISK_ORDER[b.assessment.state] - RISK_ORDER[a.assessment.state]),
    [journeys.data],
  );
  const inView = pathname.startsWith("/journeys/detail") ? params.get("id") : null;
  const id =
    [inView, ui.focusJourneyId].find((x) => x && (journeys.data ?? []).some((s) => s.journey.id === x)) ?? list[0]?.journey.id ?? null;
  const current = (journeys.data ?? []).find((s) => s.journey.id === id) ?? null;
  return { id, current, list, loading: journeys.isPending };
}

/**
 * The floating assistant. A panel anchored bottom-right on desktop, a
 * full-height sheet on phones. Built on Radix Dialog for focus handling.
 */
export function AssistantPanel() {
  const ui = useUI();
  const pathname = usePathname();
  const { id, current, list } = useAssistantJourney();

  // The full page has its own conversation view.
  useEffect(() => {
    if (pathname.startsWith("/assistant")) ui.setAssistantOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const options = current && !list.some((s) => s.journey.id === current.journey.id) ? [current, ...list] : list;

  return (
    <DialogPrimitive.Root open={ui.assistantOpen} onOpenChange={ui.setAssistantOpen} modal={false}>
      <AnimatePresence>
        {ui.assistantOpen ? (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Content
              asChild
              forceMount
              onInteractOutside={(e) => e.preventDefault()}
              aria-describedby={undefined}
            >
              <motion.div
                initial={{ opacity: 0, y: 24, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 24, scale: 0.96 }}
                transition={{ type: "spring", stiffness: 420, damping: 34 }}
                style={{ transformOrigin: "bottom right" }}
                data-assistant=""
                className="fixed inset-x-0 bottom-0 top-12 z-50 flex min-h-0 flex-col overflow-hidden pb-[env(safe-area-inset-bottom)] rounded-t-2xl border border-border-strong bg-navy-850 shadow-float outline-none lg:inset-auto lg:bottom-6 lg:right-6 lg:h-[min(680px,calc(100dvh-6rem))] lg:w-[420px] lg:rounded-2xl"
              >
                <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-volt/15 text-volt">
                    <Bot className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <DialogPrimitive.Title className="text-base font-bold leading-tight">Travel assistant</DialogPrimitive.Title>
                    <p className="truncate text-xs text-muted-foreground">
                      {current?.journey.isDemo || apiModeFromEnv() === "demo" ? "Demo journey: mock answers, not AI" : "Answers use Fog Mode's own risk estimate"}
                    </p>
                  </div>
                  <Link
                    href={id ? `/assistant/?journey=${id}` : "/assistant/"}
                    aria-label="Open the full assistant page"
                    className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95"
                  >
                    <Maximize2 className="size-4" />
                  </Link>
                  <DialogPrimitive.Close
                    aria-label="Close assistant"
                    className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95"
                  >
                    <X className="size-4" />
                  </DialogPrimitive.Close>
                </div>
                {id && current ? (
                  <>
                    <div className="shrink-0 border-b border-border bg-navy-900/60 px-4 py-2.5">
                      <Select value={id} onValueChange={(v) => ui.setFocusJourneyId(v)}>
                        <SelectTrigger aria-label="Journey to ask about" className="h-10 min-w-0 text-sm">
                          <span className="flex min-w-0 items-center gap-2">
                            <SignalDots state={current.assessment.state} className="shrink-0" />
                            <span className="min-w-0 truncate">
                              <SelectValue />
                            </span>
                          </span>
                        </SelectTrigger>
                        <SelectContent>
                          {options.map((s) => (
                            <SelectItem key={s.journey.id} value={s.journey.id}>
                              {s.journey.firstTrain.boardingStation.name} to {s.journey.secondTrain.destination.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="mt-1.5 truncate text-xs leading-normal text-muted-foreground">
                        Now: <span className={RISK_META[current.assessment.state].text}>{RISK_META[current.assessment.state].label}</span>,{" "}
                        {current.assessment.bufferMinutes < 0
                          ? `${Math.abs(current.assessment.bufferMinutes)} min short`
                          : `${current.assessment.bufferMinutes} min spare`}
                      </p>
                    </div>
                    <Chat journeyId={id} compact />
                  </>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                    <p className="font-semibold">No journeys to ask about</p>
                    <p className="mt-1 text-sm text-muted-foreground">Plan a journey first, then ask about it here.</p>
                    <Link href="/journeys/new/" className="mt-4 text-sm font-semibold text-link hover:underline" onClick={() => ui.setAssistantOpen(false)}>
                      Plan a journey
                    </Link>
                  </div>
                )}
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        ) : null}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}
