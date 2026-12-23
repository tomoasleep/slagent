import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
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
    expect(store.listEvents(first.cursor)).toMatchObject([{ text: "again" }]);
  });

  test("an event without text keeps text out of the output", () => {
    const store = newStore();
    store.addEvent({ type: "stopped", channel: "D1", threadTs: "1717.1", user: "U1" });

    expect(store.listEvents(0)[0]).not.toHaveProperty("text");
  });
});

describe("Store action events", () => {
  test("keeps the action and leaves out the places a Home tab does not have", () => {
    const store = newStore();
    const event = { type: "action" as const, source: "home" as const, user: "U1", action: { action_id: "refresh" } };
    const { cursor } = store.addEvent(event, new Date("2026-12-18T00:00:00Z"));

    expect(store.listEvents(0)).toEqual([{ cursor, ...event, at: "2026-12-18T00:00:00.000Z" }]);
  });

  test("keeps where a clicked message is", () => {
    const store = newStore();
    const event = {
      type: "action" as const,
      source: "message" as const,
      channel: "D1",
      threadTs: "1.1",
      messageTs: "1.2",
      user: "U1",
      action: { action_id: "refresh" },
    };
    store.addEvent(event);

    expect(store.listEvents(0)[0]).toMatchObject(event);
  });
});

describe("Store opened on a database from before action events", () => {
  let dir: string;
  let path: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "slagent-store-"));
    path = join(dir, "slagent.sqlite");
    const db = new DatabaseSync(path);
    db.exec(`
      CREATE TABLE events (
        cursor INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        channel TEXT NOT NULL,
        thread_ts TEXT NOT NULL,
        user TEXT NOT NULL,
        text TEXT,
        at TEXT NOT NULL
      );
      INSERT INTO events (type, channel, thread_ts, user, text, at)
        VALUES ('message', 'D1', '1.1', 'U1', 'hi', '2026-12-18T00:00:00.000Z'),
               ('message', 'D1', '1.1', 'U1', 'deleted', '2026-12-18T00:00:01.000Z');
      DELETE FROM events WHERE text = 'deleted';
    `);
    db.close();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("keeps the recorded events and never reuses a cursor", () => {
    const store = new Store(path);
    const { cursor } = store.addEvent({ type: "action", source: "home", user: "U1", action: { action_id: "refresh" } });

    expect(cursor).toBe(3);
    expect(store.listEvents(0)).toMatchObject([
      { cursor: 1, type: "message", channel: "D1", threadTs: "1.1", text: "hi" },
      { cursor: 3, type: "action", source: "home" },
    ]);
  });

  test("can be opened again", () => {
    new Store(path);

    expect(new Store(path).listEvents(0)).toHaveLength(1);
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
