import { readFile } from "node:fs/promises";
import { text } from "node:stream/consumers";

export const readBlocks = async (path: string): Promise<unknown[]> => {
  const raw = path === "-" ? await text(process.stdin) : await readFile(path, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  const blocks = Array.isArray(parsed) ? parsed : (parsed as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocks)) throw new Error(`${path} must contain an array of blocks or an object with "blocks"`);
  return blocks;
};
