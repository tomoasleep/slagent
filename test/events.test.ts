import { describe, expect, test } from "vitest";
import { Events, toActionEvent, toAgentEvent } from "../src/events.ts";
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

const homeClick = {
  type: "block_actions" as const,
  user: { id: "U1" },
  container: { type: "view" },
  view: { type: "home" },
  actions: [{ type: "button", action_id: "refresh", block_id: "progress", value: "all" }],
};
const messageClick = {
  ...homeClick,
  container: { type: "message", channel_id: "D1", message_ts: "1800.2" },
  view: undefined,
  message: { thread_ts: "1800.1" },
};

describe("toActionEvent", () => {
  test("a click on the Home tab keeps Slack's action as it is", () => {
    expect(toActionEvent(homeClick)).toEqual({
      type: "action",
      source: "home",
      user: "U1",
      action: { type: "button", action_id: "refresh", block_id: "progress", value: "all" },
    });
  });

  test("a click on a message says where the message is", () => {
    expect(toActionEvent(messageClick)).toMatchObject({
      source: "message",
      channel: "D1",
      threadTs: "1800.1",
      messageTs: "1800.2",
    });
  });

  test("a click inside a modal is not an event", () => {
    expect(toActionEvent({ ...homeClick, view: { type: "modal" } })).toBeUndefined();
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

  test("records actions from allowed users and ignores the rest", () => {
    const events = setup();

    events.handleAction(homeClick);
    events.handleAction({ ...homeClick, user: { id: "U_STRANGER" } });

    expect(events.list(0)).toMatchObject([{ type: "action", source: "home", user: "U1" }]);
  });

  test("subscribers see each recorded event", () => {
    const events = setup();
    const seen: string[] = [];
    events.subscribe((e) => seen.push(e.type));

    events.handle(dm);

    expect(seen).toEqual(["message"]);
  });

  test("wait returns as soon as an event arrives", async () => {
    const events = setup();
    const waiting = events.wait(0, 5_000);

    events.handle(dm);

    expect(await waiting).toMatchObject([{ text: "hi" }]);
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
