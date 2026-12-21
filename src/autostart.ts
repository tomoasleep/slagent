import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { DaemonUnavailableError, daemonCommand, IpcClient } from "./ipc-client.ts";
import { isLive } from "./ipc-server.ts";
import { stateDir } from "./paths.ts";

export interface StartedDaemon {
  exited: Promise<string>;
}

export const ensureDaemon = async (
  socketPath: string,
  start: () => StartedDaemon,
  timeoutMs = 15_000,
): Promise<void> => {
  if (await isLive(socketPath)) return;
  let reason: string | undefined;
  start().exited.then((r) => (reason = r));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(100);
    if (await isLive(socketPath)) return;
    if (reason !== undefined) {
      throw new DaemonUnavailableError(`the slagent daemon for ${socketPath} could not start: ${reason}`);
    }
  }
  throw new DaemonUnavailableError(
    `the slagent daemon for ${socketPath} did not start within ${timeoutMs / 1000}s. Run \`${daemonCommand()}\` to see why.`,
  );
};

const lastError = (logPath: string) => {
  const lines = readFileSync(logPath, "utf8").trimEnd().split("\n");
  const line = lines.findLast((l) => l.startsWith("slagent: "));
  return line ? line.slice("slagent: ".length) : "it exited";
};

export const spawnDaemon = (): StartedDaemon => {
  const dir = stateDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const logPath = join(dir, "daemon.log");
  const log = openSync(logPath, "a", 0o600);
  const child = spawn(process.execPath, [fileURLToPath(new URL("./cli.ts", import.meta.url)), "daemon"], {
    detached: true,
    stdio: ["ignore", log, log],
  });
  closeSync(log);
  child.unref();
  return {
    exited: new Promise((resolve) =>
      child.once("exit", () => resolve(`${lastError(logPath)} (log: ${logPath}; run \`${daemonCommand()}\` to retry)`)),
    ),
  };
};

export const stopDaemon = async (socketPath: string, timeoutMs = 10_000): Promise<boolean> => {
  if (!(await isLive(socketPath))) return false;
  await new IpcClient(socketPath).shutdown();
  const deadline = Date.now() + timeoutMs;
  while (await isLive(socketPath)) {
    if (Date.now() >= deadline) throw new Error(`the slagent daemon for ${socketPath} did not stop within ${timeoutMs / 1000}s`);
    await sleep(100);
  }
  return true;
};
