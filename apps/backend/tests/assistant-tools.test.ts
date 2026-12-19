import { describe, expect, it } from "vitest";
import { addMinutes, assessRisk, earliestAlternativeDeparture, evaluateCandidates, type Journey, type RecoveryResult } from "@fog-mode/shared";
import { answerQuestion, type LanguageModel } from "../src/ai/assistant";
import { runTool, type ToolCall } from "../src/ai/tools";
import { makeAiChatHandler } from "../src/handlers/ai-chat";
import { makeApiHandler } from "../src/handlers/api";
import { LIVE_ENGINE_CONFIG } from "../src/domain/live-config";
import { apiEvent, formInput, testDeps, USER_A } from "./helpers";

/** FAKE model for tests: picks the tools it is told to and returns a fixed answer. Not Gemini. */
class FakeToolModel implements LanguageModel {
  readonly model = "fake-tool-model";
  lastUser = "";
  toolPrompts = 0;
  constructor(public calls: ToolCall[] | Error, public answer: string) {}
  async chooseTools() {
    this.toolPrompts++;
    if (this.calls instanceof Error) throw this.calls;
    return this.calls;
  }
  async generateJson(input: { user: string }) {
    this.lastUser = input.user;
    return JSON.stringify({ answer: this.answer, freshnessDisclosure: null, disclosureReason: null });
  }
}

async function journeyAndResult() {
  const t = testDeps();
  const api = makeApiHandler(t.deps);
  await api(apiEvent("POST /journeys", { body: formInput() }));
  const [record] = await t.deps.journeys.listByOwner(USER_A.sub);
  const journey: Journey = { ...record!.journey, status: "MONITORING", secondTrain: { ...record!.journey.secondTrain, destination: { code: "BSB", name: "Varanasi Jn" } } };
  const a = assessRisk({ journey, observations: [], now: t.clock.now, previousState: null, config: LIVE_ENGINE_CONFIG });
  const e = earliestAlternativeDeparture(a);
  const rules = { now: t.clock.now, earliestDeparture: e.at, interchangeCode: "PRYJ", destinationCode: "BSB", laterChangeMinutes: 30 };
  const candidates = [
    { id: "plan:12559", source: "JOURNEY_PLAN" as const, transfers: [], legs: [{ trainNumber: "12559", trainName: "Shiv Ganga Exp", from: { code: "PRYJ", name: "Prayagraj Jn" }, to: { code: "BSB", name: "Varanasi Jn" }, departure: addMinutes(e.at, 40), arrival: addMinutes(e.at, 190) }] },
    { id: "plan:11111", source: "JOURNEY_PLAN" as const, transfers: [], legs: [{ trainNumber: "11111", trainName: "Too early", from: { code: "PRYJ", name: "Prayagraj Jn" }, to: { code: "BSB", name: "Varanasi Jn" }, departure: addMinutes(e.at, -20), arrival: addMinutes(e.at, 100) }] },
  ];
  const result: RecoveryResult = {
    journeyId: journey.id, searchId: "rcv_test", trigger: "CRITICAL", searchedAt: t.clock.now, earliest: e,
    from: journey.transferStation, to: { code: "BSB", name: "Varanasi Jn" }, sources: ["JOURNEY_PLAN"], providerCalls: 1, fromCache: false,
    outcome: "FOUND", candidates, checks: evaluateCandidates(candidates, rules), freshUntil: addMinutes(t.clock.now, 30),
  };
  return { t, journey, a, result, record: record! };
}

describe("Gemini function calling over read-only backend tools", () => {
  it("runs the tools the model picks and gives their results to the answer step", async () => {
    const { t, journey, a, result } = await journeyAndResult();
    const model = new FakeToolModel([{ name: "getConnectionRisk" }, { name: "searchAlternativeItineraries" }], "If you miss it, 12559 leaves after you could be on the platform.");
    const reply = await answerQuestion({ journey, assessment: a, question: "What if I miss my connection?", model, id: "m1", now: t.clock.now, recovery: result });
    expect(reply.toolSelection).toBe("model");
    expect(reply.toolCalls).toEqual(["getConnectionRisk", "searchAlternativeItineraries"]);
    expect(model.lastUser).toContain("TOOL_RESULTS");
    expect(model.lastUser).toContain("12559");
    expect(reply.content).toContain("12559");
  });

  it("refuses an answer that names a train the backend never returned", async () => {
    const { t, journey, a, result } = await journeyAndResult();
    const model = new FakeToolModel([{ name: "searchAlternativeItineraries" }], "Take 22436 instead.");
    await expect(answerQuestion({ journey, assessment: a, question: "Any other train?", model, id: "m2", now: t.clock.now, recovery: result })).rejects.toThrow(/22436/);
  });

  it("still gives a recovery question the stored search when the model can't pick tools", async () => {
    const { t, journey, a, result } = await journeyAndResult();
    const model = new FakeToolModel(new Error("busy"), "12559 is the option the search found.");
    const reply = await answerQuestion({ journey, assessment: a, question: "Is there a backup train?", model, id: "m3", now: t.clock.now, recovery: result });
    expect(reply.toolSelection).toBe("fallback");
    expect(reply.toolCalls).toEqual(["searchAlternativeItineraries"]);
  });

  it("tools report the backend's feasibility verdict; validate re-runs the rules and can't be talked round", async () => {
    const { t, journey, a, result } = await journeyAndResult();
    const ctx = { journey, assessment: a, trains: [], recovery: result, now: t.clock.now };
    const search = runTool({ name: "searchAlternativeItineraries" }, ctx) as { options: Array<{ status: string; trains: Array<{ number: string }> }>; seatsOrTicketsChecked: boolean };
    expect(search.options[0]!.trains[0]!.number).toBe("12559");
    expect(search.options[1]!.status).toBe("NOT_FEASIBLE");
    expect(search.seatsOrTicketsChecked).toBe(false);
    expect((runTool({ name: "validateAlternativeConnection", args: { trainNumber: "11111" } }, ctx) as { status: string }).status).toBe("NOT_FEASIBLE");
    expect(runTool({ name: "validateAlternativeConnection", args: { trainNumber: "99999" } }, ctx)).toEqual({ error: "That train isn't in the stored alternatives." });
    expect((runTool({ name: "searchAlternativeItineraries" }, { ...ctx, recovery: undefined }) as { searched: boolean }).searched).toBe(false);
  });

  it("an assistant message never calls RailRadar", async () => {
    const { t, record } = await journeyAndResult();
    await t.deps.journeys.save({ ...record, journey: { ...record.journey, status: "MONITORING" } });
    const calls: string[] = [];
    t.deps.routes = { name: "FAKE", plan: async () => { calls.push("plan"); return []; }, between: async () => { calls.push("between"); return []; }, drainResponses: () => [] };
    t.deps.model = new FakeToolModel([{ name: "searchAlternativeItineraries" }], "No alternative search has run yet.");
    const mock = t.provider as unknown as { calls: unknown[] };
    const before = mock.calls.length;
    const res = await makeAiChatHandler(t.deps)(apiEvent("POST /ai/chat", { body: { journeyId: record.journey.id, message: "What are my alternatives?" } }));
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([]);
    expect(mock.calls.length).toBe(before);
  });
});
