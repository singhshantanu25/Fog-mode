/**
 * Live integration checks. These call real services with real credentials,
 * so every check is opt-in and nothing runs by default.
 *
 *   npm run test:integration -w @fog-mode/backend -- --secrets
 *   npm run test:integration -w @fog-mode/backend -- --rail 12417 --station PRYJ --at 2026-12-20T11:00:00+05:30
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
  const wanted = ["secrets", "rail", "gemini", "api", "sns"].filter((c) => flag(c));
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
