import { describe, expect, it } from "vitest";
import type { DomainEvent } from "@fog-mode/event-contracts";
import { alertCategory } from "@fog-mode/shared";
import { makeAiChatHandler } from "../src/handlers/ai-chat";
import { makeApiHandler } from "../src/handlers/api";
import { makeEvaluateConnectionHandler } from "../src/handlers/evaluate-connection";
import { makeSendNotificationHandler } from "../src/handlers/send-notification";
import { identityFrom } from "../src/lib/identity";
import type { MemoryAlertRepository, MemoryJourneyRepository } from "../src/repositories/memory";
import { emailHash, type MemoryUserRepository } from "../src/repositories/users";
import { FakeNotifier, USER_A, USER_B, apiEvent, ebEvent, formInput, testDeps, type TestUser } from "./helpers";

function harness(opts: { fake?: FakeNotifier | null; confirmedA?: boolean } = {}) {
  const notifier = opts.fake === undefined ? new FakeNotifier() : opts.fake;
  const t = testDeps(notifier ? { notifier, ...(opts.confirmedA === false ? { subscriptions: notifier } : {}) } : {});
  const api = makeApiHandler(t.deps);
  const evaluate = makeEvaluateConnectionHandler(t.deps);
  const send = makeSendNotificationHandler(t.deps);
  let cursor = 0;
  async function drain() {
    while (cursor < t.events.published.length) {
      const e = t.events.published[cursor++] as DomainEvent;
      if (["JourneyCreated", "JourneyUpdated", "TrainStatusUpdated", "TrainStatusUnavailable"].includes(e.eventType)) await evaluate(ebEvent(e));
      if (e.eventType === "NotificationRequested" || e.eventType === "TestNotificationRequested") await send(ebEvent(e));
    }
  }
  const call = async (route: string, opts: Parameters<typeof apiEvent>[1] = {}) => {
    const res = await api(apiEvent(route, opts));
    return { status: res.statusCode, data: res.body ? JSON.parse(res.body).data : undefined, error: res.body ? JSON.parse(res.body).error : undefined };
  };
  return {
    ...t, notifier, api, send, drain, call,
    alerts: t.deps.alerts as MemoryAlertRepository,
    journeys: t.deps.journeys as MemoryJourneyRepository,
    users: t.deps.users as MemoryUserRepository,
  };
}

async function create(h: ReturnType<typeof harness>, user: TestUser = USER_A, body: Record<string, unknown> = {}) {
  const r = await h.call("POST /journeys", { body: formInput(body), user });
  expect(r.status).toBe(201);
  return r.data.id as string;
}

describe("sign-in is required, and the token is the only source of identity", () => {
  it("refuses requests without verified claims", async () => {
    const h = harness();
    expect((await h.call("GET /journeys", { user: null })).status).toBe(401);
    expect((await h.call("GET /me", { user: null })).status).toBe(401);
    expect((await h.call("GET /trains/{trainNumber}", { user: null, path: { trainNumber: "12488" } })).status).toBe(401);
  });

  it("refuses an account whose email isn't verified", async () => {
    const h = harness();
    const unverified = { ...USER_A, email_verified: "false" };
    expect((await h.call("GET /journeys", { user: unverified })).status).toBe(403);
    expect((await h.call("POST /journeys", { user: unverified, body: formInput() })).status).toBe(403);
  });

  it("refuses an access token in place of an ID token", () => {
    const ev = apiEvent("GET /journeys") as unknown as { requestContext: { authorizer: { jwt: { claims: Record<string, string> } } } };
    ev.requestContext.authorizer.jwt.claims.token_use = "access";
    expect(() => identityFrom(ev as never)).toThrow(/Sign in/);
  });

  it("ignores any email or phone in the journey request", async () => {
    const h = harness();
    const id = await create(h, USER_A, { email: "someone-else@example.com", smsEnabled: true, phone: "9876543210", smsConsent: true });
    const rec = h.journeys.items.get(id)!;
    expect(rec.ownerId).toBe(USER_A.sub);
    expect(rec.journey.preferences.notifications).toEqual({ emailEnabled: true, toAccount: true, smsEnabled: false, smsConsent: false });
    expect(JSON.stringify(rec)).not.toContain("someone-else@example.com");
  });
});

describe("one user never sees another's data", () => {
  it("lists, reads, edits, deletes and asks the assistant only about your own journeys", async () => {
    const h = harness();
    const a = await create(h, USER_A);
    const b = await create(h, USER_B);
    expect((await h.call("GET /journeys", { user: USER_A })).data.map((s: { journey: { id: string } }) => s.journey.id)).toEqual([a]);
    expect((await h.call("GET /journeys", { user: USER_B })).data.map((s: { journey: { id: string } }) => s.journey.id)).toEqual([b]);
    for (const route of ["GET /journeys/{journeyId}", "GET /journeys/{journeyId}/alerts", "GET /journeys/{journeyId}/history", "GET /journeys/{journeyId}/risk"]) {
      expect((await h.call(route, { user: USER_B, journeyId: a })).status).toBe(404);
    }
    expect((await h.call("PUT /journeys/{journeyId}", { user: USER_B, journeyId: a, body: { status: "CANCELLED" } })).status).toBe(404);
    expect((await h.call("DELETE /journeys/{journeyId}", { user: USER_B, journeyId: a })).status).toBe(404);
    const chat = await makeAiChatHandler(h.deps)(apiEvent("POST /ai/chat", { user: USER_B, body: { journeyId: a, message: "Will I make it?" } }));
    expect(chat.statusCode).toBe(404);
    expect(h.journeys.items.get(a)!.journey.status).toBe("MONITORING");
  });

  it("returns the caller's own profile, read from the token", async () => {
    const h = harness();
    const me = (await h.call("GET /me", { user: USER_A })).data;
    expect(me).toMatchObject({ userId: "user-a", email: "asha@example.com", emailVerified: true, phone: "+919876543210", phoneVerified: false, fullName: "Asha Verma" });
    const other = (await h.call("GET /me", { user: USER_B })).data;
    expect(other.email).toBe("bilal@example.com");
    expect(JSON.stringify(other)).not.toContain("asha");
  });
});

describe("email alerts: consent, SNS confirmation and a test email", () => {
  it("needs consent, subscribes the verified account email with a filter for this user, and waits for confirmation", async () => {
    const h = harness({ confirmedA: false });
    expect((await h.call("POST /me/email-alerts", { body: {} })).status).toBe(422);
    const r = await h.call("POST /me/email-alerts", { body: { consent: true } });
    expect(r.status).toBe(200);
    expect(r.data.emailAlerts.status).toBe("PENDING_CONFIRMATION");
    expect(r.data.emailAlerts.sentTo).toBe("as•••@example.com");
    const [arn, sub] = [...h.notifier!.subs.entries()][0]!;
    expect(sub).toEqual({ email: "asha@example.com", filterUserId: "user-a", state: "PENDING" });
    // Asking again straight away doesn't send SNS's email again.
    expect((await h.call("POST /me/email-alerts", { body: { consent: true } })).status).toBe(429);
    // No test while it's pending.
    expect((await h.call("POST /me/email-alerts/test")).status).toBe(409);
    h.notifier!.confirm(arn);
    expect((await h.call("GET /me")).data.emailAlerts.status).toBe("CONFIRMED");
  });

  it("sends the labelled test email through the notification handler, once per 2 minutes", async () => {
    const h = harness();
    expect((await h.call("POST /me/email-alerts/test")).status).toBe(202);
    expect((await h.call("POST /me/email-alerts/test")).status).toBe(429);
    await h.drain();
    expect(h.notifier!.sent).toHaveLength(1);
    expect(h.notifier!.sent[0]!.subject).toBe("Fog Mode - Email Notification Test");
    expect(h.notifier!.recipientsOf(0)).toEqual(["asha@example.com"]);
    const me = (await h.call("GET /me")).data;
    expect(me.emailAlerts.lastTest).toMatchObject({ status: "PUBLISHED", messageId: "fake-msg-1" });
    h.clock.advance(3);
    expect((await h.call("POST /me/email-alerts/test")).status).toBe(202);
  });

  it("turns email alerts off by unsubscribing", async () => {
    const h = harness();
    const r = await h.call("DELETE /me/email-alerts");
    expect(r.data.emailAlerts.status).toBe("OFF");
    expect(h.notifier!.subs.size).toBe(0);
  });

  it("pauses alerts when the account email changes, until they're turned on again", async () => {
    const h = harness();
    const changed = { ...USER_A, email: "asha.new@example.com" };
    expect((await h.call("GET /me", { user: changed })).data.emailAlerts.status).toBe("EMAIL_CHANGED");
    const again = await h.call("POST /me/email-alerts", { user: changed, body: { consent: true } });
    expect(again.data.emailAlerts.status).toBe("PENDING_CONFIRMATION");
    expect([...h.notifier!.subs.values()].map((s) => s.email)).toEqual(["asha.new@example.com"]);
    expect(h.users.items.get("user-a")!.emailAlerts.subscribedEmailHash).toBe(emailHash("asha.new@example.com"));
  });
});

describe("journey alerts reach only their owner", () => {
  it("publishes with the owner's id, so only the owner's filtered subscription matches", async () => {
    const h = harness();
    // B is subscribed and confirmed too.
    await h.call("GET /me", { user: USER_B });
    const b = await h.call("POST /me/email-alerts", { user: USER_B, body: { consent: true } });
    expect(b.status).toBe(200);
    for (const [arn, s] of h.notifier!.subs) if (s.filterUserId === "user-b") h.notifier!.confirm(arn);
    await create(h, USER_A);
    await h.drain();
    expect(h.notifier!.sent).toHaveLength(1); // MONITORING_STARTED for A's journey
    expect(h.notifier!.sent[0]!.userId).toBe("user-a");
    expect(h.notifier!.recipientsOf(0)).toEqual(["asha@example.com"]);
  });

  it("sends nothing while the subscription is unconfirmed, and says why", async () => {
    const h = harness({ confirmedA: false });
    await h.call("POST /me/email-alerts", { body: { consent: true } });
    const id = await create(h);
    await h.drain();
    expect(h.notifier!.sent).toHaveLength(0);
    const [alert] = await h.alerts.listByJourney(id);
    expect(alert!.deliveryStatus).toBe("NOT_REQUIRED");
    expect(alert!.deliveryError).toMatch(/hasn't been confirmed/);
  });

  it("respects a category turned off in the preferences", async () => {
    const h = harness();
    expect((await h.call("PUT /me/preferences", { body: { connectionRisk: "yes" } })).status).toBe(422);
    const prefs = { connectionRisk: false, critical: true, trainDelay: true, disruption: true, recovery: true };
    expect((await h.call("PUT /me/preferences", { body: prefs })).data.preferences).toEqual(prefs);
    const id = await create(h);
    await h.drain();
    expect(h.notifier!.sent).toHaveLength(0);
    expect((await h.alerts.listByJourney(id))[0]!.deliveryError).toMatch(/Connection risk/);
  });

  it("refuses to publish if the subscription's filter isn't this user's", async () => {
    const h = harness();
    for (const s of h.notifier!.subs.values()) s.filterUserId = undefined;
    const id = await create(h);
    await h.drain();
    expect(h.notifier!.sent).toHaveLength(0);
    expect((await h.alerts.listByJourney(id))[0]!.deliveryError).toMatch(/isn't filtered/);
  });

  it("notices a subscription removed from the email's unsubscribe link", async () => {
    const h = harness();
    h.notifier!.subs.clear();
    const id = await create(h);
    await h.drain();
    expect((await h.alerts.listByJourney(id))[0]!.deliveryStatus).toBe("NOT_REQUIRED");
    expect(h.users.items.get("user-a")!.emailAlerts.status).toBe("EXPIRED_OR_REMOVED");
  });
});

describe("alert categories", () => {
  const a = (alertType: string, riskState = "AT_RISK", key = "j:X:v1") => alertCategory({ alertType, riskState, deduplicationKey: key } as never);
  it("maps every alert type to a preference", () => {
    expect(a("RISK_ESCALATED", "WATCH")).toBe("connectionRisk");
    expect(a("RISK_ESCALATED", "CRITICAL")).toBe("critical");
    expect(a("CONNECTION_INFEASIBLE", "CRITICAL", "j:CONNECTION_INFEASIBLE:v3")).toBe("critical");
    expect(a("CONNECTION_INFEASIBLE", "CRITICAL", "j:CONNECTION_INFEASIBLE:v3:SECOND_CANCELLED")).toBe("disruption");
    expect(a("TRAIN_DELAYED")).toBe("trainDelay");
    expect(a("CONNECTION_RECOVERED", "CLEAR")).toBe("recovery");
    expect(a("MONITORING_STARTED", "CLEAR")).toBe("connectionRisk");
  });
});
