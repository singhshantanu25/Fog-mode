/**
 * Gemini diagnostic. Run from your own computer:
 *
 *   GEMINI_MODEL=gemini-3.1-flash-lite,gemini-3.5-flash-lite npm run diagnose:gemini -w @fog-mode/backend
 *
 * It reads the key from Parameter Store with your AWS profile and never prints
 * it. It lists the Flash models the key can call, then sends each model four
 * kinds of request, so a slow model can be told apart from a request the
 * model doesn't like:
 *
 *   1. rest plain    - Google's REST endpoint directly, "reply ok", no settings
 *   2. rest stream   - the same as a stream: shows when the first words arrive
 *   3. sdk plain     - Google's @google/genai SDK, "reply ok", no settings
 *   4. sdk app       - the exact request the app sends (JSON schema, thinking)
 *
 * By default only request 4 is sent (1 request per model). Pass --shapes to
 * send all four (4 requests per model). Each request has its own 25 s limit.
 */
import { ApiError, GoogleGenAI } from "@google/genai";
import { ParameterStoreReader } from "../src/lib/secrets";
import { thinkingLevelFrom } from "../src/ai/gemini";

const PARAM = process.env.GEMINI_API_KEY_PARAMETER ?? "/fog-mode/gemini/api-key";
const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const models = (process.env.GEMINI_MODEL ?? "gemini-3.1-flash-lite,gemini-3.5-flash-lite")
  .split(",").map((m) => m.trim()).filter(Boolean);
const level = thinkingLevelFrom(process.env.GEMINI_THINKING_LEVEL);
const onlyApp = !process.argv.includes("--shapes");
const LIMIT_MS = 25_000;
const PROMPT = "Reply with the single word ok.";

const since = (t: number) => `${Date.now() - t} ms`;
const clip = (s: string, n = 200) => s.replace(/\s+/g, " ").slice(0, n);

async function main() {
  let t = Date.now();
  const key = await new ParameterStoreReader().apiKey(PARAM);
  console.log(`Key read from Parameter Store in ${since(t)}`);
  const ai = new GoogleGenAI({ apiKey: key });

  t = Date.now();
  try {
    const pager = await ai.models.list({ config: { pageSize: 100 } });
    const names: string[] = [];
    for await (const m of pager) {
      const name = (m.name ?? "").replace(/^models\//, "");
      if (/flash/.test(name) && (m.supportedActions ?? []).includes("generateContent")) names.push(name);
    }
    console.log(`Flash models this key can call (${since(t)}): ${names.join(", ") || "none"}`);
    for (const m of models) if (!names.includes(m)) console.log(`  Note: ${m} is not in that list`);
  } catch (err) {
    console.log(`Listing models failed after ${since(t)}: ${describe(err)}`);
  }

  for (const model of models) {
    console.log(`\n${model}`);
    if (!onlyApp) {
      await restPlain(key, model);
      await restStream(key, model);
      await sdkPlain(ai, model);
    }
    await sdkApp(ai, model);
  }
}

async function restPlain(key: string, model: string) {
  const t = Date.now();
  try {
    const res = await fetch(`${BASE}/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: PROMPT }] }] }),
      signal: AbortSignal.timeout(LIMIT_MS),
    });
    const headersAt = since(t);
    const body = await res.text();
    if (!res.ok) return line("1 rest plain", `HTTP ${res.status} after ${since(t)} (headers at ${headersAt}): ${clip(body)}`);
    const json = JSON.parse(body);
    line("1 rest plain", `HTTP 200 in ${since(t)} (headers at ${headersAt}), ${usage(json.usageMetadata)}, finish ${json.candidates?.[0]?.finishReason}, text: ${clip(textOf(json), 60)}`);
  } catch (err) {
    line("1 rest plain", `FAILED after ${since(t)}: ${describe(err)}`);
  }
}

async function restStream(key: string, model: string) {
  const t = Date.now();
  let firstChunk: string | undefined;
  try {
    const res = await fetch(`${BASE}/${model}:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: PROMPT }] }] }),
      signal: AbortSignal.timeout(LIMIT_MS),
    });
    const headersAt = since(t);
    if (!res.ok || !res.body) return line("2 rest stream", `HTTP ${res.status} after ${since(t)}: ${clip(await res.text())}`);
    const reader = res.body.getReader();
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!firstChunk) firstChunk = since(t);
      bytes += value.byteLength;
    }
    line("2 rest stream", `HTTP 200, headers at ${headersAt}, first words at ${firstChunk ?? "never"}, done in ${since(t)} (${bytes} bytes)`);
  } catch (err) {
    line("2 rest stream", `FAILED after ${since(t)}${firstChunk ? `, first words had arrived at ${firstChunk}` : ", no words arrived"}: ${describe(err)}`);
  }
}

async function sdkPlain(ai: GoogleGenAI, model: string) {
  const t = Date.now();
  try {
    const res = await ai.models.generateContent({ model, contents: PROMPT, config: { abortSignal: AbortSignal.timeout(LIMIT_MS) } });
    line("3 sdk plain", `answered in ${since(t)}, ${usage(res.usageMetadata)}, finish ${res.candidates?.[0]?.finishReason}, text: ${clip(res.text ?? "(none)", 60)}`);
  } catch (err) {
    line("3 sdk plain", `FAILED after ${since(t)}: ${describe(err)}`);
  }
}

async function sdkApp(ai: GoogleGenAI, model: string) {
  const t = Date.now();
  try {
    const res = await ai.models.generateContent({
      model,
      contents: "Say in one short sentence that the Fog Mode diagnostic reached you.",
      config: {
        systemInstruction: 'Reply only as JSON {"answer": string}.',
        responseMimeType: "application/json",
        responseJsonSchema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] },
        temperature: 0.2,
        thinkingConfig: { thinkingLevel: level },
        maxOutputTokens: 2048,
        abortSignal: AbortSignal.timeout(LIMIT_MS),
      },
    });
    line(`4 sdk app (thinking ${level})`, `answered in ${since(t)}, ${usage(res.usageMetadata)}, finish ${res.candidates?.[0]?.finishReason}, text: ${clip(res.text ?? "(none)", 100)}`);
  } catch (err) {
    line(`4 sdk app (thinking ${level})`, `FAILED after ${since(t)}: ${describe(err)}`);
  }
}

function line(label: string, detail: string) {
  console.log(`  ${label.padEnd(24)} ${detail}`);
}
function usage(u: { thoughtsTokenCount?: number; candidatesTokenCount?: number } | undefined) {
  return `thinking tokens ${u?.thoughtsTokenCount ?? 0}, answer tokens ${u?.candidatesTokenCount ?? 0}`;
}
function textOf(json: { candidates?: { content?: { parts?: { text?: string }[] } }[] }) {
  return json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "(none)";
}
function describe(err: unknown): string {
  if (err instanceof ApiError) return `HTTP ${err.status}: ${clip(err.message, 300)}`;
  if (err instanceof Error) {
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    return `${err.name}: ${clip(err.message, 200)}${cause ? ` (cause: ${cause.code ?? ""} ${clip(cause.message ?? "", 120)})` : ""}`;
  }
  return String(err);
}

main().catch((err) => {
  console.error(`Diagnostic stopped: ${describe(err)}`);
  process.exit(1);
});
