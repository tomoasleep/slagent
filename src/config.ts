import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "smol-toml";

export interface Config {
  botToken: string;
  appToken?: string;
  allowedUsers: string[];
}

export interface DaemonConfig extends Config {
  appToken: string;
}

interface ConfigFile {
  bot_token?: string;
  app_token?: string;
  allowed_users?: string[];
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

export const loadConfig = ({
  env = process.env,
  configPath = defaultConfigPath(),
}: { env?: Record<string, string | undefined>; configPath?: string } = {}): Config => {
  const file = readConfigFile(configPath);
  const botToken = env.SLACK_BOT_TOKEN ?? file.bot_token;
  const appToken = env.SLACK_APP_TOKEN ?? file.app_token;
  const allowedUsers =
    env.SLAGENT_ALLOWED_USERS?.split(",")
      .map((u) => u.trim())
      .filter(Boolean) ?? file.allowed_users ?? [];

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
