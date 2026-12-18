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

  it("moves on when a model that is not the last gives no answer in its time slot", async () => {
    const calls: string[] = [];
    const m = new GeminiModel(
      "slow,fast",
      key,
      ({ model, signal }) => {
        calls.push(model);
        if (model === "fast") return Promise.resolve('{"answer":"fast"}');
        return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("This operation was aborted"))));
      },
      50,
    );
    await expect(m.generateJson({ ...input, signal: AbortSignal.timeout(2_000) })).resolves.toBe('{"answer":"fast"}');
    expect(calls).toEqual(["slow", "fast"]);
  });

  it("says plainly when the overall time limit runs out", async () => {
    const m = new GeminiModel(
      "a",
      key,
      ({ signal }) => new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("This operation was aborted")))),
    );
    await expect(m.generateJson({ ...input, signal: AbortSignal.timeout(50) })).rejects.toThrow(/no answer in time/);
  });
});

describe("thinkingLevelFrom", () => {
  it("defaults to low and accepts low, medium and high", async () => {
    const { thinkingLevelFrom } = await import("../src/ai/gemini");
    const { ThinkingLevel } = await import("@google/genai");
    expect(thinkingLevelFrom(undefined)).toBe(ThinkingLevel.LOW);
    expect(thinkingLevelFrom(" Medium ")).toBe(ThinkingLevel.MEDIUM);
    expect(thinkingLevelFrom("high")).toBe(ThinkingLevel.HIGH);
    expect(thinkingLevelFrom("minimal")).toBe(ThinkingLevel.MINIMAL);
    expect(() => thinkingLevelFrom("none")).toThrow(/minimal, low, medium or high/);
  });
});

describe("isThinkingRejected", () => {
  it("spots a 400 about the thinking setting and nothing else", async () => {
    const { isThinkingRejected } = await import("../src/ai/gemini");
    expect(isThinkingRejected(Object.assign(new Error("Thinking level LOW is not supported for this model."), { status: 400 }))).toBe(true);
    expect(isThinkingRejected(new Error('{"error":{"code":400,"message":"thinking_level is not supported","status":"INVALID_ARGUMENT"}}'))).toBe(true);
    expect(isThinkingRejected(Object.assign(new Error("API key not valid"), { status: 400 }))).toBe(false);
    expect(isThinkingRejected(Object.assign(new Error("thinking about it"), { status: 503 }))).toBe(false);
  });
});
