"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowUp, Bot, Clock, FlaskConical, RotateCcw, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { clearChat, finishStreaming, sendChat, useChat } from "@/lib/chat-store";
import { cn } from "@/lib/utils";
import type { AnswerCard, ChatMessage } from "@/types/api";

export const SUGGESTIONS = [
  "Will I catch my next train?",
  "Why is my connection at risk?",
  "Has my platform changed?",
  "What should I do now?",
  "What happens if the delay increases?",
  "What are my alternatives?",
];

const CARD_TONE: Record<NonNullable<AnswerCard["tone"]>, string> = {
  clear: "text-clear border-lamp-green/30",
  watch: "text-watch border-lamp-yellow/30",
  risk: "text-risk border-lamp-amber/30",
  critical: "text-critical border-lamp-red/35",
  neutral: "text-foreground border-border-strong",
};

/** Reveals an answer a few words at a time, like a streamed reply. */
function StreamedText({ id, text, live }: { id: string; text: string; live: boolean }) {
  const reduce = useReducedMotion();
  const words = text.split(/(\s+)/);
  const [count, setCount] = useState(live && !reduce ? 0 : words.length);
  useEffect(() => {
    if (!live || reduce) {
      setCount(words.length);
      finishStreaming(id);
      return;
    }
    let n = 0;
    const timer = window.setInterval(() => {
      n += 3;
      setCount(n);
      if (n >= words.length) {
        window.clearInterval(timer);
        finishStreaming(id);
      }
    }, 28);
    return () => window.clearInterval(timer);
    // Only start once per message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const done = count >= words.length;
  return (
    <p className="whitespace-pre-line">
      {words.slice(0, count).join("")}
      {!done ? <span aria-hidden className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-volt" /> : null}
    </p>
  );
}

function Message({ m, streaming }: { m: ChatMessage; streaming: boolean }) {
  const mine = m.role === "user";
  return (
    <motion.li
      initial={{ opacity: 0, y: 10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 420, damping: 32 }}
      className={cn("flex gap-2.5", mine ? "justify-end" : "justify-start")}
    >
      {!mine ? (
        <span className="mt-1 grid size-7 shrink-0 place-items-center rounded-full bg-volt/15 text-volt">
          <Bot className="size-4" />
        </span>
      ) : null}
      <div className={cn("min-w-0", mine ? "max-w-[85%]" : "max-w-[92%] flex-1")}>
        <div
          className={cn(
            "rounded-2xl px-4 py-2.5 text-[0.9375rem] leading-relaxed",
            mine ? "rounded-br-md bg-primary text-white" : "rounded-bl-md border border-border bg-navy-800",
          )}
        >
          {mine ? <p className="whitespace-pre-line">{m.content}</p> : <StreamedText id={m.id} text={m.content} live={streaming} />}
        </div>
        {!mine && m.freshnessDisclosure && !streaming ? (
          // Only when old railway data matters to this answer; never appended to the answer text.
          <p className="mt-1.5 flex items-start gap-1.5 px-1 text-xs text-muted-foreground">
            <Clock className="mt-0.5 size-3 shrink-0" aria-hidden />
            <span>{m.freshnessDisclosure}</span>
          </p>
        ) : null}
        {!mine ? (
          <AnimatePresence>
            {!streaming ? (
              <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
                {m.cards?.length ? (
                  <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {m.cards.map((c, i) => (
                      <motion.li
                        key={c.label}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: i * 0.06 }}
                        className={cn("rounded-xl border bg-navy-900/70 px-3 py-2", CARD_TONE[c.tone ?? "neutral"])}
                      >
                        <p className="text-[11px] text-muted-foreground">{c.label}</p>
                        <p className="font-mono text-base font-bold tabular">{c.value}</p>
                        {c.note ? <p className="truncate text-[11px] text-muted-foreground">{c.note}</p> : null}
                      </motion.li>
                    ))}
                  </ul>
                ) : null}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1 rounded-full bg-demo-tint px-2 py-0.5 font-semibold text-demo">
                    <FlaskConical className="size-3" />
                    {m.source === "ai" ? "AI answer" : "Mock answer, not AI"}
                  </span>
                  {m.grounding?.length ? (
                    <details className="group">
                      <summary className="cursor-pointer list-none text-link hover:underline [&::-webkit-details-marker]:hidden">
                        <span className="group-open:hidden">Show the data this used</span>
                        <span className="hidden group-open:inline">Hide the data</span>
                      </summary>
                      <ul className="mt-1.5 flex flex-col gap-0.5 rounded-lg border border-border bg-navy-950/60 p-2">
                        {m.grounding.map((g) => (
                          <li key={g} className="font-mono text-[11px] tabular">
                            {g}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        ) : null}
      </div>
    </motion.li>
  );
}

function Typing() {
  return (
    <motion.li initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex gap-2.5" aria-label="Assistant is typing">
      <span className="mt-1 grid size-7 shrink-0 place-items-center rounded-full bg-volt/15 text-volt">
        <Bot className="size-4" />
      </span>
      <span className="inline-flex items-center gap-1 rounded-2xl rounded-bl-md border border-border bg-navy-800 px-4 py-3.5">
        {[0, 1, 2].map((i) => (
          <motion.span
            key={i}
            className="size-1.5 rounded-full bg-muted-foreground"
            animate={{ opacity: [0.3, 1, 0.3], y: [0, -3, 0] }}
            transition={{ duration: 1, repeat: Infinity, delay: i * 0.15 }}
          />
        ))}
      </span>
    </motion.li>
  );
}

/** The conversation body and composer, used by the panel and the page. */
export function Chat({ journeyId, compact }: { journeyId: string; compact?: boolean }) {
  const chat = useChat();
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const messages = chat.threads[journeyId] ?? [];
  const pending = Boolean(chat.pending[journeyId]);
  const error = chat.errors[journeyId];
  const streamingAny = messages.some((m) => chat.streaming[m.id]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length, pending]);

  // Keep following the text while it streams in.
  useEffect(() => {
    if (!streamingAny) return;
    const id = window.setInterval(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }, 120);
    return () => window.clearInterval(id);
  }, [streamingAny]);

  const send = (text: string) => {
    if (!text.trim() || pending) return;
    setDraft("");
    void sendChat(journeyId, text);
  };

  const quiet = compact && messages.length === 0 && !pending && !error;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={listRef} className={cn("min-h-0 flex-1 overflow-y-auto scrollbar-thin px-4 py-4", compact && "max-h-[260px]", quiet && "hidden")}>
        {messages.length === 0 ? (
          <div className="mx-auto flex max-w-sm flex-col items-center py-6 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-volt/15 text-volt">
              <Sparkles className="size-5" />
            </span>
            <p className="mt-3 text-base font-semibold">Ask about this connection</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Answers explain Fog Mode&apos;s own estimate. The assistant never makes up delays, platforms or trains.
            </p>
          </div>
        ) : null}
        <ol className="flex flex-col gap-4" aria-live="polite">
          {messages.map((m) => (
            <Message key={m.id} m={m} streaming={Boolean(chat.streaming[m.id])} />
          ))}
          <AnimatePresence>{pending ? <Typing key="typing" /> : null}</AnimatePresence>
        </ol>
        {error ? (
          <p role="alert" className="mt-3 rounded-lg bg-critical-tint px-3 py-2 text-sm text-critical">
            {error}
          </p>
        ) : null}
      </div>

      <div className={cn(compact ? "px-5 pb-5 pt-3" : "border-t border-border p-3")}>
        <div className={cn("mb-2 flex gap-1.5 overflow-x-auto pb-1 scrollbar-thin", compact && "hidden")}>
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              disabled={pending}
              onClick={() => send(s)}
              className="h-8 shrink-0 cursor-pointer rounded-full border border-border-strong bg-navy-900 px-3 text-sm transition hover:border-volt/50 hover:bg-surface-hover active:scale-95 disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send(draft);
          }}
          className={cn("flex items-end gap-2", compact && "relative")}
        >
          <label htmlFor={`ask-${compact ? "panel" : "page"}`} className="sr-only">
            Ask a question
          </label>
          <Textarea
            id={`ask-${compact ? "panel" : "page"}`}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(draft);
              }
            }}
            placeholder={compact ? "Ask about your journey, delays, or connection..." : "Ask about timing, platforms or what to do"}
            className={cn("max-h-32 resize-none", compact ? "min-h-[50px] rounded-lg bg-white py-3.5 pl-4 pr-12 text-[0.95rem]" : "min-h-10 py-2")}
          />
          {compact ? (
            <button
              type="submit"
              disabled={!draft.trim() || pending}
              aria-label="Send question"
              className="absolute bottom-2.5 right-2.5 grid size-8 cursor-pointer place-items-center rounded-md text-charcoal-800 transition hover:bg-surface-hover disabled:cursor-default disabled:opacity-60"
            >
              <Send className="size-5" strokeWidth={1.6} />
            </button>
          ) : (
            <Button type="submit" size="icon" disabled={!draft.trim() || pending} aria-label="Send question">
              <ArrowUp />
            </Button>
          )}
        </form>
        {messages.length ? (
          <button
            type="button"
            onClick={() => clearChat(journeyId)}
            className="mt-2 inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground transition hover:text-foreground"
          >
            <RotateCcw className="size-3" /> Clear this conversation
          </button>
        ) : null}
      </div>
    </div>
  );
}
