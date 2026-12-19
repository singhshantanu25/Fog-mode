"use client";

import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/** The close (X) control for an on-screen notice: top-right, 32 px target. */
export function DismissButton({ onDismiss, label = "Dismiss notification", className }: { onDismiss: () => void; label?: string; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onDismiss}
      className={cn(
        "absolute right-2 top-2 grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground transition",
        "hover:bg-surface-hover hover:text-foreground active:scale-95",
        "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-navy-900",
        className,
      )}
    >
      <X className="size-4" aria-hidden />
    </button>
  );
}
