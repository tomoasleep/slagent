import { describe, expect, test } from "vitest";
import { type InteractiveEnvelope, type SocketSource, wireSocket } from "../src/socket-wiring.ts";

class FakeSocketSource implements SocketSource {
  private handler?: (envelope: InteractiveEnvelope) => Promise<void>;
  onInteractive(handler: (envelope: InteractiveEnvelope) => Promise<void>) {
    this.handler = handler;
  }
  deliver(body: { type: string }) {
    const acks: number[] = [];
    const done = this.handler?.({ body, ack: async () => void acks.push(Date.now()) });
    return { acks, done };
  }
}

describe("wireSocket", () => {
  test("acks the envelope and hands block_actions to the questions", async () => {
    const source = new FakeSocketSource();
    const handled: unknown[] = [];
    wireSocket(source, { handleInteraction: async (p) => void handled.push(p) }, () => {});

    const { acks, done } = source.deliver({ type: "block_actions" });
    await done;

    expect(acks).toHaveLength(1);
    expect(handled).toEqual([{ type: "block_actions" }]);
  });

  test("acks but ignores other interactive payloads", async () => {
    const source = new FakeSocketSource();
    const handled: unknown[] = [];
    wireSocket(source, { handleInteraction: async (p) => void handled.push(p) }, () => {});

    const { acks, done } = source.deliver({ type: "view_submission" });
    await done;

    expect(acks).toHaveLength(1);
    expect(handled).toEqual([]);
  });

  test("reports a handler failure instead of throwing", async () => {
    const source = new FakeSocketSource();
    const errors: unknown[] = [];
    wireSocket(
      source,
      {
        handleInteraction: async () => {
          throw new Error("chat.update failed");
        },
      },
      (err) => errors.push(err),
    );

    const { done } = source.deliver({ type: "block_actions" });

    await expect(done).resolves.toBeUndefined();
    expect(errors).toHaveLength(1);
  });
});
