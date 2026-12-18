import { homedir } from "node:os";
import { join } from "node:path";

type Env = Record<string, string | undefined>;

const PROFILE_NAME = /^[A-Za-z0-9_-]+$/;

export const profileName = (env: Env = process.env): string | undefined => {
  const name = env.SLAGENT_PROFILE || undefined;
  if (name !== undefined && !PROFILE_NAME.test(name)) {
    throw new Error(`invalid profile name "${name}": use letters, digits, "-" and "_"`);
  }
  return name;
};

const baseStateDir = (env: Env) => join(env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"), "slagent");

export const stateDir = (env: Env = process.env) => {
  const profile = profileName(env);
  return profile ? join(baseStateDir(env), "profiles", profile) : baseStateDir(env);
};

export const socketPath = (env: Env = process.env) => {
  const dir = stateDir(env);
  return env.SLAGENT_SOCKET || join(dir, "daemon.sock");
};

export const databasePath = (env: Env = process.env) => join(stateDir(env), "slagent.sqlite");
