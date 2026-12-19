"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ALERT_META } from "@/components/journey/journey-parts";
import { Suspense, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Bell,
  BotMessageSquare,
  ChevronsLeft,
  Command,
  FlaskConical,
  Keyboard,
  LayoutDashboard,
  Menu,
  MessageCircleQuestion,
  Plus,
  RotateCcw,
  Search,
  UserRound,
  LogOut,
} from "lucide-react";
import { toast } from "sonner";
import { RISK_ORDER, type AlertRecord } from "@fog-mode/shared";
import { AssistantPanel } from "@/components/assistant/assistant-panel";
import { AlertDrawer } from "@/components/alerts/alert-drawer";
import { CommandPalette } from "@/components/layout/command-palette";
import { ShortcutsDialog, useKeyboardShortcuts } from "@/components/layout/shortcuts";
import { RISK_META, SignalDots, SignalHead } from "@/components/signal/signal";
import { Sheet } from "@/components/ui/sheet";
import { ConfirmDialog, Skeleton, Tooltip } from "@/components/ui/misc";
import { apiModeFromEnv } from "@/services/api";
import { UserMenu, useSignOut } from "@/components/auth/user-menu";
import { useAlerts, useDemoFeed, useJourneys, useMonitoringTicker, useResetDemo } from "@/hooks/use-fog-mode";
import { useUI } from "@/lib/ui-store";
import { cn } from "@/lib/utils";

export const NAV = [
  { href: "/dashboard/", label: "Overview", icon: LayoutDashboard, match: (p: string) => p.startsWith("/dashboard") || p.startsWith("/journeys/detail") },
  { href: "/journeys/new/", label: "Plan a journey", short: "Plan", icon: Plus, match: (p: string) => p.startsWith("/journeys/new") },
  { href: "/alerts/", label: "Alert centre", short: "Alerts", icon: Bell, match: (p: string) => p.startsWith("/alerts") },
  { href: "/assistant/", label: "Assistant", short: "Ask", icon: MessageCircleQuestion, match: (p: string) => p.startsWith("/assistant") },
];

export function Wordmark({ tone = "rail", compact }: { tone?: "rail" | "ink"; compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <SignalHead state="AT_RISK" size="sm" />
      {compact ? null : (
        <span className={cn("text-lg font-extrabold tracking-[-0.01em]", tone === "rail" ? "text-rail-foreground" : "text-foreground")}>Fog Mode</span>
      )}
    </span>
  );
}

function useUnreadCount(): number {
  const alerts = useAlerts();
  return (alerts.data ?? []).filter((a) => !a.readAt).length;
}

/* Sidebar ------------------------------------------------------------- */

function MonitoringList({ collapsed }: { collapsed: boolean }) {
  const { data, isPending } = useJourneys();
  const params = useSearchParams();
  const pathname = usePathname();
  const currentId = pathname.startsWith("/journeys/detail") ? params.get("id") : null;
  const active = (data ?? [])
    .filter((s) => s.journey.status === "MONITORING")
    .sort((a, b) => RISK_ORDER[b.assessment.state] - RISK_ORDER[a.assessment.state]);

  return (
    <div className="mt-7 min-h-0 flex-1 overflow-y-auto scrollbar-thin">
      <p className={cn("px-3 text-xs font-semibold text-rail-muted transition-opacity", collapsed && "opacity-0")}>Monitoring now</p>
      <ul className="mt-2 flex flex-col gap-0.5">
        {isPending ? [0, 1, 2].map((i) => <li key={i} className="px-3 py-2"><Skeleton className="h-4 w-full bg-rail-raised" /></li>) : null}
        {!isPending && active.length === 0 && !collapsed ? <li className="px-3 py-2 text-sm text-rail-muted">No journeys being watched.</li> : null}
        {active.map(({ journey, assessment }) => {
          const label = `${journey.firstTrain.boardingStation.name} to ${journey.secondTrain.destination.name}`;
          const link = (
            <Link
              href={`/journeys/detail/?id=${journey.id}`}
              aria-current={currentId === journey.id ? "page" : undefined}
              aria-label={collapsed ? `${label}: ${RISK_META[assessment.state].label}` : undefined}
              className={cn(
                "flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm text-rail-foreground/85 transition-colors hover:bg-rail-raised hover:text-rail-foreground",
                currentId === journey.id && "bg-rail-raised text-rail-foreground",
                collapsed && "justify-center px-0",
              )}
            >
              <SignalDots state={assessment.state} className="shrink-0 bg-graphite-950" />
              {collapsed ? null : <span className="min-w-0 flex-1 truncate">{label}</span>}
            </Link>
          );
          return <li key={journey.id}>{collapsed ? <Tooltip content={`${label}: ${RISK_META[assessment.state].label}`} side="right">{link}</Tooltip> : link}</li>;
        })}
      </ul>
    </div>
  );
}

export function ResetDemoButton({ className, label = "Reset demo" }: { className?: string; label?: string }) {
  const reset = useResetDemo();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn("inline-flex cursor-pointer items-center gap-1.5 rounded-lg text-sm font-medium transition hover:bg-rail-raised active:scale-[0.97]", className)}
      >
        <RotateCcw className="size-3.5" />
        {label}
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Reset the demo data?"
        description="Every journey, update and alert you've created or simulated is replaced with the original demo journeys. This can't be undone."
        confirmLabel="Reset demo"
        pending={reset.isPending}
        onConfirm={() =>
          reset.mutate(undefined, {
            onSuccess: () => {
              setOpen(false);
              toast.success("Demo reset", { description: "Fresh demo journeys are loaded with times from now." });
            },
          })
        }
      />
    </>
  );
}

function Sidebar() {
  const pathname = usePathname();
  const ui = useUI();
  const collapsed = ui.sidebarCollapsed;
  const unread = useUnreadCount();

  return (
    <aside
      className={cn(
        "fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-rail-border bg-rail pb-3 pt-4 transition-[width] duration-300 ease-[var(--ease-out-expo)] lg:flex",
        collapsed ? "w-[72px] px-2.5" : "w-[248px] px-3",
      )}
    >
      <Link href="/" className={cn("flex h-10 items-center rounded-lg px-2.5", collapsed && "justify-center px-0")} aria-label="Fog Mode home">
        <Wordmark compact={collapsed} />
      </Link>
      <nav aria-label="Main" className="mt-6">
        <ul className="flex flex-col gap-0.5">
          {NAV.map((item) => {
            const active = item.match(pathname);
            const link = (
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                aria-label={collapsed ? item.label : undefined}
                className={cn(
                  "relative flex h-10 items-center gap-3 rounded-lg px-3 text-[0.9375rem] font-medium text-rail-foreground/80 transition-colors hover:text-rail-foreground",
                  !active && "hover:bg-rail-raised/60",
                  active && "text-rail-foreground",
                  collapsed && "justify-center px-0",
                )}
              >
                {active ? (
                  <motion.span
                    layoutId="nav-active"
                    className="absolute inset-0 rounded-lg border border-volt/25 bg-[linear-gradient(90deg,rgb(58_134_255/0.18),rgb(58_134_255/0.04))]"
                    transition={{ type: "spring", stiffness: 500, damping: 38 }}
                  />
                ) : null}
                <item.icon className={cn("relative size-[18px] shrink-0", active ? "text-volt" : "text-rail-muted")} />
                {collapsed ? null : <span className="relative">{item.label}</span>}
                {item.href === "/alerts/" && unread > 0 ? (
                  <span
                    className={cn(
                      "relative ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-lamp-amber px-1 font-mono text-[11px] font-bold text-navy-950",
                      collapsed && "absolute right-1 top-1 ml-0 h-4 min-w-4 text-[10px]",
                    )}
                  >
                    {unread}
                  </span>
                ) : null}
              </Link>
            );
            return <li key={item.href}>{collapsed ? <Tooltip content={item.label} side="right">{link}</Tooltip> : link}</li>;
          })}
        </ul>
      </nav>
      <Suspense fallback={<div className="flex-1" />}>
        <MonitoringList collapsed={collapsed} />
      </Suspense>
      {apiModeFromEnv() === "live" ? (
        collapsed ? null : (
          <div className="mb-2 mt-3 rounded-xl border border-border p-3">
            <p className="text-sm font-semibold">Live data</p>
            <p className="mt-1 text-xs leading-relaxed text-rail-muted">
              Train updates come from RailRadar, an independent service, not Indian Railways. Check NTES or the station before you act.
            </p>
          </div>
        )
      ) : collapsed ? (
        <Tooltip content="Demo data: train delays, platforms and alerts are simulated" side="right">
          <span className="mx-auto mb-2 grid size-10 place-items-center rounded-lg bg-demo-tint text-demo">
            <FlaskConical className="size-4" />
          </span>
        </Tooltip>
      ) : (
        <div className="mb-2 mt-3 rounded-xl border border-demo/20 bg-demo-tint p-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-demo">
            <FlaskConical className="size-4" />
            Demo data
          </p>
          <p className="mt-1 text-xs leading-relaxed text-rail-muted">Train delays, platforms and alerts are simulated. Nothing here is live railway information.</p>
          <ResetDemoButton className="mt-2 h-8 px-2 text-rail-foreground" />
        </div>
      )}
      <button
        type="button"
        onClick={ui.toggleSidebar}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        className={cn(
          "flex h-9 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm text-rail-muted transition hover:bg-rail-raised hover:text-rail-foreground active:scale-[0.97]",
          collapsed && "justify-center px-0",
        )}
      >
        <ChevronsLeft className={cn("size-4 transition-transform duration-300", collapsed && "rotate-180")} />
        {collapsed ? null : (
          <>
            Collapse <span className="kbd ml-auto">[</span>
          </>
        )}
      </button>
    </aside>
  );
}

/* Top bar -------------------------------------------------------------- */

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const text = now
    ? new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(now)
    : "--:--:--";
  return (
    <span className="hidden items-baseline gap-1.5 xl:inline-flex" aria-label={`Time in India ${text}`}>
      <span className="font-mono text-sm tabular text-foreground">{text}</span>
      <span className="text-[11px] text-muted-foreground">IST</span>
    </span>
  );
}

function BellButton() {
  const ui = useUI();
  const unread = useUnreadCount();
  return (
    <Tooltip content="Alerts (A)">
      <button
        type="button"
        onClick={() => ui.setAlertsOpen(true)}
        aria-label={unread ? `Alerts, ${unread} unread` : "Alerts"}
        className="relative grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95"
      >
        <Bell className="size-[18px]" />
        <AnimatePresence>
          {unread > 0 ? (
            <motion.span
              key={unread}
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.4, opacity: 0 }}
              transition={{ type: "spring", stiffness: 500, damping: 20 }}
              className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-lamp-amber px-1 font-mono text-[10px] font-bold text-navy-950 ring-2 ring-navy-900"
            >
              {unread > 9 ? "9+" : unread}
            </motion.span>
          ) : null}
        </AnimatePresence>
      </button>
    </Tooltip>
  );
}

function FeedPill() {
  const ui = useUI();
  return (
    <Tooltip content={ui.demoFeed ? "Demo feed on: a simulated update every 20 s. Press F to pause." : "Demo feed paused. Press F to resume."}>
      <button
        type="button"
        onClick={() => ui.setDemoFeed(!ui.demoFeed)}
        aria-pressed={ui.demoFeed}
        className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border border-demo/25 bg-demo-tint px-3 text-xs font-semibold text-demo transition hover:border-demo/45 active:scale-95"
      >
        <span className="relative grid size-2 place-items-center">
          {ui.demoFeed ? <span className="live-ping absolute inset-0 rounded-full bg-demo" /> : null}
          <span className={cn("relative size-2 rounded-full", ui.demoFeed ? "bg-demo" : "bg-demo/40")} />
        </span>
        <span>Demo<span className="hidden sm:inline"> data</span></span>
        <span className="font-normal text-demo/80">{ui.demoFeed ? "feed on" : "paused"}</span>
      </button>
    </Tooltip>
  );
}

const TITLES: Array<[string, string]> = [
  ["/dashboard", "Overview"],
  ["/journeys/new", "Plan a journey"],
  ["/journeys/edit", "Edit journey"],
  ["/journeys/detail", "Journey"],
  ["/alerts", "Alert centre"],
  ["/assistant", "Assistant"],
  ["/account", "Account and alerts"],
];

function TopBar() {
  const ui = useUI();
  const pathname = usePathname();
  const title = TITLES.find(([p]) => pathname.startsWith(p))?.[1] ?? "Fog Mode";
  return (
    <header data-float-guard="top" className="sticky top-0 z-20 border-b border-border bg-navy-900/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-[1480px] items-center gap-2 px-4 sm:px-6 lg:px-8">
        <Link href="/" aria-label="Fog Mode home" className="lg:hidden">
          <Wordmark compact />
        </Link>
        <p className="hidden text-sm font-semibold text-muted-foreground lg:block">
          <span className="text-foreground">{title}</span>
        </p>
        <button
          type="button"
          onClick={() => ui.setPaletteOpen(true)}
          className="ml-auto hidden h-9 w-72 cursor-pointer items-center gap-2 rounded-lg border border-border bg-navy-950/50 px-3 text-sm text-muted-foreground transition hover:border-border-strong hover:text-foreground active:scale-[0.99] md:flex"
        >
          <Search className="size-4" />
          Search journeys and actions
          <span className="ml-auto flex items-center gap-0.5">
            <span className="kbd">
              <Command className="size-3" />
            </span>
            <span className="kbd">K</span>
          </span>
        </button>
        <div className="ml-auto flex items-center gap-1.5 md:ml-3">
          {apiModeFromEnv() === "demo" ? <FeedPill /> : null}
          <span className="mx-1 hidden h-5 w-px bg-border xl:block" />
          <Clock />
          <button
            type="button"
            onClick={() => ui.setPaletteOpen(true)}
            aria-label="Search"
            className="grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95 md:hidden"
          >
            <Search className="size-[18px]" />
          </button>
          <BellButton />
          {apiModeFromEnv() === "live" ? <UserMenu /> : null}
          <Tooltip content="Keyboard shortcuts (?)">
            <button
              type="button"
              onClick={() => ui.setShortcutsOpen(true)}
              aria-label="Keyboard shortcuts"
              className="hidden size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95 lg:grid"
            >
              <Keyboard className="size-[18px]" />
            </button>
          </Tooltip>
        </div>
      </div>
    </header>
  );
}

/* Mobile -------------------------------------------------------------- */

function MobileTabs() {
  const pathname = usePathname();
  const ui = useUI();
  const unread = useUnreadCount();
  const tabs = [
    { key: "overview", href: "/dashboard/", label: "Overview", icon: LayoutDashboard, active: NAV[0]!.match(pathname) },
    { key: "plan", href: "/journeys/new/", label: "Plan", icon: Plus, active: NAV[1]!.match(pathname) },
    { key: "alerts", href: "/alerts/", label: "Alerts", icon: Bell, active: NAV[2]!.match(pathname), badge: unread },
  ];
  const itemClass = "relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium";
  return (
    <nav aria-label="Main" data-float-guard="bottom" className="fixed inset-x-0 bottom-0 z-30 border-t border-rail-border bg-rail/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden">
      <ul className="grid grid-cols-5">
        {tabs.map((t) => (
          <li key={t.key}>
            <Link href={t.href} aria-current={t.active ? "page" : undefined} className={cn(itemClass, t.active ? "text-rail-foreground" : "text-rail-muted")}>
              {t.active ? <motion.span layoutId="tab-active" className="absolute inset-x-4 top-0 h-[3px] rounded-b-full bg-volt" /> : null}
              <span className="relative">
                <t.icon className={cn("size-5", t.active && "text-volt")} />
                {t.badge ? (
                  <span className="absolute -right-2 -top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-lamp-amber px-1 font-mono text-[10px] font-bold text-navy-950">
                    {t.badge > 9 ? "9+" : t.badge}
                  </span>
                ) : null}
              </span>
              {t.label}
            </Link>
          </li>
        ))}
        <li>
          <button type="button" onClick={() => ui.setAssistantOpen(true)} className={cn(itemClass, "w-full cursor-pointer text-rail-muted")}>
            <BotMessageSquare className="size-5" />
            Ask
          </button>
        </li>
        <li>
          <button type="button" onClick={() => ui.setMobileNavOpen(true)} className={cn(itemClass, "w-full cursor-pointer text-rail-muted")}>
            <Menu className="size-5" />
            More
          </button>
        </li>
      </ul>
    </nav>
  );
}

function MobileAccountLinks() {
  const doSignOut = useSignOut();
  return (
    <>
      <Link href="/account/" className="flex h-11 items-center gap-3 rounded-lg px-3 text-sm hover:bg-surface-hover">
        <UserRound className="size-4 text-volt" /> Account and alerts
      </Link>
      <button type="button" onClick={() => void doSignOut()} className="flex h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-surface-hover">
        <LogOut className="size-4 text-volt" /> Sign out
      </button>
    </>
  );
}

function MobileMore() {
  const ui = useUI();
  return (
    <Sheet open={ui.mobileNavOpen} onOpenChange={ui.setMobileNavOpen} side="bottom" title="More" description="Journeys, the demo and shortcuts">
      <div className="overflow-y-auto px-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-2" onClick={(e) => (e.target as HTMLElement).closest("a") && ui.setMobileNavOpen(false)}>
        <Suspense fallback={null}>
          <MonitoringList collapsed={false} />
        </Suspense>
        <div className="mt-4 flex flex-col gap-1 border-t border-border pt-3">
          <Link href="/assistant/" className="flex h-11 items-center gap-3 rounded-lg px-3 text-sm hover:bg-surface-hover">
            <MessageCircleQuestion className="size-4 text-volt" /> Assistant, full screen
          </Link>
          <button type="button" onClick={() => { ui.setMobileNavOpen(false); ui.setPaletteOpen(true); }} className="flex h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-surface-hover">
            <Search className="size-4 text-volt" /> Search journeys and actions
          </button>
          {apiModeFromEnv() === "demo" ? <ResetDemoButton className="h-11 px-3 text-demo" label="Reset demo data" /> : null}
          {apiModeFromEnv() === "live" ? <MobileAccountLinks /> : null}
        </div>
      </div>
    </Sheet>
  );
}

/* Background behaviour -------------------------------------------------- */

const ALERT_TOAST: Partial<Record<AlertRecord["alertType"], "warning" | "error" | "success" | "info">> = {
  RISK_ESCALATED: "warning",
  CONNECTION_INFEASIBLE: "error",
  PLATFORM_CHANGED: "info",
  DATA_STALE: "warning",
  CONNECTION_RECOVERED: "success",
  TRAIN_DELAYED: "warning",
};

/** Announces alerts that arrive while the app is open. */
function useAlertWatcher() {
  const router = useRouter();
  const alerts = useAlerts();
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const list = alerts.data;
    if (!list) return;
    if (!seen.current) {
      seen.current = new Set(list.map((a) => a.alertId));
      return;
    }
    const fresh = list.filter((a) => !seen.current!.has(a.alertId));
    for (const a of fresh) seen.current.add(a.alertId);
    for (const a of fresh.slice(0, 3)) {
      const kind = ALERT_TOAST[a.alertType];
      if (!kind || a.alertStatus !== "SENT") continue;
      const Icon = ALERT_META[a.alertType].icon;
      // One toast per alert record: the id stops a re-render or refetch from
      // showing the same alert again after it was closed.
      toast[kind](a.title, {
        id: `alert-${a.alertId}`,
        icon: <Icon className="size-4" />,
        description: apiModeFromEnv() === "demo" ? `${a.message} (Demo alert, nothing was sent.)` : a.message,
        action: { label: "Open journey", onClick: () => router.push(`/journeys/detail/?id=${a.journeyId}`) },
      });
    }
  }, [alerts.data, router]);
}

function Background() {
  const ui = useUI();
  useMonitoringTicker();
  useDemoFeed(ui.demoFeed);
  useAlertWatcher();
  useKeyboardShortcuts();
  return null;
}

function FloatingAssistantButton() {
  const ui = useUI();
  const pathname = usePathname();
  if (pathname.startsWith("/assistant")) return null;
  return (
    <AnimatePresence>
      {!ui.assistantOpen ? (
        <motion.button
          type="button"
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.6, opacity: 0 }}
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.94 }}
          onClick={() => ui.setAssistantOpen(true)}
          className="fixed bottom-6 right-6 z-40 hidden h-12 cursor-pointer items-center gap-2 rounded-full bg-primary pl-4 pr-5 text-sm font-semibold text-white shadow-[0_0_0_1px_rgb(92_157_255/0.4)_inset,0_14px_36px_-8px_rgb(36_102_226/0.8)] lg:flex"
        >
          <BotMessageSquare className="size-5" />
          Ask
          <span className="kbd ml-0.5 border-white/30 bg-white/10 text-white">.</span>
        </motion.button>
      ) : null}
    </AnimatePresence>
  );
}

/**
 * Static stand-in used for the prerendered HTML. Every app screen depends on
 * browser-side data (demo state in localStorage, or the API), so rendering
 * the real shell only after mount avoids hydration races entirely.
 */
function ShellSkeleton() {
  return (
    <div className="min-h-dvh" aria-busy="true">
      <div className="fixed inset-y-0 left-0 hidden w-[248px] border-r border-rail-border bg-rail lg:block" />
      <div className="lg:pl-[248px]">
        <div className="h-14 border-b border-border bg-navy-900/80" />
        <div className="mx-auto w-full max-w-[1480px] px-4 pt-7 sm:px-6 lg:px-8">
          <Skeleton className="h-9 w-56" />
          <Skeleton className="mt-3 h-5 w-80 max-w-full" />
          <Skeleton className="mt-8 h-[28rem] w-full rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return <ShellSkeleton />;
  return <Shell>{children}</Shell>;
}

function Shell({ children }: { children: React.ReactNode }) {
  const ui = useUI();
  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[80] focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-white">
        Skip to content
      </a>
      <Sidebar />
      <div className={cn("transition-[padding] duration-300 ease-[var(--ease-out-expo)]", ui.sidebarCollapsed ? "lg:pl-[72px]" : "lg:pl-[248px]")}>
        <TopBar />
        <main id="main" className="mx-auto w-full max-w-[1480px] px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-16 lg:pt-7">
          {children}
        </main>
      </div>
      <MobileTabs />
      <MobileMore />
      <FloatingAssistantButton />
      <Suspense fallback={null}>
        <AssistantPanel />
        <CommandPalette />
      </Suspense>
      <AlertDrawer />
      <ShortcutsDialog />
      <Background />
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {children}
        <h1 className="text-2xl font-extrabold tracking-[-0.02em] sm:text-3xl">{title}</h1>
        {description ? <div className="mt-1.5 max-w-2xl text-base text-muted-foreground">{description}</div> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
