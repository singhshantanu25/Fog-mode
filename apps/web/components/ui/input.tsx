import * as React from "react";
import { cn } from "@/lib/utils";

/** Date and time inputs lay out their own parts; see the note in Input. */
const DATE_TYPES = new Set(["date", "time", "datetime-local", "month", "week"]);

export function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  const dateLike = type ? DATE_TYPES.has(type) : false;
  return (
    <input
      type={type}
      className={cn(
        // Date inputs must not be display:flex: Chrome then sizes the date
        // text to its content and leaves the calendar icon floating mid-field.
        // As a block they fill the field, with the icon at the right edge.
        dateLike
          ? "block [&::-webkit-calendar-picker-indicator]:ml-auto [&::-webkit-date-and-time-value]:text-left [&::-webkit-datetime-edit]:p-0"
          : "flex",
        "h-10 w-full min-w-0 rounded-lg border border-input bg-navy-950/60 px-3 text-base text-foreground transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground",
        "hover:border-[#3a5684] focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/25",
        "aria-invalid:border-critical aria-invalid:ring-critical/20 disabled:cursor-not-allowed disabled:opacity-60",
        "[&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-60",
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "flex min-h-20 w-full rounded-lg border border-input bg-navy-950/60 px-3 py-2 text-base placeholder:text-muted-foreground",
        "hover:border-[#3a5684] focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/25",
        className,
      )}
      {...props}
    />
  );
}
