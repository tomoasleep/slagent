import { afterEach, describe, expect, test } from "vitest";
import { ExecRunner } from "../src/exec-runner.ts";
import type { StoredEvent, ThreadEvent } from "../src/store.ts";
import { FakeSessionApi } from "./fake-session-api.ts";

let cursor = 0;
const message = (text: string, threadTs = "1800.1"): ThreadEvent & StoredEvent => ({
  cursor: ++cursor,
  type: "message",
  channel: "D1",
  threadTs,
  user: "U1",
  text,
  at: new Date().toISOString(),
});
const stopped = (threadTs = "1800.1"): StoredEvent => ({ ...message("", threadTs), type: "stopped", text: undefined });

const runners: ExecRunner[] = [];
afterEach(() => {
  for (const runner of runners.splice(0)) runner.shutdown();
});

const setup = (command: string, options: { refreshMs?: number } = {}) => {
  const api = new FakeSessionApi();
  const errors: unknown[] = [];
  const runner = new ExecRunner({ api, command, onError: (e) => errors.push(e), flushMs: 10, ...options });
  runners.push(runner);
  return { api, runner, errors };
};

const streamed = (api: FakeSessionApi) =>
  api.calls
    .filter(([name]) => name === "startStream" || name === "appendStream")
    .map(([, args]) => (args as { text: string }).text)
    .join("");

describe("ExecRunner", () => {
  test("runs the command with the message on stdin and streams its stdout into the thread", async () => {
    const { api, runner, errors } = setup("tr a-z A-Z");

    runner.handle(message("hello\n"));
    await runner.idle();

    expect(errors).toEqual([]);
    expect(api.calls[0]).toEqual([
      "setSessionStatus",
      { channel: "D1", threadTs: "1800.1", status: "processing", title: "hello", initiator: "U1" },
    ]);
    expect(streamed(api)).toBe("HELLO\n");
    expect(api.calls.at(-1)).toEqual(["setSessionStatus", { channel: "D1", threadTs: "1800.1", status: "active" }]);
  });

  test("passes the thread context in environment variables", async () => {
    const { api, runner } = setup('echo "$SLAGENT_CHANNEL $SLAGENT_THREAD_TS $SLAGENT_USER $SLAGENT_SESSION_KEY"');

    runner.handle(message("hi"));
    await runner.idle();

    expect(streamed(api)).toBe("D1 1800.1 U1 D1:1800.1\n");
  });

  test("the command inherits the daemon's profile so slagent calls reach the same daemon", async () => {
    const before = process.env.SLAGENT_PROFILE;
    process.env.SLAGENT_PROFILE = "work";
    try {
      const { api, runner } = setup('echo "$SLAGENT_PROFILE"');

      runner.handle(message("hi"));
      await runner.idle();

      expect(streamed(api)).toBe("work\n");
    } finally {
      if (before === undefined) delete process.env.SLAGENT_PROFILE;
      else process.env.SLAGENT_PROFILE = before;
    }
  });

  test("does not run the command for a block action", async () => {
    const { api, runner } = setup("cat");

    runner.handle({ cursor: ++cursor, type: "action", source: "home", user: "U1", action: {}, at: new Date().toISOString() });
    await runner.idle();

    expect(api.calls).toEqual([]);
  });

  test("queues a message that arrives while the same thread is running", async () => {
    const { api, runner } = setup("sleep 0.2; cat");

    runner.handle(message("first\n"));
    runner.handle(message("second\n"));
    await runner.idle();

    expect(api.calls.filter(([name]) => name === "postMessage")).toEqual([
      ["postMessage", { channel: "D1", threadTs: "1800.1", text: "Queued: this starts after the current run.", blocks: [] }],
    ]);
    expect(streamed(api)).toBe("first\nsecond\n");
  });

  test("runs different threads independently", async () => {
    const { api, runner } = setup("cat");

    runner.handle(message("a\n", "1800.1"));
    runner.handle(message("b\n", "1800.2"));
    await runner.idle();

    expect(api.calls.some(([name]) => name === "postMessage")).toBe(false);
    expect(streamed(api).split("\n").sort()).toEqual(["", "a", "b"]);
  });

  test("the stop button interrupts the running command", async () => {
    const { api, runner } = setup("trap 'echo interrupted; exit 0' INT; while :; do sleep 0.05; done");

    runner.handle(message("go"));
    await new Promise((r) => setTimeout(r, 200));
    runner.handle(stopped());
    await runner.idle();

    expect(streamed(api)).toBe("interrupted\n");
  });

  test("a command killed by the stop button is not reported as a failure", async () => {
    const { api, runner } = setup("while :; do sleep 0.05; done");

    runner.handle(message("go"));
    await new Promise((r) => setTimeout(r, 200));
    runner.handle(stopped());
    await runner.idle();

    expect(api.calls.some(([name]) => name === "postMessage")).toBe(false);
    expect(api.calls.at(-1)).toEqual(["setSessionStatus", { channel: "D1", threadTs: "1800.1", status: "active" }]);
  });

  test("shutdown stops every running command", async () => {
    const { runner } = setup("while :; do sleep 0.05; done");

    runner.handle(message("a", "1800.1"));
    runner.handle(message("b", "1800.2"));
    await new Promise((r) => setTimeout(r, 200));
    runner.shutdown();

    await expect(runner.idle()).resolves.toBeUndefined();
  });

  test("reports a non-zero exit in the thread", async () => {
    const { api, runner } = setup("exit 3");

    runner.handle(message("go"));
    await runner.idle();

    expect(api.calls).toContainEqual([
      "postMessage",
      { channel: "D1", threadTs: "1800.1", text: "Command exited with code 3.", blocks: [] },
    ]);
  });

  test("keeps the session processing while a long command runs", async () => {
    const { api, runner } = setup("sleep 0.25", { refreshMs: 50 });

    runner.handle(message("go"));
    await runner.idle();

    const processing = api.calls.filter(
      ([name, args]) => name === "setSessionStatus" && (args as { status: string }).status === "processing",
    );
    expect(processing.length).toBeGreaterThanOrEqual(3);
  });
});
