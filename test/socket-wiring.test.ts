import { describe, expect, test } from "vitest";
import { type Envelope, type SocketSource, wireSocket } from "../src/socket-wiring.ts";

class FakeSocketSource implements SocketSource {
  private handler?: (envelope: Envelope) => Promise<void>;
  onEnvelope(handler: (envelope: Envelope) => Promise<void>) {
    this.handler = handler;
  }
  deliver(type: string, body: unknown) {
    const acks: number[] = [];
    const done = this.handler?.({ type, body, ack: async () => void acks.push(Date.now()) });
    return { acks, done };
  }
}

const setup = (handleInteraction: (p: unknown) => Promise<boolean> = async () => true) => {
  const source = new FakeSocketSource();
  const interactions: unknown[] = [];
  const events: unknown[] = [];
  const actions: unknown[] = [];
  const errors: unknown[] = [];
  wireSocket(
    source,
    {
      questions: {
        handleInteraction: async (p) => {
          interactions.push(p);
          return handleInteraction(p);
        },
      },
      events: { handle: (e) => void events.push(e), handleAction: (p) => void actions.push(p) },
    },
    (err) => errors.push(err),
  );
  return { source, interactions, events, actions, errors };
};

describe("wireSocket", () => {
  test("acks interactive payloads and hands them to the questions", async () => {
    const { source, interactions } = setup();

    const { acks, done } = source.deliver("interactive", { type: "block_actions" });
    await done;

    expect(acks).toHaveLength(1);
    expect(interactions).toEqual([{ type: "block_actions" }]);
  });

  test("hands a block action no question claimed to the events", async () => {
    const { source, actions } = setup(async () => false);

    await source.deliver("interactive", { type: "block_actions" }).done;

    expect(actions).toEqual([{ type: "block_actions" }]);
  });

  test("keeps a block action claimed by a question out of the events", async () => {
    const { source, actions } = setup(async () => true);

    await source.deliver("interactive", { type: "block_actions" }).done;

    expect(actions).toEqual([]);
  });

  test("acks Events API envelopes and hands the inner event to the events", async () => {
    const { source, events } = setup();

    const { acks, done } = source.deliver("events_api", { event: { type: "message", text: "hi" } });
    await done;

    expect(acks).toHaveLength(1);
    expect(events).toEqual([{ type: "message", text: "hi" }]);
  });

  test("acks other envelopes without handling them", async () => {
    const { source, interactions, events } = setup();

    const { acks, done } = source.deliver("slash_commands", {});
    await done;

    expect(acks).toHaveLength(1);
    expect([...interactions, ...events]).toEqual([]);
  });

  test("reports a handler failure instead of throwing", async () => {
    const { source, errors } = setup(async () => {
      throw new Error("chat.update failed");
    });

    const { done } = source.deliver("interactive", { type: "block_actions" });

    await expect(done).resolves.toBeUndefined();
    expect(errors).toHaveLength(1);
  });
});
