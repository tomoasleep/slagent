import { parseArgs } from "node:util";
import { readBlocks } from "./blocks.ts";
import { loadConfig } from "./config.ts";
import { renameSession, type SessionTarget, setSessionStatus, startSession } from "./session.ts";
import { WebSlackApi } from "./slack-api.ts";
import { streamText } from "./stream.ts";

const targetOptions = {
  channel: { type: "string", default: process.env.SLAGENT_CHANNEL },
  thread: { type: "string", default: process.env.SLAGENT_THREAD_TS },
} as const;

const requireTarget = (values: { channel?: string; thread?: string }): SessionTarget => {
  if (!values.channel) throw new Error("--channel is required (or set SLAGENT_CHANNEL)");
  if (!values.thread) throw new Error("--thread is required (or set SLAGENT_THREAD_TS)");
  return { channel: values.channel, threadTs: values.thread };
};

const webApi = () => new WebSlackApi(loadConfig().botToken);

const SESSION_USAGE = "usage: slagent session <start|status|rename>";

export const session = async (argv: string[]) => {
  const [sub, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: { ...targetOptions, title: { type: "string" }, user: { type: "string" } },
  });

  switch (sub) {
    case "start": {
      if (!values.channel) throw new Error("--channel is required (or set SLAGENT_CHANNEL)");
      if (!values.title) throw new Error("--title is required");
      const target = await startSession(webApi(), { channel: values.channel, title: values.title, user: values.user });
      console.log(JSON.stringify({ channel: target.channel, thread_ts: target.threadTs }));
      return;
    }
    case "status": {
      const target = requireTarget(values);
      const status = positionals[0];
      if (!status) throw new Error("usage: slagent session status <processing|active|suspended|closed>");
      await setSessionStatus(webApi(), target, status);
      return;
    }
    case "rename": {
      const target = requireTarget(values);
      const title = positionals[0];
      if (!title) throw new Error("usage: slagent session rename <title>");
      await renameSession(webApi(), target, title);
      return;
    }
    default:
      throw new Error(SESSION_USAGE);
  }
};

export const stream = async (argv: string[]) => {
  const { values } = parseArgs({ args: argv, options: { ...targetOptions, status: { type: "string" } } });
  const target = requireTarget(values);
  process.stdin.setEncoding("utf8");
  await streamText(webApi(), target, process.stdin, { status: values.status });
};

export const home = async (argv: string[]) => {
  const [sub, ...rest] = argv;
  if (sub !== "publish") throw new Error("usage: slagent home publish --user U --blocks FILE|-");
  const { values } = parseArgs({ args: rest, options: { user: { type: "string" }, blocks: { type: "string" } } });
  if (!values.user) throw new Error("--user is required");
  if (values.blocks === undefined) throw new Error("--blocks is required");
  await webApi().publishHome({ user: values.user, blocks: await readBlocks(values.blocks) });
};

const updatePost = async (argv: string[]) => {
  const { values } = parseArgs({
    args: argv,
    options: {
      channel: targetOptions.channel,
      ts: { type: "string" },
      text: { type: "string" },
      blocks: { type: "string" },
    },
  });
  if (!values.channel) throw new Error("--channel is required (or set SLAGENT_CHANNEL)");
  if (!values.ts) throw new Error("--ts is required");
  if (values.text === undefined && values.blocks === undefined) throw new Error("--text or --blocks is required");
  await webApi().updateMessage({
    channel: values.channel,
    ts: values.ts,
    text: values.text ?? "",
    blocks: values.blocks === undefined ? [] : await readBlocks(values.blocks),
  });
};

export const post = async (argv: string[]) => {
  if (argv[0] === "update") return updatePost(argv.slice(1));
  const { values } = parseArgs({
    args: argv,
    options: { ...targetOptions, text: { type: "string" }, blocks: { type: "string" } },
  });
  if (!values.channel) throw new Error("--channel is required (or set SLAGENT_CHANNEL)");
  if (values.text === undefined && values.blocks === undefined) throw new Error("--text or --blocks is required");
  const blocks = values.blocks === undefined ? [] : await readBlocks(values.blocks);
  const posted = await webApi().postMessage({
    channel: values.channel,
    threadTs: values.thread || undefined,
    text: values.text ?? "",
    blocks,
  });
  console.log(JSON.stringify({ channel: posted.channel, ts: posted.ts }));
};
