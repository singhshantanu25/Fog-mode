"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Slide-in drawer built on Radix Dialog (focus trap, Escape, scroll lock)
 * with a spring entrance. Exit animates because the content is force-mounted
 * inside AnimatePresence.
 */
export function Sheet({
  open,
  onOpenChange,
  side = "right",
  title,
  description,
  children,
  className,
  headerExtra,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side?: "right" | "left" | "bottom";
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  headerExtra?: React.ReactNode;
}) {
  const offscreen = side === "right" ? { x: "100%" } : side === "left" ? { x: "-100%" } : { y: "100%" };
  const onscreen = side === "bottom" ? { y: 0 } : { x: 0 };
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open ? (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-50 bg-charcoal-900/30 backdrop-blur-[2px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content asChild forceMount>
              <motion.div
                initial={offscreen}
                animate={onscreen}
                exit={offscreen}
                transition={{ type: "spring", stiffness: 380, damping: 38, mass: 0.9 }}
                className={cn(
                  "fixed z-50 flex flex-col border-border-strong bg-navy-850 shadow-float outline-none",
                  side === "right" && "inset-y-0 right-0 w-full max-w-[26rem] border-l",
                  side === "left" && "inset-y-0 left-0 w-full max-w-[20rem] border-r",
                  side === "bottom" && "inset-x-0 bottom-0 max-h-[88dvh] rounded-t-2xl border-t",
                  className,
                )}
              >
                <div className="flex items-start justify-between gap-3 border-b border-border px-5 pb-4 pt-5">
                  <div className="min-w-0">
                    <DialogPrimitive.Title className="text-lg font-bold">{title}</DialogPrimitive.Title>
                    {description ? (
                      <DialogPrimitive.Description className="mt-0.5 text-sm text-muted-foreground">{description}</DialogPrimitive.Description>
                    ) : (
                      <DialogPrimitive.Description className="sr-only">Panel</DialogPrimitive.Description>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {headerExtra}
                    <DialogPrimitive.Close
                      className="grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95"
                      aria-label="Close"
                    >
                      <X className="size-4" />
                    </DialogPrimitive.Close>
                  </div>
                </div>
                {children}
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        ) : null}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}
