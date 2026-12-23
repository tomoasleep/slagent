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
  input?: string;
  blocks?: unknown[];
  answerAction?: string;
  from?: string[];
  expiresAt?: string;
}

interface QuestionSpec {
  text: string;
  choices: Choice[];
  input?: string;
  blocks?: unknown[];
  answerAction?: string;
}

export interface BlockAction {
  type?: string;
  block_id?: string;
  action_id?: string;
  value?: string;
  selected_option?: { value?: string };
}

export interface BlockActionsPayload {
  type: "block_actions";
  user: { id: string };
  trigger_id?: string;
  container?: { type?: string; message_ts?: string; channel_id?: string };
  view?: { type?: string };
  message?: { thread_ts?: string };
  actions: BlockAction[];
}

export interface ViewSubmissionPayload {
  type: "view_submission";
  user: { id: string };
  view: {
    callback_id?: string;
    private_metadata?: string;
    state: { values: Record<string, Record<string, { value?: string | null }>> };
  };
}

export type InteractivePayload = BlockActionsPayload | ViewSubmissionPayload | { type: string };

const BLOCK_ID_PREFIX = "slagent:";
const INPUT_ACTION_ID = "input";
const INPUT_CALLBACK_ID = "slagent_input";
const SHOWN_ANSWER_LENGTH = 500;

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
    const spec: QuestionSpec = {
      text: input.text,
      choices: input.choices,
      input: input.input,
      blocks: input.blocks,
      answerAction: input.answerAction,
    };
    const { id } = this.store.createQuestion({
      channel: input.channel,
      threadTs: input.threadTs,
      kind: input.blocks ? "blocks" : input.input === undefined ? "choice" : "input",
      spec,
      allowedFrom: input.from ?? [],
      expiresAt: input.expiresAt,
    });
    const posted = await this.slack.postMessage({
      channel: input.channel,
      threadTs: input.threadTs,
      text: input.text,
      blocks: spec.blocks ?? pendingBlocks(id, spec),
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

  async handleInteraction(payload: InteractivePayload): Promise<boolean> {
    if (payload.type === "block_actions") return this.handleBlockActions(payload as BlockActionsPayload);
    if (payload.type === "view_submission") await this.handleViewSubmission(payload as ViewSubmissionPayload);
    return true;
  }

  private async handleBlockActions(payload: BlockActionsPayload): Promise<boolean> {
    const action = payload.actions[0];
    if (!action?.block_id?.startsWith(BLOCK_ID_PREFIX)) return this.handleCustomBlockAction(payload, action);
    await this.handleOwnBlockAction(payload, action, action.block_id.slice(BLOCK_ID_PREFIX.length));
    return true;
  }

  private async handleOwnBlockAction(payload: BlockActionsPayload, action: BlockAction, id: string): Promise<void> {
    const question = this.get(id);
    if (!question || question.status !== "pending" || !this.canAnswer(question, payload.user.id)) return;

    if (action.action_id === INPUT_ACTION_ID && payload.trigger_id) {
      await this.slack.openView({ triggerId: payload.trigger_id, view: inputModal(id, question.spec as QuestionSpec) });
      return;
    }
    if (action.value !== undefined) await this.answer(id, payload.user.id, action.value, `*${action.value}*`);
  }

  private async handleCustomBlockAction(
    payload: BlockActionsPayload,
    action: BlockAction | undefined,
  ): Promise<boolean> {
    const { channel_id: channel, message_ts: messageTs } = payload.container ?? {};
    if (!action || !channel || !messageTs) return false;
    const question = this.store.getQuestionByMessage(channel, messageTs);
    if (question?.kind !== "blocks") return false;
    if (action.action_id !== (question.spec as QuestionSpec).answerAction) return false;

    const value = action.value ?? action.selected_option?.value;
    if (value !== undefined && this.canAnswer(question, payload.user.id)) {
      await this.answer(question.id, payload.user.id, value, `*${value}*`);
    }
    return true;
  }

  private async handleViewSubmission(payload: ViewSubmissionPayload): Promise<void> {
    const { view } = payload;
    if (view.callback_id !== INPUT_CALLBACK_ID || !view.private_metadata) return;
    const id = view.private_metadata;
    const question = this.get(id);
    if (!question || !this.canAnswer(question, payload.user.id)) return;

    const value = view.state.values.answer?.value?.value ?? "";
    const shown = value.length > SHOWN_ANSWER_LENGTH ? `${value.slice(0, SHOWN_ANSWER_LENGTH)}…` : value;
    await this.answer(id, payload.user.id, value, `\n>${shown.replaceAll("\n", "\n>")}`);
  }

  private async answer(id: string, user: string, value: string, shown: string): Promise<void> {
    const answered = this.store.recordAnswer(id, { value, user, at: new Date().toISOString() });
    if (!answered) return;

    this.notify(id);
    await this.closeMessage(id, `<@${user}> answered ${shown}`);
  }

  private canAnswer(question: Question, user: string): boolean {
    if (!this.allowedUsers.has(user)) return false;
    return question.allowedFrom.length === 0 || question.allowedFrom.includes(user);
  }

  private async closeMessage(id: string, footer: string): Promise<void> {
    const question = this.get(id);
    if (!question?.messageTs) return;
    const spec = question.spec as QuestionSpec;
    await this.slack.updateMessage({
      channel: question.channel,
      ts: question.messageTs,
      text: spec.text,
      blocks: [...closedBlocks(spec), { type: "context", elements: [{ type: "mrkdwn", text: footer }] }],
    });
  }

  private notify(id: string): void {
    for (const done of [...(this.waiters.get(id) ?? [])]) done();
    this.waiters.delete(id);
  }
}

const textBlock = (text: string) => ({ type: "section", text: { type: "mrkdwn", text } });

const closedBlocks = (spec: QuestionSpec) =>
  spec.blocks
    ? spec.blocks.filter((b) => !["actions", "input"].includes((b as { type?: string }).type ?? ""))
    : [textBlock(spec.text)];

const pendingBlocks = (id: string, spec: QuestionSpec) => [
  textBlock(spec.text),
  {
    type: "actions",
    block_id: `${BLOCK_ID_PREFIX}${id}`,
    elements: [
      ...(spec.input === undefined
        ? []
        : [{ type: "button", action_id: INPUT_ACTION_ID, text: { type: "plain_text", text: spec.input || "Answer" } }]),
      ...spec.choices.map((choice, index) => ({
        type: "button",
        action_id: `choice_${index}`,
        text: { type: "plain_text", text: choice.label ?? choice.value },
        value: choice.value,
      })),
    ],
  },
];

const inputModal = (id: string, spec: QuestionSpec) => ({
  type: "modal",
  callback_id: INPUT_CALLBACK_ID,
  private_metadata: id,
  title: { type: "plain_text", text: "slagent" },
  submit: { type: "plain_text", text: "Send" },
  close: { type: "plain_text", text: "Cancel" },
  blocks: [
    textBlock(spec.text),
    {
      type: "input",
      block_id: "answer",
      label: { type: "plain_text", text: spec.input || "Answer" },
      element: { type: "plain_text_input", action_id: "value", multiline: true },
    },
  ],
});
