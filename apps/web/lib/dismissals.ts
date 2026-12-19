/**
 * Which on-screen notices the person has closed in this browser session.
 *
 * Closing a notice only hides it here. It never changes the journey, its
 * risk, the alert records or the alert history. Each notice has a key built
 * from the facts it shows (the journey plus the update it is about), so the
 * same notice stays closed, while a notice about a new update has a new key
 * and appears again.
 */

const dismissed = new Set<string>();
const listeners = new Set<() => void>();

export function noticeKey(kind: string, journeyId: string, about: string | number | null | undefined): string {
  return `${kind}:${journeyId}:${about ?? "none"}`;
}

export function isDismissed(key: string): boolean {
  return dismissed.has(key);
}

export function dismiss(key: string): void {
  if (dismissed.has(key)) return;
  dismissed.add(key);
  listeners.forEach((l) => l());
}

export function subscribeDismissals(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** For tests. */
export function resetDismissals(): void {
  dismissed.clear();
  listeners.forEach((l) => l());
}
