"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/misc";
import { UIProvider } from "@/lib/ui-store";
import { useSession } from "@/lib/auth/use-session";

/**
 * The demo page and the live app keep separate data. Moving between them
 * empties the cache, so the demo journey can never show up as a real one
 * (or a real one inside the demo) for even a moment.
 */
function DemoScopeGuard() {
  const pathname = usePathname();
  const client = useQueryClient();
  const scope = pathname?.startsWith("/demo") ? "demo" : "live";
  const last = useRef(scope);
  useEffect(() => {
    if (last.current !== scope) {
      client.clear();
      last.current = scope;
    }
  }, [scope, client]);
  return null;
}

/** A different (or no) signed-in user empties the cache, so one person's data never shows for another. */
function SessionScopeGuard() {
  const client = useQueryClient();
  const session = useSession();
  const who = session.status === "signedIn" ? session.user.userId : session.status;
  const last = useRef(who);
  useEffect(() => {
    if (last.current !== who && who !== "loading") {
      if (last.current !== "loading") client.clear();
      last.current = who;
    }
  }, [who, client]);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 10_000, refetchOnWindowFocus: true },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <DemoScopeGuard />
      <SessionScopeGuard />
      {/* "user" follows the operating system's reduced-motion setting. */}
      <MotionConfig reducedMotion="user">
        <UIProvider>
          <TooltipProvider>
            {children}
            <Toaster
              theme="dark"
              position="bottom-center"
              offset={{ bottom: 24 }}
              mobileOffset={{ bottom: 84 }}
              visibleToasts={4}
              closeButton
              toastOptions={{
                closeButtonAriaLabel: "Dismiss notification",
                classNames: {
                  toast:
                    "!rounded-xl !border !border-border-strong !bg-navy-800 !text-foreground !shadow-float !font-sans",
                  description: "!text-muted-foreground",
                  actionButton: "!bg-primary !text-white !rounded-md",
                  closeButton: "fm-toast-close",
                },
              }}
            />
          </TooltipProvider>
        </UIProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
