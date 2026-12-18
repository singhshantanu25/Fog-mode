/**
 * One-off Gemini diagnostic. Run from your own computer:
 *
 *   GEMINI_MODEL=gemini-3.5-flash,gemini-2.5-flash npm run diagnose:gemini -w @fog-mode/backend
 *
 * It reads the key from Parameter Store with your AWS profile, then prints,
 * for each model: how long it took, Google's status or error, why it stopped,
 * and how many tokens went to thinking. It also lists the Flash models the key
 * can use. It never prints the key. Each model gets one short request, so the
 * whole run uses 2 or 3 requests of your free daily quota.
 */
import { ApiError, GoogleGenAI } from "@google/genai";
import { ParameterStoreReader } from "../src/lib/secrets";
import { thinkingLevelFrom } from "../src/ai/gemini";

const PARAM = process.env.GEMINI_API_KEY_PARAMETER ?? "/fog-mode/gemini/api-key";
const models = (process.env.GEMINI_MODEL ?? "gemini-3.5-flash,gemini-2.5-flash").split(",").map((m) => m.trim()).filter(Boolean);
const level = thinkingLevelFrom(process.env.GEMINI_THINKING_LEVEL);
const LIMIT_MS = 30_000;

const ms = (t: number) => `${Date.now() - t} ms`;

async function main() {
  let t = Date.now();
  const key = await new ParameterStoreReader().apiKey(PARAM);
  console.log(`Key read from Parameter Store in ${ms(t)}`);
  const ai = new GoogleGenAI({ apiKey: key });

  t = Date.now();
  try {
    const pager = await ai.models.list({ config: { pageSize: 100 } });
    const names: string[] = [];
    for await (const m of pager) {
      const name = (m.name ?? "").replace(/^models\//, "");
      if (/flash/.test(name) && (m.supportedActions ?? []).includes("generateContent")) names.push(name);
    }
    console.log(`Flash models this key can call (${ms(t)}): ${names.join(", ") || "none"}`);
    for (const m of models) if (!names.includes(m)) console.log(`  Note: ${m} is not in that list`);
  } catch (err) {
    console.log(`Listing models failed after ${ms(t)}: ${describe(err)}`);
  }

  for (const model of models) {
    t = Date.now();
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
      const u = res.usageMetadata;
      console.log(
        `${model} (thinking ${level}): answered in ${ms(t)}, finish ${res.candidates?.[0]?.finishReason ?? "?"}, ` +
          `thinking tokens ${u?.thoughtsTokenCount ?? 0}, answer tokens ${u?.candidatesTokenCount ?? 0}, text: ${(res.text ?? "(none)").slice(0, 120)}`,
      );
    } catch (err) {
      console.log(`${model} (thinking ${level}): FAILED after ${ms(t)}: ${describe(err)}`);
    }
  }
}

function describe(err: unknown): string {
  if (err instanceof ApiError) return `HTTP ${err.status}: ${err.message.slice(0, 300)}`;
  if (err instanceof Error) return `${err.name}: ${err.message.slice(0, 300)}`;
  return String(err);
}

main().catch((err) => {
  console.error(`Diagnostic stopped: ${describe(err)}`);
  process.exit(1);
});
