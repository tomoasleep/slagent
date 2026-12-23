import { appendFileSync } from "node:fs";

globalThis.fetch = async (url, init) => {
  const body = Object.fromEntries(new URLSearchParams(String(init.body)));
  appendFileSync(process.env.FAKE_SLACK_LOG, `${JSON.stringify({ method: String(url).split("/").pop(), body })}\n`);
  return Response.json({ ok: true });
};
