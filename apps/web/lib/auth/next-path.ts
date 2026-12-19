/** Only paths inside this site, so a crafted login link can't send people elsewhere after sign-in. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\") || /^\/[^/]*:/.test(next)) return "/dashboard/";
  return next;
}
