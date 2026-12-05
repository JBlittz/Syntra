import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "syntra-"));
const API = "http://127.0.0.1:18787";
const H = { authorization: "Bearer t0k", "content-type": "application/json" };
let mock: Server, srv: ChildProcess;
const seen: any[] = [];

const j = async (m: string, p: string, body?: unknown, headers = H) => {
  const r = await fetch(API + p, { method: m, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  mock = createServer((req, res) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      if (req.headers.authorization !== "Bearer fk") { res.writeHead(401).end("{}"); return; }
      if (req.url === "/v1/models") { res.end(JSON.stringify({ data: [{ id: "m1" }] })); return; }
      const body = JSON.parse(data);
      seen.push(body);
      const last = body.messages.at(-1).content as string;
      if (last.includes("FAIL")) { res.writeHead(429).end('{"error":"rate"}'); return; }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content: `eco(${body.model}): ${last.slice(0, 40)}` } }] }));
    });
  }).listen(13999);
  srv = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    env: { ...process.env, PORT: "18787", HOST: "127.0.0.1", APP_TOKEN: "t0k", DB_PATH: join(dir, "a.db"),
      FREELLMAPI_URL: "http://127.0.0.1:13999", FREELLMAPI_KEY: "fk" },
    stdio: "ignore",
  });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(API + "/api/health")).ok) return; } catch {} await sleep(250); }
  throw new Error("server did not start");
});
after(() => { srv.kill(); mock.close(); });

test("auth required", async () => {
  assert.equal((await j("GET", "/api/graph", undefined, {} as any)).status, 401);
  assert.equal((await j("GET", "/api/graph", undefined, { authorization: "Bearer nope" } as any)).status, 401);
});

test("graph CRUD, cycle guard, validation", async () => {
  const a = (await j("POST", "/api/agents", { name: "Marketing", area: "Marketing", color: "#ff00aa" })).body;
  assert.equal((await j("POST", "/api/agents", { name: "" })).status, 400);
  assert.equal((await j("POST", "/api/nodes", { agent_id: a.id, title: "x", schedule: "bogus" })).status, 400);
  const n1 = (await j("POST", "/api/nodes", { agent_id: a.id, title: "Pesquisa", prompt: "Pesquise X" })).body;
  const n2 = (await j("POST", "/api/nodes", { agent_id: a.id, title: "Post", prompt: "Escreva post", schedule: "0 9 * * 1-5" })).body;
  assert.equal((await j("POST", "/api/edges", { source: n1.id, target: n2.id })).status, 200);
  assert.equal((await j("POST", "/api/edges", { source: n1.id, target: n2.id })).status, 409);
  assert.equal((await j("POST", "/api/edges", { source: n2.id, target: n1.id })).status, 400, "cycle must be rejected");
  assert.equal((await j("POST", "/api/edges", { source: n2.id, target: n1.id, kind: "possible" })).status, 200);
  const g = (await j("GET", "/api/graph")).body;
  assert.equal(g.nodes.length, 2); assert.equal(g.edges.length, 2);
});

test("run executes upstream first and passes its output as context", async () => {
  const g = (await j("GET", "/api/graph")).body;
  const post = g.nodes.find((n: any) => n.title === "Post");
  seen.length = 0;
  assert.equal((await j("POST", `/api/nodes/${post.id}/run`)).status, 200);
  let runs: any[] = [];
  for (let i = 0; i < 40; i++) { await sleep(100); runs = (await j("GET", `/api/nodes/${post.id}/runs`)).body; if (runs[0]?.status !== "running" && runs.length) break; }
  assert.equal(runs[0].status, "ok");
  assert.equal(seen.length, 2, "upstream + target");
  assert.match(seen[1].messages.at(-1).content, /Resultados das tarefas das quais esta depende/);
  assert.match(seen[1].messages.at(-1).content, /Pesquisa/);
});

test("failed LLM call is recorded as error", async () => {
  const a = (await j("GET", "/api/graph")).body.agents[0];
  const n = (await j("POST", "/api/nodes", { agent_id: a.id, title: "Falha", prompt: "FAIL" })).body;
  await j("POST", `/api/nodes/${n.id}/run`);
  let runs: any[] = [];
  for (let i = 0; i < 40; i++) { await sleep(100); runs = (await j("GET", `/api/nodes/${n.id}/runs`)).body; if (runs[0]?.status !== "running" && runs.length) break; }
  assert.equal(runs[0].status, "error");
  assert.match(runs[0].error, /429/);
});

test("multi chat keeps a thread per column", async () => {
  const a = (await j("GET", "/api/graph")).body.agents[0];
  const chat = (await j("POST", "/api/chats", { title: "t" })).body;
  const targets = [{ agentId: a.id }, { model: "m1" }];
  const r1 = await j("POST", `/api/chats/${chat.id}/send`, { prompt: "oi", targets });
  assert.equal(r1.body.messages.length, 4);
  seen.length = 0;
  await j("POST", `/api/chats/${chat.id}/send`, { prompt: "de novo", targets });
  const withHistory = seen.filter((s) => s.messages.some((m: any) => m.content === "oi"));
  assert.equal(withHistory.length, 2, "history of each column is replayed");
  assert.equal((await j("POST", `/api/chats/${chat.id}/send`, { prompt: "x", targets: [] })).status, 400);
});

test("settings never leak the key", async () => {
  const s = (await j("GET", "/api/settings")).body;
  assert.equal(s.hasKey, true);
  assert.equal(JSON.stringify(s).includes("fk"), false);
  assert.deepEqual((await j("GET", "/api/models")).body.models, ["auto", "m1"]);
});
