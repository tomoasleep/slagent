import { describe, expect, test } from "vitest";
import { renameSession, setSessionStatus, startSession } from "../src/session.ts";
import { FakeSessionApi } from "./fake-session-api.ts";

describe("session", () => {
  test("start posts the title as the thread root and opens a session on it", async () => {
    const api = new FakeSessionApi();

    const session = await startSession(api, { channel: "U1", title: "deploy" });

    expect(session).toEqual({ channel: "D_U1", threadTs: "1800.1" });
    expect(api.calls).toEqual([
      ["postMessage", { channel: "U1", text: "deploy", blocks: [] }],
      ["setSessionStatus", { channel: "D_U1", threadTs: "1800.1", status: "active", title: "deploy", initiator: "U1" }],
    ]);
  });

  test("start in a channel takes the initiator from --user", async () => {
    const api = new FakeSessionApi();

    await startSession(api, { channel: "C1", title: "deploy", user: "U2" });

    expect(api.calls[1]).toEqual([
      "setSessionStatus",
      { channel: "C1", threadTs: "1800.1", status: "active", title: "deploy", initiator: "U2" },
    ]);
  });

  test("status and rename target the session thread", async () => {
    const api = new FakeSessionApi();
    const target = { channel: "D1", threadTs: "1717.1" };

    await setSessionStatus(api, target, "processing");
    await renameSession(api, target, "new title");

    expect(api.calls).toEqual([
      ["setSessionStatus", { channel: "D1", threadTs: "1717.1", status: "processing" }],
      ["renameSession", { channel: "D1", threadTs: "1717.1", title: "new title" }],
    ]);
  });

  test("status rejects values Slack does not accept", async () => {
    await expect(setSessionStatus(new FakeSessionApi(), { channel: "D1", threadTs: "1" }, "done")).rejects.toThrow(
      /processing, active, suspended, closed/,
    );
  });
});
