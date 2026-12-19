import { FunctionCallingConfigMode, GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { LanguageModel } from "./assistant";
import type { ToolCall, ToolDeclaration } from "./tools";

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
 * that a model is busy or rate-limited (503, 429, 500), or a model that is
 * not the last one gives no answer within `perModelTimeoutMs`, the next model
 * is tried; any other error is returned as is. The last model runs until the
 * caller's own deadline (its AbortSignal).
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
    private readonly perModelTimeoutMs = 9_000,
    private readonly thinkingLevel: ThinkingLevel = thinkingLevelFrom(process.env.GEMINI_THINKING_LEVEL),
  ) {
    this.models = models.split(",").map((m) => m.trim()).filter(Boolean);
    if (this.models.length === 0) throw new Error("No Gemini model id given");
    this.model = this.models[0]!;
  }

  /** Reads the key and builds the client once, before any per-model timer starts. */
  private async ensureClient(): Promise<GoogleGenAI> {
    this.client ??= new GoogleGenAI({ apiKey: await this.apiKey() });
    return this.client;
  }

  private async defaultGenerate(args: Parameters<Generate>[0]): Promise<string | undefined> {
    const client = await this.ensureClient();
    const call = (withThinking: boolean) =>
      client.models.generateContent({
        model: args.model,
        contents: args.user,
        config: {
          systemInstruction: args.system,
          responseMimeType: "application/json",
          responseJsonSchema: args.schema,
          temperature: 0.2,
          // Gemini 3 Flash models think at "medium" by default, which made short
          // answers take longer than our time limit. "low" is Google's advice for
          // latency-sensitive calls. Thinking tokens count toward this limit.
          ...(withThinking ? { thinkingConfig: { thinkingLevel: this.thinkingLevel } } : {}),
          maxOutputTokens: 2048,
          abortSignal: args.signal,
        },
      });
    try {
      return (await call(true)).text;
    } catch (err) {
      // Some models accept only some thinking levels. If Google rejects ours,
      // ask once more with the model's own default.
      if (!isThinkingRejected(err)) throw err;
      return (await call(false)).text;
    }
  }

  /**
   * Gemini function calling, one round: the model is offered the backend's
   * tool declarations and returns the calls it wants. Fog Mode runs them
   * itself (they are read-only) and sends the results with the answer
   * request, so Gemini never gets to compute or decide anything the engine
   * owns. Tried on each model in turn, like generateJson.
   */
  async chooseTools(
    input: { system: string; user: string; tools: ToolDeclaration[]; signal?: AbortSignal },
  ): Promise<ToolCall[]> {
    const client = this.generate ? undefined : await this.ensureClient();
    if (!client) return [];
    const errors: string[] = [];
    for (const model of this.models) {
      try {
        const res = await client.models.generateContent({
          model,
          contents: input.user,
          config: {
            systemInstruction: input.system,
            tools: [{ functionDeclarations: input.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parametersJsonSchema })) }],
            toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.AUTO } },
            temperature: 0,
            maxOutputTokens: 512,
            abortSignal: input.signal,
          },
        });
        const known = new Set(input.tools.map((t) => t.name));
        return (res.functionCalls ?? [])
          .filter((c): c is { name: string; args?: Record<string, unknown> } => typeof c.name === "string" && known.has(c.name))
          .map((c) => ({ name: c.name, args: c.args }));
      } catch (err) {
        if (input.signal?.aborted || !isBusy(err)) throw err;
        errors.push(`${model}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    throw new Error(`All Gemini models were busy choosing tools. ${errors.join(" | ")}`);
  }

  async generateJson(input: { system: string; user: string; schema: object; signal?: AbortSignal }): Promise<string> {
    const errors: string[] = [];
    if (!this.generate) await this.ensureClient();
    for (const [i, model] of this.models.entries()) {
      const isLast = i === this.models.length - 1;
      const own = isLast ? undefined : AbortSignal.timeout(this.perModelTimeoutMs);
      const signal = own && input.signal ? AbortSignal.any([input.signal, own]) : (own ?? input.signal);
      try {
        const text = await (this.generate ?? ((a) => this.defaultGenerate(a)))({ ...input, model, signal });
        if (!text) throw new Error(`Gemini model ${model} returned no text`);
        this.model = model;
        return text;
      } catch (err) {
        if (input.signal?.aborted) {
          errors.push(`${model}: no answer before the time limit`);
          throw new Error(`Gemini gave no answer in time. ${errors.join(" | ")}`);
        }
        if (own?.aborted) {
          errors.push(`${model}: no answer within ${this.perModelTimeoutMs} ms`);
          continue;
        }
        if (!isBusy(err)) throw err;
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

/** True when Google answered 400 because of the thinking setting. */
export function isThinkingRejected(err: unknown): boolean {
  const status = (err as { status?: number } | null)?.status;
  const msg = err instanceof Error ? err.message : String(err);
  return (status === 400 || /"code":\s*400|INVALID_ARGUMENT/.test(msg)) && /thinking/i.test(msg);
}

/** GEMINI_THINKING_LEVEL: low (default), minimal, medium or high. */
export function thinkingLevelFrom(value: string | undefined): ThinkingLevel {
  switch ((value ?? "low").trim().toLowerCase()) {
    case "minimal":
      return ThinkingLevel.MINIMAL;
    case "low":
      return ThinkingLevel.LOW;
    case "medium":
      return ThinkingLevel.MEDIUM;
    case "high":
      return ThinkingLevel.HIGH;
    default:
      throw new Error(`GEMINI_THINKING_LEVEL must be minimal, low, medium or high, not "${value}"`);
  }
}
