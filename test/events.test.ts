import { describe, expect, test } from "vitest";
import { Events, toAgentEvent } from "../src/events.ts";
import { Store } from "../src/store.ts";

const dm = { type: "message", channel_type: "im", channel: "D1", user: "U1", text: "hi", ts: "1800.1" };

describe("toAgentEvent", () => {
  test("a new DM message starts a thread on itself", () => {
    expect(toAgentEvent(dm)).toEqual({ type: "message", channel: "D1", threadTs: "1800.1", user: "U1", text: "hi" });
  });

  test("a reply belongs to its thread", () => {
    expect(toAgentEvent({ ...dm, thread_ts: "1700.1" })?.threadTs).toBe("1700.1");
  });

  test("a mention in a channel is a message", () => {
    expect(toAgentEvent({ ...dm, type: "app_mention", channel: "C1", channel_type: undefined })).toMatchObject({
      type: "message",
      channel: "C1",
    });
  });

  test("bot posts and edits are not messages", () => {
    expect(toAgentEvent({ ...dm, bot_id: "B1" })).toBeUndefined();
    expect(toAgentEvent({ ...dm, subtype: "message_changed" })).toBeUndefined();
  });

  test("the stop button becomes a stopped event", () => {
    expect(toAgentEvent({ type: "agent_session_stopped", channel: "D1", thread_ts: "1700.1", user: "U1" })).toEqual({
      type: "stopped",
      channel: "D1",
      threadTs: "1700.1",
      user: "U1",
    });
  });
});

describe("Events", () => {
  const setup = () => new Events({ store: new Store(":memory:"), allowedUsers: ["U1"] });

  test("records events from allowed users and ignores the rest", () => {
    const events = setup();

    events.handle(dm);
    events.handle({ ...dm, user: "U_STRANGER" });

    expect(events.list(0).map((e) => e.user)).toEqual(["U1"]);
  });

  test("subscribers see each recorded event", () => {
    const events = setup();
    const seen: string[] = [];
    events.subscribe((e) => seen.push(e.text ?? ""));

    events.handle(dm);

    expect(seen).toEqual(["hi"]);
  });

  test("wait returns as soon as an event arrives", async () => {
    const events = setup();
    const waiting = events.wait(0, 5_000);

    events.handle(dm);

    expect((await waiting).map((e) => e.text)).toEqual(["hi"]);
  });

  test("wait returns events already recorded without waiting", async () => {
    const events = setup();
    events.handle(dm);

    expect(await events.wait(0, 5_000)).toHaveLength(1);
  });

  test("wait gives up with nothing at the timeout", async () => {
    expect(await setup().wait(0, 10)).toEqual([]);
  });
});
