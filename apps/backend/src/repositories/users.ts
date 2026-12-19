import { createHash } from "node:crypto";
import { GetCommand, PutCommand, UpdateCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { DEFAULT_CATEGORY_PREFS, maskEmail, type EmailAlertStatus, type NotificationCategoryPrefs } from "@fog-mode/shared";
import type { Identity } from "../lib/identity";

/*
 * FogMode-Users  PK userId (the Cognito sub).
 *
 * The address book lives in Cognito, not here: the email and phone number
 * are read from the verified ID token on each request. This table keeps only
 * what Cognito doesn't: notification preferences, the SNS subscription and a
 * masked copy and hash of the address it was made for, so a later email
 * change can be noticed without storing the address twice. No passwords.
 */

export interface LastTest {
  at: string;
  status: "QUEUED" | "PUBLISHED" | "FAILED" | "SKIPPED";
  messageId?: string;
  detail?: string;
}

export interface EmailAlerts {
  status: EmailAlertStatus;
  subscriptionArn?: string;
  /** sha256 of the lower-cased address the subscription was made for. */
  subscribedEmailHash?: string;
  /** Masked copy, for display only. */
  sentTo?: string;
  consentAt?: string;
  lastTest?: LastTest;
  /** Last time a test was requested; tests are rate limited. */
  lastTestRequestedAt?: string;
}

export interface UserRecord {
  userId: string;
  fullName: string;
  emailVerified: boolean;
  phoneVerified: boolean;
  preferences: NotificationCategoryPrefs;
  emailAlerts: EmailAlerts;
  createdAt: string;
  updatedAt: string;
}

export interface UserRepository {
  get(userId: string): Promise<UserRecord | undefined>;
  /** Creates the record on first sign-in, then keeps the name and verification flags current. */
  ensure(id: Identity, now: string): Promise<UserRecord>;
  savePreferences(userId: string, prefs: NotificationCategoryPrefs, now: string): Promise<void>;
  saveEmailAlerts(userId: string, alerts: EmailAlerts, now: string): Promise<void>;
  setLastTest(userId: string, test: LastTest): Promise<void>;
  /** Atomically reserves a test send if the last one was at least `gapMs` ago. */
  claimTestSlot(userId: string, now: string, gapMs: number): Promise<boolean>;
}

export function emailHash(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

export function newUserRecord(id: Identity, now: string): UserRecord {
  return {
    userId: id.userId,
    fullName: id.name,
    emailVerified: id.emailVerified,
    phoneVerified: id.phoneVerified,
    preferences: { ...DEFAULT_CATEGORY_PREFS },
    emailAlerts: { status: "OFF" },
    createdAt: now,
    updatedAt: now,
  };
}

/** Fills preference keys added after a record was written. */
function normalise(r: UserRecord): UserRecord {
  return { ...r, preferences: { ...DEFAULT_CATEGORY_PREFS, ...r.preferences }, emailAlerts: r.emailAlerts ?? { status: "OFF" } };
}

export { maskEmail };

const isConditionFail = (e: unknown) => (e as { name?: string })?.name === "ConditionalCheckFailedException";

export class DynamoUserRepository implements UserRepository {
  constructor(
    private readonly doc: DynamoDBDocumentClient,
    private readonly table: string,
  ) {}

  async get(userId: string) {
    const res = await this.doc.send(new GetCommand({ TableName: this.table, Key: { userId } }));
    return res.Item ? normalise(res.Item as UserRecord) : undefined;
  }

  async ensure(id: Identity, now: string) {
    try {
      const rec = newUserRecord(id, now);
      await this.doc.send(new PutCommand({ TableName: this.table, Item: rec, ConditionExpression: "attribute_not_exists(userId)" }));
      return rec;
    } catch (e) {
      if (!isConditionFail(e)) throw e;
    }
    const res = await this.doc.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { userId: id.userId },
        UpdateExpression: "SET fullName = :n, emailVerified = :ev, phoneVerified = :pv, updatedAt = :u",
        ExpressionAttributeValues: { ":n": id.name, ":ev": id.emailVerified, ":pv": id.phoneVerified, ":u": now },
        ReturnValues: "ALL_NEW",
      }),
    );
    return normalise(res.Attributes as UserRecord);
  }

  async savePreferences(userId: string, prefs: NotificationCategoryPrefs, now: string) {
    await this.doc.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { userId },
        UpdateExpression: "SET preferences = :p, updatedAt = :u",
        ConditionExpression: "attribute_exists(userId)",
        ExpressionAttributeValues: { ":p": prefs, ":u": now },
      }),
    );
  }

  async saveEmailAlerts(userId: string, alerts: EmailAlerts, now: string) {
    await this.doc.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { userId },
        UpdateExpression: "SET emailAlerts = :a, updatedAt = :u",
        ConditionExpression: "attribute_exists(userId)",
        ExpressionAttributeValues: { ":a": alerts, ":u": now },
      }),
    );
  }

  async setLastTest(userId: string, test: LastTest) {
    await this.doc.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { userId },
        UpdateExpression: "SET emailAlerts.lastTest = :t",
        ConditionExpression: "attribute_exists(userId)",
        ExpressionAttributeValues: { ":t": test },
      }),
    );
  }

  async claimTestSlot(userId: string, now: string, gapMs: number) {
    const cutoff = new Date(Date.parse(now) - gapMs).toISOString();
    try {
      await this.doc.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { userId },
          UpdateExpression: "SET emailAlerts.lastTestRequestedAt = :now",
          ConditionExpression: "attribute_exists(userId) AND (attribute_not_exists(emailAlerts.lastTestRequestedAt) OR emailAlerts.lastTestRequestedAt < :cutoff)",
          ExpressionAttributeValues: { ":now": now, ":cutoff": cutoff },
        }),
      );
      return true;
    } catch (e) {
      if (isConditionFail(e)) return false;
      throw e;
    }
  }
}

/** In-memory double for tests; never deployed. */
export class MemoryUserRepository implements UserRepository {
  readonly items = new Map<string, UserRecord>();
  async get(userId: string) {
    const r = this.items.get(userId);
    return r ? structuredClone(r) : undefined;
  }
  async ensure(id: Identity, now: string) {
    const r = this.items.get(id.userId);
    if (!r) {
      const rec = newUserRecord(id, now);
      this.items.set(id.userId, structuredClone(rec));
      return rec;
    }
    Object.assign(r, { fullName: id.name, emailVerified: id.emailVerified, phoneVerified: id.phoneVerified, updatedAt: now });
    return structuredClone(r);
  }
  async savePreferences(userId: string, prefs: NotificationCategoryPrefs, now: string) {
    const r = this.items.get(userId);
    if (!r) throw new Error("no user");
    r.preferences = { ...prefs };
    r.updatedAt = now;
  }
  async saveEmailAlerts(userId: string, alerts: EmailAlerts, now: string) {
    const r = this.items.get(userId);
    if (!r) throw new Error("no user");
    r.emailAlerts = structuredClone(alerts);
    r.updatedAt = now;
  }
  async setLastTest(userId: string, test: LastTest) {
    const r = this.items.get(userId);
    if (!r) throw new Error("no user");
    r.emailAlerts.lastTest = { ...test };
  }
  async claimTestSlot(userId: string, now: string, gapMs: number) {
    const r = this.items.get(userId);
    if (!r) return false;
    const last = r.emailAlerts.lastTestRequestedAt;
    if (last && Date.parse(now) - Date.parse(last) < gapMs) return false;
    r.emailAlerts.lastTestRequestedAt = now;
    return true;
  }
}
