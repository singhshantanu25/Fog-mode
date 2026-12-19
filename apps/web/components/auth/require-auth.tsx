"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useSession } from "@/lib/auth/use-session";
import { apiModeFromEnv } from "@/services/api";

/**
 * Journey planning, monitoring, alerts and the assistant need a signed-in
 * account. The demo page doesn't: it uses invented data and touches no
 * account. Without a session the visitor goes to the login page, which
 * brings them back here afterwards.
 */
export function RequireAuth({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const session = useSession();
  const open = pathname.startsWith("/demo") || apiModeFromEnv() !== "live";
  const signedOut = !open && session.status === "signedOut";

  useEffect(() => {
    if (signedOut) router.replace(`/login/?next=${encodeURIComponent(pathname)}`);
  }, [signedOut, pathname, router]);

  if (open || session.status === "signedIn") return <>{children}</>;
  return (
    <div className="grid min-h-[60vh] place-items-center text-sm text-muted-foreground" role="status">
      <span className="flex items-center gap-2">
        <Loader2 className="size-4 animate-spin" aria-hidden /> {signedOut ? "Taking you to sign in" : "Checking your sign-in"}
      </span>
    </div>
  );
}
