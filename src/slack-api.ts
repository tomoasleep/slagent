import { WebClient } from "@slack/web-api";

export interface SlackApi {
  postMessage(msg: { channel: string; threadTs?: string; text: string; blocks: unknown[] }): Promise<{ ts: string; channel: string }>;
  updateMessage(msg: { channel: string; ts: string; text: string; blocks: unknown[] }): Promise<void>;
}

export class WebSlackApi implements SlackApi {
  private client: WebClient;

  constructor(token: string) {
    this.client = new WebClient(token);
  }

  async postMessage(msg: { channel: string; threadTs?: string; text: string; blocks: unknown[] }) {
    const res = await this.client.chat.postMessage({
      channel: msg.channel,
      thread_ts: msg.threadTs,
      text: msg.text,
      blocks: msg.blocks as never,
    });
    if (!res.ts || !res.channel) throw new Error("chat.postMessage returned no ts or channel");
    return { ts: res.ts, channel: res.channel };
  }

  async updateMessage(msg: { channel: string; ts: string; text: string; blocks: unknown[] }) {
    await this.client.chat.update({ channel: msg.channel, ts: msg.ts, text: msg.text, blocks: msg.blocks as never });
  }
}
