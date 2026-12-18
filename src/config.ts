import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "smol-toml";
import { profileName } from "./paths.ts";

export interface Config {
  botToken: string;
  appToken?: string;
  allowedUsers: string[];
}

export interface DaemonConfig extends Config {
  appToken: string;
}

interface ProfileSection {
  bot_token?: string;
  app_token?: string;
  allowed_users?: string[];
}

interface ConfigFile extends ProfileSection {
  profiles?: Record<string, ProfileSection>;
}

export const defaultConfigPath = () =>
  join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "slagent", "config.toml");

const readConfigFile = (path: string): ConfigFile => {
  if (!existsSync(path)) return {};
  if ((statSync(path).mode & 0o077) !== 0) {
    throw new Error(`${path} must not be readable by others (chmod 0600 ${path})`);
  }
  return parse(readFileSync(path, "utf8")) as ConfigFile;
};

const fromEnv = (env: Record<string, string | undefined>): ProfileSection => ({
  bot_token: env.SLACK_BOT_TOKEN,
  app_token: env.SLACK_APP_TOKEN,
  allowed_users: env.SLAGENT_ALLOWED_USERS?.split(",")
    .map((u) => u.trim())
    .filter(Boolean),
});

export const loadConfig = ({
  env = process.env,
  configPath = defaultConfigPath(),
  profile = profileName(env),
}: { env?: Record<string, string | undefined>; configPath?: string; profile?: string } = {}): Config => {
  const file = readConfigFile(configPath);
  let section: ProfileSection;
  if (profile) {
    const named = file.profiles?.[profile];
    if (!named) throw new Error(`profile "${profile}" is not defined: add [profiles.${profile}] to ${configPath}`);
    section = named;
  } else {
    const overrides = fromEnv(env);
    section = {
      bot_token: overrides.bot_token ?? file.bot_token,
      app_token: overrides.app_token ?? file.app_token,
      allowed_users: overrides.allowed_users ?? file.allowed_users,
    };
  }
  const botToken = section.bot_token;
  const appToken = section.app_token;
  const allowedUsers = section.allowed_users ?? [];

  if (!botToken) throw new Error(`SLACK_BOT_TOKEN is not set (or bot_token in ${configPath})`);
  return { botToken, ...(appToken ? { appToken } : {}), allowedUsers };
};

export const daemonConfig = (config: Config, configPath = defaultConfigPath()): DaemonConfig => {
  const { appToken } = config;
  if (!appToken) throw new Error(`SLACK_APP_TOKEN is not set (or app_token in ${configPath})`);
  if (config.allowedUsers.length === 0) {
    throw new Error(`allowed_users is empty: set SLAGENT_ALLOWED_USERS or allowed_users in ${configPath}`);
  }
  return { ...config, appToken };
};
