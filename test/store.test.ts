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

describe("Store prune", () => {
  const day = 24 * 60 * 60 * 1000;
  const now = new Date("2026-12-31T00:00:00Z");
  const old = new Date(now.getTime() - 31 * day);
  const recent = new Date(now.getTime() - 1 * day);

  test("removes closed questions and events older than 30 days, keeping pending and recent ones", () => {
    const store = newStore();
    const oldAnswered = store.createQuestion(choiceQuestion, old).id;
    store.recordAnswer(oldAnswered, { value: "yes", user: "U1", at: old.toISOString() }, old);
    const oldCancelled = store.createQuestion(choiceQuestion, old).id;
    store.cancel(oldCancelled);
    const oldPending = store.createQuestion(choiceQuestion, old).id;
    const recentAnswered = store.createQuestion(choiceQuestion, recent).id;
    store.recordAnswer(recentAnswered, { value: "yes", user: "U1", at: recent.toISOString() }, recent);
    const event = { type: "message" as const, channel: "D1", threadTs: "1.1", user: "U1", text: "hi" };
    store.addEvent(event, old);
    store.addEvent(event, recent);

    store.prune(now);

    expect(store.getQuestion(oldAnswered, now)).toBeUndefined();
    expect(store.getQuestion(oldCancelled, now)).toBeUndefined();
    expect(store.getQuestion(oldPending, now)?.status).toBe("pending");
    expect(store.getQuestion(recentAnswered, now)?.status).toBe("answered");
    expect(store.listEvents(0).map((e) => e.at)).toEqual([recent.toISOString()]);
  });

  test("removes old questions that expired while pending", () => {
    const store = newStore();
    const id = store.createQuestion({ ...choiceQuestion, expiresAt: old.toISOString() }, old).id;

    store.prune(now);

    expect(store.getQuestion(id, now)).toBeUndefined();
  });
});
