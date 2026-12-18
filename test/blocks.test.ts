import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { readBlocks } from "../src/blocks.ts";

const dir = mkdtempSync(join(tmpdir(), "slagent-blocks-"));
afterEach(() => rmSync(join(dir, "blocks.json"), { force: true }));

const write = (content: unknown) => {
  const path = join(dir, "blocks.json");
  writeFileSync(path, JSON.stringify(content));
  return path;
};

describe("readBlocks", () => {
  const blocks = [{ type: "section", text: { type: "mrkdwn", text: "hi" } }];

  test("reads an array of blocks", async () => {
    expect(await readBlocks(write(blocks))).toEqual(blocks);
  });

  test("reads a Block Kit Builder payload with a blocks field", async () => {
    expect(await readBlocks(write({ blocks }))).toEqual(blocks);
  });

  test("rejects JSON that is not blocks", async () => {
    await expect(readBlocks(write({ text: "hi" }))).rejects.toThrow(/array of blocks/);
  });
});
