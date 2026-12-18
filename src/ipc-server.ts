import { rmSync } from "node:fs";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import { toOutput } from "./output.ts";
import type { AskInput, Questions } from "./questions.ts";

export interface IpcServer {
  stop(): Promise<void>;
}

const isLive = (socketPath: string) =>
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

const route = async (questions: Questions, req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url ?? "/", "http://slagent");
  const [, resource, rawId, action] = url.pathname.split("/");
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
  socketPath,
}: {
  questions: Questions;
  socketPath: string;
}): Promise<IpcServer> => {
  if (await isLive(socketPath)) throw new Error(`a slagent daemon is already running on ${socketPath}`);
  rmSync(socketPath, { force: true });

  const server = createServer((req, res) => {
    route(questions, req, res).catch((err: Error) => sendJson(res, 500, { error: err.message }));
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
