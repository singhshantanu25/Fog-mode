"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Command } from "cmdk";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  Bell,
  BellRing,
  BotMessageSquare,
  CheckCheck,
  ChevronsLeft,
  Clock4,
  CornerDownLeft,
  FlaskConical,
  Keyboard,
  LayoutDashboard,
  MessageCircleQuestion,
  Minus,
  OctagonAlert,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { RISK_ORDER } from "@fog-mode/shared";
import { RISK_META, SignalDots } from "@/components/signal/signal";
import { ConfirmDialog } from "@/components/ui/misc";
import { useJourneys, useMarkAlertsRead, useResetDemo, useSimulate } from "@/hooks/use-fog-mode";
import { useUI } from "@/lib/ui-store";
import type { SimulationAction } from "@/types/api";
import { apiModeFromEnv } from "@/services/api";

function Item({
  icon: Icon,
  children,
  onSelect,
  value,
  hint,
}: {
  icon: typeof Bell;
  children: React.ReactNode;
  onSelect: () => void;
  value: string;
  hint?: React.ReactNode;
}) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className="flex h-10 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm text-foreground/90 outline-none data-[selected=true]:bg-surface-hover data-[selected=true]:text-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
    >
      <Icon />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint ? <span className="shrink-0 text-xs text-muted-foreground">{hint}</span> : null}
    </Command.Item>
  );
}

const groupClass =
  "px-1 pb-1 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-muted-foreground";

export function CommandPalette() {
  const ui = useUI();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const journeys = useJourneys();
  const markRead = useMarkAlertsRead();
  const reset = useResetDemo();
  const [confirmReset, setConfirmReset] = useState(false);

  const all = journeys.data ?? [];
  const monitoring = all
    .filter((s) => s.journey.status === "MONITORING")
    .sort((a, b) => RISK_ORDER[b.assessment.state] - RISK_ORDER[a.assessment.state]);
  const detailId = pathname.startsWith("/journeys/detail") ? params.get("id") : null;
  const target =
    monitoring.find((s) => s.journey.id === detailId) ?? monitoring.find((s) => s.journey.id === ui.focusJourneyId) ?? monitoring[0];
  const simulate = useSimulate(target?.journey.id ?? "none");

  const close = () => ui.setPaletteOpen(false);
  const go = (href: string) => {
    close();
    router.push(href);
  };
  const sim = (action: SimulationAction, label: string) => {
    close();
    if (!target) return;
    simulate.mutate(action, {
      onSuccess: (r) => {
        if (!r.notified) toast(r.summary, { description: `${label}. Simulated, nothing was sent.` });
      },
      onError: (e) => toast.error((e as Error).message),
    });
  };
  const targetName = target ? `${target.journey.firstTrain.boardingStation.name} to ${target.journey.secondTrain.destination.name}` : "";

  return (
    <>
      <DialogPrimitive.Root open={ui.paletteOpen} onOpenChange={ui.setPaletteOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-charcoal-900/35 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
          <DialogPrimitive.Content className="fixed left-1/2 top-[12vh] z-[60] w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-2xl border border-border-strong bg-navy-850 shadow-float data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:slide-in-from-top-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95">
            <DialogPrimitive.Title className="sr-only">Search journeys and actions</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">Type to filter, use the arrow keys to move and Enter to run.</DialogPrimitive.Description>
            <Command label="Command palette" loop>
              <div className="flex items-center gap-3 border-b border-border px-4">
                <Search className="size-4 shrink-0 text-muted-foreground" />
                <Command.Input
                  autoFocus
                  placeholder="Search journeys, trains, stations or actions"
                  className="h-14 w-full bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground"
                />
                <span className="kbd shrink-0">esc</span>
              </div>
              <Command.List className="max-h-[min(60vh,28rem)] overflow-y-auto scrollbar-thin py-1">
                <Command.Empty className="px-4 py-10 text-center text-sm text-muted-foreground">Nothing matches. Try a train number or a station.</Command.Empty>

                <Command.Group heading="Journeys" className={groupClass}>
                  {all.map((s) => (
                    <Command.Item
                      key={s.journey.id}
                      value={`journey ${s.journey.firstTrain.boardingStation.name} ${s.journey.secondTrain.destination.name} ${s.journey.transferStation.name} ${s.journey.firstTrain.number} ${s.journey.secondTrain.number} ${s.journey.label ?? ""} ${s.journey.id}`}
                      onSelect={() => go(`/journeys/detail/?id=${s.journey.id}`)}
                      className="flex h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm outline-none data-[selected=true]:bg-surface-hover"
                    >
                      <SignalDots state={s.assessment.state} />
                      <span className="min-w-0 flex-1 truncate">
                        {s.journey.firstTrain.boardingStation.name} to {s.journey.secondTrain.destination.name}
                        <span className="ml-2 font-mono text-xs tabular text-muted-foreground">
                          {s.journey.firstTrain.number}, {s.journey.secondTrain.number}
                        </span>
                      </span>
                      <span className={s.journey.status === "MONITORING" ? `text-xs ${RISK_META[s.assessment.state].text}` : "text-xs text-muted-foreground"}>
                        {s.journey.status === "MONITORING" ? RISK_META[s.assessment.state].label : s.journey.status.toLowerCase()}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>

                <Command.Group heading="Go to" className={groupClass}>
                  <Item icon={LayoutDashboard} value="go overview dashboard" onSelect={() => go("/dashboard/")} hint="G O">
                    Overview
                  </Item>
                  <Item icon={Plus} value="plan a journey new create" onSelect={() => go("/journeys/new/")} hint="N">
                    Plan a journey
                  </Item>
                  <Item icon={Bell} value="go alert centre notifications" onSelect={() => go("/alerts/")} hint="G A">
                    Alert centre
                  </Item>
                  <Item icon={MessageCircleQuestion} value="go assistant page chat" onSelect={() => go("/assistant/")} hint="G I">
                    Assistant page
                  </Item>
                </Command.Group>

                {target && apiModeFromEnv() === "demo" ? (
                  <Command.Group heading={`Simulate on ${targetName}`} className={groupClass}>
                    <Item icon={Plus} value="simulate delay increase 5" onSelect={() => sim({ type: "DELAY_CHANGE", deltaMinutes: 5 }, "Delay +5 min")}>
                      First train delay +5 min
                    </Item>
                    <Item icon={Plus} value="simulate delay increase 15" onSelect={() => sim({ type: "DELAY_CHANGE", deltaMinutes: 15 }, "Delay +15 min")}>
                      First train delay +15 min
                    </Item>
                    <Item icon={Minus} value="simulate delay decrease recover" onSelect={() => sim({ type: "DELAY_CHANGE", deltaMinutes: -5 }, "Delay −5 min")}>
                      First train makes up 5 min
                    </Item>
                    <Item icon={Clock4} value="simulate stale quiet feed" onSelect={() => sim({ type: "SKIP_AHEAD", minutes: 10 }, "Feed went quiet")}>
                      Railway feed goes quiet for 10 min
                    </Item>
                    <Item icon={Users} value="simulate crowding transfer walking time" onSelect={() => sim({ type: "TRANSFER_DELAY", deltaMinutes: 4 }, "Crowding")}>
                      Crowding adds 4 min to the change
                    </Item>
                    <Item icon={OctagonAlert} value="simulate critical" onSelect={() => sim({ type: "SET_RISK", target: "CRITICAL" }, "Critical scenario")}>
                      Make the connection critical
                    </Item>
                    <Item icon={ShieldCheck} value="simulate recover clear" onSelect={() => sim({ type: "SET_RISK", target: "CLEAR" }, "Recovery scenario")}>
                      Connection recovers
                    </Item>
                  </Command.Group>
                ) : null}

                <Command.Group heading="Actions" className={groupClass}>
                  <Item icon={BellRing} value="open alerts panel drawer" onSelect={() => { close(); ui.setAlertsOpen(true); }} hint="A">
                    Open the alerts panel
                  </Item>
                  <Item icon={BotMessageSquare} value="ask assistant chat" onSelect={() => { close(); ui.setAssistantOpen(true); }} hint=".">
                    Ask the assistant
                  </Item>
                  <Item
                    icon={CheckCheck}
                    value="mark all alerts read"
                    onSelect={() => {
                      close();
                      markRead.mutate(undefined, { onSuccess: () => toast.success("All alerts marked as read") });
                    }}
                  >
                    Mark all alerts as read
                  </Item>
                  {apiModeFromEnv() === "demo" ? (
                    <Item icon={FlaskConical} value="toggle demo feed pause resume" onSelect={() => { close(); ui.setDemoFeed(!ui.demoFeed); }} hint="F">
                      {ui.demoFeed ? "Pause the demo feed" : "Resume the demo feed"}
                    </Item>
                  ) : null}
                  <Item icon={ChevronsLeft} value="toggle sidebar collapse expand" onSelect={() => { close(); ui.toggleSidebar(); }} hint="[">
                    {ui.sidebarCollapsed ? "Expand the sidebar" : "Collapse the sidebar"}
                  </Item>
                  <Item icon={Keyboard} value="keyboard shortcuts help" onSelect={() => { close(); ui.setShortcutsOpen(true); }} hint="?">
                    Keyboard shortcuts
                  </Item>
                  {apiModeFromEnv() === "demo" ? (
                    <Item icon={RotateCcw} value="reset demo data" onSelect={() => { close(); setConfirmReset(true); }}>
                      Reset demo data
                    </Item>
                  ) : null}
                </Command.Group>
              </Command.List>
              <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <CornerDownLeft className="size-3" /> run
                </span>
                <span>↑ ↓ move</span>
                <span className="ml-auto">Simulations use demo data only</span>
              </div>
            </Command>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Reset the demo data?"
        description="Every journey, update and alert you've created or simulated is replaced with the original demo journeys. This can't be undone."
        confirmLabel="Reset demo"
        pending={reset.isPending}
        onConfirm={() =>
          reset.mutate(undefined, {
            onSuccess: () => {
              setConfirmReset(false);
              toast.success("Demo reset");
            },
          })
        }
      />
    </>
  );
}
