import type { BlockActionsPayload } from "./questions.ts";
import type { ActionEvent, AgentEvent, StoredEvent, Store, ThreadEvent } from "./store.ts";

export interface SlackEvent {
  type?: string;
  subtype?: string;
  bot_id?: string;
  channel?: string;
  channel_type?: string;
  user?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
}

export const toAgentEvent = (event: SlackEvent): ThreadEvent | undefined => {
  if (!event.channel || !event.user) return undefined;
  if (event.type === "agent_session_stopped") {
    if (!event.thread_ts) return undefined;
    return { type: "stopped", channel: event.channel, threadTs: event.thread_ts, user: event.user };
  }
  const isMessage = event.type === "app_mention" || (event.type === "message" && event.channel_type === "im");
  if (!isMessage || event.bot_id || event.subtype) return undefined;
  const threadTs = event.thread_ts ?? event.ts;
  if (!threadTs) return undefined;
  return { type: "message", channel: event.channel, threadTs, user: event.user, text: event.text ?? "" };
};

export const toActionEvent = (payload: BlockActionsPayload): ActionEvent | undefined => {
  const action = payload.actions[0];
  if (!action) return undefined;
  const clicked = { user: payload.user.id, action: { ...action } };
  if (payload.view?.type === "home") return { type: "action", source: "home", ...clicked };
  const { channel_id: channel, message_ts: messageTs } = payload.container ?? {};
  if (!channel || !messageTs) return undefined;
  return { type: "action", source: "message", channel, threadTs: payload.message?.thread_ts, messageTs, ...clicked };
};

export class Events {
  private store: Store;
  private allowedUsers: Set<string>;
  private subscribers = new Set<(event: StoredEvent) => void>();

  constructor(deps: { store: Store; allowedUsers: string[] }) {
    this.store = deps.store;
    this.allowedUsers = new Set(deps.allowedUsers);
  }

  handle(raw: SlackEvent): void {
    this.record(toAgentEvent(raw));
  }

  handleAction(payload: BlockActionsPayload): void {
    this.record(toActionEvent(payload));
  }

  private record(event: AgentEvent | undefined): void {
    if (!event || !this.allowedUsers.has(event.user)) return;
    const { cursor } = this.store.addEvent(event);
    const stored = this.store.listEvents(cursor - 1, 1)[0];
    if (!stored) return;
    for (const subscriber of [...this.subscribers]) subscriber(stored);
  }

  latestCursor(): number {
    return this.store.latestCursor();
  }

  list(since: number): StoredEvent[] {
    return this.store.listEvents(since);
  }

  subscribe(subscriber: (event: StoredEvent) => void): () => void {
    this.subscribers.add(subscriber);
    return () => this.subscribers.delete(subscriber);
  }

  async wait(since: number, timeoutMs: number): Promise<StoredEvent[]> {
    const ready = this.list(since);
    if (ready.length > 0) return ready;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      const unsubscribe = this.subscribe(done);
    });
    return this.list(since);
  }
}
