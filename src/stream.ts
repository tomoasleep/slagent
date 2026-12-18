import type { SessionTarget } from "./session.ts";
import type { SessionApi } from "./slack-api.ts";

export interface StreamOptions {
  flushMs?: number;
  maxStreamMs?: number;
  status?: string;
}

export const streamText = async (
  api: SessionApi,
  target: SessionTarget,
  input: AsyncIterable<string>,
  { flushMs = 500, maxStreamMs = 9 * 60_000, status }: StreamOptions = {},
) => {
  const { channel } = target;
  let buffer = "";
  let current: { ts: string; startedAt: number } | undefined;
  let timer: NodeJS.Timeout | undefined;
  let sending = Promise.resolve();

  const send = async (text: string) => {
    if (current && Date.now() - current.startedAt >= maxStreamMs) {
      await api.stopStream({ channel, ts: current.ts });
      current = undefined;
    }
    if (current) {
      await api.appendStream({ channel, ts: current.ts, text });
    } else {
      const { ts } = await api.startStream({ ...target, text });
      current = { ts, startedAt: Date.now() };
    }
  };

  const flush = (all: boolean) => {
    const cut = all ? buffer.length : buffer.lastIndexOf("\n") + 1;
    if (cut === 0) return;
    const text = buffer.slice(0, cut);
    buffer = buffer.slice(cut);
    sending = sending.then(() => send(text));
    sending.catch(() => {});
  };

  for await (const chunk of input) {
    buffer += chunk;
    if (!timer && buffer.includes("\n")) {
      timer = setTimeout(() => {
        timer = undefined;
        flush(false);
      }, flushMs);
    }
  }
  clearTimeout(timer);
  flush(true);
  await sending;
  if (current) await api.stopStream({ channel, ts: current.ts, ...(status ? { status } : {}) });
};
