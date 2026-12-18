import { describe, expect, test } from "vitest";
import { streamText } from "../src/stream.ts";
import { FakeSessionApi } from "./fake-session-api.ts";

const target = { channel: "D1", threadTs: "1717.1" };

async function* chunks(...items: (string | number)[]) {
  for (const item of items) {
    if (typeof item === "number") await new Promise((r) => setTimeout(r, item));
    else yield item;
  }
}

describe("streamText", () => {
  test("opens a stream with the first lines, appends the rest, and stops at EOF", async () => {
    const api = new FakeSessionApi();

    await streamText(api, target, chunks("one\n", 30, "two\nthr", 30, "ee\n"), { flushMs: 10 });

    expect(api.calls).toEqual([
      ["startStream", { channel: "D1", threadTs: "1717.1", text: "one\n" }],
      ["appendStream", { channel: "D1", ts: "1900.1", text: "two\n" }],
      ["appendStream", { channel: "D1", ts: "1900.1", text: "three\n" }],
      ["stopStream", { channel: "D1", ts: "1900.1" }],
    ]);
  });

  test("batches lines that arrive within the flush interval", async () => {
    const api = new FakeSessionApi();

    await streamText(api, target, chunks("a\n", "b\n", "c\n"), { flushMs: 50 });

    expect(api.calls).toEqual([
      ["startStream", { channel: "D1", threadTs: "1717.1", text: "a\nb\nc\n" }],
      ["stopStream", { channel: "D1", ts: "1900.1" }],
    ]);
  });

  test("sends a trailing line without a newline at EOF", async () => {
    const api = new FakeSessionApi();

    await streamText(api, target, chunks("a\n", 30, "tail"), { flushMs: 10 });

    expect(api.calls.slice(1)).toEqual([
      ["appendStream", { channel: "D1", ts: "1900.1", text: "tail" }],
      ["stopStream", { channel: "D1", ts: "1900.1" }],
    ]);
  });

  test("sets the session status when the stream stops", async () => {
    const api = new FakeSessionApi();

    await streamText(api, target, chunks("a\n"), { flushMs: 10, status: "active" });

    expect(api.calls.at(-1)).toEqual(["stopStream", { channel: "D1", ts: "1900.1", status: "active" }]);
  });

  test("reopens the stream in the same thread before Slack's 10 minute limit", async () => {
    const api = new FakeSessionApi();

    await streamText(api, target, chunks("a\n", 40, "b\n"), { flushMs: 10, maxStreamMs: 20 });

    expect(api.calls).toEqual([
      ["startStream", { channel: "D1", threadTs: "1717.1", text: "a\n" }],
      ["stopStream", { channel: "D1", ts: "1900.1" }],
      ["startStream", { channel: "D1", threadTs: "1717.1", text: "b\n" }],
      ["stopStream", { channel: "D1", ts: "1900.2" }],
    ]);
  });

  test("empty input opens no stream", async () => {
    const api = new FakeSessionApi();

    await streamText(api, target, chunks(), { flushMs: 10 });

    expect(api.calls).toEqual([]);
  });
});
