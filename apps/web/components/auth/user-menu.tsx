"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, LogOut, UserRound } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown";
import { signOut } from "@/lib/auth/session";
import { useSession } from "@/lib/auth/use-session";

export function initials(name: string, email: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0]![0]! + parts.at(-1)![0]!).toUpperCase();
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (email[0] ?? "?").toUpperCase();
}

export function useSignOut() {
  const router = useRouter();
  return async () => {
    await signOut();
    router.replace("/login/");
  };
}

/** Header avatar with the signed-in person's initials. */
export function UserMenu({ variant = "bar" }: { variant?: "bar" | "hero" }) {
  const session = useSession();
  const doSignOut = useSignOut();
  if (session.status !== "signedIn") return null;
  const { name, email } = session.user;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === "hero" ? (
          <button
            type="button"
            aria-label={`Account: ${name || email}`}
            className="flex cursor-pointer items-center gap-1.5 rounded-full p-0.5 pr-1 text-charcoal-800 outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="grid size-12 place-items-center rounded-full bg-white text-[1.05rem] font-bold text-charcoal-900 shadow-[0_2px_10px_-3px_rgb(28_29_31/0.25)] ring-1 ring-black/5">
              {initials(name, email)}
            </span>
            <ChevronDown className="size-5" strokeWidth={1.8} />
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Account: ${name || email}`}
            className="grid size-9 cursor-pointer place-items-center rounded-full bg-volt/20 text-xs font-bold text-foreground ring-1 ring-volt/40 transition hover:bg-volt/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {initials(name, email)}
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>
          <span className="block truncate text-sm font-semibold">{name || "Your account"}</span>
          <span className="block truncate text-xs font-normal text-muted-foreground">{email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/account/">
            <UserRound /> Account and alerts
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void doSignOut()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
