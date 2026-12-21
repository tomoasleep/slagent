import { mkdirSync } from "node:fs";
import { SocketModeClient } from "@slack/socket-mode";
import { daemonConfig, loadConfig } from "./config.ts";
import { Events } from "./events.ts";
import { ExecRunner } from "./exec-runner.ts";
import { startIpcServer } from "./ipc-server.ts";
import { databasePath, socketPath, stateDir } from "./paths.ts";
import { Questions } from "./questions.ts";
import { WebSlackApi } from "./slack-api.ts";
import { wireSocket } from "./socket-wiring.ts";
import { Store } from "./store.ts";

export const runDaemon = async ({ exec }: { exec?: string } = {}) => {
  const config = daemonConfig(loadConfig());
  mkdirSync(stateDir(), { recursive: true, mode: 0o700 });

  const store = new Store(databasePath());
  store.prune();
  setInterval(() => store.prune(), 24 * 60 * 60 * 1000).unref();
  const slack = new WebSlackApi(config.botToken);
  const report = (err: unknown) => console.error(`slagent: ${(err as Error).message}`);
  const questions = new Questions({
    store,
    slack,
    allowedUsers: config.allowedUsers,
  });
  const events = new Events({ store, allowedUsers: config.allowedUsers });
  const runner = exec ? new ExecRunner({ api: slack, command: exec, onError: report }) : undefined;
  if (runner) events.subscribe((event) => runner.handle(event));
  const socket = new SocketModeClient({ appToken: config.appToken });
  let markStopped = () => {};
  const stopped = new Promise<void>((resolve) => (markStopped = resolve));
  const stop = async () => {
    runner?.shutdown();
    await socket.disconnect();
    await server.stop();
    markStopped();
  };
  const server = await startIpcServer({ questions, events, socketPath: socketPath(), onShutdown: stop });
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  wireSocket(
    {
      onEnvelope: (handler) =>
        socket.on("slack_event", (envelope) => {
          if (process.env.SLAGENT_DEBUG) console.error(`slagent: ${envelope.type} ${JSON.stringify(envelope.body)}`);
          return handler(envelope);
        }),
    },
    { questions, events },
    report,
  );
  await socket.start();
  console.error(`slagent: daemon listening on ${socketPath()}`);
  await stopped;
};
