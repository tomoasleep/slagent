import { type ChildProcess, spawn } from "node:child_process";
import type { SessionApi } from "./slack-api.ts";
import type { StoredEvent, ThreadEvent } from "./store.ts";
import { streamText } from "./stream.ts";

const TITLE_LENGTH = 50;

const titleFrom = (text: string) => (text.trim().split("\n")[0] ?? "").slice(0, TITLE_LENGTH) || "slagent";

export class ExecRunner {
  private api: SessionApi;
  private command: string;
  private onError: (err: unknown) => void;
  private flushMs: number | undefined;
  private refreshMs: number;
  private chains = new Map<string, Promise<void>>();
  private queued = new Map<string, number>();
  private children = new Map<string, ChildProcess>();

  constructor(deps: {
    api: SessionApi;
    command: string;
    onError: (err: unknown) => void;
    flushMs?: number;
    refreshMs?: number;
  }) {
    this.api = deps.api;
    this.command = deps.command;
    this.onError = deps.onError;
    this.flushMs = deps.flushMs;
    this.refreshMs = deps.refreshMs ?? 50 * 60_000;
  }

  handle(event: StoredEvent): void {
    if (event.type === "action") return;
    const key = `${event.channel}:${event.threadTs}`;
    if (event.type === "stopped") {
      const pid = this.children.get(key)?.pid;
      if (pid) process.kill(-pid, "SIGINT");
      return;
    }

    const ahead = this.queued.get(key) ?? 0;
    this.queued.set(key, ahead + 1);
    if (ahead > 0) {
      this.api
        .postMessage({
          channel: event.channel,
          threadTs: event.threadTs,
          text: "Queued: this starts after the current run.",
          blocks: [],
        })
        .catch(this.onError);
    }

    const next = (this.chains.get(key) ?? Promise.resolve())
      .then(() => this.run(key, event))
      .catch(this.onError)
      .finally(() => {
        const left = (this.queued.get(key) ?? 1) - 1;
        if (left > 0) return this.queued.set(key, left);
        this.queued.delete(key);
        this.chains.delete(key);
      });
    this.chains.set(key, next);
  }

  shutdown(): void {
    for (const child of this.children.values()) {
      if (child.pid) process.kill(-child.pid, "SIGTERM");
    }
  }

  async idle(): Promise<void> {
    while (this.chains.size > 0) await Promise.all(this.chains.values());
  }

  private async run(key: string, event: ThreadEvent): Promise<void> {
    const target = { channel: event.channel, threadTs: event.threadTs };
    const text = event.text ?? "";
    await this.api.setSessionStatus({
      ...target,
      status: "processing",
      title: titleFrom(text),
      initiator: event.user,
    });
    const refresh = setInterval(() => {
      this.api.setSessionStatus({ ...target, status: "processing" }).catch(this.onError);
    }, this.refreshMs);

    try {
      const child = spawn("sh", ["-c", this.command], {
        env: {
          ...process.env,
          SLAGENT_CHANNEL: event.channel,
          SLAGENT_THREAD_TS: event.threadTs,
          SLAGENT_USER: event.user,
          SLAGENT_SESSION_KEY: key,
        },
        stdio: ["pipe", "pipe", "inherit"],
        detached: true,
      });
      this.children.set(key, child);
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        child.on("close", (code, signal) => resolve({ code, signal })),
      );
      child.stdin?.on("error", () => {});
      child.stdin?.end(text);
      child.stdout?.setEncoding("utf8");

      if (child.stdout) await streamText(this.api, target, child.stdout, { flushMs: this.flushMs });
      const { code, signal } = await exited;
      if (signal === null && code !== 0) {
        await this.api.postMessage({ ...target, text: `Command exited with code ${code}.`, blocks: [] });
      }
    } finally {
      clearInterval(refresh);
      this.children.delete(key);
      await this.api.setSessionStatus({ ...target, status: "active" });
    }
  }
}
