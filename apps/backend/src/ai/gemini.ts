import { GoogleGenAI } from "@google/genai";
import type { LanguageModel } from "./assistant";

type Generate = (args: {
  model: string;
  system: string;
  user: string;
  schema: object;
  signal?: AbortSignal;
}) => Promise<string | undefined>;

/**
 * Gemini through Google's official @google/genai SDK. Runs only inside the
 * aiTravelAssistant Lambda; the key comes from Parameter Store and is never
 * sent to the browser.
 *
 * `models` is a comma-separated list, tried in order. When Google answers
 * that a model is busy or rate-limited (503, 429, 500), the next model is
 * tried; any other error is returned as is. All tries share one deadline
 * (the caller's AbortSignal).
 */
export class GeminiModel implements LanguageModel {
  private client: GoogleGenAI | undefined;
  readonly models: string[];
  /** The model that produced the last answer (or the first model, before any call). */
  model: string;

  constructor(
    models: string,
    private readonly apiKey: () => Promise<string>,
    private readonly generate?: Generate,
  ) {
    this.models = models.split(",").map((m) => m.trim()).filter(Boolean);
    if (this.models.length === 0) throw new Error("No Gemini model id given");
    this.model = this.models[0]!;
  }

  private async defaultGenerate(args: Parameters<Generate>[0]): Promise<string | undefined> {
    this.client ??= new GoogleGenAI({ apiKey: await this.apiKey() });
    const res = await this.client.models.generateContent({
      model: args.model,
      contents: args.user,
      config: {
        systemInstruction: args.system,
        responseMimeType: "application/json",
        responseJsonSchema: args.schema,
        temperature: 0.2,
        maxOutputTokens: 800,
        abortSignal: args.signal,
      },
    });
    return res.text;
  }

  async generateJson(input: { system: string; user: string; schema: object; signal?: AbortSignal }): Promise<string> {
    const errors: string[] = [];
    for (const model of this.models) {
      try {
        const text = await (this.generate ?? ((a) => this.defaultGenerate(a)))({ model, ...input });
        if (!text) throw new Error(`Gemini model ${model} returned no text`);
        this.model = model;
        return text;
      } catch (err) {
        if (input.signal?.aborted || !isBusy(err)) throw err;
        errors.push(`${model}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    throw new Error(`All Gemini models were busy. ${errors.join(" | ")}`);
  }
}

/** Google's "try again later" answers: overloaded, rate-limited or a transient server error. */
export function isBusy(err: unknown): boolean {
  const e = err as { status?: unknown; code?: unknown; message?: unknown } | undefined;
  const status = Number(e?.status ?? e?.code);
  if (status === 503 || status === 429 || status === 500) return true;
  const msg = String(e?.message ?? err);
  return /"code":\s*(503|429|500)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded/i.test(msg);
}
