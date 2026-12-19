import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { findStation, istDate, type Journey, type StationLayout, type TrainObservation } from "@fog-mode/shared";
import type { DeliveryStatus, StoredAlert } from "../domain/evaluate";
import { monitorBucket, shardFor } from "../domain/monitoring";
import {
  ConflictError,
  type AlertRepository,
  type EvaluationStore,
  type JourneyRecord,
  type JourneyRepository,
  type LayoutRepository,
  type ObservationRepository,
  type CachedTimetable,
  type ProviderCache,
  type ProviderCallKind,
} from "./types";

/*
 * Table design (all on-demand, all keyed lookups; nothing scans):
 *
 * FogMode-Journeys        PK journeyId
 *   GSI byOwner           ownerId + createdAt            -> list a user's journeys
 *   GSI dueForCheck       monitorBucket + nextCheckAt    -> sparse: only MONITORING
 *                         journeys carry monitorBucket ("MON#<shard>"), so the
 *                         dispatcher's query touches only what's due.
 * FogMode-TrainObservations  PK runKey "<train>#<serviceDate>", SK
 *   "STN#<station>#<kind>#<observedAt>#<id>" or "LOC#<observedAt>#<id>"; TTL 7 days.
 * FogMode-AlertLedger     PK journeyId, SK "ALERT#<deduplicationKey>"; TTL 30 days.
 *   The conditional put on the dedup key is what makes alerts exactly-once.
 * FogMode-StationTransfers PK stationCode, SK "LAYOUT"; surveyed layouts.
 */

const DAY_S = 86_400;
const ttl = (days: number, from = Date.now()) => Math.floor(from / 1000) + days * DAY_S;
const isConditionFail = (e: unknown) =>
  e instanceof ConditionalCheckFailedException || (e as { name?: string })?.name === "ConditionalCheckFailedException";

export function docClient(client = new DynamoDBClient({})) {
  return DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
}
type Doc = ReturnType<typeof docClient>;

export class DynamoJourneyRepository implements JourneyRepository {
  constructor(
    private readonly doc: Doc,
    readonly table: string,
    private readonly shards: number,
  ) {}

  /** Item shape for a write at `version`. Used by DynamoEvaluationStore too. */
  item(r: JourneyRecord, version: number) {
    const monitoring = r.journey.status === "MONITORING" && r.nextCheckAt;
    return {
      journeyId: r.journey.id,
      ownerId: r.ownerId,
      createdAt: r.journey.createdAt,
      journey: r.journey,
      alertMemory: r.alertMemory,
      lastAssessment: r.lastAssessment,
      nextCheckAt: r.nextCheckAt,
      backoffUntil: r.backoffUntil,
      monitorBucket: monitoring ? monitorBucket(shardFor(r.journey.id, this.shards)) : undefined,
      itemVersion: version,
      // Keep finished journeys for 30 days after the connection, then let DynamoDB expire them.
      expiresAt: ttl(30, Date.parse(r.journey.secondTrain.scheduledDeparture)),
    };
  }

  private fromItem(i: Record<string, unknown>): JourneyRecord {
    return {
      journey: i.journey as Journey,
      ownerId: i.ownerId as string,
      alertMemory: i.alertMemory as JourneyRecord["alertMemory"],
      lastAssessment: i.lastAssessment as JourneyRecord["lastAssessment"],
      nextCheckAt: i.nextCheckAt as string | undefined,
      backoffUntil: i.backoffUntil as string | undefined,
      itemVersion: Number(i.itemVersion ?? 0),
    };
  }

  async create(r: JourneyRecord) {
    try {
      await this.doc.send(new PutCommand({ TableName: this.table, Item: this.item(r, 1), ConditionExpression: "attribute_not_exists(journeyId)" }));
    } catch (e) {
      if (isConditionFail(e)) throw new ConflictError("A journey with this id already exists");
      throw e;
    }
  }

  async get(id: string) {
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { journeyId: id }, ConsistentRead: true }));
    return res.Item ? this.fromItem(res.Item) : undefined;
  }

  async listByOwner(ownerId: string) {
    const out: JourneyRecord[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const res = await this.doc.send(new QueryCommand({
        TableName: this.table, IndexName: "byOwner",
        KeyConditionExpression: "ownerId = :o", ExpressionAttributeValues: { ":o": ownerId },
        ScanIndexForward: false, ExclusiveStartKey: start,
      }));
      out.push(...(res.Items ?? []).map((i) => this.fromItem(i)));
      start = res.LastEvaluatedKey;
    } while (start && out.length < 500);
    return out;
  }

  async save(r: JourneyRecord) {
    const next = r.itemVersion + 1;
    try {
      await this.doc.send(new PutCommand({
        TableName: this.table, Item: this.item(r, next),
        ConditionExpression: "itemVersion = :v", ExpressionAttributeValues: { ":v": r.itemVersion },
      }));
    } catch (e) {
      if (isConditionFail(e)) throw new ConflictError();
      throw e;
    }
    return { ...r, itemVersion: next };
  }

  async delete(id: string) {
    await this.doc.send(new DeleteCommand({ TableName: this.table, Key: { journeyId: id } }));
  }

  async listDue(shard: number, now: string, limit: number) {
    // The index projects only keys; read each due item consistently from the table.
    const res = await this.doc.send(new QueryCommand({
      TableName: this.table, IndexName: "dueForCheck",
      KeyConditionExpression: "monitorBucket = :b AND nextCheckAt <= :now",
      ExpressionAttributeValues: { ":b": monitorBucket(shard), ":now": now },
      Limit: limit,
    }));
    const ids = (res.Items ?? []).map((i) => i.journeyId as string);
    const records = await Promise.all(ids.map((id) => this.get(id)));
    return records.filter((r): r is JourneyRecord => r !== undefined);
  }
}

function observationSk(o: TrainObservation): string {
  return o.kind === "LOCATION"
    ? `LOC#${o.observedAt}#${o.observationId}`
    : `STN#${o.stationCode}#${o.kind}#${o.observedAt}#${o.observationId}`;
}

export class DynamoObservationRepository implements ObservationRepository {
  constructor(private readonly doc: Doc, private readonly table: string) {}

  async put(o: TrainObservation, serviceDate: string) {
    try {
      await this.doc.send(new PutCommand({
        TableName: this.table,
        Item: { runKey: `${o.trainNumber}#${serviceDate}`, sk: observationSk(o), ...o, journeyId: undefined, expiresAt: ttl(7) },
        ConditionExpression: "attribute_not_exists(sk)",
      }));
      return true;
    } catch (e) {
      if (isConditionFail(e)) return false;
      throw e;
    }
  }

  private async query(runKey: string, prefix: string): Promise<TrainObservation[]> {
    const res = await this.doc.send(new QueryCommand({
      TableName: this.table,
      KeyConditionExpression: "runKey = :k AND begins_with(sk, :p)",
      ExpressionAttributeValues: { ":k": runKey, ":p": prefix },
      ScanIndexForward: false, Limit: 200,
    }));
    return (res.Items ?? []).map(({ runKey: _r, sk: _s, expiresAt: _e, ...o }) => o as TrainObservation);
  }

  forTrainAtStation(trainNumber: string, serviceDate: string, stationCode: string) {
    return this.query(`${trainNumber}#${serviceDate}`, `STN#${stationCode}#`);
  }

  async forJourney(j: Journey) {
    const t1 = `${j.firstTrain.number}#${istDate(j.firstTrain.scheduledArrival)}`;
    const t2 = `${j.secondTrain.number}#${istDate(j.secondTrain.scheduledDeparture)}`;
    const [arrivals, locations, departures, run1, run2] = await Promise.all([
      this.query(t1, `STN#${j.transferStation.code}#ARRIVAL_STATUS#`),
      this.query(t1, "LOC#"),
      this.query(t2, `STN#${j.transferStation.code}#DEPARTURE_PLATFORM#`),
      this.query(t1, `STN#${j.transferStation.code}#RUN_STATUS#`),
      this.query(t2, `STN#${j.transferStation.code}#RUN_STATUS#`),
    ]);
    return [...arrivals, ...locations, ...departures, ...run1, ...run2].map((o) => ({ ...o, journeyId: j.id }));
  }
}

const alertKey = (k: string) => `ALERT#${k}`;

export class DynamoAlertRepository implements AlertRepository {
  constructor(private readonly doc: Doc, private readonly table: string) {}

  async putIfAbsent(alert: StoredAlert) {
    try {
      await this.doc.send(new PutCommand({
        TableName: this.table,
        Item: { ...alert, sk: alertKey(alert.deduplicationKey), expiresAt: ttl(30) },
        ConditionExpression: "attribute_not_exists(sk)",
      }));
      return { inserted: true, alert };
    } catch (e) {
      if (!isConditionFail(e)) throw e;
      const existing = await this.get(alert.journeyId, alert.deduplicationKey);
      return { inserted: false, alert: existing ?? alert };
    }
  }

  async get(journeyId: string, key: string) {
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { journeyId, sk: alertKey(key) }, ConsistentRead: true }));
    if (!res.Item) return undefined;
    const { sk: _s, expiresAt: _e, ...a } = res.Item;
    return a as StoredAlert;
  }

  async listByJourney(journeyId: string) {
    const res = await this.doc.send(new QueryCommand({
      TableName: this.table, KeyConditionExpression: "journeyId = :j AND begins_with(sk, :p)",
      ExpressionAttributeValues: { ":j": journeyId, ":p": "ALERT#" },
    }));
    return (res.Items ?? [])
      .map(({ sk: _s, expiresAt: _e, ...a }) => a as StoredAlert)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async markRead(journeyId: string, keys: string[], readAt: string) {
    await Promise.all(keys.map((k) => this.doc.send(new UpdateCommand({
      TableName: this.table, Key: { journeyId, sk: alertKey(k) },
      UpdateExpression: "SET readAt = :r", ConditionExpression: "attribute_exists(sk) AND attribute_not_exists(readAt)",
      ExpressionAttributeValues: { ":r": readAt },
    })).catch((e) => { if (!isConditionFail(e)) throw e; })));
  }

  async transitionDelivery(journeyId: string, key: string, from: DeliveryStatus, to: DeliveryStatus, fields: Partial<StoredAlert> = {}) {
    const sets = ["deliveryStatus = :to", ...Object.keys(fields).map((f) => `${f} = :${f}`)];
    const values: Record<string, unknown> = { ":to": to, ":from": from };
    for (const [f, v] of Object.entries(fields)) values[`:${f}`] = v;
    try {
      await this.doc.send(new UpdateCommand({
        TableName: this.table, Key: { journeyId, sk: alertKey(key) },
        UpdateExpression: `SET ${sets.join(", ")}`, ConditionExpression: "deliveryStatus = :from",
        ExpressionAttributeValues: values,
      }));
      return true;
    } catch (e) {
      if (isConditionFail(e)) return false;
      throw e;
    }
  }

  async deleteForJourney(journeyId: string) {
    const res = await this.doc.send(new QueryCommand({
      TableName: this.table, KeyConditionExpression: "journeyId = :j",
      ExpressionAttributeValues: { ":j": journeyId }, ProjectionExpression: "journeyId, sk",
    }));
    const keys = res.Items ?? [];
    for (let i = 0; i < keys.length; i += 25) {
      await this.doc.send(new BatchWriteCommand({
        RequestItems: { [this.table]: keys.slice(i, i + 25).map((k) => ({ DeleteRequest: { Key: { journeyId: k.journeyId, sk: k.sk } } })) },
      }));
    }
  }
}

/**
 * Surveyed station layouts from the StationTransfers table. The bundled
 * layouts are illustrative (invented walking times), so live journeys only
 * use them when ALLOW_ILLUSTRATIVE_LAYOUTS is "true". Otherwise a station
 * with no surveyed layout gets the engine's conservative default, marked
 * uncertain, rather than a transfer time nobody measured.
 */
export class DynamoLayoutRepository implements LayoutRepository {
  private cache = new Map<string, { value: StationLayout | undefined; at: number }>();
  constructor(
    private readonly doc: Doc,
    private readonly table: string,
    private readonly allowIllustrative = false,
  ) {}

  async get(code: string) {
    const hit = this.cache.get(code);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { stationCode: code, sk: "LAYOUT" } }));
    const surveyed = res.Item?.layout as StationLayout | undefined;
    const value = surveyed ?? (this.allowIllustrative ? findStation(code) : undefined);
    this.cache.set(code, { value, at: Date.now() });
    return value;
  }
}

/**
 * One DynamoDB transaction per evaluation: the journey Put conditional on
 * itemVersion, plus a Put per alert conditional on its dedup key not
 * existing. If the journey changed, nothing is written (ConflictError). If
 * only some alerts already exist (a redelivered event), those are dropped
 * and the transaction is retried once with the rest.
 */
export class DynamoEvaluationStore implements EvaluationStore {
  constructor(
    private readonly doc: Doc,
    private readonly journeys: DynamoJourneyRepository,
    private readonly alerts: DynamoAlertRepository,
    private readonly alertsTable: string,
  ) {}

  async commit(record: JourneyRecord, alerts: StoredAlert[]) {
    let pending = [...alerts];
    const existing: StoredAlert[] = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      const next = record.itemVersion + 1;
      try {
        await this.doc.send(new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.journeys.table, Item: this.journeys.item(record, next),
                ConditionExpression: "itemVersion = :v", ExpressionAttributeValues: { ":v": record.itemVersion },
              },
            },
            ...pending.map((a) => ({
              Put: {
                TableName: this.alertsTable,
                Item: { ...a, sk: alertKey(a.deduplicationKey), expiresAt: ttl(30) },
                ConditionExpression: "attribute_not_exists(sk)",
              },
            })),
          ],
        }));
        return { record: { ...record, itemVersion: next }, alerts: [...existing, ...pending] };
      } catch (e) {
        const reasons = (e as { name?: string; CancellationReasons?: Array<{ Code?: string }> });
        if (reasons.name !== "TransactionCanceledException" || !reasons.CancellationReasons) throw e;
        const codes = reasons.CancellationReasons.map((r) => r.Code ?? "None");
        if (codes[0] === "ConditionalCheckFailed") throw new ConflictError();
        const clashing = pending.filter((_, i) => codes[i + 1] === "ConditionalCheckFailed");
        if (clashing.length === 0 || attempt === 2) throw e;
        for (const a of clashing) existing.push((await this.alerts.get(a.journeyId, a.deduplicationKey)) ?? a);
        pending = pending.filter((a) => !clashing.includes(a));
      }
    }
    throw new Error("unreachable");
  }
}

/**
 * Timetables and the provider call tally, in the TrainObservations table:
 *   runKey "TIMETABLE#<train>", sk "LATEST"            (TTL 30 days)
 *   runKey "USAGE#<provider>#<YYYY-MM>", sk "CALLS"     (TTL 90 days)
 * Both are single-key reads and writes; nothing scans.
 */
export class DynamoProviderCache implements ProviderCache {
  constructor(private readonly doc: Doc, private readonly table: string, private readonly provider = "RAILRADAR") {}

  async getTimetable(trainNumber: string): Promise<CachedTimetable | undefined> {
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { runKey: `TIMETABLE#${trainNumber}`, sk: "LATEST" } }));
    if (!res.Item) return undefined;
    const { runKey: _r, sk: _s, expiresAt: _e, ...entry } = res.Item;
    return entry as CachedTimetable;
  }

  async putTimetable(entry: CachedTimetable) {
    await this.doc.send(new PutCommand({
      TableName: this.table,
      Item: { runKey: `TIMETABLE#${entry.trainNumber}`, sk: "LATEST", ...entry, expiresAt: ttl(30) },
    }));
  }

  async countCalls(month: string, kind: ProviderCallKind, count = 1) {
    const res = await this.doc.send(new UpdateCommand({
      TableName: this.table,
      Key: { runKey: `USAGE#${this.provider}#${month}`, sk: "CALLS" },
      UpdateExpression: "ADD #k :n SET expiresAt = if_not_exists(expiresAt, :ttl)",
      ExpressionAttributeNames: { "#k": kind },
      ExpressionAttributeValues: { ":n": count, ":ttl": ttl(90) },
      ReturnValues: "ALL_NEW",
    }));
    return { schedule: Number(res.Attributes?.schedule ?? 0), live: Number(res.Attributes?.live ?? 0) };
  }

  async usage(month: string) {
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { runKey: `USAGE#${this.provider}#${month}`, sk: "CALLS" } }));
    return { schedule: Number(res.Item?.schedule ?? 0), live: Number(res.Item?.live ?? 0) };
  }
}
