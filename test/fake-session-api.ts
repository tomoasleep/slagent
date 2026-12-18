import type { SessionApi } from "../src/slack-api.ts";

export class FakeSessionApi implements SessionApi {
  calls: [string, unknown][] = [];
  private posted = 0;
  private streams = 0;

  async postMessage(msg: { channel: string; text: string; blocks: unknown[] }) {
    this.calls.push(["postMessage", msg]);
    this.posted += 1;
    return { ts: `1800.${this.posted}`, channel: msg.channel.startsWith("U") ? `D_${msg.channel}` : msg.channel };
  }

  async setSessionStatus(args: { channel: string; threadTs: string; status: string; title?: string; initiator?: string }) {
    this.calls.push(["setSessionStatus", args]);
  }

  async renameSession(args: { channel: string; threadTs: string; title: string }) {
    this.calls.push(["renameSession", args]);
  }

  async startStream(args: { channel: string; threadTs: string; text: string }) {
    this.calls.push(["startStream", args]);
    this.streams += 1;
    return { ts: `1900.${this.streams}` };
  }

  async appendStream(args: { channel: string; ts: string; text: string }) {
    this.calls.push(["appendStream", args]);
  }

  async stopStream(args: { channel: string; ts: string; status?: string }) {
    this.calls.push(["stopStream", args]);
  }
}
