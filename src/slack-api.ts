import { WebClient } from "@slack/web-api";

type PostMessage = (msg: {
  channel: string;
  threadTs?: string;
  text: string;
  blocks: unknown[];
}) => Promise<{ ts: string; channel: string }>;

export interface SlackApi {
  postMessage: PostMessage;
  updateMessage(msg: { channel: string; ts: string; text: string; blocks: unknown[] }): Promise<void>;
  openView(args: { triggerId: string; view: unknown }): Promise<void>;
}

export interface SessionApi {
  postMessage: PostMessage;
  setSessionStatus(args: {
    channel: string;
    threadTs: string;
    status: string;
    title?: string;
    initiator?: string;
  }): Promise<void>;
  renameSession(args: { channel: string; threadTs: string; title: string }): Promise<void>;
  startStream(args: { channel: string; threadTs: string; text: string }): Promise<{ ts: string }>;
  appendStream(args: { channel: string; ts: string; text: string }): Promise<void>;
  stopStream(args: { channel: string; ts: string; status?: string }): Promise<void>;
}

export class WebSlackApi implements SlackApi, SessionApi {
  private client: WebClient;

  constructor(token: string) {
    this.client = new WebClient(token);
  }

  async postMessage(msg: { channel: string; threadTs?: string; text: string; blocks: unknown[] }) {
    const res = await this.client.chat.postMessage({
      channel: msg.channel,
      thread_ts: msg.threadTs,
      text: msg.text,
      blocks: msg.blocks.length > 0 ? (msg.blocks as never) : undefined,
    });
    if (!res.ts || !res.channel) throw new Error("chat.postMessage returned no ts or channel");
    return { ts: res.ts, channel: res.channel };
  }

  async updateMessage(msg: { channel: string; ts: string; text: string; blocks: unknown[] }) {
    await this.client.chat.update({ channel: msg.channel, ts: msg.ts, text: msg.text, blocks: msg.blocks as never });
  }

  async openView(args: { triggerId: string; view: unknown }) {
    await this.client.views.open({ trigger_id: args.triggerId, view: args.view as never });
  }

  async publishHome(args: { user: string; blocks: unknown[] }) {
    await this.client.views.publish({ user_id: args.user, view: { type: "home", blocks: args.blocks as never } });
  }

  async setSessionStatus(args: { channel: string; threadTs: string; status: string; title?: string; initiator?: string }) {
    await this.client.agents.sessions.setStatus({
      channel_id: args.channel,
      thread_ts: args.threadTs,
      status: args.status,
      title: args.title,
      initiator_user_id: args.initiator,
    });
  }

  async renameSession(args: { channel: string; threadTs: string; title: string }) {
    await this.client.agents.sessions.rename({ channel_id: args.channel, thread_ts: args.threadTs, title: args.title });
  }

  async startStream(args: { channel: string; threadTs: string; text: string }) {
    const res = await this.client.chat.startStream({
      channel: args.channel,
      thread_ts: args.threadTs,
      markdown_text: args.text,
    });
    if (!res.ts) throw new Error("chat.startStream returned no ts");
    return { ts: res.ts };
  }

  async appendStream(args: { channel: string; ts: string; text: string }) {
    await this.client.chat.appendStream({ channel: args.channel, ts: args.ts, markdown_text: args.text });
  }

  async stopStream(args: { channel: string; ts: string; status?: string }) {
    await this.client.chat.stopStream({ channel: args.channel, ts: args.ts, session_status: args.status });
  }
}
