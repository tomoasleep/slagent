import { describe, expect, test } from "vitest";
import { manifest } from "../src/manifest.ts";

describe("manifest", () => {
  test("lets users write to the app's DM", () => {
    expect(manifest("slagent").features.app_home).toEqual({
      messages_tab_enabled: true,
      messages_tab_read_only_enabled: false,
    });
  });
});
