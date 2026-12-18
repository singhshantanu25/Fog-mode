"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/misc";
import { UIProvider } from "@/lib/ui-store";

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
              toastOptions={{
                classNames: {
                  toast:
                    "!rounded-xl !border !border-border-strong !bg-navy-800 !text-foreground !shadow-float !font-sans",
                  description: "!text-muted-foreground",
                  actionButton: "!bg-primary !text-white !rounded-md",
                },
              }}
            />
          </TooltipProvider>
        </UIProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
