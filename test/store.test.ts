import { describe, expect, test } from "vitest";
import { Store } from "../src/store.ts";

const newStore = () => new Store(":memory:");

const choiceQuestion = {
  channel: "C123",
  threadTs: "1717.12",
  kind: "choice" as const,
  spec: { text: "deploy?", choices: [{ value: "yes" }, { value: "no" }] },
  allowedFrom: [],
};

describe("Store", () => {
  test("a created question is pending", () => {
    const store = newStore();
    const { id } = store.createQuestion(choiceQuestion);

    expect(store.getQuestion(id)).toMatchObject({
      id,
      status: "pending",
      channel: "C123",
      threadTs: "1717.12",
      answer: undefined,
    });
  });

  test("recording an answer makes the question answered", () => {
    const store = newStore();
    const { id } = store.createQuestion(choiceQuestion);

    store.recordAnswer(id, { value: "yes", user: "U1", at: "2026-12-18T10:00:00.000Z" });

    expect(store.getQuestion(id)).toMatchObject({
      status: "answered",
      answer: { value: "yes", user: "U1", at: "2026-12-18T10:00:00.000Z" },
    });
  });

  test("only the first answer is kept", () => {
    const store = newStore();
    const { id } = store.createQuestion(choiceQuestion);

    expect(store.recordAnswer(id, { value: "yes", user: "U1", at: "2026-12-18T10:00:00.000Z" })).toBe(true);
    expect(store.recordAnswer(id, { value: "no", user: "U2", at: "2026-12-18T10:01:00.000Z" })).toBe(false);

    expect(store.getQuestion(id)?.answer?.value).toBe("yes");
  });

  test("a cancelled question cannot be answered", () => {
    const store = newStore();
    const { id } = store.createQuestion(choiceQuestion);

    store.cancel(id);

    expect(store.recordAnswer(id, { value: "yes", user: "U1", at: "2026-12-18T10:00:00.000Z" })).toBe(false);
    expect(store.getQuestion(id)?.status).toBe("cancelled");
  });

  test("a pending question past its expiry is expired", () => {
    const store = newStore();
    const { id } = store.createQuestion({ ...choiceQuestion, expiresAt: "2026-12-18T10:00:00.000Z" });

    expect(store.getQuestion(id, new Date("2026-12-18T09:59:59.000Z"))?.status).toBe("pending");
    expect(store.getQuestion(id, new Date("2026-12-18T10:00:00.000Z"))?.status).toBe("expired");
    expect(
      store.recordAnswer(id, { value: "yes", user: "U1", at: "2026-12-18T10:00:01.000Z" }, new Date("2026-12-18T10:00:01.000Z")),
    ).toBe(false);
  });

  test("an unknown id returns undefined", () => {
    expect(newStore().getQuestion("q_missing")).toBeUndefined();
  });

  test("the channel and ts Slack posted to are kept for later updates", () => {
    const store = newStore();
    const { id } = store.createQuestion(choiceQuestion);

    store.setPosted(id, { channel: "D1", ts: "1717.99" });

    expect(store.getQuestion(id)).toMatchObject({ channel: "D1", messageTs: "1717.99" });
  });
});

describe("Store events", () => {
  const message = { type: "message" as const, channel: "D1", threadTs: "1717.1", user: "U1", text: "hi" };

  test("events are listed after the given cursor in arrival order", () => {
    const store = newStore();
    const first = store.addEvent(message, new Date("2026-12-18T00:00:00Z"));
    const second = store.addEvent({ ...message, text: "again" }, new Date("2026-12-18T00:00:01Z"));

    expect(second.cursor).toBeGreaterThan(first.cursor);
    expect(store.listEvents(0)).toEqual([
      { cursor: first.cursor, ...message, at: "2026-12-18T00:00:00.000Z" },
      { cursor: second.cursor, ...message, text: "again", at: "2026-12-18T00:00:01.000Z" },
    ]);
    expect(store.listEvents(first.cursor).map((e) => e.text)).toEqual(["again"]);
  });

  test("an event without text keeps text out of the output", () => {
    const store = newStore();
    store.addEvent({ type: "stopped", channel: "D1", threadTs: "1717.1", user: "U1" });

    expect(store.listEvents(0)[0]).not.toHaveProperty("text");
  });
});
