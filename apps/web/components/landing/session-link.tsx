"use client";

import Link from "next/link";
import { Button, type ButtonProps } from "@/components/ui/button";
import { useSession } from "@/lib/auth/use-session";
import { apiModeFromEnv } from "@/services/api";

/**
 * A landing-page button that never bounces a visitor to sign-in by surprise:
 * signed-in passengers go to their own pages, everyone else to a page they
 * can use without an account (the demo or the replay), with a label that
 * says where it goes. On a demo-only copy of the site everyone counts as in.
 */
export function SessionLink({
  signedIn,
  signedOut,
  size,
  variant,
  className,
}: {
  signedIn: { href: string; label: string };
  signedOut: { href: string; label: string };
  size?: ButtonProps["size"];
  variant?: ButtonProps["variant"];
  className?: string;
}) {
  const session = useSession();
  const inside = apiModeFromEnv() !== "live" || session.status === "signedIn";
  const target = inside ? signedIn : signedOut;
  return (
    <Button asChild size={size} variant={variant} className={className}>
      <Link href={target.href}>{target.label}</Link>
    </Button>
  );
}
