import { createHash, randomUUID } from "node:crypto";

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

/** Deterministic id, so the same provider update fetched twice dedupes. */
export function stableId(prefix: string, ...parts: Array<string | number | undefined>): string {
  const h = createHash("sha256").update(parts.map((p) => String(p ?? "")).join("|")).digest("hex");
  return `${prefix}_${h.slice(0, 20)}`;
}
