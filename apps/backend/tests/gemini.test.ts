import { describe, expect, it } from "vitest";
import { GeminiModel, isBusy } from "../src/ai/gemini";

const key = async () => "test-key-not-real";
const input = { system: "s", user: "u", schema: {} };
const busy = () => new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}');

describe("GeminiModel fallback", () => {
  it("uses the first model when it answers", async () => {
    const calls: string[] = [];
    const m = new GeminiModel("a, b", key, async ({ model }) => (calls.push(model), '{"answer":"ok"}'));
    await expect(m.generateJson(input)).resolves.toBe('{"answer":"ok"}');
    expect(calls).toEqual(["a"]);
    expect(m.model).toBe("a");
  });

  it("moves to the next model when Google says the first is busy", async () => {
    const calls: string[] = [];
    const m = new GeminiModel("a,b", key, async ({ model }) => {
      calls.push(model);
      if (model === "a") throw busy();
      return '{"answer":"from b"}';
    });
    await expect(m.generateJson(input)).resolves.toBe('{"answer":"from b"}');
    expect(calls).toEqual(["a", "b"]);
    expect(m.model).toBe("b");
  });

  it("does not hide other errors behind a fallback", async () => {
    const calls: string[] = [];
    const m = new GeminiModel("a,b", key, async ({ model }) => {
      calls.push(model);
      throw Object.assign(new Error("API key not valid"), { status: 400 });
    });
    await expect(m.generateJson(input)).rejects.toThrow("API key not valid");
    expect(calls).toEqual(["a"]);
  });

  it("reports every busy model when all are busy", async () => {
    const m = new GeminiModel("a,b", key, async () => {
      throw busy();
    });
    await expect(m.generateJson(input)).rejects.toThrow(/All Gemini models were busy.*a:.*b:/);
  });

  it("refuses an empty model list", () => {
    expect(() => new GeminiModel(" , ", key)).toThrow();
  });

  it("recognises Google's busy answers", () => {
    expect(isBusy(busy())).toBe(true);
    expect(isBusy({ status: 429 })).toBe(true);
    expect(isBusy(new Error("RESOURCE_EXHAUSTED"))).toBe(true);
    expect(isBusy(new Error("permission denied"))).toBe(false);
  });
});
