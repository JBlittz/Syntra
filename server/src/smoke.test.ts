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
      seen.push({ ...body, _h: req.headers, _url: req.url });
      if (req.url !== "/v1/chat/completions") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [{ url: "http://x/" + req.url }] })); return; }
      const last = body.messages.at(-1).content as string;
      const call = /@@CALL:([^@]+)@@/.exec(last);
      if (call) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ choices: [{ message: { content: `vou chamar <chamar para="${call[1]}">ping</chamar>` } }] })); return; }
      if (last.includes("FAIL")) { res.writeHead(429).end('{"error":"rate"}'); return; }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content: `eco(${body.model}): ${last.slice(0, 40)}` } }] }));
    });
  }).listen(13999);
  srv = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    env: { ...process.env, PORT: "18787", HOST: "127.0.0.1", APP_TOKEN: "t0k", DB_PATH: join(dir, "a.db"),
      FREELLMAPI_URL: "http://127.0.0.1:13999", FREELLMAPI_KEY: "fk", TZ: "" },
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
  assert.equal((await j("POST", "/api/edges", { source: a.id, target: n2.id, kind: "possible" })).status, 200, "agent -> node call");
  assert.equal((await j("POST", "/api/edges", { source: a.id, target: n2.id, kind: "possible" })).status, 409);
  assert.equal((await j("POST", "/api/edges", { source: a.id, target: n1.id, kind: "dependency" })).status, 400, "dependency needs nodes");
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

test("skills: tag/tier validation, no schedule, never run alone, request carries tag and strategy", async () => {
  const a = (await j("GET", "/api/graph")).body.agents[0];
  assert.equal((await j("POST", "/api/nodes", { agent_id: a.id, title: "s", kind: "skill", tag: "nope" })).status, 400);
  assert.equal((await j("POST", "/api/nodes", { agent_id: a.id, title: "s", kind: "skill", tier: "nope" })).status, 400);
  assert.equal((await j("POST", "/api/nodes", { agent_id: a.id, title: "s", kind: "skill", schedule: "0 9 * * *" })).status, 400);
  const d = (await j("POST", "/api/nodes", { agent_id: a.id, title: "Skill padrão", kind: "skill", prompt: "faça" })).body;
  assert.equal(d.tag, "chat"); assert.equal(d.tier, "balanced");
  const sk = (await j("POST", "/api/nodes", { agent_id: a.id, title: "Rápida", kind: "skill", prompt: "faça", tier: "fastest" })).body;
  assert.equal(sk.tier, "fastest");
  const img = (await j("POST", "/api/nodes", { agent_id: a.id, title: "Img", kind: "skill", prompt: "desenhe", tag: "image", tier: "smartest" })).body;
  assert.equal(img.tag, "image"); assert.equal(img.tier, "balanced", "tier only applies to chat");
  assert.equal((await j("POST", `/api/nodes/${sk.id}/run`)).status, 400, "skills are only called");
  const t = (await j("POST", "/api/nodes", { agent_id: a.id, title: "Ponte", prompt: "ponha", tag: "image" })).body;
  assert.equal(t.tag, "chat", "tasks do not choose models");
  // task as a bridge calls both skills in parallel
  await j("POST", "/api/edges", { source: t.id, target: sk.id, kind: "possible" });
  await j("POST", "/api/edges", { source: t.id, target: img.id, kind: "possible" });
  seen.length = 0;
  assert.equal((await j("POST", `/api/nodes/${t.id}/run`)).status, 200);
  let runs: any[] = [];
  for (let i = 0; i < 40; i++) { await sleep(100); runs = (await j("GET", `/api/nodes/${t.id}/runs`)).body; if (runs[0]?.status !== "running" && runs.length) break; }
  assert.equal(runs[0].status, "ok");
  assert.match(runs[0].output, /### Rápida/); assert.match(runs[0].output, /### Img/);
  const fast = seen.find((s) => s._h["x-routing-strategy"] === "fastest");
  assert.ok(fast, "chat skill sends routing strategy"); assert.equal(fast._url, "/v1/chat/completions"); assert.equal(fast.routing_strategy, "fastest");
  const im = seen.find((s) => s._url === "/v1/images/generations");
  assert.ok(im, "image skill uses its own route"); assert.equal(im.routing_strategy, undefined); assert.match(im.prompt, /desenhe/);
  assert.match(runs[0].output, /\/v1\/images\/generations/);
  assert.match(fast.messages.at(-1).content, /Ponha|ponha/);
});

test("AIs are told about their connections and can call each other asynchronously", async () => {
  const A = (await j("POST", "/api/agents", { name: "Alfa", system_prompt: "Regra do Alfa" })).body;
  const B = (await j("POST", "/api/agents", { name: "Beta", system_prompt: "Regra do Beta" })).body;
  assert.equal((await j("POST", "/api/edges", { source: A.id, target: B.id, kind: "possible" })).status, 200);
  const chat = (await j("POST", "/api/chats", { title: "calls" })).body;
  seen.length = 0;
  const r = await j("POST", `/api/chats/${chat.id}/send`, { prompt: "oi @@CALL:Beta@@", targets: [{ agentId: A.id }] });
  assert.equal(r.status, 200);
  const first = seen[0].messages[0].content as string;
  assert.match(first, /Rede de IAs/); assert.match(first, /"Beta" \(agente\)/); assert.match(first, /<chamar para=/); assert.match(first, /Regra do Alfa/);
  const beta = seen.find((s) => s.messages[0].content.includes("agente \"Beta\""));
  assert.ok(beta, "Beta was called with its own rules");
  assert.match(beta.messages[0].content, /Quem pode te chamar: "Alfa"/);
  assert.match(beta.messages.at(-1).content, /ping/);
  const final = seen.find((s) => s.messages.at(-1).content.startsWith("Respostas das suas chamadas"));
  assert.ok(final, "caller got the answers back");
  const reply = r.body.messages.filter((m: any) => m.role === "assistant").at(-1);
  assert.equal(reply.error, null);
  // cycles in calls are allowed but a chain never re-enters an agent
  await j("POST", "/api/edges", { source: B.id, target: A.id, kind: "possible" });
  const g1 = (await j("GET", "/api/graph")).body.edges.length;
  await j("DELETE", `/api/agents/${B.id}`);
  const g2 = (await j("GET", "/api/graph")).body.edges.length;
  assert.equal(g1 - g2, 2, "edges of a deleted agent are removed");
});

test("timezone defaults to UTC, can be changed and rejects invalid names", async () => {
  assert.equal((await j("GET", "/api/settings")).body.timezone, "UTC");
  assert.equal((await j("PUT", "/api/settings", { timezone: "America/Sao_Paulo" })).body.timezone, "America/Sao_Paulo");
  assert.equal((await j("PUT", "/api/settings", { timezone: "Nada/Disso" })).status, 400);
  assert.equal((await j("PUT", "/api/settings", { timezone: "UTC" })).body.timezone, "UTC");
});

test("auto-discovery finds the configured FreeLLMAPI and the toggle persists", async () => {
  const d = (await j("POST", "/api/settings/discover")).body;
  assert.equal(d.found, "http://127.0.0.1:13999");
  assert.equal((await j("GET", "/api/settings")).body.autoDiscover, true);
  assert.equal((await j("PUT", "/api/settings", { autoDiscover: false })).body.autoDiscover, false);
  assert.equal((await j("PUT", "/api/settings", { autoDiscover: true })).body.autoDiscover, true);
});

test("schedule list: daily/weekly/monthly/yearly items, each with its own time", async () => {
  const { toCron, parseSchedules } = await import("./schedule.js");
  const items = parseSchedules([
    { repeat: "daily", hour: 9, minute: 5 },
    { repeat: "weekly", hour: 18, minute: 30, days: [5, 1, 1] },
    { repeat: "monthly", hour: 8, minute: 0, day: 15 },
    { repeat: "yearly", hour: 0, minute: 0, day: 25, month: 12 },
  ]);
  assert.deepEqual(items.map(toCron), ["5 9 * * *", "30 18 * * 1,5", "0 8 15 * *", "0 0 25 12 *"]);
  const a = (await j("GET", "/api/graph")).body.agents[0];
  const t = await j("POST", "/api/nodes", { agent_id: a.id, title: "Agenda", schedules: items });
  assert.equal(t.status, 200);
  assert.equal(t.body.schedules.length, 4);
  assert.equal(t.body.schedule, undefined);
  const bad1 = (b: unknown) => j("PATCH", `/api/nodes/${t.body.id}`, { schedules: b });
  assert.equal((await bad1([{ repeat: "weekly", hour: 9, minute: 0, days: [] }])).status, 400);
  assert.equal((await bad1([{ repeat: "daily", hour: 24, minute: 0 }])).status, 400);
  assert.equal((await bad1([{ repeat: "hourly", hour: 1, minute: 0 }])).status, 400);
  assert.equal((await bad1([])).body.schedules.length, 0);
  const sk = (await j("POST", "/api/nodes", { agent_id: a.id, title: "Hab", kind: "skill" })).body;
  assert.equal((await j("PATCH", `/api/nodes/${sk.id}`, { schedules: [{ repeat: "daily", hour: 9, minute: 0 }] })).status, 400);
  // legacy single cron still accepted and exposed as a list
  const old = (await j("POST", "/api/nodes", { agent_id: a.id, title: "Legado", schedule: "0 9 * * 1-5" })).body;
  assert.deepEqual(old.schedules.map((s: any) => s.cron), ["0 9 * * 1-5"]);
});
