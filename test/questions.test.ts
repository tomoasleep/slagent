import { describe, expect, test } from "vitest";
import { Questions } from "../src/questions.ts";
import type { SlackApi } from "../src/slack-api.ts";
import { Store } from "../src/store.ts";

class FakeSlackApi implements SlackApi {
  posted: { channel: string; threadTs?: string; text: string; blocks: unknown[] }[] = [];
  updated: { channel: string; ts: string; text: string; blocks: unknown[] }[] = [];

  async postMessage(msg: { channel: string; threadTs?: string; text: string; blocks: unknown[] }) {
    this.posted.push(msg);
    return { ts: `1800.${this.posted.length}`, channel: msg.channel.startsWith("U") ? `D_${msg.channel}` : msg.channel };
  }

  async updateMessage(msg: { channel: string; ts: string; text: string; blocks: unknown[] }) {
    this.updated.push(msg);
  }

  opened: { triggerId: string; view: unknown }[] = [];
  async openView(args: { triggerId: string; view: unknown }) {
    this.opened.push(args);
  }
}

const setup = (allowedUsers = ["U_OK"]) => {
  const slack = new FakeSlackApi();
  const questions = new Questions({ store: new Store(":memory:"), slack, allowedUsers });
  return { slack, questions };
};

const clickChoice = (questions: Questions, slack: FakeSlackApi, user: string, index: number) => {
  const block = (slack.posted[0]?.blocks as { type: string; block_id?: string; elements?: { action_id: string; value: string }[] }[]).find(
    (b) => b.type === "actions",
  );
  const button = block?.elements?.[index];
  return questions.handleInteraction({
    type: "block_actions",
    user: { id: user },
    trigger_id: "trigger",
    actions: [{ block_id: block?.block_id, action_id: button?.action_id, value: button?.value }],
  });
};

describe("Questions", () => {
  test("ask posts the question with one button per choice", async () => {
    const { slack, questions } = setup();

    const { id } = await questions.ask({
      channel: "C1",
      threadTs: "1717.12",
      text: "deploy?",
      choices: [{ value: "yes", label: "Yes" }, { value: "no" }],
    });

    expect(questions.get(id)?.status).toBe("pending");
    expect(slack.posted).toHaveLength(1);
    expect(slack.posted[0]).toMatchObject({ channel: "C1", threadTs: "1717.12", text: "deploy?" });
    const actions = slack.posted[0]?.blocks.find((b) => (b as { type: string }).type === "actions");
    expect(actions).toMatchObject({
      elements: [
        { type: "button", text: { type: "plain_text", text: "Yes" }, value: "yes" },
        { type: "button", text: { type: "plain_text", text: "no" }, value: "no" },
      ],
    });
  });

  test("a click by an allowed user answers and marks the message as answered", async () => {
    const { slack, questions } = setup();
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }, { value: "no" }] });

    await clickChoice(questions, slack, "U_OK", 1);

    expect(questions.get(id)).toMatchObject({ status: "answered", answer: { value: "no", user: "U_OK" } });
    expect(slack.updated).toHaveLength(1);
    expect(slack.updated[0]).toMatchObject({ channel: "C1", ts: "1800.1" });
    expect(JSON.stringify(slack.updated[0]?.blocks)).toContain("<@U_OK>");
    expect(slack.updated[0]?.blocks.some((b) => (b as { type: string }).type === "actions")).toBe(false);
  });

  test("a question sent to a user ID is tracked in the DM channel Slack posted to", async () => {
    const { slack, questions } = setup();
    const { id } = await questions.ask({ channel: "U_OK", text: "deploy?", choices: [{ value: "yes" }] });

    expect(questions.get(id)?.channel).toBe("D_U_OK");
    await clickChoice(questions, slack, "U_OK", 0);
    expect(slack.updated[0]).toMatchObject({ channel: "D_U_OK", ts: "1800.1" });
  });

  test("a click by a user outside allowed_users is ignored", async () => {
    const { slack, questions } = setup();
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });

    await clickChoice(questions, slack, "U_STRANGER", 0);

    expect(questions.get(id)?.status).toBe("pending");
    expect(slack.updated).toHaveLength(0);
  });

  test("--from narrows who can answer within allowed_users", async () => {
    const { slack, questions } = setup(["U_OK", "U_OTHER"]);
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }], from: ["U_OTHER"] });

    await clickChoice(questions, slack, "U_OK", 0);
    expect(questions.get(id)?.status).toBe("pending");

    await clickChoice(questions, slack, "U_OTHER", 0);
    expect(questions.get(id)?.status).toBe("answered");
  });

  test("wait resolves when the question gets answered", async () => {
    const { slack, questions } = setup();
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });

    const waiting = questions.wait(id, 5_000);
    await clickChoice(questions, slack, "U_OK", 0);

    expect(await waiting).toMatchObject({ status: "answered", answer: { value: "yes" } });
  });

  test("wait returns the pending question when it times out", async () => {
    const { questions } = setup();
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });

    expect(await questions.wait(id, 10)).toMatchObject({ status: "pending" });
  });

  test("wait returns immediately for an already answered question", async () => {
    const { slack, questions } = setup();
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });
    await clickChoice(questions, slack, "U_OK", 0);

    expect(await questions.wait(id, 60_000)).toMatchObject({ status: "answered" });
  });

  test("a failing message update does not keep waiters asleep", async () => {
    const { slack, questions } = setup();
    slack.updateMessage = async () => {
      throw new Error("chat.update failed");
    };
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });

    const waiting = questions.wait(id, 5_000);
    await clickChoice(questions, slack, "U_OK", 0).catch(() => {});

    expect(await waiting).toMatchObject({ status: "answered" });
  });

  test("wait wakes up as expired when the question expires before the timeout", async () => {
    const { questions } = setup();
    const { id } = await questions.ask({
      channel: "C1",
      text: "deploy?",
      choices: [{ value: "yes" }],
      expiresAt: new Date(Date.now() + 50).toISOString(),
    });

    const started = Date.now();
    expect(await questions.wait(id, 5_000)).toMatchObject({ status: "expired" });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  test("cancel resolves waiters as cancelled and removes the buttons", async () => {
    const { slack, questions } = setup();
    const { id } = await questions.ask({ channel: "C1", text: "deploy?", choices: [{ value: "yes" }] });

    const waiting = questions.wait(id, 5_000);
    await questions.cancel(id);

    expect(await waiting).toMatchObject({ status: "cancelled" });
    expect(slack.updated[0]?.blocks.some((b) => (b as { type: string }).type === "actions")).toBe(false);
  });
});

describe("Questions with free-text input", () => {
  const askInput = (questions: Questions) =>
    questions.ask({ channel: "C1", text: "why?", choices: [], input: "Reason" });

  const clickInput = (questions: Questions, slack: FakeSlackApi, user: string) => {
    const block = (slack.posted[0]?.blocks as { type: string; block_id?: string; elements?: { action_id: string }[] }[]).find(
      (b) => b.type === "actions",
    );
    return questions.handleInteraction({
      type: "block_actions",
      user: { id: user },
      trigger_id: "trigger-1",
      actions: [{ block_id: block?.block_id, action_id: block?.elements?.[0]?.action_id }],
    });
  };

  const submit = (questions: Questions, id: string, user: string, value: string) =>
    questions.handleInteraction({
      type: "view_submission",
      user: { id: user },
      view: {
        callback_id: "slagent_input",
        private_metadata: id,
        state: { values: { answer: { value: { type: "plain_text_input", value } } } },
      },
    } as never);

  test("ask posts a button that opens the input", async () => {
    const { slack, questions } = setup();
    await askInput(questions);

    const actions = slack.posted[0]?.blocks.find((b) => (b as { type: string }).type === "actions");
    expect(actions).toMatchObject({
      elements: [{ type: "button", action_id: "input", text: { type: "plain_text", text: "Reason" } }],
    });
  });

  test("the button opens a modal for the question", async () => {
    const { slack, questions } = setup();
    const { id } = await askInput(questions);

    await clickInput(questions, slack, "U_OK");

    expect(slack.opened).toHaveLength(1);
    expect(slack.opened[0]).toMatchObject({
      triggerId: "trigger-1",
      view: { type: "modal", callback_id: "slagent_input", private_metadata: id },
    });
    expect(JSON.stringify(slack.opened[0]?.view)).toContain("Reason");
    expect(questions.get(id)?.status).toBe("pending");
  });

  test("the button does nothing for users who may not answer", async () => {
    const { slack, questions } = setup();
    await askInput(questions);

    await clickInput(questions, slack, "U_STRANGER");

    expect(slack.opened).toEqual([]);
  });

  test("submitting the modal answers with the text and closes the message", async () => {
    const { slack, questions } = setup();
    const { id } = await askInput(questions);

    await submit(questions, id, "U_OK", "because");

    expect(questions.get(id)).toMatchObject({ status: "answered", answer: { value: "because", user: "U_OK" } });
    expect(JSON.stringify(slack.updated[0]?.blocks)).toContain("because");
  });

  test("a long answer is recorded in full but shortened in the message", async () => {
    const { slack, questions } = setup();
    const { id } = await askInput(questions);
    const long = "x".repeat(5000);

    await submit(questions, id, "U_OK", long);

    expect(questions.get(id)?.answer?.value).toBe(long);
    expect(JSON.stringify(slack.updated[0]?.blocks).length).toBeLessThan(2000);
  });

  test("a submission from a user who may not answer is ignored", async () => {
    const { questions } = setup();
    const { id } = await askInput(questions);

    await submit(questions, id, "U_STRANGER", "because");

    expect(questions.get(id)?.status).toBe("pending");
  });
});

describe("Questions with custom blocks", () => {
  const blocks = [
    { type: "section", text: { type: "mrkdwn", text: "Pick an environment" } },
    {
      type: "actions",
      elements: [
        { type: "button", action_id: "env", value: "staging", text: { type: "plain_text", text: "Staging" } },
        { type: "button", action_id: "help", value: "help", text: { type: "plain_text", text: "Help" } },
      ],
    },
  ];

  const act = (questions: Questions, user: string, action: Record<string, unknown>) =>
    questions.handleInteraction({
      type: "block_actions",
      user: { id: user },
      container: { message_ts: "1800.1", channel_id: "C1" },
      actions: [action],
    } as never);

  const askBlocks = (questions: Questions) =>
    questions.ask({ channel: "C1", text: "Pick", choices: [], blocks, answerAction: "env" });

  test("ask posts the given blocks as they are", async () => {
    const { slack, questions } = setup();
    await askBlocks(questions);

    expect(slack.posted[0]?.blocks).toEqual(blocks);
  });

  test("the answer action answers with its value and the message keeps its content", async () => {
    const { slack, questions } = setup();
    const { id } = await askBlocks(questions);

    await act(questions, "U_OK", { action_id: "env", value: "staging" });

    expect(questions.get(id)).toMatchObject({ status: "answered", answer: { value: "staging" } });
    const updated = slack.updated[0]?.blocks as { type: string }[];
    expect(updated[0]).toEqual(blocks[0]);
    expect(updated.some((b) => b.type === "actions")).toBe(false);
  });

  test("a selected option answers with the option value", async () => {
    const { questions } = setup();
    const { id } = await askBlocks(questions);

    await act(questions, "U_OK", { action_id: "env", selected_option: { value: "production" } });

    expect(questions.get(id)?.answer?.value).toBe("production");
  });

  test("other actions in the message do not answer", async () => {
    const { questions } = setup();
    const { id } = await askBlocks(questions);

    await act(questions, "U_OK", { action_id: "help", value: "help" });

    expect(questions.get(id)?.status).toBe("pending");
  });

  test("claims the answer action, even from a user who may not answer", async () => {
    const { questions } = setup();
    await askBlocks(questions);

    expect(await act(questions, "U_STRANGER", { action_id: "env", value: "staging" })).toBe(true);
    expect(await act(questions, "U_OK", { action_id: "env", value: "staging" })).toBe(true);
  });

  test("leaves other actions to the events", async () => {
    const { questions } = setup();
    await askBlocks(questions);

    expect(await act(questions, "U_OK", { action_id: "help", value: "help" })).toBe(false);
  });

  test("leaves actions on messages it did not post to the events", async () => {
    const { questions } = setup();

    expect(await act(questions, "U_OK", { action_id: "refresh" })).toBe(false);
  });

  test("claims buttons slagent made even when the question is gone", async () => {
    const { questions } = setup();

    expect(await act(questions, "U_OK", { block_id: "slagent:q_gone", action_id: "choice_0", value: "yes" })).toBe(true);
  });
});
