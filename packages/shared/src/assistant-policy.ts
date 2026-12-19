import type { DataFreshness, TrainDataStatus } from "./data-freshness";

/**
 * When the travel assistant should mention how old the railway data is.
 *
 * The answer to "what does connection buffer mean?" doesn't depend on live
 * data, so it carries no warning. "Where is my train?" does, so if the data
 * is old the passenger is told once, briefly, with the time of the last
 * update. The conversation remembers what it has already said, so a
 * follow-up question doesn't repeat the same warning; a new update, or the
 * data getting much older, resets that.
 *
 * Deterministic and shared by the live assistant and the demo's mock one.
 */

export type QuestionKind =
  /** How the app works, definitions, how to change things. */
  | "GENERAL"
  /** Saved journey facts: trains, stations, scheduled times, transfer time. */
  | "JOURNEY_DETAILS"
  /** Where is the train, how late, when will it arrive. */
  | "TRAIN_STATUS"
  /** Will I make it, is it safe, how much time do I have. */
  | "CONNECTION_SAFETY";

const SAFETY = /(what if|what happens if|more (minutes )?late|further delay|catch|make it|make my|miss|safe|worr|risk|enough time|how much time|time do i have|spare|will i\b|chance|feasible|possible|connection (ok|fine|alright))/;
const STATUS = /(\bstatus\b|where is|where's|where (my|the) train|any (update|news)|update on|location|right now|currently|current status|latest status|running late|running status|how (late|delayed)|delay(ed)?\b|on time|when will|reach|arriv(e|al) (at|in)|eta|has it (left|departed|arrived)|left yet|departed|cancel|divert|platform (now|change))/;
const DETAILS = /(boarding|which train|my train(s)?\b|interchange|change station|change at|transfer time|how long.*(change|transfer|walk)|scheduled|timetable|what time does|departure time|destination|platform)/;
const GENERAL = /(how does|how do i|what is|what's|what does|meaning|mean\b|explain (the|how)|use this|change my journey|edit|delete|settings|notification|alert(s)? work|fog mode)/;

/** Which kind of question this is. Safety beats status beats details beats general. */
export function classifyQuestion(question: string): QuestionKind {
  const q = question.toLowerCase();
  // How the app works or how to use it, even when it says "my": "How do I change my journey?"
  if (/(how (do|can|should) i (change|edit|update|delete|remove|add|use|turn|set|cancel)|(change|edit|update|cancel) my journey|how (does|do) (fog mode|this app|the app|it|this) work|explain (the|how)|how is .* (calculated|worked out)|calculation)/.test(q)) return "GENERAL";
  // "What does connection buffer mean?" is a definition even though it names the buffer.
  if (/(what (is|does)|what's|meaning|mean\b|define|definition)/.test(q) && !/(\bmy\b|right now|currently|what if|latest|status|delay|late\b|where)/.test(q)) return "GENERAL";
  if (SAFETY.test(q)) return "CONNECTION_SAFETY";
  if (STATUS.test(q)) return "TRAIN_STATUS";
  if (DETAILS.test(q)) return "JOURNEY_DETAILS";
  if (GENERAL.test(q)) return "GENERAL";
  return "GENERAL";
}

/** Which of the journey's trains a question is about. */
export function trainsAsked(question: string, first: string, second: string): Array<"FIRST" | "SECOND"> {
  const q = question.toLowerCase();
  const out: Array<"FIRST" | "SECOND"> = [];
  if (q.includes(first) || /(first train|my train\b|this train|arriving train)/.test(q)) out.push("FIRST");
  if (q.includes(second) || /(connecting|second train|next train|onward|other train)/.test(q)) out.push("SECOND");
  return out.length ? out : ["FIRST"];
}

/** What the conversation has already been told about each train's data. Kept by the client, sent back each turn. */
export interface DisclosureContext {
  journeyId: string;
  trains: Record<string, { version?: string; freshness: DataFreshness; ageMinutes: number | null; disclosedAt: string }>;
}

export interface DisclosureDecision {
  kind: QuestionKind;
  /** Trains whose freshness the answer should mention. Empty: say nothing about data age. */
  mention: Array<{
    role: "FIRST" | "SECOND";
    trainNumber: string;
    freshness: DataFreshness;
    ageMinutes: number | null;
    providerUpdatedAt?: string;
    /** "full" the first time; "brief" when this same update was already explained. */
    level: "full" | "brief";
  }>;
  /** Why, for logs and the response. */
  reason: string | null;
  context: DisclosureContext;
}

const LIMITED: DataFreshness[] = ["STALE", "UNAVAILABLE"];

/**
 * Decide what to say about data age for one question.
 *
 * - GENERAL and JOURNEY_DETAILS: nothing.
 * - TRAIN_STATUS: the trains asked about, when their data is STALE or
 *   UNAVAILABLE. Asked again about the same old update: a brief reminder,
 *   because the passenger asked for current status.
 * - CONNECTION_SAFETY: the first train when its data is limited or the
 *   engine marked the result uncertain; the connecting train when its data
 *   is limited and it hasn't been said before in this conversation.
 */
export function decideDisclosure(input: {
  question: string;
  journeyId: string;
  trains: TrainDataStatus[];
  /** The engine's uncertain flag for the current assessment. */
  uncertain: boolean;
  context?: DisclosureContext;
  now: string;
}): DisclosureDecision {
  const kind = classifyQuestion(input.question);
  const prior = input.context && input.context.journeyId === input.journeyId ? input.context : { journeyId: input.journeyId, trains: {} };
  const ctx: DisclosureContext = { journeyId: input.journeyId, trains: { ...prior.trains } };
  const byRole = new Map(input.trains.map((t) => [t.role, t] as const));
  const first = byRole.get("FIRST");
  const second = byRole.get("SECOND");

  // A train whose data is fresh again forgets the old warning.
  for (const t of input.trains) {
    const seen = ctx.trains[t.trainNumber];
    if (seen && !LIMITED.includes(t.freshness)) delete ctx.trains[t.trainNumber];
  }

  const candidates: TrainDataStatus[] = [];
  if (kind === "TRAIN_STATUS") {
    const asked = trainsAsked(input.question, first?.trainNumber ?? "", second?.trainNumber ?? "");
    for (const r of asked) {
      const t = byRole.get(r);
      if (t && LIMITED.includes(t.freshness)) candidates.push(t);
    }
  } else if (kind === "CONNECTION_SAFETY") {
    if (first && (LIMITED.includes(first.freshness) || input.uncertain)) candidates.push(first);
    if (second && LIMITED.includes(second.freshness) && !sameAsDisclosed(ctx, second)) candidates.push(second);
  }

  const mention: DisclosureDecision["mention"] = candidates.map((t) => {
    const level: "full" | "brief" = sameAsDisclosed(ctx, t) ? "brief" : "full";
    ctx.trains[t.trainNumber] = { version: t.observationVersion, freshness: t.freshness, ageMinutes: t.ageMinutes, disclosedAt: input.now };
    return { role: t.role, trainNumber: t.trainNumber, freshness: t.freshness, ageMinutes: t.ageMinutes, providerUpdatedAt: t.providerUpdatedAt, level };
  });
  const reason = mention.length
    ? kind === "TRAIN_STATUS"
      ? "The question is about current train status and the latest update is old or missing."
      : "The connection estimate depends on train data that is old or missing."
    : null;
  return { kind, mention, reason, context: ctx };
}

/**
 * True when this exact update was already explained in this conversation
 * and hasn't got materially older since (another 30 minutes, or a move from
 * STALE to UNAVAILABLE, counts as material).
 */
function sameAsDisclosed(ctx: DisclosureContext, t: TrainDataStatus): boolean {
  const seen = ctx.trains[t.trainNumber];
  if (!seen) return false;
  if (seen.version !== t.observationVersion) return false;
  if (seen.freshness !== t.freshness) return false;
  if (seen.ageMinutes !== null && t.ageMinutes !== null && t.ageMinutes - seen.ageMinutes >= 30) return false;
  return true;
}
