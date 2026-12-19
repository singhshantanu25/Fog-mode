"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/auth/use-session";
import { apiModeFromEnv } from "@/services/api";

/** "Your journeys" once signed in; "Sign in" before. */
export function LandingAccountLink() {
  const session = useSession();
  const signedOut = apiModeFromEnv() === "live" && session.status === "signedOut";
  return (
    <Button asChild variant="secondary" size="sm">
      <Link href={signedOut ? "/login/" : "/dashboard/"}>{signedOut ? "Sign in" : "Your journeys"}</Link>
    </Button>
  );
}
