import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daemonConfig, loadConfig } from "../src/config.ts";

let dir: string;
let configPath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "slagent-config-"));
  configPath = join(dir, "config.toml");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const writeConfig = (content: string, mode = 0o600) => {
  writeFileSync(configPath, content);
  chmodSync(configPath, mode);
};

describe("loadConfig", () => {
  test("reads everything from the environment", () => {
    const config = loadConfig({
      env: { SLACK_BOT_TOKEN: "xoxb-env", SLACK_APP_TOKEN: "xapp-env", SLAGENT_ALLOWED_USERS: "U1, U2" },
      configPath,
    });

    expect(config).toEqual({ botToken: "xoxb-env", appToken: "xapp-env", allowedUsers: ["U1", "U2"] });
  });

  test("falls back to the config file", () => {
    writeConfig(`bot_token = "xoxb-file"\napp_token = "xapp-file"\nallowed_users = ["U1"]\n`);

    expect(loadConfig({ env: {}, configPath })).toEqual({
      botToken: "xoxb-file",
      appToken: "xapp-file",
      allowedUsers: ["U1"],
    });
  });

  test("the environment wins over the config file", () => {
    writeConfig(`bot_token = "xoxb-file"\napp_token = "xapp-file"\nallowed_users = ["U1"]\n`);

    expect(loadConfig({ env: { SLACK_BOT_TOKEN: "xoxb-env" }, configPath }).botToken).toBe("xoxb-env");
  });

  test("refuses a config file readable by others", () => {
    writeConfig(`bot_token = "xoxb-file"\napp_token = "xapp-file"\nallowed_users = ["U1"]\n`, 0o644);

    expect(() => loadConfig({ env: {}, configPath })).toThrow(/0600/);
  });

  test("commands that only send need just the bot token", () => {
    expect(loadConfig({ env: { SLACK_BOT_TOKEN: "xoxb" }, configPath })).toEqual({ botToken: "xoxb", allowedUsers: [] });
  });

  test("names the missing bot token", () => {
    expect(() => loadConfig({ env: {}, configPath })).toThrow(/SLACK_BOT_TOKEN/);
  });

  test("the daemon refuses to start without allowed users", () => {
    const config = loadConfig({ env: { SLACK_BOT_TOKEN: "xoxb", SLACK_APP_TOKEN: "xapp" }, configPath });

    expect(() => daemonConfig(config, configPath)).toThrow(/allowed_users/);
  });

  test("the daemon names the missing app token", () => {
    const config = loadConfig({ env: { SLACK_BOT_TOKEN: "xoxb", SLAGENT_ALLOWED_USERS: "U1" }, configPath });

    expect(() => daemonConfig(config, configPath)).toThrow(/SLACK_APP_TOKEN/);
  });
});
