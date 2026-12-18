import type { SessionApi } from "./slack-api.ts";

export interface SessionTarget {
  channel: string;
  threadTs: string;
}

export const SESSION_STATUSES = ["processing", "active", "suspended", "closed"] as const;

export const startSession = async (
  api: SessionApi,
  input: { channel: string; title: string; user?: string },
): Promise<SessionTarget> => {
  const root = await api.postMessage({ channel: input.channel, text: input.title, blocks: [] });
  const target = { channel: root.channel, threadTs: root.ts };
  const initiator = input.user ?? (input.channel.startsWith("U") ? input.channel : undefined);
  await api.setSessionStatus({ ...target, status: "active", title: input.title, initiator });
  return target;
};

export const setSessionStatus = async (api: SessionApi, target: SessionTarget, status: string) => {
  if (!(SESSION_STATUSES as readonly string[]).includes(status)) {
    throw new Error(`status must be one of ${SESSION_STATUSES.join(", ")}`);
  }
  await api.setSessionStatus({ ...target, status });
};

export const renameSession = (api: SessionApi, target: SessionTarget, title: string) =>
  api.renameSession({ ...target, title });
