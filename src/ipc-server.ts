import { rmSync } from "node:fs";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import type { Events } from "./events.ts";
import { toEventOutput, toOutput } from "./output.ts";
import type { AskInput, Questions } from "./questions.ts";

export interface IpcServer {
  stop(): Promise<void>;
}

export const isLive = (socketPath: string) =>
  new Promise<boolean>((resolve) => {
    request({ socketPath, path: "/" }, (res) => {
      res.resume();
      resolve(true);
    })
      .on("error", () => resolve(false))
      .end();
  });

const readJson = async (req: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
};

const sendJson = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
};

const respond = (res: ServerResponse, id: string, question: Parameters<typeof toOutput>[0] | undefined) =>
  question ? sendJson(res, 200, toOutput(question)) : sendJson(res, 404, { error: `question not found: ${id}` });

const routeEvents = async (events: Events, url: URL, res: ServerResponse) => {
  const rawSince = url.searchParams.get("since");
  const since = rawSince === null ? events.latestCursor() : Number(rawSince);
  const waitMs = Number(url.searchParams.get("wait_ms") ?? 0);
  const found = waitMs > 0 ? await events.wait(since, waitMs) : events.list(since);
  sendJson(res, 200, { events: found.map(toEventOutput), cursor: found.at(-1)?.cursor ?? since });
};

const route = async (questions: Questions, events: Events, req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url ?? "/", "http://slagent");
  const [, resource, rawId, action] = url.pathname.split("/");
  if (resource === "events" && req.method === "GET") return routeEvents(events, url, res);
  if (resource !== "questions") return sendJson(res, 404, { error: `not found: ${url.pathname}` });

  if (rawId === undefined) {
    if (req.method !== "POST") return sendJson(res, 405, { error: "method not allowed" });
    return sendJson(res, 200, await questions.ask((await readJson(req)) as AskInput));
  }
  const id = decodeURIComponent(rawId);
  if (req.method === "GET" && action === undefined) return respond(res, id, questions.get(id));
  if (req.method === "GET" && action === "wait") {
    return respond(res, id, await questions.wait(id, Number(url.searchParams.get("timeout_ms"))));
  }
  if (req.method === "POST" && action === "cancel") return respond(res, id, await questions.cancel(id));
  return sendJson(res, 404, { error: `not found: ${req.method} ${url.pathname}` });
};

export const startIpcServer = async ({
  questions,
  events,
  socketPath,
  onShutdown,
}: {
  questions: Questions;
  events: Events;
  socketPath: string;
  onShutdown?: () => Promise<void>;
}): Promise<IpcServer> => {
  if (await isLive(socketPath)) throw new Error(`a slagent daemon is already running on ${socketPath}`);
  rmSync(socketPath, { force: true });

  const server = createServer((req, res) => {
    if (onShutdown && req.method === "POST" && req.url === "/shutdown") {
      sendJson(res, 200, { ok: true });
      res.once("finish", () => void onShutdown());
      return;
    }
    route(questions, events, req, res).catch((err: Error) => sendJson(res, 500, { error: err.message }));
  });
  server.requestTimeout = 0;
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(socketPath, resolve));

  return {
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
};
