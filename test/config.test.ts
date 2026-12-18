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

describe("loadConfig with profiles", () => {
  const file = `bot_token = "xoxb-default"
app_token = "xapp-default"
allowed_users = ["U1"]

[profiles.work]
bot_token = "xoxb-work"
app_token = "xapp-work"
allowed_users = ["U9"]
`;

  test("the top-level keys are the default profile", () => {
    writeConfig(file);

    expect(loadConfig({ env: {}, configPath })).toEqual({
      botToken: "xoxb-default",
      appToken: "xapp-default",
      allowedUsers: ["U1"],
    });
  });

  test("--profile reads the named section", () => {
    writeConfig(file);

    expect(loadConfig({ env: {}, configPath, profile: "work" })).toEqual({
      botToken: "xoxb-work",
      appToken: "xapp-work",
      allowedUsers: ["U9"],
    });
  });

  test("SLAGENT_PROFILE selects the profile too", () => {
    writeConfig(file);

    expect(loadConfig({ env: { SLAGENT_PROFILE: "work" }, configPath }).botToken).toBe("xoxb-work");
  });

  test("token environment variables apply only to the default profile", () => {
    writeConfig(file);
    const env = { SLACK_BOT_TOKEN: "xoxb-env", SLAGENT_ALLOWED_USERS: "U5" };

    expect(loadConfig({ env, configPath }).botToken).toBe("xoxb-env");
    expect(loadConfig({ env, configPath, profile: "work" })).toMatchObject({ botToken: "xoxb-work", allowedUsers: ["U9"] });
  });

  test("an unknown profile is an error that names it", () => {
    writeConfig(file);

    expect(() => loadConfig({ env: {}, configPath, profile: "home" })).toThrow(/profile "home"/);
  });
});

