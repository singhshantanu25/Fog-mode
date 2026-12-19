"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOut, UserRound } from "lucide-react";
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
export function UserMenu() {
  const session = useSession();
  const doSignOut = useSignOut();
  if (session.status !== "signedIn") return null;
  const { name, email } = session.user;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Account: ${name || email}`}
          className="grid size-9 cursor-pointer place-items-center rounded-full bg-volt/20 text-xs font-bold text-foreground ring-1 ring-volt/40 transition hover:bg-volt/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {initials(name, email)}
        </button>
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
