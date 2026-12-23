import type { Question, StoredEvent } from "./store.ts";

export const toOutput = (q: Question) => ({
  id: q.id,
  status: q.status,
  ...(q.answer ? { answer: q.answer } : {}),
  channel: q.channel,
  ...(q.threadTs ? { thread_ts: q.threadTs } : {}),
});

export const toEventOutput = (e: StoredEvent) => ({
  cursor: e.cursor,
  type: e.type,
  ...(e.type === "action" ? { source: e.source } : {}),
  ...(e.channel === undefined ? {} : { channel: e.channel }),
  ...(e.threadTs === undefined ? {} : { thread_ts: e.threadTs }),
  ...(e.type === "action" && e.messageTs !== undefined ? { message_ts: e.messageTs } : {}),
  user: e.user,
  ...(e.type === "action" ? { action: e.action } : {}),
  ...(e.type !== "action" && e.text !== undefined ? { text: e.text } : {}),
  at: e.at,
});
