import { mkdirSync } from "node:fs";
import { SocketModeClient } from "@slack/socket-mode";
import { daemonConfig, loadConfig } from "./config.ts";
import { startIpcServer } from "./ipc-server.ts";
import { databasePath, socketPath, stateDir } from "./paths.ts";
import { Questions } from "./questions.ts";
import { WebSlackApi } from "./slack-api.ts";
import { wireSocket } from "./socket-wiring.ts";
import { Store } from "./store.ts";

export const runDaemon = async () => {
  const config = daemonConfig(loadConfig());
  mkdirSync(stateDir(), { recursive: true, mode: 0o700 });

  const questions = new Questions({
    store: new Store(databasePath()),
    slack: new WebSlackApi(config.botToken),
    allowedUsers: config.allowedUsers,
  });
  const server = await startIpcServer({ questions, socketPath: socketPath() });

  const socket = new SocketModeClient({ appToken: config.appToken });
  wireSocket(
    { onInteractive: (handler) => socket.on("interactive", handler) },
    questions,
    (err) => console.error(`slagent: ${(err as Error).message}`),
  );
  await socket.start();
  console.error(`slagent: daemon listening on ${socketPath()}`);

  await new Promise<void>((resolve) => {
    const stop = async () => {
      await server.stop();
      await socket.disconnect();
      resolve();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
};
