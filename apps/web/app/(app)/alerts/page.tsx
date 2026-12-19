"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { BellOff, CheckCheck, MousePointerClick, Search, X } from "lucide-react";
import type { AlertRecord } from "@fog-mode/shared";
import { ALERT_CATEGORIES, AlertDetail, AlertRow, inCategory, type AlertCategory } from "@/components/alerts/alert-parts";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@/components/ui/form-controls";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { Sheet } from "@/components/ui/sheet";
import { useAlerts, useJourneys, useMarkAlertsRead, useNow } from "@/hooks/use-fog-mode";
import { dayKey, formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";
import { apiModeFromEnv } from "@/services/api";

const ALL = "__all";

export default function AlertsPage() {
  const now = useNow();
  const alerts = useAlerts({ includeSuppressed: true });
  const journeys = useJourneys();
  const markRead = useMarkAlertsRead();
  const [category, setCategory] = useState<AlertCategory>("all");
  const [journeyId, setJourneyId] = useState<string>(ALL);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const all = useMemo(() => alerts.data ?? [], [alerts.data]);
  const label = (id: string) => {
    const s = (journeys.data ?? []).find((x) => x.journey.id === id);
    return s ? `${s.journey.firstTrain.boardingStation.name} to ${s.journey.secondTrain.destination.name}` : "Deleted journey";
  };
  const base = all.filter((a) => (journeyId === ALL || a.journeyId === journeyId) && (!unreadOnly || (!a.readAt && a.alertStatus === "SENT")));
  const visible = base.filter((a) => inCategory(a, category)).filter((a) => {
    const q = query.trim().toLowerCase();
    return !q || `${a.title} ${a.message} ${label(a.journeyId)}`.toLowerCase().includes(q);
  });
  const unread = all.filter((a) => a.alertStatus === "SENT" && !a.readAt);
  const open = all.find((a) => a.alertId === openId) ?? null;

  const groups = useMemo(() => {
    const map = new Map<string, AlertRecord[]>();
    for (const a of visible) {
      const k = dayKey(a.createdAt);
      map.set(k, [...(map.get(k) ?? []), a]);
    }
    return [...map.entries()];
  }, [visible]);
  const todayKey = dayKey(new Date(now).toISOString());

  const router = useRouter();
  const go = (a: AlertRecord) => {
    if (!a.readAt && a.alertStatus === "SENT") markRead.mutate([a.alertId]);
    router.push(`/journeys/detail/?id=${a.journeyId}`);
  };
  const select = (a: AlertRecord) => {
    setOpenId(a.alertId);
    if (window.matchMedia("(max-width: 1023px)").matches) setSheetOpen(true);
    if (!a.readAt && a.alertStatus === "SENT") markRead.mutate([a.alertId]);
  };

  const journeyOptions = (journeys.data ?? []).filter((s) => all.some((a) => a.journeyId === s.journey.id));

  const detail = open ? (
    <AlertDetail alert={open} history={all.filter((a) => a.journeyId === open.journeyId)} now={now} journeyLabel={label(open.journeyId)} onNavigate={() => setSheetOpen(false)} />
  ) : null;

  return (
    <>
      <PageHeader
        title="Alert centre"
        description={
          <>
            Every alert Fog Mode sent, and the decisions it held back.{" "}
            {apiModeFromEnv() === "live"
              ? "Email alerts are switched off for now, so these are recorded here but not emailed."
              : "Demo alerts: nothing was actually sent."}{" "}
            {unread.length ? <span className="font-semibold text-foreground">{unread.length} unread.</span> : null}
          </>
        }
        actions={
          <Button variant="secondary" disabled={!unread.length || markRead.isPending} onClick={() => markRead.mutate(undefined)}>
            <CheckCheck /> Mark all read
          </Button>
        }
      />

      <div className="panel mb-5 flex flex-col gap-3 p-3">
        <LayoutGroup id="alert-cats">
          <div role="tablist" aria-label="Alert type" className="flex gap-1 overflow-x-auto pb-0.5 scrollbar-thin">
            {ALERT_CATEGORIES.map((c) => {
              const on = c.id === category;
              const n = base.filter((a) => inCategory(a, c.id)).length;
              return (
                <button
                  key={c.id}
                  role="tab"
                  aria-selected={on}
                  onClick={() => setCategory(c.id)}
                  className={cn(
                    "relative inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors active:scale-95",
                    on ? "text-white" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {on ? <motion.span layoutId="alert-cat" className="absolute inset-0 rounded-full bg-primary" transition={{ type: "spring", stiffness: 500, damping: 36 }} /> : null}
                  <span className="relative">{c.label}</span>
                  <span className={cn("relative font-mono text-xs tabular", on ? "text-white/75" : "text-subtle-foreground")}>{n}</span>
                </button>
              );
            })}
          </div>
        </LayoutGroup>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search alerts" aria-label="Search alerts" className="h-10 pl-9 text-sm" />
          </div>
          <Select value={journeyId} onValueChange={setJourneyId}>
            <SelectTrigger aria-label="Journey" className="h-10 text-sm sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All journeys</SelectItem>
              {journeyOptions.map((s) => (
                <SelectItem key={s.journey.id} value={s.journey.id}>
                  {s.journey.firstTrain.boardingStation.name} to {s.journey.secondTrain.destination.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <label className="flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm">
            <Switch checked={unreadOnly} onCheckedChange={setUnreadOnly} aria-label="Unread only" />
            Unread only
          </label>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_25rem]">
        <section aria-label="Alerts" className="min-w-0">
          {alerts.isPending ? (
            <div className="flex flex-col gap-2">
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-20 w-full rounded-xl" />
              ))}
            </div>
          ) : alerts.isError ? (
            <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-lamp-red/35 bg-critical-tint px-4 py-3 text-sm">
              <span className="text-critical">Alerts couldn&apos;t be loaded.</span>
              <Button size="sm" variant="secondary" onClick={() => alerts.refetch()}>
                Try again
              </Button>
            </div>
          ) : groups.length ? (
            <div className="flex flex-col gap-6">
              {groups.map(([day, list]) => (
                <div key={day}>
                  <h2 className="mb-2 px-1 text-xs font-semibold text-muted-foreground">
                    {day === todayKey ? "Today" : formatDay(list[0]!.createdAt)}
                  </h2>
                  <ul className="panel flex flex-col gap-1 p-1.5">
                    <AnimatePresence initial={false}>
                      {list.map((a) => (
                        <AlertRow
                          key={a.alertId}
                          alert={a}
                          now={now}
                          journeyLabel={label(a.journeyId)}
                          onOpen={() => go(a)}
                          onHistory={() => select(a)}
                          selected={a.alertId === openId}
                        />
                      ))}
                    </AnimatePresence>
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center rounded-xl border border-dashed border-border-strong px-6 py-16 text-center">
              <span className="grid size-12 place-items-center rounded-full bg-muted">
                <BellOff className="size-5 text-muted-foreground" />
              </span>
              <p className="mt-3 text-lg font-semibold">{all.length ? "No alerts match" : "No alerts yet"}</p>
              <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                {all.length ? "Try another type or journey, or clear the search." : "When a connection's risk changes, the alert appears here."}
              </p>
              {all.length ? (
                <Button
                  variant="secondary"
                  className="mt-4"
                  onClick={() => {
                    setCategory("all");
                    setJourneyId(ALL);
                    setUnreadOnly(false);
                    setQuery("");
                  }}
                >
                  <X /> Clear filters
                </Button>
              ) : null}
            </div>
          )}
        </section>

        <aside className="hidden lg:block">
          <div className="panel sticky top-20 max-h-[calc(100dvh-7rem)] overflow-y-auto scrollbar-thin p-5">
            <AnimatePresence mode="wait" initial={false}>
              {detail ? (
                <motion.div key={openId} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.22 }}>
                  {detail}
                </motion.div>
              ) : (
                <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col items-center py-14 text-center">
                  <MousePointerClick className="size-6 text-muted-foreground" />
                  <p className="mt-3 font-semibold">Choose History on an alert</p>
                  <p className="mt-1 text-sm text-muted-foreground">Click an alert to open its journey, or History to see everything that happened before it.</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </aside>
      </div>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen} side="bottom" title="Alert" description="Demo alert: nothing was sent">
        <div className="overflow-y-auto px-5 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] pt-4">{detail}</div>
      </Sheet>
    </>
  );
}
