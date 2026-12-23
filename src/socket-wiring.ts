import type { SlackEvent } from "./events.ts";
import type { BlockActionsPayload, InteractivePayload } from "./questions.ts";

export interface Envelope {
  type: string;
  body: unknown;
  ack: () => Promise<void>;
}

export interface SocketSource {
  onEnvelope(handler: (envelope: Envelope) => Promise<void>): void;
}

export interface SocketHandlers {
  questions: { handleInteraction(payload: InteractivePayload): Promise<boolean> };
  events: { handle(event: SlackEvent): void; handleAction(payload: BlockActionsPayload): void };
}

export const wireSocket = (source: SocketSource, handlers: SocketHandlers, onError: (err: unknown) => void) => {
  source.onEnvelope(async ({ type, body, ack }) => {
    await ack();
    try {
      if (type === "interactive") {
        const claimed = await handlers.questions.handleInteraction(body as InteractivePayload);
        if (!claimed) handlers.events.handleAction(body as BlockActionsPayload);
      }
      if (type === "events_api") handlers.events.handle((body as { event: SlackEvent }).event);
    } catch (err) {
      onError(err);
    }
  });
};
