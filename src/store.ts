import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export type QuestionKind = "choice" | "input" | "blocks";
export type QuestionStatus = "pending" | "answered" | "expired" | "cancelled";

export interface Answer {
  value: unknown;
  user: string;
  at: string;
}

export interface NewQuestion {
  channel: string;
  threadTs?: string;
  kind: QuestionKind;
  spec: unknown;
  allowedFrom: string[];
  expiresAt?: string;
}

export interface Question {
  id: string;
  status: QuestionStatus;
  channel: string;
  threadTs?: string;
  messageTs?: string;
  kind: QuestionKind;
  spec: unknown;
  allowedFrom: string[];
  answer?: Answer;
  createdAt: string;
  expiresAt?: string;
}

interface QuestionRow {
  id: string;
  status: "pending" | "answered" | "cancelled";
  channel: string;
  thread_ts: string | null;
  message_ts: string | null;
  kind: QuestionKind;
  spec: string;
  allowed_from: string;
  answer: string | null;
  created_at: string;
  expires_at: string | null;
}

export interface ThreadEvent {
  type: "message" | "stopped";
  channel: string;
  threadTs: string;
  user: string;
  text?: string;
}

export interface ActionEvent {
  type: "action";
  source: "home" | "message";
  channel?: string;
  threadTs?: string;
  messageTs?: string;
  user: string;
  action: Record<string, unknown>;
}

export type AgentEvent = ThreadEvent | ActionEvent;

export type StoredEvent = AgentEvent & { cursor: number; at: string };

interface EventRow {
  cursor: number;
  type: AgentEvent["type"];
  source: string | null;
  channel: string | null;
  thread_ts: string | null;
  message_ts: string | null;
  user: string;
  text: string | null;
  action: string | null;
  at: string;
}

const EVENTS_COLUMNS = `
  cursor INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  source TEXT,
  channel TEXT,
  thread_ts TEXT,
  message_ts TEXT,
  user TEXT NOT NULL,
  text TEXT,
  action TEXT,
  at TEXT NOT NULL
`;

export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS questions (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        channel TEXT NOT NULL,
        thread_ts TEXT,
        message_ts TEXT,
        kind TEXT NOT NULL,
        spec TEXT NOT NULL,
        allowed_from TEXT NOT NULL,
        answer TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT,
        answered_at TEXT
      );
      CREATE TABLE IF NOT EXISTS events (${EVENTS_COLUMNS});
    `);
    this.migrateEvents();
  }

  private migrateEvents(): void {
    const columns = this.db.prepare("PRAGMA table_info(events)").all() as { name: string }[];
    if (columns.some(({ name }) => name === "action")) return;
    this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE new_events (${EVENTS_COLUMNS});
      INSERT INTO new_events (cursor, type, channel, thread_ts, user, text, at)
        SELECT cursor, type, channel, thread_ts, user, text, at FROM events;
      DELETE FROM sqlite_sequence WHERE name = 'new_events';
      INSERT INTO sqlite_sequence (name, seq) SELECT 'new_events', seq FROM sqlite_sequence WHERE name = 'events';
      DROP TABLE events;
      ALTER TABLE new_events RENAME TO events;
      COMMIT;
    `);
  }

  createQuestion(q: NewQuestion, now = new Date()): { id: string } {
    const id = `q_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO questions (id, status, channel, thread_ts, kind, spec, allowed_from, created_at, expires_at)
         VALUES ($id, 'pending', $channel, $threadTs, $kind, $spec, $allowedFrom, $createdAt, $expiresAt)`,
      )
      .run({
        id,
        channel: q.channel,
        threadTs: q.threadTs ?? null,
        kind: q.kind,
        spec: JSON.stringify(q.spec),
        allowedFrom: JSON.stringify(q.allowedFrom),
        createdAt: now.toISOString(),
        expiresAt: q.expiresAt ?? null,
      });
    return { id };
  }

  getQuestion(id: string, now = new Date()): Question | undefined {
    const row = this.db.prepare("SELECT * FROM questions WHERE id = $id").get({ id }) as QuestionRow | undefined;
    if (!row) return undefined;
    return {
      id: row.id,
      status: row.status === "pending" && isExpired(row.expires_at, now) ? "expired" : row.status,
      channel: row.channel,
      threadTs: row.thread_ts ?? undefined,
      messageTs: row.message_ts ?? undefined,
      kind: row.kind,
      spec: JSON.parse(row.spec),
      allowedFrom: JSON.parse(row.allowed_from),
      answer: row.answer ? JSON.parse(row.answer) : undefined,
      createdAt: row.created_at,
      expiresAt: row.expires_at ?? undefined,
    };
  }

  getQuestionByMessage(channel: string, messageTs: string, now = new Date()): Question | undefined {
    const row = this.db
      .prepare("SELECT id FROM questions WHERE channel = $channel AND message_ts = $messageTs")
      .get({ channel, messageTs }) as { id: string } | undefined;
    return row ? this.getQuestion(row.id, now) : undefined;
  }

  recordAnswer(id: string, answer: Answer, now = new Date()): boolean {
    const result = this.db
      .prepare(
        `UPDATE questions SET status = 'answered', answer = $answer, answered_at = $at
         WHERE id = $id AND status = 'pending' AND (expires_at IS NULL OR expires_at > $now)`,
      )
      .run({ id, answer: JSON.stringify(answer), at: answer.at, now: now.toISOString() });
    return result.changes === 1;
  }

  cancel(id: string): boolean {
    const result = this.db
      .prepare("UPDATE questions SET status = 'cancelled' WHERE id = $id AND status = 'pending'")
      .run({ id });
    return result.changes === 1;
  }

  setPosted(id: string, posted: { channel: string; ts: string }): void {
    this.db
      .prepare("UPDATE questions SET channel = $channel, message_ts = $ts WHERE id = $id")
      .run({ id, channel: posted.channel, ts: posted.ts });
  }

  prune(now = new Date(), days = 30): void {
    const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
    this.db
      .prepare(
        `DELETE FROM questions WHERE created_at < $cutoff
           AND (status != 'pending' OR (expires_at IS NOT NULL AND expires_at <= $now))`,
      )
      .run({ cutoff, now: now.toISOString() });
    this.db.prepare("DELETE FROM events WHERE at < $cutoff").run({ cutoff });
  }

  addEvent(event: AgentEvent, now = new Date()): { cursor: number } {
    const result = this.db
      .prepare(
        `INSERT INTO events (type, source, channel, thread_ts, message_ts, user, text, action, at)
         VALUES ($type, $source, $channel, $threadTs, $messageTs, $user, $text, $action, $at)`,
      )
      .run({
        source: null,
        messageTs: null,
        text: null,
        ...event,
        channel: event.channel ?? null,
        threadTs: event.threadTs ?? null,
        action: event.type === "action" ? JSON.stringify(event.action) : null,
        at: now.toISOString(),
      });
    return { cursor: Number(result.lastInsertRowid) };
  }

  latestCursor(): number {
    const row = this.db.prepare("SELECT COALESCE(MAX(cursor), 0) AS cursor FROM events").get() as { cursor: number };
    return row.cursor;
  }

  listEvents(since: number, limit = 1000): StoredEvent[] {
    const rows = this.db
      .prepare("SELECT * FROM events WHERE cursor > $since ORDER BY cursor LIMIT $limit")
      .all({ since, limit }) as unknown as EventRow[];
    return rows.map(toStoredEvent);
  }
}

const isExpired = (expiresAt: string | null, now: Date) => expiresAt !== null && expiresAt <= now.toISOString();

const toStoredEvent = (row: EventRow) =>
  ({
    cursor: row.cursor,
    type: row.type,
    ...(row.source === null ? {} : { source: row.source }),
    ...(row.channel === null ? {} : { channel: row.channel }),
    ...(row.thread_ts === null ? {} : { threadTs: row.thread_ts }),
    ...(row.message_ts === null ? {} : { messageTs: row.message_ts }),
    user: row.user,
    ...(row.text === null ? {} : { text: row.text }),
    ...(row.action === null ? {} : { action: JSON.parse(row.action) }),
    at: row.at,
  }) as StoredEvent;
