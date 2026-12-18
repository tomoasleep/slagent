import type { Question } from "./store.ts";

export const toOutput = (q: Question) => ({
  id: q.id,
  status: q.status,
  ...(q.answer ? { answer: q.answer } : {}),
  channel: q.channel,
  ...(q.threadTs ? { thread_ts: q.threadTs } : {}),
});
