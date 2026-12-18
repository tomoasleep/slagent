import { describe, expect, test } from "vitest";
import { databasePath, socketPath } from "../src/paths.ts";

describe("paths", () => {
  const env = { XDG_STATE_HOME: "/state" };

  test("the default profile keeps the original locations", () => {
    expect(socketPath(env)).toBe("/state/slagent/daemon.sock");
    expect(databasePath(env)).toBe("/state/slagent/slagent.sqlite");
  });

  test("a named profile gets its own socket and database", () => {
    const work = { ...env, SLAGENT_PROFILE: "work" };

    expect(socketPath(work)).toBe("/state/slagent/profiles/work/daemon.sock");
    expect(databasePath(work)).toBe("/state/slagent/profiles/work/slagent.sqlite");
  });

  test("SLAGENT_SOCKET still overrides the socket", () => {
    expect(socketPath({ ...env, SLAGENT_PROFILE: "work", SLAGENT_SOCKET: "/tmp/s.sock" })).toBe("/tmp/s.sock");
  });

  test("a profile name cannot escape the state directory", () => {
    expect(() => socketPath({ ...env, SLAGENT_PROFILE: "../x" })).toThrow(/profile name/);
  });
});
