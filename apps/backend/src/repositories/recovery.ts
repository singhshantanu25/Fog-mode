import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import type { RecoveryCandidate, RecoveryResult } from "@fog-mode/shared";
import type { docClient } from "./dynamo";

/*
 * Connection-recovery results, in the existing FogMode-TrainObservations
 * table under their own keys (no new table, index or scan):
 *
 *   runKey "RECOVERY#<journeyId>", sk "LATEST"      latest search result for one journey (TTL 2 days)
 *   runKey "RECOVERY#<journeyId>", sk "LOCK"        one search at a time per journey (until = lock end)
 *   runKey "ROUTES#<from>#<to>#<date>#<HH:MM>", sk "PLAN"   provider's route list for one 30-minute
 *                                                          boarding window, shared by every journey (TTL 1 day)
 */

export interface CachedRoutes {
  key: string;
  candidates: RecoveryCandidate[];
  sources: Array<"JOURNEY_PLAN" | "TRAINS_BETWEEN">;
  cachedAt: string;
  freshUntil: string;
}

export interface RecoveryStore {
  latest(journeyId: string): Promise<RecoveryResult | undefined>;
  save(result: RecoveryResult): Promise<void>;
  /** Takes the per-journey search lock until `until`. False: another search holds it. */
  lock(journeyId: string, now: string, until: string): Promise<boolean>;
  unlock(journeyId: string): Promise<void>;
  routes(key: string): Promise<CachedRoutes | undefined>;
  putRoutes(entry: CachedRoutes): Promise<void>;
}

type Doc = ReturnType<typeof docClient>;
const ttl = (days: number, fromMs = Date.now()) => Math.floor(fromMs / 1000) + Math.round(days * 86_400);

export class DynamoRecoveryStore implements RecoveryStore {
  constructor(private readonly doc: Doc, private readonly table: string) {}

  async latest(journeyId: string) {
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { runKey: `RECOVERY#${journeyId}`, sk: "LATEST" } }));
    if (!res.Item) return undefined;
    const { runKey: _r, sk: _s, expiresAt: _e, ...rest } = res.Item;
    return rest as RecoveryResult;
  }

  async save(result: RecoveryResult) {
    await this.doc.send(new PutCommand({
      TableName: this.table,
      Item: { runKey: `RECOVERY#${result.journeyId}`, sk: "LATEST", ...result, expiresAt: ttl(2) },
    }));
  }

  async lock(journeyId: string, now: string, until: string) {
    try {
      await this.doc.send(new PutCommand({
        TableName: this.table,
        Item: { runKey: `RECOVERY#${journeyId}`, sk: "LOCK", until, expiresAt: ttl(1) },
        // DynamoDB's TTL deletes late, so an expired lock is judged by `until`.
        ConditionExpression: "attribute_not_exists(runKey) OR #u < :now",
        ExpressionAttributeNames: { "#u": "until" },
        ExpressionAttributeValues: { ":now": now },
      }));
      return true;
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) return false;
      throw err;
    }
  }

  async unlock(journeyId: string) {
    await this.doc.send(new PutCommand({
      TableName: this.table,
      Item: { runKey: `RECOVERY#${journeyId}`, sk: "LOCK", until: "1970-01-01T00:00:00.000Z", expiresAt: ttl(1) },
    }));
  }

  async routes(key: string) {
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { runKey: `ROUTES#${key}`, sk: "PLAN" } }));
    if (!res.Item) return undefined;
    const { runKey: _r, sk: _s, expiresAt: _e, ...rest } = res.Item;
    return rest as CachedRoutes;
  }

  async putRoutes(entry: CachedRoutes) {
    await this.doc.send(new PutCommand({ TableName: this.table, Item: { runKey: `ROUTES#${entry.key}`, sk: "PLAN", ...entry, expiresAt: ttl(1) } }));
  }
}

/** In-memory store for tests and local development. */
export class MemoryRecoveryStore implements RecoveryStore {
  results = new Map<string, RecoveryResult>();
  locks = new Map<string, string>();
  routeCache = new Map<string, CachedRoutes>();
  async latest(journeyId: string) {
    return structuredClone(this.results.get(journeyId));
  }
  async save(result: RecoveryResult) {
    this.results.set(result.journeyId, structuredClone(result));
  }
  async lock(journeyId: string, now: string, until: string) {
    const held = this.locks.get(journeyId);
    if (held && held >= now) return false;
    this.locks.set(journeyId, until);
    return true;
  }
  async unlock(journeyId: string) {
    this.locks.delete(journeyId);
  }
  async routes(key: string) {
    return structuredClone(this.routeCache.get(key));
  }
  async putRoutes(entry: CachedRoutes) {
    this.routeCache.set(entry.key, structuredClone(entry));
  }
}
