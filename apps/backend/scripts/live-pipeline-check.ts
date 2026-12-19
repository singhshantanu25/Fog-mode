import { signInForScript } from "./sign-in";
/**
 * Live pipeline check against the deployed API (run it after a redeploy).
 *
 *   npm run check:pipeline -w @fog-mode/backend -- --api https://<id>.execute-api.ap-south-1.amazonaws.com
 *   (add --no-ai to skip the five assistant questions; --first/--second pick
 *   the two trains, default 12488 and 15484)
 *
 * What it does, in order:
 *  0. Looks both trains up through the deployed API (GET /trains/{n}) and
 *     asks GET /connections for the stations they share. Timetables are
 *     cached for a week, so this costs at most two RailRadar calls a week.
 *  1. Creates ONE test journey on those real timetables, labelled as a test,
 *     boarding at the first train's origin, dated 3 days ahead. That is
 *     outside the 4-hour polling window, so the dispatcher makes NO RailRadar
 *     call for it. The email field is a reserved example.com address; with
 *     notifications disabled nothing is sent anywhere.
 *  2. Waits for the real chain API -> EventBridge -> EvaluateConnection ->
 *     DynamoDB to record MONITORING_STARTED.
 *  3. Reads the engine's assessment back from the API.
 *  4. Unless --no-ai: asks the deployed assistant the five audit questions
 *     (five Gemini calls on the free tier).
 *  5. Deletes the test journey and its alerts, always, even if a step fails,
 *     and checks it is gone.
 *
 * Since sign-in arrived, it signs in as you first (--email, --client-id;
 * the password is asked for in the terminal with echo off), and the test
 * journey belongs to your account.
 *
 * It uses no AWS credentials and prints no keys. Every step must pass; the
 * exit code is 1 otherwise.
 */
type Envelope<T> = { data?: T; error?: { message: string } };

const args = process.argv.slice(2);
const value = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const api = value("api")?.replace(/\/$/, "");
const askAi = !args.includes("--no-ai");
const FIRST = value("first") ?? "12488";
const EMAIL = value("email");
const CLIENT_ID = value("client-id");
let token = "";
const SECOND = value("second") ?? "15484";

const QUESTIONS = [
  "Will I catch my next train?",
  "Why is my connection at risk?",
  "What happens if my first train is delayed by 30 more minutes?",
  "Why is my platform transfer time higher?",
  "What should I do if train information is stale?",
];

const results: Array<{ step: string; ok: boolean; detail: string }> = [];
const record = (step: string, ok: boolean, detail: string) => {
  results.push({ step, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}: ${detail}`);
};

async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data?: T; error?: string; ms: number }> {
  const started = Date.now();
  const res = await fetch(`${api}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  const parsed = text ? (JSON.parse(text) as Envelope<T>) : {};
  return { status: res.status, data: parsed.data, error: parsed.error?.message, ms: Date.now() - started };
}

/** "YYYY-MM-DD" in India Standard Time, n days from now. */
function istDay(daysAhead: number): string {
  return new Date(Date.now() + daysAhead * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

/** Wrap at 76 columns ourselves, so copying from a terminal can't drop the
 *  space where the terminal would have wrapped the line. */
function wrap(text: string, width = 76, indent = "      "): string {
  const lines: string[] = [];
  let line = "";
  for (const word of text.replace(/\s+/g, " ").trim().split(" ")) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(indent + line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(indent + line);
  return lines.join("\n");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!api || !/^https:\/\/[a-z0-9]+\.execute-api\.[a-z0-9-]+\.amazonaws\.com$/.test(api)) {
    record("arguments", false, "pass --api with the ApiUrl output of the FogMode stack");
    return;
  }
  if (!EMAIL || !CLIENT_ID) {
    record("arguments", false, "pass --email (your Fog Mode sign-in) and --client-id (the UserPoolClientId output)");
    return;
  }
  try {
    token = await signInForScript({ clientId: CLIENT_ID, region: api.split(".")[2]!, email: EMAIL });
    record("signed in", true, "ID token from Cognito");
  } catch (e) {
    record("signed in", false, (e as Error).message);
    return;
  }
  const noAuth = await fetch(`${api}/journeys`);
  record("API refuses a request without a token", noAuth.status === 401, `HTTP ${noAuth.status}`);

  // 0. Real timetables, through the deployed API.
  const t1 = await call<{ schedule: { name: string; stops: Array<{ code: string; departure?: string }> }; cached: boolean }>("GET", `/trains/${FIRST}`);
  const t2 = await call<{ schedule: { name: string }; cached: boolean }>("GET", `/trains/${SECOND}`);
  if (t1.status !== 200 || t2.status !== 200 || !t1.data || !t2.data) {
    record("look up both trains", false, `HTTP ${t1.status} ${t1.error ?? ""} / HTTP ${t2.status} ${t2.error ?? ""}`);
    return;
  }
  record("look up both trains", true, `${FIRST} ${t1.data.schedule.name} (${t1.data.cached ? "cached" : "fetched"}), ${SECOND} ${t2.data.schedule.name} (${t2.data.cached ? "cached" : "fetched"})`);
  const boarding = t1.data.schedule.stops.find((x) => x.departure)?.code;
  const conn = await call<{ interchanges: Array<{ code: string; name: string; firstArrival: string; secondDeparture: string; clockGapMinutes: number }> }>(
    "GET", `/connections?first=${FIRST}&second=${SECOND}&boarding=${boarding}`,
  );
  // A station where the connecting train leaves 30 min to 12 h after the first arrives.
  const change = conn.data?.interchanges.find((i) => i.clockGapMinutes >= 30 && i.clockGapMinutes <= 720);
  if (!boarding || !change) {
    record("find a shared station", false, `HTTP ${conn.status} ${conn.error ?? "no shared station"}`);
    return;
  }
  record("find a shared station", true, `${conn.data!.interchanges.map((i) => i.code).join(", ")}; using ${change.code} (${FIRST} arr ${change.firstArrival}, ${SECOND} dep ${change.secondDeparture})`);

  // Try the next few days: a train may not run every day.
  let created: Awaited<ReturnType<typeof call<{ id: string }>>> | undefined;
  for (const days of [3, 4, 5, 6, 7, 8, 9]) {
    const input = {
      label: "Pipeline test, not a real trip (deleted by the check)",
      firstTrainNumber: FIRST, secondTrainNumber: SECOND,
      boardingStationCode: boarding, transferStationCode: change.code,
      journeyDate: istDay(days),
      // Required by the form schema; the server replaces them with timetable times.
      firstTrainArrival: `${istDay(days)}T00:00`, secondTrainDeparture: `${istDay(days)}T00:01`,
      destinationName: "Last stop",
      stepFree: false, walkingPace: "normal", safetyBufferMinutes: 5,
      // Email off for the test journey: nothing is emailed even if your alerts are on.
      emailEnabled: false, smsEnabled: false, smsConsent: false,
    };
    created = await call<{ id: string }>("POST", "/journeys", input);
    if (created.status !== 422 || !/run/i.test(created.error ?? "")) break;
  }
  if (!created) return;
  if (created.status !== 201 || !created.data?.id) {
    record("create test journey", false, `HTTP ${created.status} ${created.error ?? ""}`);
    return;
  }
  const id = created.data.id;
  record("create test journey", true, `HTTP 201 in ${created.ms} ms`);

  try {
    let started: { alertType: string; createdAt: string } | undefined;
    const t0 = Date.now();
    while (Date.now() - t0 < 60_000) {
      const alerts = await call<Array<{ alertType: string; createdAt: string }>>("GET", `/journeys/${id}/alerts`);
      started = alerts.data?.find((a) => a.alertType === "MONITORING_STARTED");
      if (started) break;
      await sleep(3_000);
    }
    record(
      "API -> EventBridge -> EvaluateConnection -> DynamoDB",
      Boolean(started),
      started ? `MONITORING_STARTED recorded ${Math.round((Date.parse(started.createdAt) - t0) / 1000)} s after the journey was created` : "no MONITORING_STARTED alert within 60 s",
    );

    const risk = await call<{
      state: string; confidence: string; freshness: string; bufferMinutes: number;
      transfer: { minutes: number; basis: string; uncertain: boolean };
    }>("GET", `/journeys/${id}/risk`);
    const a = risk.data;
    record(
      "engine assessment readable",
      risk.status === 200 && Boolean(a),
      a ? `${a.state}, confidence ${a.confidence}, data ${a.freshness}, buffer ${a.bufferMinutes} min, transfer ${a.transfer.minutes} min (${a.transfer.basis}${a.transfer.uncertain ? ", platforms not confirmed" : ""})` : `HTTP ${risk.status}`,
    );

    if (askAi) {
      for (const q of QUESTIONS) {
        const r = await call<{ content: string }>("POST", "/ai/chat", { journeyId: id, message: q });
        const ok = r.status === 200 && Boolean(r.data?.content);
        record(`assistant: "${q}"`, ok, ok ? `${r.ms} ms` : `HTTP ${r.status} ${r.error ?? ""}`);
        if (ok) console.log(`${wrap(r.data!.content)}\n`);
      }
    }
  } finally {
    const del = await call("DELETE", `/journeys/${id}`);
    const gone = await call("GET", `/journeys/${id}`);
    record("test journey deleted", del.status === 204 && gone.status === 404, `DELETE ${del.status}, then GET ${gone.status}`);
  }
}

main()
  .catch((err: unknown) => record("unexpected error", false, (err as Error).message))
  .finally(() => {
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${results.length - failed}/${results.length} steps passed`);
    process.exitCode = failed ? 1 : 0;
  });
