"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ALERT_META } from "@/components/journey/journey-parts";
import { Suspense, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Bell,
  BotMessageSquare,
  CalendarDays,
  Command,
  FlaskConical,
  Keyboard,
  Menu,
  MessageSquareText,
  MessageCircleQuestion,
  Radio,
  RotateCcw,
  Search,
  Settings,
  TrainFront,
  UserRound,
  LogOut,
} from "lucide-react";
import { SidebarScenery } from "@/components/home/scenery";
import { MEDIA, Photo } from "@/components/home/real-media";
import { LogoMark } from "@/components/layout/logo";
import { toast } from "sonner";
import { RISK_ORDER, type AlertRecord } from "@fog-mode/shared";
import { AssistantPanel } from "@/components/assistant/assistant-panel";
import { AlertDrawer } from "@/components/alerts/alert-drawer";
import { CommandPalette } from "@/components/layout/command-palette";
import { ShortcutsDialog, useKeyboardShortcuts } from "@/components/layout/shortcuts";
import { RISK_META, SignalDots } from "@/components/signal/signal";
import { Sheet } from "@/components/ui/sheet";
import { ConfirmDialog, Skeleton, Tooltip } from "@/components/ui/misc";
import { apiModeFromEnv } from "@/services/api";
import { UserMenu, useSignOut } from "@/components/auth/user-menu";
import { useAlerts, useDemoFeed, useJourneys, useMonitoringTicker, useResetDemo } from "@/hooks/use-fog-mode";
import { useUI } from "@/lib/ui-store";
import { cn } from "@/lib/utils";

export const NAV = [
  { href: "/dashboard/", label: "Plan Journey", short: "Plan", icon: TrainFront, match: (p: string) => p.startsWith("/dashboard") || p.startsWith("/journeys/new") },
  {
    href: "/journeys/",
    label: "My Journeys",
    short: "Journeys",
    icon: CalendarDays,
    match: (p: string) => p === "/journeys" || p === "/journeys/" || p.startsWith("/journeys/detail") || p.startsWith("/journeys/edit"),
  },
  { href: "/live/", label: "Live Tracking", short: "Live", icon: Radio, match: (p: string) => p.startsWith("/live") },
  { href: "/alerts/", label: "Alerts", short: "Alerts", icon: Bell, match: (p: string) => p.startsWith("/alerts") },
  { href: "/assistant/", label: "AI Assistant", short: "Ask", icon: MessageSquareText, match: (p: string) => p.startsWith("/assistant") },
];

export { LogoMark } from "@/components/layout/logo";

export function Wordmark({ tone = "rail", compact, tagline, size = "md" }: { tone?: "rail" | "ink"; compact?: boolean; tagline?: boolean; size?: "md" | "lg" }) {
  const lg = size === "lg";
  return (
    <span className={cn("inline-flex items-center", lg ? "gap-3 xl:gap-3.5" : "gap-2.5")}>
      <LogoMark className={lg ? "h-[30px] w-[52px] xl:h-[32px] xl:w-[58px]" : undefined} />
      {compact ? null : (
        <span className="flex flex-col">
          <span className={cn("font-bold leading-none tracking-[-0.02em]", lg ? "text-[1.85rem]/none" : "text-[1.3rem]/none", tone === "rail" ? "text-rail-foreground" : "text-foreground")}>Fog Mode</span>
          {tagline ? <span className={cn("whitespace-nowrap leading-none text-charcoal-600", lg ? "mt-[7px] text-[12px]/none" : "mt-1 text-[11px]/none")}>Rail Connection Intelligence</span> : null}
        </span>
      )}
    </span>
  );
}

function useUnreadCount(): number {
  const alerts = useAlerts();
  return (alerts.data ?? []).filter((a) => !a.readAt).length;
}

/* Sidebar ------------------------------------------------------------- */

// The scenery fades in from the top and out towards the sidebar's right edge, so it never ends in a hard line.
const SIDEBAR_FADE = "linear-gradient(180deg, transparent 0%, #000 45%), linear-gradient(90deg, #000 0%, #000 55%, transparent 100%)";
const SIDEBAR_PHOTO_MASK: React.CSSProperties = {
  WebkitMaskImage: SIDEBAR_FADE,
  maskImage: SIDEBAR_FADE,
  WebkitMaskComposite: "source-in",
  maskComposite: "intersect",
};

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

function SideLink({ href, label, icon: Icon, active, badge, small }: { href: string; label: string; icon: typeof Bell; active: boolean; badge?: number; small?: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex items-center rounded-xl font-medium transition-colors",
        small ? "h-10 gap-3.5 px-5 text-[0.98rem]" : "h-12 gap-5 px-[22px] text-[1.03rem]",
        active ? "font-semibold text-signal-600" : "text-rail-foreground/90 hover:bg-rail-raised hover:text-rail-foreground",
      )}
    >
      {active ? (
        <motion.span
          layoutId="nav-active"
          className="absolute inset-0 rounded-xl bg-[#f9dad7] shadow-[inset_3px_0_0_var(--signal-500)]"
          transition={{ type: "spring", stiffness: 500, damping: 40 }}
        />
      ) : null}
      <Icon className={cn("relative shrink-0", small ? "size-5" : "size-[22px]", active ? "text-signal" : "text-charcoal-700")} strokeWidth={1.7} />
      <span className="relative">{label}</span>
      {badge ? (
        <span className="relative ml-auto grid h-[22px] min-w-[22px] place-items-center rounded-full bg-signal px-1.5 text-xs font-semibold text-white">{badge > 99 ? "99+" : badge}</span>
      ) : null}
    </Link>
  );
}

function Sidebar() {
  const pathname = usePathname();
  const unread = useUnreadCount();
  const live = apiModeFromEnv() === "live";
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-[280px] flex-col overflow-hidden border-r border-rail-border bg-rail pt-6 lg:flex">
      <Link href="/" className="mx-5 flex items-center rounded-lg xl:ml-[30px]" aria-label="Fog Mode home">
        <Wordmark tagline size="lg" />
      </Link>
      <nav aria-label="Main" className="mt-14 px-4 xl:mt-[60px]">
        <ul className="flex flex-col gap-1.5">
          {NAV.map((item) => (
            <li key={item.href}>
              <SideLink href={item.href} label={item.label} icon={item.icon} active={item.match(pathname)} badge={item.href === "/alerts/" ? unread : undefined} />
            </li>
          ))}
        </ul>
      </nav>
      {live ? null : (
        <div className="mx-4 mt-6 rounded-xl border border-demo/20 bg-demo-tint p-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-demo">
            <FlaskConical className="size-4" />
            Demo data
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Train delays, platforms and alerts are simulated. Nothing here is live railway information.</p>
          <ResetDemoButton className="mt-2 h-8 px-2 text-foreground hover:bg-white" />
        </div>
      )}
      <div className="relative mt-auto">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[170px]" style={SIDEBAR_PHOTO_MASK}>
          <Photo src={MEDIA.viaduct} fallback={<SidebarScenery />} className="object-[50%_58%] grayscale-[0.35] !opacity-80" />
        </div>
        <ul className="relative flex flex-col gap-0.5 px-4 pb-[150px] xl:pb-[115px]">
          {live ? (
            <>
              <li>
                <SideLink small href="/account/" label="Profile" icon={UserRound} active={pathname.startsWith("/account")} />
              </li>
              <li>
                <SideLink small href="/account/#notifications" label="Settings" icon={Settings} active={false} />
              </li>
            </>
          ) : null}
        </ul>
      </div>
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

function BellButton({ variant = "bar" }: { variant?: "bar" | "hero" }) {
  const ui = useUI();
  const unread = useUnreadCount();
  const hero = variant === "hero";
  return (
    <Tooltip content="Alerts (A)">
      <button
        type="button"
        onClick={() => ui.setAlertsOpen(true)}
        aria-label={unread ? `Alerts, ${unread} unread` : "Alerts"}
        className={cn(
          "relative grid cursor-pointer place-items-center rounded-full transition active:scale-95",
          hero ? "size-11 bg-white/75 text-charcoal-800 shadow-[0_2px_10px_-4px_rgb(28_29_31/0.25)] backdrop-blur-sm hover:bg-white" : "size-9 rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground",
        )}
      >
        <Bell className={hero ? "size-[24px]" : "size-[18px]"} strokeWidth={hero ? 1.7 : 2} />
        <AnimatePresence>
          {unread > 0 ? (
            hero ? (
              <motion.span
                key="dot"
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.4, opacity: 0 }}
                className="absolute right-2 top-1.5 size-2.5 rounded-full bg-signal ring-2 ring-white"
              />
            ) : (
              <motion.span
                key={unread}
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.4, opacity: 0 }}
                transition={{ type: "spring", stiffness: 500, damping: 20 }}
                className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-signal px-1 font-mono text-[10px] font-bold text-white ring-2 ring-background"
              >
                {unread > 9 ? "9+" : unread}
              </motion.span>
            )
          ) : null}
        </AnimatePresence>
      </button>
    </Tooltip>
  );
}

/** The bell and the account avatar that sit over the hero scenery on the home screens. */
export function HomeActions() {
  const demo = apiModeFromEnv() === "demo";
  return (
    <div className="flex items-center gap-2">
      {demo ? <FeedPill /> : null}
      <BellButton variant="hero" />
      {demo ? null : <UserMenu variant="hero" />}
    </div>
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
  ["/dashboard", ""],
  ["/live", "Live Tracking"],
  ["/journeys/new", "Plan a journey"],
  ["/journeys/edit", "Edit journey"],
  ["/journeys/detail", "Journey"],
  ["/alerts", "Alert centre"],
  ["/assistant", "Assistant"],
  ["/account", "Account and alerts"],
];

/** Home screens carry their own bell and avatar over the hero, as on the reference. */
export function isHomeRoute(pathname: string): boolean {
  return pathname.startsWith("/dashboard") || pathname.startsWith("/demo");
}

function TopBar() {
  const ui = useUI();
  const pathname = usePathname();
  const title = TITLES.find(([p]) => pathname.startsWith(p))?.[1] ?? (pathname.startsWith("/journeys") ? "My Journeys" : "Fog Mode");
  return (
    <header data-float-guard="top" className={cn("sticky top-0 z-20 bg-background/85 backdrop-blur-md", isHomeRoute(pathname) && "lg:hidden")}>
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
          className="ml-auto hidden h-9 w-72 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-border bg-white/70 px-3 text-sm text-muted-foreground transition hover:border-border-strong hover:text-foreground active:scale-[0.99] md:flex"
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
    { key: "plan", href: "/dashboard/", label: "Plan", icon: TrainFront, active: NAV[0]!.match(pathname) },
    { key: "journeys", href: "/journeys/", label: "Journeys", icon: CalendarDays, active: NAV[1]!.match(pathname) || NAV[2]!.match(pathname) },
    { key: "alerts", href: "/alerts/", label: "Alerts", icon: Bell, active: NAV[3]!.match(pathname), badge: unread },
  ];
  const itemClass = "relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium";
  return (
    <nav aria-label="Main" data-float-guard="bottom" className="fixed inset-x-0 bottom-0 z-30 border-t border-rail-border bg-rail/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden">
      <ul className="grid grid-cols-5">
        {tabs.map((t) => (
          <li key={t.key}>
            <Link href={t.href} aria-current={t.active ? "page" : undefined} className={cn(itemClass, t.active ? "text-rail-foreground" : "text-rail-muted")}>
              {t.active ? <motion.span layoutId="tab-active" className="absolute inset-x-4 top-0 h-[3px] rounded-b-full bg-signal" /> : null}
              <span className="relative">
                <t.icon className={cn("size-5", t.active && "text-signal")} />
                {t.badge ? (
                  <span className="absolute -right-2 -top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-signal px-1 font-mono text-[10px] font-bold text-white">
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
        <UserRound className="size-4 text-volt" /> Profile and alert settings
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
          <Link href="/live/" className="flex h-11 items-center gap-3 rounded-lg px-3 text-sm hover:bg-surface-hover">
            <Radio className="size-4 text-volt" /> Live Tracking
          </Link>
          <Link href="/assistant/" className="flex h-11 items-center gap-3 rounded-lg px-3 text-sm hover:bg-surface-hover">
            <MessageCircleQuestion className="size-4 text-volt" /> AI Assistant, full screen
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
  // The Plan Journey page has the assistant on the page itself.
  if (pathname.startsWith("/assistant") || isHomeRoute(pathname)) return null;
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
          className="fixed bottom-6 right-6 z-40 hidden h-12 cursor-pointer items-center gap-2 rounded-full bg-primary pl-4 pr-5 text-sm font-semibold text-white shadow-[0_14px_30px_-10px_rgb(28_29_31/0.55)] lg:flex"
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
      <div className="fixed inset-y-0 left-0 hidden w-[280px] border-r border-rail-border bg-rail lg:block" />
      <div className="lg:pl-[280px]">
        <div className="h-14" />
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
  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[80] focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-white">
        Skip to content
      </a>
      <Sidebar />
      <div className="lg:pl-[280px]">
        <TopBar />
        <main id="main" className="mx-auto w-full max-w-[1480px] px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-16 lg:pt-7 xl:pl-[27px] xl:pr-[15px]">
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
