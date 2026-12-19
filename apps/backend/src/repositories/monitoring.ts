import { GetCommand, PutCommand, QueryCommand, DeleteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import type { MonitoringStatus, PollPriority } from "@fog-mode/shared";
import type { RateLimitInfo } from "../providers/types";
import type { docClient } from "./dynamo";

/*
 * Train-run registry, shared observations summary and quota state. All live
 * in the existing FogMode-TrainObservations table under their own keys, so
 * no new table or index is needed, and every access is a key lookup or a
 * single-partition query (no scans):
 *
 *   runKey "TRAINRUN#<train>#<serviceDate>", sk "RUN"                       run state (TTL 7 days)
 *   runKey "TRAINRUN#<train>#<serviceDate>", sk "W#<journeyId>#<role>"      one per dependent journey
 *   runKey "QUOTA#<provider>", sk "STATE"                                   rate-limit state
 *   runKey "QUOTA#<provider>", sk "MIN#<YYYY-MM-DDTHH:MM>"                  per-minute call counter (TTL 1 day)
 *
 * The monthly and daily call tallies stay where they were (USAGE#...).
 */

export type WatchRole = "FIRST_TRAIN_ARRIVAL" | "SECOND_TRAIN_DEPARTURE";

/** One journey depending on one train run, and the station that matters to it. */
export interface RunWatcher {
  journeyId: string;
  role: WatchRole;
  stationCode: string;
  /** The journey's scheduled time at that station (picks the right run). */
  scheduledAt: string;
  /** Watching ends when this journey's connecting train leaves. */
  until: string;
}

/** The latest facts RailRadar sent for this run, shared by every journey watching it. */
export interface RunSummary {
  source: string;
  /** NEW: RailRadar sent a newer update. UNCHANGED: the same update as last time. */
  cacheStatus: "NEW" | "UNCHANGED";
  delayMinutes: number;
  isLive: boolean;
  currentLocation?: { stationCode: string; stationName?: string; status: "APPROACHING" | "ARRIVED" | "DEPARTED" };
  runStatus?: string;
  authoritative?: boolean;
}

export interface TrainRunState {
  trainNumber: string;
  serviceDate: string;
  startDate?: string;
  /** Lease held by the invocation fetching this run right now. */
  leaseId?: string;
  leaseUntil?: string;
  /** Last time any invocation started a fetch (success or not). */
  lastAttemptAt?: string;
  /** Last fetch that returned usable data, new or not. */
  lastSuccessAt?: string;
  /** RailRadar's own update time on the last usable response. */
  providerUpdatedAt?: string;
  /** Fetches in a row that returned an unchanged providerUpdatedAt. */
  unchangedRepeats: number;
  consecutiveFailures: number;
  lastError?: string;
  latest?: RunSummary;
  lastAuthoritativeAt?: string;
  /** For display: when the run is next due and why. */
  nextPollAt?: string;
  everyMinutes?: number;
  priority?: PollPriority | "MANUAL";
  monitoringStatus: MonitoringStatus;
  note?: string;
  /** Last time someone pressed refresh and Fog Mode went to RailRadar for it. */
  lastRefreshAttemptAt?: string;
  /** Last fetch (automatic or refresh) that returned usable data. */
  lastSuccessfulFetchAt?: string;
  /** The refresh button may call RailRadar for this run again from this time (30-minute cooldown, or a backoff after an error). */
  nextRefreshAllowedAt?: string;
  /** What the last RailRadar response for this run looked like. */
  lastResponse?: LastResponse;
}

/** Evidence from the last RailRadar response, for the journey page and the logs. */
export interface LastResponse {
  /** What started the fetch. */
  trigger: "SCHEDULED" | "REFRESH";
  /** When Fog Mode asked (fetchedAt), never confused with RailRadar's own update time. */
  fetchedAt: string;
  httpStatus?: number;
  /** RailRadar's own update time in that response. */
  providerUpdatedAt?: string;
  /** NEW: RailRadar's update time moved. UNCHANGED: same update as before. ERROR: no usable data. */
  cacheStatus: "NEW" | "UNCHANGED" | "ERROR";
  errorCode?: string;
  rateLimit?: RateLimitInfo;
  traceId?: string;
  cacheHeader?: string;
  /** RailRadar calls this fetch made (2 when the run's start date had to be found). */
  calls: number;
}

export interface FetchOutcome {
  lastSuccessAt?: string;
  providerUpdatedAt?: string;
  unchangedRepeats: number;
  consecutiveFailures: number;
  lastError?: string | null;
  latest?: RunSummary;
  lastAuthoritativeAt?: string;
  startDate?: string;
  monitoringStatus: MonitoringStatus;
  note?: string | null;
  lastSuccessfulFetchAt?: string;
  nextRefreshAllowedAt?: string;
  lastResponse?: LastResponse;
}

export interface TrainRunRepository {
  get(trainNumber: string, serviceDate: string): Promise<TrainRunState | undefined>;
  watchers(trainNumber: string, serviceDate: string): Promise<RunWatcher[]>;
  /** Idempotent: registering the same watcher twice stores it once. */
  register(trainNumber: string, serviceDate: string, watcher: RunWatcher): Promise<void>;
  unregister(trainNumber: string, serviceDate: string, journeyId: string, role: WatchRole): Promise<void>;
  /**
   * Take the run's fetch lease. Succeeds only if no other lease is live AND
   * no fetch started within `minGapMs`. This is the guarantee that two
   * Lambda invocations never call RailRadar for the same run at once.
   */
  acquireLease(trainNumber: string, serviceDate: string, leaseId: string, now: string, leaseMs: number, minGapMs: number): Promise<boolean>;
  /**
   * The refresh button's claim on a run: takes the fetch lease only if no
   * other lease is live, the run's refresh cooldown has passed
   * (nextRefreshAllowedAt), and no fetch returned data within `cooldownMs`.
   * One conditional write, so any number of clicks, users or Lambdas get
   * at most one RailRadar call per run per cooldown.
   */
  claimRefresh(trainNumber: string, serviceDate: string, leaseId: string, now: string, leaseMs: number, cooldownMs: number): Promise<boolean>;
  /** Write the result and release the lease (only if this caller still holds it). */
  completeFetch(trainNumber: string, serviceDate: string, leaseId: string, outcome: FetchOutcome): Promise<boolean>;
  /** Record the schedule shown to passengers. Never touches the lease. */
  setSchedule(trainNumber: string, serviceDate: string, s: Pick<TrainRunState, "nextPollAt" | "everyMinutes" | "priority" | "monitoringStatus" | "note">): Promise<void>;
}

export interface QuotaState {
  /** Rate-limit headers from the newest response that had any. */
  headers?: RateLimitInfo & { observedAt: string; status: number };
  /** A 429 said (or strongly suggested) the monthly quota is used up. */
  monthlyExhaustedAt?: string;
  /** limitMonth when it ran out: a bigger configured plan lifts the pause. */
  exhaustedLimit?: number;
  /** The per-minute limit was hit: no calls until this time. */
  minutePausedUntil?: string;
  /** 429s in a row with no headers to say which limit. */
  consecutive429: number;
  updatedAt?: string;
}

export interface QuotaStore {
  get(): Promise<QuotaState>;
  /** Merge a change, only if `observedAt` is newer than the stored update (out-of-order responses can't roll it back). */
  update(patch: Partial<QuotaState>, observedAt: string): Promise<void>;
  /** Count one call in this minute. False if the minute is already at `max`. Atomic across invocations. */
  takeMinuteSlot(minute: string, max: number): Promise<boolean>;
}

const isConditionFail = (e: unknown) =>
  e instanceof ConditionalCheckFailedException || (e as { name?: string })?.name === "ConditionalCheckFailedException";
const ttlSeconds = (days: number, fromMs = Date.now()) => Math.floor(fromMs / 1000) + Math.round(days * 86_400);
type Doc = ReturnType<typeof docClient>;
const runKey = (t: string, d: string) => `TRAINRUN#${t}#${d}`;

export class DynamoTrainRunRepository implements TrainRunRepository {
  constructor(private readonly doc: Doc, private readonly table: string) {}

  async get(t: string, d: string) {
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { runKey: runKey(t, d), sk: "RUN" }, ConsistentRead: true }));
    if (!res.Item) return undefined;
    const { runKey: _r, sk: _s, expiresAt: _e, ...rest } = res.Item;
    return { unchangedRepeats: 0, consecutiveFailures: 0, monitoringStatus: "ACTIVE", ...rest } as TrainRunState;
  }

  async watchers(t: string, d: string) {
    const res = await this.doc.send(new QueryCommand({
      TableName: this.table,
      KeyConditionExpression: "runKey = :k AND begins_with(sk, :p)",
      ExpressionAttributeValues: { ":k": runKey(t, d), ":p": "W#" },
      ConsistentRead: true,
    }));
    return (res.Items ?? []).map(({ runKey: _r, sk: _s, expiresAt: _e, ...w }) => w as RunWatcher);
  }

  async register(t: string, d: string, w: RunWatcher) {
    await this.doc.send(new PutCommand({
      TableName: this.table,
      Item: { runKey: runKey(t, d), sk: `W#${w.journeyId}#${w.role}`, ...w, expiresAt: ttlSeconds(2, Date.parse(w.until)) },
    }));
  }

  async unregister(t: string, d: string, journeyId: string, role: WatchRole) {
    await this.doc.send(new DeleteCommand({ TableName: this.table, Key: { runKey: runKey(t, d), sk: `W#${journeyId}#${role}` } }));
  }

  async acquireLease(t: string, d: string, leaseId: string, now: string, leaseMs: number, minGapMs: number) {
    const cutoff = new Date(Date.parse(now) - minGapMs).toISOString();
    try {
      await this.doc.send(new UpdateCommand({
        TableName: this.table,
        Key: { runKey: runKey(t, d), sk: "RUN" },
        UpdateExpression:
          "SET leaseId = :id, leaseUntil = :until, lastAttemptAt = :now, trainNumber = :t, serviceDate = :d, " +
          "unchangedRepeats = if_not_exists(unchangedRepeats, :zero), consecutiveFailures = if_not_exists(consecutiveFailures, :zero), " +
          "monitoringStatus = if_not_exists(monitoringStatus, :active), expiresAt = :ttl",
        ConditionExpression: "(attribute_not_exists(leaseUntil) OR leaseUntil < :now) AND (attribute_not_exists(lastAttemptAt) OR lastAttemptAt <= :cutoff)",
        ExpressionAttributeValues: {
          ":id": leaseId, ":until": new Date(Date.parse(now) + leaseMs).toISOString(), ":now": now, ":cutoff": cutoff,
          ":t": t, ":d": d, ":zero": 0, ":active": "ACTIVE", ":ttl": ttlSeconds(7),
        },
      }));
      return true;
    } catch (e) {
      if (isConditionFail(e)) return false;
      throw e;
    }
  }

  async claimRefresh(t: string, d: string, leaseId: string, now: string, leaseMs: number, cooldownMs: number) {
    const cutoff = new Date(Date.parse(now) - cooldownMs).toISOString();
    try {
      await this.doc.send(new UpdateCommand({
        TableName: this.table,
        Key: { runKey: runKey(t, d), sk: "RUN" },
        UpdateExpression:
          "SET leaseId = :id, leaseUntil = :until, lastAttemptAt = :now, lastRefreshAttemptAt = :now, trainNumber = :t, serviceDate = :d, " +
          "unchangedRepeats = if_not_exists(unchangedRepeats, :zero), consecutiveFailures = if_not_exists(consecutiveFailures, :zero), " +
          "monitoringStatus = if_not_exists(monitoringStatus, :active), expiresAt = :ttl",
        ConditionExpression:
          "(attribute_not_exists(leaseUntil) OR leaseUntil < :now) " +
          "AND (attribute_not_exists(nextRefreshAllowedAt) OR nextRefreshAllowedAt <= :now) " +
          "AND (attribute_not_exists(lastSuccessAt) OR lastSuccessAt <= :cutoff)",
        ExpressionAttributeValues: {
          ":id": leaseId, ":until": new Date(Date.parse(now) + leaseMs).toISOString(), ":now": now, ":cutoff": cutoff,
          ":t": t, ":d": d, ":zero": 0, ":active": "ACTIVE", ":ttl": ttlSeconds(7),
        },
      }));
      return true;
    } catch (e) {
      if (isConditionFail(e)) return false;
      throw e;
    }
  }

  async completeFetch(t: string, d: string, leaseId: string, o: FetchOutcome) {
    const sets: string[] = [];
    const removes = ["leaseId", "leaseUntil"];
    const values: Record<string, unknown> = { ":id": leaseId };
    for (const [k, v] of Object.entries(o)) {
      if (v === undefined) continue;
      if (v === null) removes.push(k);
      else {
        sets.push(`${k} = :${k}`);
        values[`:${k}`] = v;
      }
    }
    try {
      await this.doc.send(new UpdateCommand({
        TableName: this.table,
        Key: { runKey: runKey(t, d), sk: "RUN" },
        UpdateExpression: `${sets.length ? `SET ${sets.join(", ")} ` : ""}REMOVE ${removes.join(", ")}`,
        ConditionExpression: "leaseId = :id",
        ExpressionAttributeValues: values,
      }));
      return true;
    } catch (e) {
      if (isConditionFail(e)) return false;
      throw e;
    }
  }

  async setSchedule(t: string, d: string, s: Pick<TrainRunState, "nextPollAt" | "everyMinutes" | "priority" | "monitoringStatus" | "note">) {
    const sets: string[] = ["trainNumber = :t", "serviceDate = :d", "expiresAt = if_not_exists(expiresAt, :ttl)"];
    const removes: string[] = [];
    const values: Record<string, unknown> = { ":t": t, ":d": d, ":ttl": ttlSeconds(7) };
    for (const [k, v] of Object.entries(s)) {
      if (v === undefined) removes.push(k);
      else {
        sets.push(`${k} = :${k}`);
        values[`:${k}`] = v;
      }
    }
    await this.doc.send(new UpdateCommand({
      TableName: this.table,
      Key: { runKey: runKey(t, d), sk: "RUN" },
      UpdateExpression: `SET ${sets.join(", ")}${removes.length ? ` REMOVE ${removes.join(", ")}` : ""}`,
      ExpressionAttributeValues: values,
    }));
  }
}

export class DynamoQuotaStore implements QuotaStore {
  constructor(private readonly doc: Doc, private readonly table: string, private readonly provider = "RAILRADAR") {}

  async get(): Promise<QuotaState> {
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { runKey: `QUOTA#${this.provider}`, sk: "STATE" }, ConsistentRead: true }));
    const { runKey: _r, sk: _s, ...rest } = res.Item ?? {};
    return { consecutive429: 0, ...rest } as QuotaState;
  }

  async update(patch: Partial<QuotaState>, observedAt: string) {
    const sets = ["updatedAt = :at"];
    const removes: string[] = [];
    const values: Record<string, unknown> = { ":at": observedAt };
    for (const [k, v] of Object.entries(patch)) {
      if (k === "updatedAt") continue;
      if (v === undefined) removes.push(k);
      else {
        sets.push(`${k} = :${k}`);
        values[`:${k}`] = v;
      }
    }
    try {
      await this.doc.send(new UpdateCommand({
        TableName: this.table,
        Key: { runKey: `QUOTA#${this.provider}`, sk: "STATE" },
        UpdateExpression: `SET ${sets.join(", ")}${removes.length ? ` REMOVE ${removes.join(", ")}` : ""}`,
        ConditionExpression: "attribute_not_exists(updatedAt) OR updatedAt <= :at",
        ExpressionAttributeValues: values,
      }));
    } catch (e) {
      if (!isConditionFail(e)) throw e; // an older response arrived late: keep the newer state
    }
  }

  async takeMinuteSlot(minute: string, max: number) {
    try {
      await this.doc.send(new UpdateCommand({
        TableName: this.table,
        Key: { runKey: `QUOTA#${this.provider}`, sk: `MIN#${minute}` },
        UpdateExpression: "ADD calls :one SET expiresAt = if_not_exists(expiresAt, :ttl)",
        ConditionExpression: "attribute_not_exists(calls) OR calls < :max",
        ExpressionAttributeValues: { ":one": 1, ":max": max, ":ttl": ttlSeconds(1) },
      }));
      return true;
    } catch (e) {
      if (isConditionFail(e)) return false;
      throw e;
    }
  }
}

/* ------------------------------------------------------------ in-memory */

export class MemoryTrainRunRepository implements TrainRunRepository {
  readonly runs = new Map<string, TrainRunState>();
  readonly watched = new Map<string, Map<string, RunWatcher>>();

  async get(t: string, d: string) {
    const r = this.runs.get(runKey(t, d));
    return r ? structuredClone(r) : undefined;
  }
  async watchers(t: string, d: string) {
    return [...(this.watched.get(runKey(t, d))?.values() ?? [])].map((w) => ({ ...w }));
  }
  async register(t: string, d: string, w: RunWatcher) {
    const k = runKey(t, d);
    if (!this.watched.has(k)) this.watched.set(k, new Map());
    this.watched.get(k)!.set(`${w.journeyId}#${w.role}`, { ...w });
  }
  async unregister(t: string, d: string, journeyId: string, role: WatchRole) {
    this.watched.get(runKey(t, d))?.delete(`${journeyId}#${role}`);
  }
  async acquireLease(t: string, d: string, leaseId: string, now: string, leaseMs: number, minGapMs: number) {
    const k = runKey(t, d);
    const r = this.runs.get(k);
    const nowMs = Date.parse(now);
    if (r?.leaseUntil && Date.parse(r.leaseUntil) >= nowMs) return false;
    if (r?.lastAttemptAt && Date.parse(r.lastAttemptAt) > nowMs - minGapMs) return false;
    this.runs.set(k, {
      unchangedRepeats: 0, consecutiveFailures: 0, monitoringStatus: "ACTIVE",
      ...r, trainNumber: t, serviceDate: d, leaseId, leaseUntil: new Date(nowMs + leaseMs).toISOString(), lastAttemptAt: now,
    });
    return true;
  }
  async claimRefresh(t: string, d: string, leaseId: string, now: string, leaseMs: number, cooldownMs: number) {
    const k = runKey(t, d);
    const r = this.runs.get(k);
    const nowMs = Date.parse(now);
    if (r?.leaseUntil && Date.parse(r.leaseUntil) >= nowMs) return false;
    if (r?.nextRefreshAllowedAt && Date.parse(r.nextRefreshAllowedAt) > nowMs) return false;
    if (r?.lastSuccessAt && Date.parse(r.lastSuccessAt) > nowMs - cooldownMs) return false;
    this.runs.set(k, {
      unchangedRepeats: 0, consecutiveFailures: 0, monitoringStatus: "ACTIVE",
      ...r, trainNumber: t, serviceDate: d, leaseId, leaseUntil: new Date(nowMs + leaseMs).toISOString(), lastAttemptAt: now, lastRefreshAttemptAt: now,
    });
    return true;
  }
  async completeFetch(t: string, d: string, leaseId: string, o: FetchOutcome) {
    const k = runKey(t, d);
    const r = this.runs.get(k);
    if (!r || r.leaseId !== leaseId) return false;
    const next: Record<string, unknown> = { ...r };
    delete next.leaseId;
    delete next.leaseUntil;
    for (const [key, v] of Object.entries(o)) {
      if (v === undefined) continue;
      if (v === null) delete next[key];
      else next[key] = v;
    }
    this.runs.set(k, next as unknown as TrainRunState);
    return true;
  }
  async setSchedule(t: string, d: string, s: Pick<TrainRunState, "nextPollAt" | "everyMinutes" | "priority" | "monitoringStatus" | "note">) {
    const k = runKey(t, d);
    const r = this.runs.get(k) ?? { trainNumber: t, serviceDate: d, unchangedRepeats: 0, consecutiveFailures: 0, monitoringStatus: "ACTIVE" as const };
    const next: Record<string, unknown> = { ...r };
    for (const [key, v] of Object.entries(s)) {
      if (v === undefined) delete next[key];
      else next[key] = v;
    }
    this.runs.set(k, next as unknown as TrainRunState);
  }
}

export class MemoryQuotaStore implements QuotaStore {
  state: QuotaState = { consecutive429: 0 };
  readonly minutes = new Map<string, number>();
  async get() {
    return structuredClone(this.state);
  }
  async update(patch: Partial<QuotaState>, observedAt: string) {
    if (this.state.updatedAt && this.state.updatedAt > observedAt) return;
    const next: Record<string, unknown> = { ...this.state, updatedAt: observedAt };
    for (const [k, v] of Object.entries(patch)) {
      if (k === "updatedAt") continue;
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    this.state = next as unknown as QuotaState;
  }
  async takeMinuteSlot(minute: string, max: number) {
    const n = this.minutes.get(minute) ?? 0;
    if (n >= max) return false;
    this.minutes.set(minute, n + 1);
    return true;
  }
}
