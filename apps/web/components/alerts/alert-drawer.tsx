"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, BellOff, CheckCheck, ExternalLink } from "lucide-react";
import { AlertDetail, AlertRow } from "@/components/alerts/alert-parts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { Sheet } from "@/components/ui/sheet";
import { useAlerts, useJourneys, useMarkAlertsRead, useNow } from "@/hooks/use-fog-mode";
import { useUI } from "@/lib/ui-store";
import { cn } from "@/lib/utils";

/** Notification panel: recent alerts, read state, and one alert in detail. */
export function AlertDrawer() {
  const ui = useUI();
  const now = useNow();
  const alerts = useAlerts({ includeSuppressed: true });
  const journeys = useJourneys();
  const markRead = useMarkAlertsRead();
  const [view, setView] = useState<"all" | "unread">("all");
  const [openId, setOpenId] = useState<string | null>(null);

  const all = alerts.data ?? [];
  const sent = all.filter((a) => a.alertStatus === "SENT");
  const unread = sent.filter((a) => !a.readAt);
  const list = (view === "unread" ? unread : sent).slice(0, 40);
  const open = all.find((a) => a.alertId === openId) ?? null;
  const label = (id: string) => {
    const s = (journeys.data ?? []).find((x) => x.journey.id === id);
    return s ? `${s.journey.firstTrain.boardingStation.name} to ${s.journey.secondTrain.destination.name}` : undefined;
  };

  const router = useRouter();
  const openAlert = (id: string) => {
    const a = all.find((x) => x.alertId === id);
    if (!a) return;
    if (!a.readAt && a.alertStatus === "SENT") markRead.mutate([id]);
    ui.setAlertsOpen(false);
    router.push(`/journeys/detail/?id=${a.journeyId}`);
  };
  const showHistory = (id: string) => {
    setOpenId(id);
    const a = all.find((x) => x.alertId === id);
    if (a && !a.readAt && a.alertStatus === "SENT") markRead.mutate([id]);
  };

  return (
    <Sheet
      open={ui.alertsOpen}
      onOpenChange={(o) => {
        ui.setAlertsOpen(o);
        if (!o) setOpenId(null);
      }}
      title={open ? "Alert" : "Alerts"}
      description={open ? "Demo alert: nothing was sent" : unread.length ? `${unread.length} unread, demo alerts only` : "You're all caught up"}
    >
      <AnimatePresence mode="wait" initial={false}>
        {open ? (
          <motion.div
            key="detail"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ type: "spring", stiffness: 400, damping: 36 }}
            className="min-h-0 flex-1 overflow-y-auto scrollbar-thin px-5 py-4"
          >
            <button
              type="button"
              onClick={() => setOpenId(null)}
              className="mb-4 inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95"
            >
              <ArrowLeft className="size-4" /> All alerts
            </button>
            <AlertDetail
              alert={open}
              history={all.filter((a) => a.journeyId === open.journeyId)}
              now={now}
              journeyLabel={label(open.journeyId)}
              onNavigate={() => ui.setAlertsOpen(false)}
            />
          </motion.div>
        ) : (
          <motion.div
            key="list"
            initial={{ opacity: 0, x: -24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -24 }}
            transition={{ type: "spring", stiffness: 400, damping: 36 }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="flex items-center justify-between gap-2 px-5 py-3">
              <div role="tablist" aria-label="Show" className="inline-flex rounded-lg border border-border bg-navy-900 p-1">
                {(["all", "unread"] as const).map((v) => (
                  <button
                    key={v}
                    role="tab"
                    aria-selected={view === v}
                    onClick={() => setView(v)}
                    className={cn(
                      "relative h-7 cursor-pointer rounded-md px-3 text-sm font-medium capitalize transition-colors",
                      view === v ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {view === v ? <motion.span layoutId="drawer-tab" className="absolute inset-0 rounded-md bg-surface-hover" /> : null}
                    <span className="relative">
                      {v} {v === "unread" ? `(${unread.length})` : ""}
                    </span>
                  </button>
                ))}
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={!unread.length || markRead.isPending}
                onClick={() => markRead.mutate(undefined)}
              >
                <CheckCheck /> Mark all read
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin px-3 pb-3">
              {alerts.isPending ? (
                <div className="flex flex-col gap-2 px-2">
                  {[0, 1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-16 w-full rounded-xl" />
                  ))}
                </div>
              ) : list.length ? (
                <ul className="flex flex-col gap-1">
                  <AnimatePresence initial={false}>
                    {list.map((a) => (
                      <AlertRow
                        key={a.alertId}
                        alert={a}
                        now={now}
                        journeyLabel={label(a.journeyId)}
                        onOpen={() => openAlert(a.alertId)}
                        onHistory={() => showHistory(a.alertId)}
                      />
                    ))}
                  </AnimatePresence>
                </ul>
              ) : (
                <div className="flex flex-col items-center px-6 py-16 text-center">
                  <span className="grid size-12 place-items-center rounded-full bg-muted">
                    <BellOff className="size-5 text-muted-foreground" />
                  </span>
                  <p className="mt-3 font-semibold">{view === "unread" ? "No unread alerts" : "No alerts yet"}</p>
                  <p className="mt-1 text-sm text-muted-foreground">We&apos;ll tell you here when a connection&apos;s risk changes.</p>
                </div>
              )}
            </div>
            <div className="border-t border-border p-3">
              <Button asChild variant="secondary" className="w-full">
                <Link href="/alerts/" onClick={() => ui.setAlertsOpen(false)}>
                  <ExternalLink /> Open the alert centre
                </Link>
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </Sheet>
  );
}
