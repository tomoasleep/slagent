import type { BlockActionsPayload } from "./questions.ts";

export interface InteractiveEnvelope {
  body: { type: string };
  ack: () => Promise<void>;
}

export interface SocketSource {
  onInteractive(handler: (envelope: InteractiveEnvelope) => Promise<void>): void;
}

export const wireSocket = (
  source: SocketSource,
  questions: { handleInteraction(payload: BlockActionsPayload): Promise<void> },
  onError: (err: unknown) => void,
) => {
  source.onInteractive(async ({ body, ack }) => {
    await ack();
    if (body.type !== "block_actions") return;
    try {
      await questions.handleInteraction(body as BlockActionsPayload);
    } catch (err) {
      onError(err);
    }
  });
};
