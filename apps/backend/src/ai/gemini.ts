import { GoogleGenAI } from "@google/genai";
import type { LanguageModel } from "./assistant";

/**
 * Gemini through Google's official @google/genai SDK. Runs only inside the
 * aiTravelAssistant Lambda; the key comes from Secrets Manager and is never
 * sent to the browser.
 */
export class GeminiModel implements LanguageModel {
  private client: GoogleGenAI | undefined;
  constructor(
    readonly model: string,
    private readonly apiKey: () => Promise<string>,
  ) {}

  async generateJson(input: { system: string; user: string; schema: object; signal?: AbortSignal }): Promise<string> {
    this.client ??= new GoogleGenAI({ apiKey: await this.apiKey() });
    const res = await this.client.models.generateContent({
      model: this.model,
      contents: input.user,
      config: {
        systemInstruction: input.system,
        responseMimeType: "application/json",
        responseJsonSchema: input.schema,
        temperature: 0.2,
        maxOutputTokens: 800,
        abortSignal: input.signal,
      },
    });
    const text = res.text;
    if (!text) throw new Error("Gemini returned no text");
    return text;
  }
}
