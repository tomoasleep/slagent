import type { SlackApi } from "./slack-api.ts";
import type { Question, Store } from "./store.ts";

export interface Choice {
  value: string;
  label?: string;
}

export interface AskInput {
  channel: string;
  threadTs?: string;
  text: string;
  choices: Choice[];
  from?: string[];
  expiresAt?: string;
}

interface ChoiceSpec {
  text: string;
  choices: Choice[];
}

export interface BlockActionsPayload {
  type: "block_actions";
  user: { id: string };
  trigger_id?: string;
  actions: { block_id?: string; action_id?: string; value?: string }[];
}

const BLOCK_ID_PREFIX = "slagent:";

export class Questions {
  private store: Store;
  private slack: SlackApi;
  private allowedUsers: Set<string>;
  private waiters = new Map<string, Set<() => void>>();

  constructor(deps: { store: Store; slack: SlackApi; allowedUsers: string[] }) {
    this.store = deps.store;
    this.slack = deps.slack;
    this.allowedUsers = new Set(deps.allowedUsers);
  }

  async ask(input: AskInput): Promise<{ id: string }> {
    const spec: ChoiceSpec = { text: input.text, choices: input.choices };
    const { id } = this.store.createQuestion({
      channel: input.channel,
      threadTs: input.threadTs,
      kind: "choice",
      spec,
      allowedFrom: input.from ?? [],
      expiresAt: input.expiresAt,
    });
    const posted = await this.slack.postMessage({
      channel: input.channel,
      threadTs: input.threadTs,
      text: input.text,
      blocks: pendingBlocks(id, spec),
    });
    this.store.setPosted(id, posted);
    return { id };
  }

  get(id: string): Question | undefined {
    return this.store.getQuestion(id);
  }

  async wait(id: string, timeoutMs: number): Promise<Question | undefined> {
    const current = this.get(id);
    if (current?.status !== "pending") return current;
    if (current.expiresAt) {
      timeoutMs = Math.min(timeoutMs, Math.max(0, Date.parse(current.expiresAt) - Date.now()));
    }

    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.waiters.get(id)?.delete(done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      if (!this.waiters.has(id)) this.waiters.set(id, new Set());
      this.waiters.get(id)?.add(done);
    });
    return this.get(id);
  }

  async cancel(id: string): Promise<Question | undefined> {
    if (this.store.cancel(id)) {
      this.notify(id);
      await this.closeMessage(id, "_Cancelled_");
    }
    return this.get(id);
  }

  async handleInteraction(payload: BlockActionsPayload): Promise<void> {
    const action = payload.actions[0];
    if (!action?.block_id?.startsWith(BLOCK_ID_PREFIX) || action.value === undefined) return;

    const id = action.block_id.slice(BLOCK_ID_PREFIX.length);
    const question = this.get(id);
    if (!question || !this.canAnswer(question, payload.user.id)) return;

    const answered = this.store.recordAnswer(id, {
      value: action.value,
      user: payload.user.id,
      at: new Date().toISOString(),
    });
    if (!answered) return;

    this.notify(id);
    await this.closeMessage(id, `<@${payload.user.id}> answered *${action.value}*`);
  }

  private canAnswer(question: Question, user: string): boolean {
    if (!this.allowedUsers.has(user)) return false;
    return question.allowedFrom.length === 0 || question.allowedFrom.includes(user);
  }

  private async closeMessage(id: string, footer: string): Promise<void> {
    const question = this.get(id);
    if (!question?.messageTs) return;
    const spec = question.spec as ChoiceSpec;
    await this.slack.updateMessage({
      channel: question.channel,
      ts: question.messageTs,
      text: spec.text,
      blocks: [textBlock(spec.text), { type: "context", elements: [{ type: "mrkdwn", text: footer }] }],
    });
  }

  private notify(id: string): void {
    for (const done of [...(this.waiters.get(id) ?? [])]) done();
    this.waiters.delete(id);
  }
}

const textBlock = (text: string) => ({ type: "section", text: { type: "mrkdwn", text } });

const pendingBlocks = (id: string, spec: ChoiceSpec) => [
  textBlock(spec.text),
  {
    type: "actions",
    block_id: `${BLOCK_ID_PREFIX}${id}`,
    elements: spec.choices.map((choice, index) => ({
      type: "button",
      action_id: `choice_${index}`,
      text: { type: "plain_text", text: choice.label ?? choice.value },
      value: choice.value,
    })),
  },
];
