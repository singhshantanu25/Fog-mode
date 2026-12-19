import { findStation, istDate, type Journey, type TrainObservation } from "@fog-mode/shared";
import type { DeliveryStatus, StoredAlert } from "../domain/evaluate";
import { shardFor } from "../domain/monitoring";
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
 * IN-MEMORY TEST DOUBLES. They implement the same contracts as the DynamoDB
 * repositories (conditional writes, optimistic locking, sparse due index) so
 * handler logic can be unit tested without AWS. Never used in a deployment.
 */

const clone = <T>(v: T): T => structuredClone(v);

export class MemoryJourneyRepository implements JourneyRepository {
  readonly items = new Map<string, JourneyRecord>();
  constructor(private readonly shards = 4) {}
  async create(r: JourneyRecord) {
    if (this.items.has(r.journey.id)) throw new ConflictError();
    this.items.set(r.journey.id, clone({ ...r, itemVersion: 1 }));
  }
  async get(id: string) {
    const r = this.items.get(id);
    return r && clone(r);
  }
  async listByOwner(owner: string) {
    return [...this.items.values()].filter((r) => r.ownerId === owner).map(clone)
      .sort((a, b) => b.journey.createdAt.localeCompare(a.journey.createdAt));
  }
  async save(r: JourneyRecord) {
    const cur = this.items.get(r.journey.id);
    if (!cur || cur.itemVersion !== r.itemVersion) throw new ConflictError();
    const next = { ...clone(r), itemVersion: r.itemVersion + 1 };
    this.items.set(r.journey.id, next);
    return clone(next);
  }
  async delete(id: string) {
    this.items.delete(id);
  }
  async listDue(shard: number, now: string, limit: number) {
    return [...this.items.values()]
      .filter((r) => r.journey.status === "MONITORING" && r.nextCheckAt && r.nextCheckAt <= now && shardFor(r.journey.id, this.shards) === shard)
      .sort((a, b) => (a.nextCheckAt ?? "").localeCompare(b.nextCheckAt ?? ""))
      .slice(0, limit)
      .map(clone);
  }
}

export class MemoryObservationRepository implements ObservationRepository {
  readonly items = new Map<string, TrainObservation & { serviceDate: string }>();
  async put(o: TrainObservation, serviceDate: string) {
    if (this.items.has(o.observationId)) return false;
    this.items.set(o.observationId, clone({ ...o, journeyId: "", serviceDate }));
    return true;
  }
  async forTrainAtStation(train: string, date: string, station: string) {
    return [...this.items.values()].filter((o) => o.trainNumber === train && o.serviceDate === date && o.stationCode === station && o.kind !== "LOCATION").map(({ serviceDate: _d, ...o }) => o);
  }
  async forJourney(j: Journey) {
    const d1 = istDate(j.firstTrain.scheduledArrival);
    const d2 = istDate(j.secondTrain.scheduledDeparture);
    return [...this.items.values()]
      .filter((o) =>
        (o.trainNumber === j.firstTrain.number && o.serviceDate === d1 &&
          (o.kind === "LOCATION" || ((o.kind === "ARRIVAL_STATUS" || o.kind === "RUN_STATUS") && o.stationCode === j.transferStation.code))) ||
        (o.trainNumber === j.secondTrain.number && o.serviceDate === d2 && (o.kind === "DEPARTURE_PLATFORM" || o.kind === "RUN_STATUS") && o.stationCode === j.transferStation.code))
      .map(({ serviceDate: _d, ...o }) => ({ ...o, journeyId: j.id }));
  }
}

export class MemoryAlertRepository implements AlertRepository {
  readonly items = new Map<string, StoredAlert>();
  private k = (j: string, d: string) => `${j}|${d}`;
  async putIfAbsent(a: StoredAlert) {
    const existing = this.items.get(this.k(a.journeyId, a.deduplicationKey));
    if (existing) return { inserted: false, alert: clone(existing) };
    this.items.set(this.k(a.journeyId, a.deduplicationKey), clone(a));
    return { inserted: true, alert: clone(a) };
  }
  async get(j: string, d: string) {
    const a = this.items.get(this.k(j, d));
    return a && clone(a);
  }
  async listByJourney(j: string) {
    return [...this.items.values()].filter((a) => a.journeyId === j).map(clone).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async markRead(j: string, keys: string[], readAt: string) {
    for (const d of keys) {
      const a = this.items.get(this.k(j, d));
      if (a && !a.readAt) a.readAt = readAt;
    }
  }
  async transitionDelivery(j: string, d: string, from: DeliveryStatus, to: DeliveryStatus, fields: Partial<StoredAlert> = {}) {
    const a = this.items.get(this.k(j, d));
    if (!a || a.deliveryStatus !== from) return false;
    Object.assign(a, fields, { deliveryStatus: to });
    return true;
  }
  async deleteForJourney(j: string) {
    for (const [key, a] of this.items) if (a.journeyId === j) this.items.delete(key);
  }
}

/** In-memory double: JavaScript runs this without interleaving, so it is atomic. */
export class MemoryEvaluationStore implements EvaluationStore {
  /** Test hook: throw after the journey check, before anything is written. */
  failNextCommit = false;
  constructor(private readonly journeys: MemoryJourneyRepository, private readonly alerts: MemoryAlertRepository) {}
  async commit(record: JourneyRecord, alerts: StoredAlert[]) {
    const cur = this.journeys.items.get(record.journey.id);
    if (!cur || cur.itemVersion !== record.itemVersion) throw new ConflictError();
    if (this.failNextCommit) {
      this.failNextCommit = false;
      throw new Error("Simulated DynamoDB failure during commit");
    }
    const stored: StoredAlert[] = [];
    for (const a of alerts) stored.push((await this.alerts.putIfAbsent(a)).alert);
    const saved = await this.journeys.save(record);
    return { record: saved, alerts: stored };
  }
}

export class BundledLayoutRepository implements LayoutRepository {
  async get(code: string) {
    return findStation(code);
  }
}

export class MemoryProviderCache implements ProviderCache {
  readonly timetables = new Map<string, CachedTimetable>();
  readonly calls = new Map<string, Record<ProviderCallKind, number>>();
  async getTimetable(n: string) {
    const e = this.timetables.get(n);
    return e && clone(e);
  }
  async putTimetable(e: CachedTimetable) {
    this.timetables.set(e.trainNumber, clone(e));
  }
  async countCalls(month: string, kind: ProviderCallKind, count = 1) {
    const cur = this.calls.get(month) ?? { schedule: 0, live: 0 };
    cur[kind] += count;
    this.calls.set(month, cur);
    return { ...cur };
  }
  async usage(month: string) {
    return { ...(this.calls.get(month) ?? { schedule: 0, live: 0 }) };
  }
}
