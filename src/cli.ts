#!/usr/bin/env node
import { parseArgs } from "node:util";
import { readBlocks } from "./blocks.ts";
import { parseDuration } from "./duration.ts";
import { DaemonUnavailableError, IpcClient, type QuestionOutput } from "./ipc-client.ts";
import { socketPath } from "./paths.ts";
import type { Choice } from "./questions.ts";

const EXIT = { ok: 0, error: 1, timeout: 2, closed: 3, noDaemon: 4 } as const;

const DEFAULT_WAIT = "24h";

const parseChoice = (raw: string): Choice => {
  const eq = raw.indexOf("=");
  return eq === -1 ? { value: raw } : { value: raw.slice(0, eq), label: raw.slice(eq + 1) };
};

const exitCodeFor = (q: QuestionOutput, waited: boolean) => {
  if (q.status === "expired" || q.status === "cancelled") return EXIT.closed;
  if (waited && q.status === "pending") return EXIT.timeout;
  return EXIT.ok;
};

const printQuestion = (q: QuestionOutput, waited: boolean) => {
  console.log(JSON.stringify(q));
  return exitCodeFor(q, waited);
};

const ask = async (client: IpcClient, argv: string[]) => {
  const { values } = parseArgs({
    args: argv,
    options: {
      channel: { type: "string", default: process.env.SLAGENT_CHANNEL },
      thread: { type: "string", default: process.env.SLAGENT_THREAD_TS },
      text: { type: "string" },
      choice: { type: "string", multiple: true, default: [] },
      input: { type: "string" },
      blocks: { type: "string" },
      "answer-action": { type: "string" },
      from: { type: "string", multiple: true, default: [] },
      expires: { type: "string" },
      wait: { type: "boolean", default: false },
      timeout: { type: "string", default: DEFAULT_WAIT },
    },
  });
  if (!values.channel) throw new Error("--channel is required (or set SLAGENT_CHANNEL)");
  if (values.blocks !== undefined) {
    if (!values["answer-action"]) throw new Error("--blocks needs --answer-action <action_id>");
  } else {
    if (!values.text) throw new Error("--text is required");
    if (values.choice.length === 0 && values.input === undefined) throw new Error("--choice or --input is required");
  }

  const { id } = await client.ask({
    channel: values.channel,
    threadTs: values.thread,
    text: values.text ?? "",
    choices: values.choice.map(parseChoice),
    input: values.input,
    blocks: values.blocks === undefined ? undefined : await readBlocks(values.blocks),
    answerAction: values["answer-action"],
    from: values.from,
    expiresAt: values.expires ? new Date(Date.now() + parseDuration(values.expires)).toISOString() : undefined,
  });
  if (!values.wait) {
    console.log(id);
    return EXIT.ok;
  }
  return printQuestion(await client.wait(id, parseDuration(values.timeout)), true);
};

const answer = async (client: IpcClient, argv: string[]) => {
  const [sub, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: { timeout: { type: "string", default: DEFAULT_WAIT } },
  });
  const id = positionals[0];
  if (!id) throw new Error(`usage: slagent answer ${sub ?? "<get|wait|cancel>"} <id>`);

  switch (sub) {
    case "get":
      return printQuestion(await client.get(id), false);
    case "wait":
      return printQuestion(await client.wait(id, parseDuration(values.timeout)), true);
    case "cancel":
      return printQuestion(await client.cancel(id), false);
    default:
      throw new Error("usage: slagent answer <get|wait|cancel> <id>");
  }
};

const events = async (client: IpcClient, argv: string[]) => {
  const { values } = parseArgs({
    args: argv,
    options: { since: { type: "string" }, follow: { type: "boolean", default: false } },
  });
  let since = values.since === undefined ? (values.follow ? undefined : 0) : Number(values.since);
  do {
    const res = await client.events(since, values.follow ? client.longPoll : 0);
    for (const event of res.events) console.log(JSON.stringify(event));
    since = res.cursor;
  } while (values.follow);
  return EXIT.ok;
};

const main = async (argv: string[]): Promise<number> => {
  const [command, ...rest] = argv;
  if (command === "help" || command === "--help" || command === "-h") {
    const { HELP } = await import("./help.ts");
    process.stdout.write(HELP);
    return EXIT.ok;
  }
  if (command === "manifest") {
    const { manifest } = await import("./manifest.ts");
    console.log(JSON.stringify(manifest(rest[0] ?? "slagent"), null, 2));
    return EXIT.ok;
  }
  if (command === "session" || command === "stream" || command === "post" || command === "home") {
    const send = await import("./send-commands.ts");
    await send[command](rest);
    return EXIT.ok;
  }
  if (command === "daemon" && (rest[0] === "stop" || rest[0] === "restart")) {
    const { ensureDaemon, spawnDaemon, stopDaemon } = await import("./autostart.ts");
    if (!(await stopDaemon(socketPath()))) console.error(`slagent: the daemon for ${socketPath()} is not running`);
    if (rest[0] === "restart") await ensureDaemon(socketPath(), spawnDaemon);
    return EXIT.ok;
  }
  if (command === "daemon") {
    const { runDaemon } = await import("./daemon.ts");
    const { values } = parseArgs({ args: rest, options: { exec: { type: "string" } } });
    await runDaemon({ exec: values.exec });
    return EXIT.ok;
  }
  const longPollMs = process.env.SLAGENT_LONG_POLL_MS ? Number(process.env.SLAGENT_LONG_POLL_MS) : undefined;
  const { ensureDaemon, spawnDaemon } = await import("./autostart.ts");
  const startDaemon = () => ensureDaemon(socketPath(), spawnDaemon);
  const client = new IpcClient(socketPath(), longPollMs, startDaemon);
  if (command === "ask" || command === "answer" || command === "events") await startDaemon();
  switch (command) {
    case "ask":
      return ask(client, rest);
    case "answer":
      return answer(client, rest);
    case "events":
      return events(client, rest);
    default:
      console.error(`slagent: unknown command "${command ?? ""}". Run \`slagent help\` for usage.`);
      return EXIT.error;
  }
};

const takeProfile = (argv: string[]): string[] => {
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--profile") {
      const name = argv[++i];
      if (!name) throw new Error("--profile needs a name");
      process.env.SLAGENT_PROFILE = name;
    } else if (arg.startsWith("--profile=")) {
      process.env.SLAGENT_PROFILE = arg.slice("--profile=".length);
    } else {
      rest.push(arg);
    }
  }
  return rest;
};

try {
  process.exitCode = await main(takeProfile(process.argv.slice(2)));
} catch (err) {
  console.error(`slagent: ${(err as Error).message}`);
  process.exitCode = err instanceof DaemonUnavailableError ? EXIT.noDaemon : EXIT.error;
}
