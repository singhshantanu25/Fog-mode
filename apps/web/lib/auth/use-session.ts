"use client";

import { useSyncExternalStore } from "react";
import { currentUser, subscribeSession, type SessionUser } from "./session";

/**
 * The signed-in user for rendering. "loading" until the browser has read
 * the stored session (the static HTML is built without one).
 */
export function useSession(): { status: "loading" } | { status: "signedOut" } | { status: "signedIn"; user: SessionUser } {
  const user = useSyncExternalStore(subscribeSession, currentUser, () => undefined);
  if (user === undefined) return { status: "loading" };
  return user ? { status: "signedIn", user } : { status: "signedOut" };
}
