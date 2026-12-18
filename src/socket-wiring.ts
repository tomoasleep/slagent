import type { SlackEvent } from "./events.ts";
import type { InteractivePayload } from "./questions.ts";

export interface Envelope {
  type: string;
  body: unknown;
  ack: () => Promise<void>;
}

export interface SocketSource {
  onEnvelope(handler: (envelope: Envelope) => Promise<void>): void;
}

export interface SocketHandlers {
  questions: { handleInteraction(payload: InteractivePayload): Promise<void> };
  events: { handle(event: SlackEvent): void };
}

export const wireSocket = (source: SocketSource, handlers: SocketHandlers, onError: (err: unknown) => void) => {
  source.onEnvelope(async ({ type, body, ack }) => {
    await ack();
    try {
      if (type === "interactive") await handlers.questions.handleInteraction(body as InteractivePayload);
      if (type === "events_api") handlers.events.handle((body as { event: SlackEvent }).event);
    } catch (err) {
      onError(err);
    }
  });
};
