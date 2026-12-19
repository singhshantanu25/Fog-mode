import { describe, expect, it } from "vitest";
import { assessRisk, classifyQuestion, type DisclosureContext, type TrainDataStatus } from "@fog-mode/shared";
import { answerQuestion } from "../src/ai/assistant";
import { LIVE_ENGINE_CONFIG } from "../src/domain/live-config";
import { makeApiHandler } from "../src/handlers/api";
import { makeAiChatHandler } from "../src/handlers/ai-chat";
import { FakeModel, apiEvent, formInput, testDeps } from "./helpers";

/**
 * The assistant mentions old railway data only when it matters to the
 * question, once per conversation per update. FakeModel stands in for
 * Gemini and records exactly what it was shown.
 */

const NOW = "2026-12-20T03:00:00.000Z"; // 08:30 IST

async function setup() {
  const model = new FakeModel();
  const t = testDeps({ model });
  const created = JSON.parse((await makeApiHandler(t.deps)(apiEvent("POST /journeys", { body: formInput() }))).body!).data;
  const journey = (await t.deps.journeys.get(created.id))!.journey;
  const assessment = assessRisk({ journey, observations: [], now: NOW, previousState: null, config: LIVE_ENGINE_CONFIG });
  return { model, t, journey, assessment };
}

const stale = (over: Partial<TrainDataStatus> = {}): TrainDataStatus => ({
  role: "FIRST", trainNumber: "12417", providerUpdatedAt: "2026-12-20T02:12:00.000Z", lastFetchedAt: NOW, ageMinutes: 48,
  freshness: "STALE", monitoringStatus: "ACTIVE", delayMinutes: 22, currentLocation: { stationCode: "CNB", stationName: "Kanpur Central", status: "DEPARTED" },
  observationVersion: "2026-12-20T02:12:00.000Z", ...over,
});
const fresh = (over: Partial<TrainDataStatus> = {}): TrainDataStatus => ({
  role: "SECOND", trainNumber: "15159", providerUpdatedAt: "2026-12-20T02:58:00.000Z", lastFetchedAt: NOW, ageMinutes: 2,
  freshness: "FRESH", monitoringStatus: "ACTIVE", delayMinutes: 0, observationVersion: "2026-12-20T02:58:00.000Z", ...over,
});

/** What the fake model saw. */
function seen(model: FakeModel) {
  const note = JSON.parse(model.lastUser.split("FRESHNESS_NOTE:\n")[1]!.split("\nFACTS:")[0]!);
  const facts = JSON.parse(model.lastUser.split("FACTS:\n")[1]!.split("\n\nPASSENGER QUESTION")[0]!);
  return { note, facts };
}

async function ask(s: Awaited<ReturnType<typeof setup>>, question: string, trains: TrainDataStatus[], context?: DisclosureContext) {
  return answerQuestion({ journey: s.journey, assessment: s.assessment, question, model: s.model, id: "msg_1", now: NOW, trains, context, config: LIVE_ENGINE_CONFIG });
}

describe("assistant data-freshness disclosure", () => {
  it("1. 'what does connection buffer mean?' gets no stale-data disclaimer, even with stale data and a model that tries", async () => {
    const s = await setup();
    s.model.reply = JSON.stringify({ answer: "Connection buffer is your spare time after the change.", freshnessDisclosure: "Data is stale.", disclosureReason: "x" });
    const r = await ask(s, "What does connection buffer mean?", [stale(), fresh()]);
    expect(r.questionKind).toBe("GENERAL");
    expect(r.freshnessDisclosure).toBeNull();
    const { note, facts } = seen(s.model);
    expect(note).toEqual({ mention: false });
    expect(JSON.stringify(facts)).not.toMatch(/"riskState"|dataAge|lastReported|STALE/);
    expect(facts.glossary.connectionBuffer).toMatch(/safety margin/);
    expect(r.cards).toEqual([]);
  });

  it("2. 'how do I change my journey?' gets no disclaimer", async () => {
    const s = await setup();
    const r = await ask(s, "How do I change my journey?", [stale()]);
    expect(r.questionKind).toBe("GENERAL");
    expect(r.freshnessDisclosure).toBeNull();
    expect(seen(s.model).note.mention).toBe(false);
  });

  it("3. 'what is my boarding station?' is answered from the saved journey, with no disclaimer", async () => {
    const s = await setup();
    const r = await ask(s, "What is my boarding station?", [stale()]);
    expect(r.questionKind).toBe("JOURNEY_DETAILS");
    expect(r.freshnessDisclosure).toBeNull();
    expect(seen(s.model).facts.journey.boardingStation).toBe(s.journey.firstTrain.boardingStation.name);
  });

  it("4. 'where is my train?' with old data says when the last position was reported", async () => {
    const s = await setup();
    s.model.reply = JSON.stringify({ answer: "As of 07:42 the train had left Kanpur Central, 22 min late.", freshnessDisclosure: null, disclosureReason: null });
    const r = await ask(s, "Where is my train right now?", [stale(), fresh()]);
    expect(r.questionKind).toBe("TRAIN_STATUS");
    expect(r.freshnessDisclosure).toBe("The last update for train 12417 came at 07:42, 48 min ago; there's nothing newer yet.");
    const { note, facts } = seen(s.model);
    expect(note).toMatchObject({ mention: true, level: "full" });
    expect(facts.trains[0].liveData).toEqual({ lastReportedIST: "07:42", delayMinutes: 22, lastKnownPosition: "departed Kanpur Central", runStatus: null });
  });

  it("5. 'is my connection safe?' explains the uncertainty briefly and gives the engine's uncertain flag", async () => {
    const s = await setup();
    const r = await ask(s, "Is my connection safe?", [stale(), fresh()]);
    expect(r.questionKind).toBe("CONNECTION_SAFETY");
    expect(r.freshnessDisclosure).toMatch(/12417/);
    const { facts } = seen(s.model);
    expect(facts.riskUncertain).toBe(s.assessment.uncertain);
    expect(facts).toHaveProperty("riskState");
    expect(s.model.lastSystem).toMatch(/Never call a connection safe or certain when riskUncertain is true/);
  });

  it("6. a general question after the disclosure doesn't repeat it", async () => {
    const s = await setup();
    const first = await ask(s, "Where is my train?", [stale(), fresh()]);
    const next = await ask(s, "What does connection buffer mean?", [stale(), fresh()], first.context);
    expect(next.freshnessDisclosure).toBeNull();
    expect(next.context.trains["12417"]).toBeDefined(); // still remembered for later status questions
  });

  it("7. a newer (but still old) observation is disclosed afresh", async () => {
    const s = await setup();
    const first = await ask(s, "Where is my train?", [stale(), fresh()]);
    const newer = stale({ providerUpdatedAt: "2026-12-20T02:25:00.000Z", observationVersion: "2026-12-20T02:25:00.000Z", ageMinutes: 35 });
    const next = await ask(s, "Where is my train?", [newer, fresh()], first.context);
    expect(next.freshnessDisclosure).toMatch(/came at 07:55, 35 min ago/);
    expect(next.context.trains["12417"]!.version).toBe("2026-12-20T02:25:00.000Z");
  });

  it("8. once the data is fresh again, the old warning stops", async () => {
    const s = await setup();
    const first = await ask(s, "Where is my train?", [stale(), fresh()]);
    const nowFresh = fresh({ role: "FIRST", trainNumber: "12417", providerUpdatedAt: "2026-12-20T02:59:00.000Z", observationVersion: "2026-12-20T02:59:00.000Z", ageMinutes: 1 });
    const next = await ask(s, "Where is my train?", [nowFresh, fresh()], first.context);
    expect(next.freshnessDisclosure).toBeNull();
    expect(next.context.trains["12417"]).toBeUndefined();
  });

  it("9. a question about the other train uses that train's own freshness", async () => {
    const s = await setup();
    const aboutSecond = await ask(s, "Is my connecting train running late?", [stale(), fresh()]);
    expect(aboutSecond.freshnessDisclosure).toBeNull(); // 15159's data is fresh
    const aboutSecondMissing = await ask(s, "Is the connecting train 15159 running late?", [stale(), fresh({ providerUpdatedAt: undefined, observationVersion: undefined, ageMinutes: null, freshness: "UNAVAILABLE" })]);
    expect(aboutSecondMissing.freshnessDisclosure).toBe("RailRadar hasn't sent a live update for connecting train 15159 yet, so its times are from the timetable.");
  });

  it("10. asked for status again with the same old update: a brief reminder of the last known one, nothing invented", async () => {
    const s = await setup();
    const first = await ask(s, "Where is my train?", [stale(), fresh()]);
    const again = await ask(s, "Any update on where my train is?", [stale({ ageMinutes: 52 }), fresh()], first.context);
    expect(again.freshnessDisclosure).toBe("Still nothing newer than 07:42 for train 12417.");
    expect(seen(s.model).note.level).toBe("brief");
    expect(seen(s.model).facts.trains[0].liveData.lastKnownPosition).toBe("departed Kanpur Central");
  });

  it("classifies the spec's example questions", () => {
    expect(classifyQuestion("How does Fog Mode work?")).toBe("GENERAL");
    expect(classifyQuestion("Explain the railway risk calculation")).toBe("GENERAL");
    expect(classifyQuestion("How can I use this application?")).toBe("GENERAL");
    expect(classifyQuestion("Which train am I taking?")).toBe("JOURNEY_DETAILS");
    expect(classifyQuestion("What is my interchange station?")).toBe("JOURNEY_DETAILS");
    expect(classifyQuestion("How much transfer time is estimated?")).toBe("JOURNEY_DETAILS");
    expect(classifyQuestion("How delayed is my train?")).toBe("TRAIN_STATUS");
    expect(classifyQuestion("When will it reach the interchange?")).toBe("TRAIN_STATUS");
    expect(classifyQuestion("What is the latest train status?")).toBe("TRAIN_STATUS");
    expect(classifyQuestion("Will I catch my connecting train?")).toBe("CONNECTION_SAFETY");
    expect(classifyQuestion("Should I be worried?")).toBe("CONNECTION_SAFETY");
    expect(classifyQuestion("How much time do I have?")).toBe("CONNECTION_SAFETY");
  });

  it("round-trips the conversation context through POST /ai/chat", async () => {
    const s = await setup();
    const chat = makeAiChatHandler(s.t.deps);
    const one = JSON.parse((await chat(apiEvent("POST /ai/chat", { body: { journeyId: s.journey.id, message: "What does connection buffer mean?" } }))).body!).data;
    expect(one.freshnessDisclosure).toBeNull();
    expect(one.context).toEqual({ journeyId: s.journey.id, trains: {} });
    const two = await chat(apiEvent("POST /ai/chat", { body: { journeyId: s.journey.id, message: "Will I make it?", context: one.context } }));
    expect(two.statusCode).toBe(200);
    // No live data yet: the first train's arrival is from the timetable, which matters to "will I make it".
    expect(JSON.parse(two.body!).data.freshnessDisclosure).toMatch(/12417/);
    const bad = await chat(apiEvent("POST /ai/chat", { body: { journeyId: s.journey.id, message: "Hi", context: { journeyId: "x", trains: { "12417": { freshness: "LIVE!!" } } } } }));
    expect(bad.statusCode).toBe(422);
  });
});
