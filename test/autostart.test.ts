import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { ensureDaemon } from "../src/autostart.ts";
import { Events } from "../src/events.ts";
import { type IpcServer, startIpcServer } from "../src/ipc-server.ts";
import { Questions } from "../src/questions.ts";
import { Store } from "../src/store.ts";

const dir = mkdtempSync(join(tmpdir(), "slagent-autostart-"));
const socketPath = join(dir, "daemon.sock");
let server: IpcServer | undefined;

afterEach(async () => {
  await server?.stop();
  server = undefined;
  rmSync(socketPath, { force: true });
});

const serve = async () => {
  const store = new Store(":memory:");
  const slack = { postMessage: async () => ({ ts: "1", channel: "C" }), updateMessage: async () => {}, openView: async () => {} };
  server = await startIpcServer({
    questions: new Questions({ store, slack, allowedUsers: [] }),
    events: new Events({ store, allowedUsers: [] }),
    socketPath,
  });
};

describe("ensureDaemon", () => {
  test("does nothing when a daemon is already running", async () => {
    await serve();
    let started = 0;

    await ensureDaemon(socketPath, () => {
      started++;
      return { exited: new Promise(() => {}) };
    });

    expect(started).toBe(0);
  });

  test("starts a daemon and returns once its socket answers", async () => {
    await ensureDaemon(socketPath, () => {
      setTimeout(serve, 300);
      return { exited: new Promise(() => {}) };
    });

    expect(server).toBeDefined();
  });

  test("reports why the daemon exited before it came up", async () => {
    await expect(
      ensureDaemon(socketPath, () => ({ exited: Promise.resolve("SLACK_APP_TOKEN is not set") })),
    ).rejects.toThrow(/SLACK_APP_TOKEN is not set/);
  });
});
