"use client";

import { useSyncExternalStore } from "react";
import { getApi } from "@/services/api";
import type { ChatMessage } from "@/types/api";

/**
 * Conversations per journey, shared by the floating panel and the assistant
 * page so a question asked in one shows up in the other. Kept in memory for
 * the session only: chats are not stored.
 */
interface ChatState {
  threads: Record<string, ChatMessage[]>;
  pending: Record<string, boolean>;
  errors: Record<string, string | undefined>;
  /** Replies still to be revealed word by word. */
  streaming: Record<string, boolean>;
}

let state: ChatState = { threads: {}, pending: {}, errors: {}, streaming: {} };
const listeners = new Set<() => void>();
const set = (next: Partial<ChatState>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

export function useChat(): ChatState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

export function finishStreaming(id: string) {
  if (!state.streaming[id]) return;
  const streaming = { ...state.streaming };
  delete streaming[id];
  set({ streaming });
}

export async function sendChat(journeyId: string, text: string) {
  const content = text.trim();
  if (!content || state.pending[journeyId]) return;
  const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: "user", content, createdAt: new Date().toISOString() };
  set({
    threads: { ...state.threads, [journeyId]: [...(state.threads[journeyId] ?? []), userMsg] },
    pending: { ...state.pending, [journeyId]: true },
    errors: { ...state.errors, [journeyId]: undefined },
  });
  try {
    const reply = await (await getApi()).chat(journeyId, content);
    set({
      threads: { ...state.threads, [journeyId]: [...(state.threads[journeyId] ?? []), reply] },
      streaming: { ...state.streaming, [reply.id]: true },
    });
  } catch (e) {
    set({ errors: { ...state.errors, [journeyId]: e instanceof Error ? e.message : "The assistant couldn't answer. Try again." } });
  } finally {
    set({ pending: { ...state.pending, [journeyId]: false } });
  }
}

export function clearChat(journeyId: string) {
  const threads = { ...state.threads };
  delete threads[journeyId];
  set({ threads });
}
