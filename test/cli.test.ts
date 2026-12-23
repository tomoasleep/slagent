import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Events } from "../src/events.ts";
import { type IpcServer, startIpcServer } from "../src/ipc-server.ts";
import { Questions } from "../src/questions.ts";
import type { SlackApi } from "../src/slack-api.ts";
import { Store } from "../src/store.ts";

class FakeSlackApi implements SlackApi {
  posted: { channel: string; threadTs?: string; text: string; blocks: unknown[] }[] = [];
  async postMessage(msg: { channel: string; threadTs?: string; text: string; blocks: unknown[] }) {
    this.posted.push(msg);
    return { ts: `1800.${this.posted.length}`, channel: msg.channel.startsWith("U") ? `D_${msg.channel}` : msg.channel };
  }
  async updateMessage() {}
  async openView() {}
}

let dir: string;
let socketPath: string;
let questions: Questions;
let events: Events;
let slack: FakeSlackApi;
let server: IpcServer;
let shutdownRequested: boolean;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "slagent-test-"));
  socketPath = join(dir, "daemon.sock");
  slack = new FakeSlackApi();
  questions = new Questions({ store: new Store(":memory:"), slack, allowedUsers: ["U_OK"] });
  events = new Events({ store: new Store(":memory:"), allowedUsers: ["U_OK"] });
  shutdownRequested = false;
  server = await startIpcServer({
    questions,
    events,
    socketPath,
    onShutdown: async () => {
      shutdownRequested = true;
      await server.stop();
    },
  });
});

afterEach(async () => {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
});

const run = (args: string[], env: Record<string, string> = {}) =>
  new Promise<{ stdout: string; stderr: string; exitCode: number | null }>((resolve) => {
    const proc = spawn(process.execPath, [join(import.meta.dirname, "../src/cli.ts"), ...args], {
      env: {
        ...process.env,
        SLAGENT_SOCKET: socketPath,
        XDG_CONFIG_HOME: dir,
        SLACK_BOT_TOKEN: "",
        SLACK_APP_TOKEN: "",
        SLAGENT_PROFILE: "",
        ...env,
      },
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => (stdout += d));
    proc.stderr.on("data", (d) => (stderr += d));
    proc.on("close", (exitCode) => resolve({ stdout: stdout.trim(), stderr, exitCode }));
  });

const click = (id: string, value: string) =>
  questions.handleInteraction({
    type: "block_actions",
    user: { id: "U_OK" },
    actions: [{ block_id: `slagent:${id}`, action_id: "choice_0", value }],
  });

describe("slagent ask / answer", () => {
  test("ask prints only the question id", async () => {
    const { stdout, exitCode } = await run(["ask", "--channel", "C1", "--thread", "1717.12", "--text", "deploy?", "--choice", "yes", "--choice", "no=No way"]);

    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/^q_[0-9a-f-]+$/);
    expect(slack.posted[0]).toMatchObject({ channel: "C1", threadTs: "1717.12", text: "deploy?" });
    expect(JSON.stringify(slack.posted[0]?.blocks)).toContain("No way");
  });

  test("ask --input posts a button for free-text input", async () => {
    const { stdout, exitCode } = await run(["ask", "--channel", "C1", "--text", "why?", "--input", "Reason"]);

    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/^q_/);
    expect(JSON.stringify(slack.posted[0]?.blocks)).toContain('"action_id":"input"');
  });

  test("ask --blocks needs --answer-action", async () => {
    const path = join(dir, "blocks.json");
    writeFileSync(path, JSON.stringify([{ type: "divider" }]));

    const { exitCode, stderr } = await run(["ask", "--channel", "C1", "--blocks", path]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("--answer-action");
  });

  test("ask needs --choice or --input", async () => {
    const { exitCode, stderr } = await run(["ask", "--channel", "C1", "--text", "why?"]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("--choice or --input");
  });

  test("channel and thread default to SLAGENT_CHANNEL / SLAGENT_THREAD_TS", async () => {
    await run(["ask", "--text", "deploy?", "--choice", "yes"], { SLAGENT_CHANNEL: "D9", SLAGENT_THREAD_TS: "1717.99" });

    expect(slack.posted[0]).toMatchObject({ channel: "D9", threadTs: "1717.99" });
  });

  test("answer get prints the pending state with exit code 0", async () => {
    const { id } = await questions.ask({ channel: "C1", threadTs: "1717.12", text: "deploy?", choices: [{ value: "yes" }] });

    const { stdout, exitCode } = await run(["answer", "get", id]);

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ id, status: "pending", channel: "C1", thread_ts: "1717.12" });
  });

  test("answer wait prints the answer once it arrives", async () => {
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });

    const waiting = run(["answer", "wait", id, "--timeout", "5s"]);
    await sleep(300);
    await click(id, "yes");
    const { stdout, exitCode } = await waiting;

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ id, status: "answered", answer: { value: "yes", user: "U_OK" } });
  });

  test("answer wait keeps waiting across several long-poll slices", async () => {
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });

    const waiting = run(["answer", "wait", id, "--timeout", "5s"], { SLAGENT_LONG_POLL_MS: "100" });
    await sleep(600);
    await click(id, "yes");
    const { stdout, exitCode } = await waiting;

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ status: "answered" });
  });

  test("answer wait exits with 2 on timeout", async () => {
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });

    const { stdout, exitCode } = await run(["answer", "wait", id, "--timeout", "100ms"]);

    expect(exitCode).toBe(2);
    expect(JSON.parse(stdout)).toMatchObject({ status: "pending" });
  });

  test("ask --wait registers and waits in one command", async () => {
    const waiting = run(["ask", "--channel", "C1", "--text", "deploy?", "--choice", "yes", "--wait", "--timeout", "5s"]);
    while (slack.posted.length === 0) await sleep(20);
    const id = JSON.stringify(slack.posted[0]?.blocks).match(/slagent:(q_[0-9a-f-]+)/)?.[1] ?? "";
    await click(id, "yes");
    const { stdout, exitCode } = await waiting;

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ id, status: "answered" });
  });

  test("answer cancel exits with 3 and reports cancelled", async () => {
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });

    const { stdout, exitCode } = await run(["answer", "cancel", id]);

    expect(exitCode).toBe(3);
    expect(JSON.parse(stdout)).toMatchObject({ status: "cancelled" });
  });

  test("an unknown id exits with 1", async () => {
    const { exitCode, stderr } = await run(["answer", "get", "q_missing"]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("q_missing");
  });

  test("a second daemon refuses to take over a live socket", async () => {
    await expect(startIpcServer({ questions, events, socketPath })).rejects.toThrow(/already running/);
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });
    expect((await run(["answer", "get", id])).exitCode).toBe(0);
  });

  test("a stale socket file is replaced", async () => {
    await server.stop();
    writeFileSync(socketPath, "");
    server = await startIpcServer({ questions, events, socketPath });
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });

    expect((await run(["answer", "get", id])).exitCode).toBe(0);
  });

  test("starts the daemon when none is running, and exits with 4 and the reason when it cannot", async () => {
    const { exitCode, stderr } = await run(["answer", "get", "q_x"], {
      SLAGENT_SOCKET: join(dir, "none.sock"),
      XDG_STATE_HOME: dir,
    });

    expect(exitCode).toBe(4);
    expect(stderr).toContain("SLACK_BOT_TOKEN is not set");
    expect(stderr).toContain(join(dir, "slagent", "daemon.log"));
  });
});

describe("slagent session / stream", () => {
  const send = (args: string[], env: Record<string, string> = {}) =>
    run(args, { SLACK_BOT_TOKEN: "xoxb-test", SLAGENT_CHANNEL: "", SLAGENT_THREAD_TS: "", ...env });

  test("session status rejects an unknown status before calling Slack", async () => {
    const { exitCode, stderr } = await send(["session", "status", "done", "--channel", "D1", "--thread", "1.1"]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("processing, active, suspended, closed");
  });

  test("session status needs the session thread", async () => {
    const { exitCode, stderr } = await send(["session", "status", "active", "--channel", "D1"]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("SLAGENT_THREAD_TS");
  });

  test("session start needs a title", async () => {
    const { exitCode, stderr } = await send(["session", "start", "--channel", "U1"]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("--title");
  });

  test("post needs --text or --blocks", async () => {
    const { exitCode, stderr } = await send(["post", "--channel", "D1"]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("--text or --blocks");
  });

  test("stream needs the session thread", async () => {
    const { exitCode, stderr } = await send(["stream"], { SLAGENT_CHANNEL: "D1" });

    expect(exitCode).toBe(1);
    expect(stderr).toContain("SLAGENT_THREAD_TS");
  });
});

describe("slagent home / post update", () => {
  const send = async (args: string[], env: Record<string, string> = {}) => {
    const log = join(dir, "slack.log");
    const result = await run(args, {
      SLACK_BOT_TOKEN: "xoxb-test",
      SLAGENT_CHANNEL: "",
      SLAGENT_THREAD_TS: "",
      NODE_OPTIONS: `--import=${join(import.meta.dirname, "fake-slack-fetch.mjs")}`,
      FAKE_SLACK_LOG: log,
      ...env,
    });
    const calls = existsSync(log)
      ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line))
      : [];
    return { ...result, calls };
  };
  const blocks = [{ type: "divider" }];
  const blocksFile = () => {
    const path = join(dir, "blocks.json");
    writeFileSync(path, JSON.stringify(blocks));
    return path;
  };

  test("home publish replaces the user's Home tab with the given blocks", async () => {
    const { calls, exitCode } = await send(["home", "publish", "--user", "U1", "--blocks", blocksFile()]);

    expect(exitCode).toBe(0);
    expect(calls).toMatchObject([{ method: "views.publish", body: { user_id: "U1" } }]);
    expect(JSON.parse(calls[0].body.view)).toEqual({ type: "home", blocks });
  });

  test("home publish needs --user and --blocks", async () => {
    const [noUser, noBlocks] = await Promise.all([
      send(["home", "publish", "--blocks", blocksFile()]),
      send(["home", "publish", "--user", "U1"]),
    ]);

    expect(noUser).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("--user") });
    expect(noBlocks).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("--blocks") });
  });

  test("post update replaces a posted message", async () => {
    const { calls, exitCode } = await send(["post", "update", "--channel", "D1", "--ts", "1.2", "--blocks", blocksFile()]);

    expect(exitCode).toBe(0);
    expect(calls).toMatchObject([{ method: "chat.update", body: { channel: "D1", ts: "1.2" } }]);
    expect(JSON.parse(calls[0].body.blocks)).toEqual(blocks);
  });

  test("post update with only text removes the old blocks", async () => {
    const { calls } = await send(["post", "update", "--ts", "1.2", "--text", "done"], { SLAGENT_CHANNEL: "D1" });

    expect(calls).toMatchObject([{ method: "chat.update", body: { channel: "D1", text: "done", blocks: "[]" } }]);
  });

  test("post update needs --ts", async () => {
    const { exitCode, stderr, calls } = await send(["post", "update", "--channel", "D1", "--text", "done"]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("--ts");
    expect(calls).toEqual([]);
  });
});

describe("slagent events", () => {
  const dm = (text: string) => ({ type: "message", channel_type: "im", channel: "D1", user: "U_OK", text, ts: "1800.1" });

  test("prints recorded events as JSON lines after the cursor", async () => {
    events.handle(dm("first"));
    events.handle(dm("second"));

    const all = await run(["events", "--since", "0"]);
    const lines = all.stdout.split("\n").map((l) => JSON.parse(l));

    expect(all.exitCode).toBe(0);
    expect(lines).toMatchObject([
      { type: "message", channel: "D1", thread_ts: "1800.1", user: "U_OK", text: "first" },
      { text: "second" },
    ]);
    const after = await run(["events", "--since", String(lines[0].cursor)]);
    expect(after.stdout.split("\n").map((l) => JSON.parse(l).text)).toEqual(["second"]);
  });

  test("prints a block action with Slack's action as it is", async () => {
    events.handleAction({
      type: "block_actions",
      user: { id: "U_OK" },
      container: { type: "view" },
      view: { type: "home" },
      actions: [{ type: "button", action_id: "refresh", value: "all" }],
    });

    const { stdout } = await run(["events", "--since", "0"]);

    expect(JSON.parse(stdout)).toEqual({
      cursor: 1,
      type: "action",
      source: "home",
      user: "U_OK",
      action: { type: "button", action_id: "refresh", value: "all" },
      at: expect.any(String),
    });
  });

  test("prints where the message is for an action on a message", async () => {
    events.handleAction({
      type: "block_actions",
      user: { id: "U_OK" },
      container: { type: "message", channel_id: "D1", message_ts: "1800.2" },
      message: { thread_ts: "1800.1" },
      actions: [{ type: "button", action_id: "refresh" }],
    });

    const { stdout } = await run(["events", "--since", "0"]);

    expect(JSON.parse(stdout)).toMatchObject({
      type: "action",
      source: "message",
      channel: "D1",
      thread_ts: "1800.1",
      message_ts: "1800.2",
      action: { action_id: "refresh" },
    });
  });

  test("prints nothing when there is nothing new", async () => {
    const { stdout, exitCode } = await run(["events", "--since", "0"]);

    expect(exitCode).toBe(0);
    expect(stdout).toBe("");
  });

  test("--follow prints events as they arrive", async () => {
    const proc = spawn(process.execPath, [join(import.meta.dirname, "../src/cli.ts"), "events", "--follow"], {
      env: { ...process.env, SLAGENT_SOCKET: socketPath, SLAGENT_LONG_POLL_MS: "200", XDG_CONFIG_HOME: dir },
    });
    const firstLine = new Promise<string>((resolve) => {
      let out = "";
      proc.stdout.on("data", (d) => {
        out += d;
        if (out.includes("\n")) resolve(out.split("\n")[0] ?? "");
      });
    });
    await sleep(500);
    events.handle(dm("live"));

    expect(JSON.parse(await firstLine)).toMatchObject({ text: "live" });
    proc.kill();
  });
});

describe("slagent --profile", () => {
  const noDaemon = (args: string[], env: Record<string, string> = {}) =>
    run(args, { SLAGENT_SOCKET: "", XDG_STATE_HOME: dir, ...env });

  test("--profile before the command picks that profile's daemon", async () => {
    const { exitCode, stderr } = await noDaemon(["--profile", "work", "answer", "get", "q_x"]);

    expect(exitCode).toBe(4);
    expect(stderr).toContain(join(dir, "slagent", "profiles", "work", "daemon.sock"));
    expect(stderr).toContain("slagent --profile work daemon");
  });

  test("--profile works after the command too", async () => {
    const { stderr } = await noDaemon(["answer", "get", "q_x", "--profile=work"]);

    expect(stderr).toContain(join("profiles", "work", "daemon.sock"));
  });

  test("SLAGENT_PROFILE picks the profile", async () => {
    const { stderr } = await noDaemon(["answer", "get", "q_x"], { SLAGENT_PROFILE: "work" });

    expect(stderr).toContain(join("profiles", "work", "daemon.sock"));
  });

  test("without a profile the default daemon is used", async () => {
    const { stderr } = await noDaemon(["answer", "get", "q_x"]);

    expect(stderr).toContain(join(dir, "slagent", "daemon.sock"));
  });
});

describe("slagent help", () => {
  test.each([["help"], ["--help"], ["-h"]])("%s prints the full reference to stdout", async (flag) => {
    const { stdout, exitCode } = await run([flag]);

    expect(exitCode).toBe(0);
    for (const word of ["ask", "answer", "events", "session", "stream", "post", "post update", "home publish", "daemon", "--profile", "EXIT CODES", "SLAGENT_THREAD_TS"]) {
      expect(stdout).toContain(word);
    }
  });

  test("an unknown command points to help and fails", async () => {
    const { stderr, exitCode } = await run(["nope"]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("slagent help");
  });
});

describe("slagent daemon stop / restart", () => {
  test("stop shuts down the running daemon and waits until its socket is gone", async () => {
    const { exitCode } = await run(["daemon", "stop"]);

    expect(exitCode).toBe(0);
    expect(shutdownRequested).toBe(true);
    expect(existsSync(socketPath)).toBe(false);
  });

  test("stop succeeds when no daemon is running", async () => {
    const { exitCode, stderr } = await run(["daemon", "stop"], { SLAGENT_SOCKET: join(dir, "none.sock") });

    expect(exitCode).toBe(0);
    expect(stderr).toContain("not running");
  });

  test("restart stops the daemon and starts a new one in the background", async () => {
    const { exitCode, stderr } = await run(["daemon", "restart"], { XDG_STATE_HOME: dir });

    expect(shutdownRequested).toBe(true);
    expect(exitCode).toBe(4);
    expect(stderr).toContain("SLACK_BOT_TOKEN is not set");
  });
});

describe("waiting across a daemon restart", () => {
  const restartDaemon = async () => {
    await server.stop();
    server = await startIpcServer({ questions, events, socketPath });
  };

  test("answer wait reconnects to the new daemon and still gets the answer", async () => {
    const { id } = await questions.ask({ channel: "C1", text: "Deploy?", choices: [{ value: "yes" }] });
    const waiting = run(["answer", "wait", id, "--timeout", "30s"], { SLAGENT_LONG_POLL_MS: "200", XDG_STATE_HOME: dir });
    await sleep(600);

    await restartDaemon();
    await sleep(300);
    await click(id, "yes");

    const { stdout, exitCode } = await waiting;
    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ status: "answered", answer: { value: "yes" } });
  });
});

