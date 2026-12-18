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
  channel: e.channel,
  thread_ts: e.threadTs,
  user: e.user,
  ...(e.text === undefined ? {} : { text: e.text }),
  at: e.at,
});
