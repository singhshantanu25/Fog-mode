/**
 * Live integration checks. These call real services with real credentials,
 * so every check is opt-in and nothing runs by default.
 *
 *   npm run test:integration -w @fog-mode/backend -- --secrets
 *   npm run test:integration -w @fog-mode/backend -- --rail 12417 --station PRYJ --at 2026-12-20T11:00:00+05:30
 *   npm run test:integration -w @fog-mode/backend -- --schedule 12488,15484   (one RailRadar call per train)
 *   GEMINI_MODEL=<model id[,fallback id]> npm run test:integration -w @fog-mode/backend -- --gemini
 *   npm run test:integration -w @fog-mode/backend -- --api https://<id>.execute-api.ap-south-1.amazonaws.com
 *   ALERTS_TOPIC_ARN=<arn> npm run test:integration -w @fog-mode/backend -- --sns --confirm-send
 *
 * AWS credentials come from your AWS profile (AWS_PROFILE / AWS_REGION), never
 * from this file. Every check that was asked for must pass: a missing setting
 * or credential is reported as FAILED, never skipped, and the exit code is 1.
 */
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { ParameterStoreReader } from "../src/lib/secrets";
import { RailRadarProvider } from "../src/providers/railradar";
import { RailRadarScheduleClient } from "../src/providers/railradar-schedule";
import { findInterchanges } from "@fog-mode/shared";
import { ProviderError } from "../src/providers/types";
import { GeminiModel } from "../src/ai/gemini";

type Result = { check: string; ok: boolean; detail: string };

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const RAIL_SECRET = process.env.RAIL_API_KEY_PARAMETER ?? "/fog-mode/railradar/api-key";
const GEMINI_SECRET = process.env.GEMINI_API_KEY_PARAMETER ?? "/fog-mode/gemini/api-key";
const RAIL_BASE = process.env.RAIL_API_BASE_URL ?? "https://api.railradar.in";

const secrets = new ParameterStoreReader();
const results: Result[] = [];

async function run(check: string, body: () => Promise<string>) {
  const started = Date.now();
  try {
    const detail = await body();
    results.push({ check, ok: true, detail: `${detail} (${Date.now() - started} ms)` });
  } catch (err) {
    const msg = err instanceof ProviderError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
    results.push({ check, ok: false, detail: msg });
  }
}

function need(name: string, v: string | undefined): string {
  if (!v) throw new Error(`Missing ${name}`);
  return v;
}

async function main() {
  const wanted = ["secrets", "rail", "schedule", "gemini", "api", "sns"].filter((c) => flag(c));
  if (wanted.length === 0) {
    console.error("No check selected. Pass one or more of --secrets, --rail, --gemini, --api, --sns (see the header of this file).");
    process.exit(1);
  }

  if (flag("secrets")) {
    await run(`Parameter Store: ${RAIL_SECRET}`, async () => {
      await secrets.apiKey(RAIL_SECRET);
      return "readable SecureString with a usable key";
    });
    await run(`Parameter Store: ${GEMINI_SECRET}`, async () => {
      await secrets.apiKey(GEMINI_SECRET);
      return "readable SecureString with a usable key";
    });
  }

  if (flag("rail")) {
    await run("RailRadar live train status", async () => {
      const trainNumber = need("--rail <train number>", value("rail"));
      const stationCode = need("--station <station code>", value("station"));
      const scheduledAt = need("--at <scheduled time at that station, ISO with +05:30>", value("at"));
      const provider = new RailRadarProvider({ baseUrl: RAIL_BASE, apiKey: () => secrets.apiKey(RAIL_SECRET) });
      const snap = await provider.getRun({ trainNumber, stationCode, scheduledAt });
      const stop = snap.stops.find((s) => s.stationCode === stationCode);
      return [
        `train ${snap.trainNumber}${snap.trainName ? ` ${snap.trainName}` : ""}, run starting ${snap.startDate}`,
        `live=${snap.isLive}, delay ${snap.delayMinutes} min, provider updated ${snap.providerUpdatedAt}`,
        stop ? `${stationCode}: status ${stop.status ?? "-"}, provenance ${stop.provenance ?? "-"}, sched arr ${stop.scheduledArrival ?? "-"}, "actual" arr ${stop.actualArrival ?? "-"}, departure delay ${stop.departureDelayMinutes ?? "-"} min, platform ${stop.platform ?? "not given"}` : `${stationCode} not on route`,
        provider.lastRateLimit ? `rate limit: ${JSON.stringify(provider.lastRateLimit)}` : "",
      ].filter(Boolean).join("; ");
    });
  }

  if (flag("schedule")) {
    const numbers = need("--schedule <train,train>", value("schedule")).split(",").map((n) => n.trim()).filter(Boolean);
    const got: Awaited<ReturnType<RailRadarScheduleClient["getSchedule"]>>[] = [];
    for (const n of numbers) {
      await run(`RailRadar timetable for ${n}`, async () => {
        // Keep the raw body too, so the documented field names can be checked against what really came back.
        let raw: unknown;
        const client = new RailRadarScheduleClient({
          baseUrl: RAIL_BASE,
          apiKey: () => secrets.apiKey(RAIL_SECRET),
          fetchImpl: (async (url: URL | string, init?: RequestInit) => {
            const res = await fetch(url, init);
            raw = await res.clone().json().catch(() => undefined);
            return res;
          }) as typeof fetch,
        });
        const s = await client.getSchedule(n);
        got.push(s);
        const data = (raw as { data?: { train?: Record<string, unknown>; route?: Array<Record<string, unknown>> } })?.data;
        const sample = s.stops.slice(0, 3).map((x) => `${x.code} ${x.name} arr ${x.arrival ?? "-"} (+${x.arrivalDayOffset ?? "-"}d) dep ${x.departure ?? "-"} (+${x.departureDayOffset ?? "-"}d) pf ${x.platform ?? "-"}`);
        return [
          `${s.number} ${s.name}, ${s.stops.length} halts, ${s.source?.code ?? "?"} to ${s.destination?.code ?? "?"}`,
          `runDays raw ${JSON.stringify(data?.train?.runDays)} read as ${JSON.stringify(s.runDays ?? "not readable")}`,
          `train fields: ${Object.keys(data?.train ?? {}).join(",")}`,
          `stop fields: ${Object.keys(data?.route?.[0] ?? {}).join(",")}`,
          ...sample,
        ].join("\n    ");
      });
    }
    if (got.length === 2) {
      await run("Shared stations (by code)", async () => {
        const options = findInterchanges(got[0]!, got[1]!);
        if (!options.length) return `trains ${got[0]!.number} and ${got[1]!.number} share no station`;
        return options.map((o) => `${o.code} ${o.name}: ${got[0]!.number} arr ${o.firstArrival}, ${got[1]!.number} dep ${o.secondDeparture}`).join("\n    ");
      });
    }
  }

  if (flag("gemini")) {
    await run("Gemini structured answer", async () => {
      const model = new GeminiModel(need("GEMINI_MODEL", process.env.GEMINI_MODEL), () => secrets.apiKey(GEMINI_SECRET));
      const text = await model.generateJson({
        system: 'Reply only as JSON {"answer": string}.',
        user: "Say in one short sentence that the Fog Mode integration check reached you.",
        schema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] },
        signal: AbortSignal.timeout(20_000),
      });
      const parsed = JSON.parse(text) as { answer?: unknown };
      if (typeof parsed.answer !== "string") throw new Error(`Unexpected reply shape: ${text.slice(0, 200)}`);
      return `model ${model.model} (of ${model.models.join(", ")}) replied: "${parsed.answer.slice(0, 120)}"`;
    });
  }

  if (flag("api")) {
    await run("Deployed HTTP API: GET /journeys", async () => {
      const base = need("--api <ApiUrl output>", value("api")).replace(/\/$/, "");
      const res = await fetch(`${base}/journeys`, { signal: AbortSignal.timeout(10_000) });
      const body = (await res.json()) as { data?: unknown };
      if (res.status !== 200 || !Array.isArray(body.data)) throw new Error(`HTTP ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
      return `HTTP 200, ${body.data.length} journey(s)`;
    });
  }

  if (flag("sns")) {
    await run("SNS publish to the alerts topic", async () => {
      if (!flag("confirm-send")) {
        throw new Error("Refusing to send: add --confirm-send. This emails every confirmed subscriber of the topic.");
      }
      const topicArn = need("ALERTS_TOPIC_ARN", process.env.ALERTS_TOPIC_ARN);
      const res = await new SNSClient({}).send(
        new PublishCommand({
          TopicArn: topicArn,
          Subject: "Fog Mode test notification",
          Message: "This is a Fog Mode integration test. No journey is affected and no action is needed.",
        }),
      );
      if (!res.MessageId) throw new Error("SNS returned no MessageId; delivery not confirmed");
      return `AWS accepted the publish, MessageId ${res.MessageId}. Check the subscribed inbox to confirm delivery.`;
    });
  }

  for (const r of results) console.log(`${r.ok ? "PASSED" : "FAILED"}  ${r.check}\n        ${r.detail}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

void main();
