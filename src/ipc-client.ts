import { request } from "node:http";
import type { toEventOutput, toOutput } from "./output.ts";
import { profileName } from "./paths.ts";
import type { AskInput } from "./questions.ts";

export type QuestionOutput = ReturnType<typeof toOutput>;
export type EventOutput = ReturnType<typeof toEventOutput>;

export class DaemonUnavailableError extends Error {}

export const daemonCommand = () => {
  const profile = profileName();
  return profile ? `slagent --profile ${profile} daemon` : "slagent daemon";
};

export class IpcClient {
  private socketPath: string;
  private longPollMs: number;

  constructor(socketPath: string, longPollMs = 60_000) {
    this.socketPath = socketPath;
    this.longPollMs = longPollMs;
  }

  ask(input: AskInput): Promise<{ id: string }> {
    return this.request("POST", "/questions", input);
  }

  get(id: string): Promise<QuestionOutput> {
    return this.request("GET", `/questions/${encodeURIComponent(id)}`);
  }

  async wait(id: string, timeoutMs: number): Promise<QuestionOutput> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const sliceMs = Math.max(0, Math.min(this.longPollMs, deadline - Date.now()));
      const q = await this.request<QuestionOutput>(
        "GET",
        `/questions/${encodeURIComponent(id)}/wait?timeout_ms=${sliceMs}`,
      );
      if (q.status !== "pending" || Date.now() >= deadline) return q;
    }
  }

  events(since: number | undefined, waitMs = 0): Promise<{ events: EventOutput[]; cursor: number }> {
    const params = new URLSearchParams({ wait_ms: String(waitMs) });
    if (since !== undefined) params.set("since", String(since));
    return this.request("GET", `/events?${params}`);
  }

  get longPoll(): number {
    return this.longPollMs;
  }

  shutdown(): Promise<{ ok: boolean }> {
    return this.request("POST", "/shutdown");
  }

  cancel(id: string): Promise<QuestionOutput> {
    return this.request("POST", `/questions/${encodeURIComponent(id)}/cancel`);
  }

  private request<T>(method: string, path: string, body?: unknown): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const req = request(
        {
          socketPath: this.socketPath,
          method,
          path,
          headers: body === undefined ? undefined : { "content-type": "application/json" },
        },
        async (res) => {
          const chunks: Buffer[] = [];
          for await (const chunk of res) chunks.push(chunk as Buffer);
          const json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (res.statusCode !== 200) {
            reject(new Error((json as { error?: string }).error ?? `daemon returned ${res.statusCode}`));
          } else {
            resolve(json as T);
          }
        },
      );
      req.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code !== "ENOENT" && err.code !== "ECONNREFUSED") return reject(err);
        reject(
          new DaemonUnavailableError(
            `cannot connect to the slagent daemon at ${this.socketPath}. Start it with \`${daemonCommand()}\`.`,
          ),
        );
      });
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
}
