import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import { randomUUID, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { db, setSetting } from "./db.js";
import { complete, discoverLlm, listModels, llmConfig, llmSlot, TAGS, TIERS, type ChatMsg, type Tag, type Tier } from "./llm.js";
import { chatAsAgent, isRunning, runNode, pruneRuns } from "./runner.js";
import { isValidCron, isValidTz, reschedule, scheduleTz, startScheduler, unschedule } from "./scheduler.js";
import { parseSchedules, readSchedules, type ScheduleItem } from "./schedule.js";

// ---------- auth token ----------
const TOKEN_FILE = process.env.TOKEN_FILE ?? "./data/token.txt";
let TOKEN = process.env.APP_TOKEN ?? "";
if (!TOKEN) {
  if (existsSync(TOKEN_FILE)) TOKEN = readFileSync(TOKEN_FILE, "utf8").trim();
  else {
    TOKEN = randomBytes(24).toString("hex");
    writeFileSync(TOKEN_FILE, TOKEN + "\n", { mode: 0o600 });
  }
}
const tokenBuf = Buffer.from(TOKEN);
function tokenOk(header: string | undefined): boolean {
  const given = Buffer.from((header ?? "").replace(/^Bearer\s+/i, ""));
  return given.length === tokenBuf.length && timingSafeEqual(given, tokenBuf);
}

// ---------- helpers ----------
class HttpError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}
const bad = (msg: string) => new HttpError(400, msg);
function str(v: unknown, field: string, max = 20_000, required = true): string {
  if (v === undefined || v === null) { if (required) throw bad(`${field} é obrigatório`); return ""; }
  if (typeof v !== "string") throw bad(`${field} deve ser texto`);
  if (required && !v.trim()) throw bad(`${field} é obrigatório`);
  if (v.length > max) throw bad(`${field} muito longo`);
  return v;
}
function num(v: unknown, field: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw bad(`${field} deve ser número`);
  return v;
}
const COLOR = /^#[0-9a-fA-F]{6}$/;
const obj = (b: unknown): Record<string, unknown> => {
  if (!b || typeof b !== "object" || Array.isArray(b)) throw bad("corpo inválido");
  return b as Record<string, unknown>;
};

const app = Fastify({ logger: { level: "warn" }, bodyLimit: 1_000_000 });
await app.register(cors, { origin: true, methods: ["GET", "POST", "PATCH", "PUT", "DELETE"] });

// Accept an empty body with content-type JSON (e.g. POST /run with no payload).
app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
  const text = String(body);
  if (!text.trim()) return done(null, {});
  try { done(null, JSON.parse(text)); } catch { done(new HttpError(400, "JSON inválido") as any, undefined); }
});

app.setErrorHandler((err: any, _req: FastifyRequest, reply: FastifyReply) => {
  if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
  if (err?.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
  app.log.error(err);
  return reply.code(500).send({ error: "Erro interno" });
});

app.addHook("onRequest", async (req) => {
  if (req.method === "OPTIONS" || req.url === "/api/health") return;
  if (!tokenOk(req.headers.authorization)) throw new HttpError(401, "Não autorizado");
});

app.get("/api/health", async () => ({ ok: true }));

// ---------- graph ----------
app.get("/api/graph", async () => {
  const agents = db.prepare("SELECT * FROM agents").all();
  const nodes = (db
    .prepare(
      `SELECT n.*, (SELECT status FROM runs r WHERE r.node_id=n.id ORDER BY started_at DESC LIMIT 1) AS last_status,
              (SELECT finished_at FROM runs r WHERE r.node_id=n.id ORDER BY started_at DESC LIMIT 1) AS last_finished
       FROM nodes n`,
    )
    .all() as any[]).map(nodeOut);
  const edges = db.prepare("SELECT * FROM edges").all();
  return { agents, nodes, edges };
});

// ---------- agents ----------
app.post("/api/agents", async (req) => {
  const b = obj(req.body);
  const id = randomUUID();
  const color = typeof b.color === "string" && COLOR.test(b.color) ? b.color : "#6ee7ff";
  db.prepare("INSERT INTO agents(id,name,area,color,system_prompt,model,x,y) VALUES(?,?,?,?,?,?,?,?)").run(
    id, str(b.name, "name", 100), str(b.area, "area", 100, false), color,
    str(b.system_prompt, "system_prompt", 10_000, false), str(b.model, "model", 200, false) || "auto",
    typeof b.x === "number" ? b.x : 0, typeof b.y === "number" ? b.y : 0,
  );
  return db.prepare("SELECT * FROM agents WHERE id=?").get(id);
});

app.patch("/api/agents/:id", async (req) => {
  const { id } = req.params as { id: string };
  const b = obj(req.body);
  const cur = db.prepare("SELECT * FROM agents WHERE id=?").get(id) as any;
  if (!cur) throw new HttpError(404, "Agente não encontrado");
  const next = {
    name: b.name !== undefined ? str(b.name, "name", 100) : cur.name,
    area: b.area !== undefined ? str(b.area, "area", 100, false) : cur.area,
    color: b.color !== undefined ? (COLOR.test(String(b.color)) ? String(b.color) : (() => { throw bad("color inválida"); })()) : cur.color,
    system_prompt: b.system_prompt !== undefined ? str(b.system_prompt, "system_prompt", 10_000, false) : cur.system_prompt,
    model: b.model !== undefined ? str(b.model, "model", 200) : cur.model,
    x: b.x !== undefined ? num(b.x, "x") : cur.x,
    y: b.y !== undefined ? num(b.y, "y") : cur.y,
  };
  db.prepare("UPDATE agents SET name=?,area=?,color=?,system_prompt=?,model=?,x=?,y=? WHERE id=?").run(
    next.name, next.area, next.color, next.system_prompt, next.model, next.x, next.y, id,
  );
  return db.prepare("SELECT * FROM agents WHERE id=?").get(id);
});

app.delete("/api/agents/:id", async (req) => {
  const { id } = req.params as { id: string };
  const ids = db.prepare("SELECT id FROM nodes WHERE agent_id=?").all(id) as { id: string }[];
  ids.forEach((n) => unschedule(n.id));
  db.prepare("DELETE FROM agents WHERE id=?").run(id);
  return { ok: true };
});

// ---------- nodes (tasks / skills) ----------
/** Linha do banco -> JSON da API (horários como lista; o cron antigo some). */
function nodeOut(row: any) {
  const { schedule: _legacy, schedules, ...rest } = row;
  return { ...rest, schedules: readSchedules(schedules) };
}
const getNode = (id: string) => nodeOut(db.prepare("SELECT * FROM nodes WHERE id=?").get(id));

/** Aceita `schedules` (lista) ou, por compatibilidade, `schedule` (um cron). undefined = não mexer. */
function scheduleInput(b: Record<string, unknown>): ScheduleItem[] | undefined {
  if (b.schedules !== undefined) {
    try { return parseSchedules(b.schedules); } catch (e) { throw bad(e instanceof Error ? e.message : String(e)); }
  }
  const s = b.schedule !== undefined ? parseSchedule(b.schedule) : undefined;
  if (s === undefined) return undefined;
  return s === null ? [] : [{ repeat: "custom", hour: 0, minute: 0, cron: s }];
}

function parseSchedule(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const s = str(v, "schedule", 100);
  if (!isValidCron(s)) throw bad("schedule inválido (use cron de 5 campos, ex.: 0 9 * * 1-5)");
  return s;
}

/** Habilidades escolhem o tipo de modelo (tag) e, no chat, a estratégia. Tarefas não escolhem modelo. */
function modelChoice(kind: string, tagIn: unknown, tierIn: unknown, cur?: { tag: Tag; tier: Tier }): { tag: Tag; tier: Tier } {
  if (kind !== "skill") return { tag: "chat", tier: "balanced" };
  const tag = tagIn === undefined ? cur?.tag ?? "chat" : (TAGS as readonly unknown[]).includes(tagIn) ? (tagIn as Tag) : (() => { throw bad(`tag inválida (use: ${TAGS.join(", ")})`); })();
  const tier = tierIn === undefined ? cur?.tier ?? "balanced" : (TIERS as readonly unknown[]).includes(tierIn) ? (tierIn as Tier) : (() => { throw bad(`tier inválido (use: ${TIERS.join(", ")})`); })();
  return { tag, tier: tag === "chat" ? tier : "balanced" };
}

app.post("/api/nodes", async (req) => {
  const b = obj(req.body);
  const agentId = str(b.agent_id, "agent_id", 100);
  if (!db.prepare("SELECT 1 FROM agents WHERE id=?").get(agentId)) throw bad("agent_id inexistente");
  const kind = b.kind === "skill" ? "skill" : "task";
  const { tag, tier } = modelChoice(kind, b.tag, b.tier);
  const newSchedules = scheduleInput(b) ?? [];
  if (kind === "skill" && newSchedules.length) throw bad("Habilidades não têm agendamento; só tarefas");
  const id = randomUUID();
  db.prepare("INSERT INTO nodes(id,agent_id,title,kind,prompt,tag,tier,schedules,enabled,x,y) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(
    id, agentId, str(b.title, "title", 200), kind, str(b.prompt, "prompt", 20_000, false), tag, tier,
    JSON.stringify(newSchedules),
    b.enabled === false ? 0 : 1, typeof b.x === "number" ? b.x : 0, typeof b.y === "number" ? b.y : 0,
  );
  reschedule(id);
  return getNode(id);
});

app.patch("/api/nodes/:id", async (req) => {
  const { id } = req.params as { id: string };
  const b = obj(req.body);
  const cur = db.prepare("SELECT * FROM nodes WHERE id=?").get(id) as any;
  if (!cur) throw new HttpError(404, "Nó não encontrado");
  let agentId = cur.agent_id;
  if (b.agent_id !== undefined) {
    agentId = str(b.agent_id, "agent_id", 100);
    if (!db.prepare("SELECT 1 FROM agents WHERE id=?").get(agentId)) throw bad("agent_id inexistente");
  }
  const next = {
    title: b.title !== undefined ? str(b.title, "title", 200) : cur.title,
    kind: b.kind !== undefined ? (b.kind === "skill" ? "skill" : "task") : cur.kind,
    prompt: b.prompt !== undefined ? str(b.prompt, "prompt", 20_000, false) : cur.prompt,
    schedules: scheduleInput(b) ?? readSchedules(cur.schedules),
    enabled: b.enabled !== undefined ? (b.enabled ? 1 : 0) : cur.enabled,
    x: b.x !== undefined ? num(b.x, "x") : cur.x,
    y: b.y !== undefined ? num(b.y, "y") : cur.y,
  };
  if (next.kind === "skill") {
    // virou habilidade: perde o cronômetro; só recusa se mandaram um agendamento junto
    if (scheduleInput(b)?.length) throw bad("Habilidades não têm agendamento; só tarefas");
    next.schedules = [];
  }
  const { tag, tier } = modelChoice(next.kind, b.tag, b.tier, cur);
  db.prepare("UPDATE nodes SET agent_id=?,title=?,kind=?,prompt=?,tag=?,tier=?,schedules=?,enabled=?,x=?,y=? WHERE id=?").run(
    agentId, next.title, next.kind, next.prompt, tag, tier, JSON.stringify(next.schedules), next.enabled, next.x, next.y, id,
  );
  reschedule(id);
  return getNode(id);
});

app.delete("/api/nodes/:id", async (req) => {
  const { id } = req.params as { id: string };
  unschedule(id);
  db.prepare("DELETE FROM nodes WHERE id=?").run(id);
  return { ok: true };
});

app.post("/api/nodes/:id/run", async (req) => {
  const { id } = req.params as { id: string };
  const n = db.prepare("SELECT kind FROM nodes WHERE id=?").get(id) as { kind: string } | undefined;
  if (!n) throw new HttpError(404, "Nó não encontrado");
  if (n.kind === "skill") throw bad("Habilidades são chamadas por tarefas ou agentes; não rodam sozinhas");
  if (isRunning(id)) throw new HttpError(409, "Já em execução");
  runNode(id, "manual").then(pruneRuns).catch((e) => app.log.warn(`run ${id}: ${e instanceof Error ? e.message : e}`));
  return { started: true };
});

app.get("/api/nodes/:id/runs", async (req) => {
  const { id } = req.params as { id: string };
  return db.prepare("SELECT * FROM runs WHERE node_id=? ORDER BY started_at DESC LIMIT 20").all(id);
});

// ---------- edges ----------
// Uma conexão liga agentes e/ou nós. "possible" = a origem pode CHAMAR o destino (a IA recebe isso na mensagem);
// "dependency" (só entre nós) = a origem roda antes e sua saída vira contexto do destino; não pode formar ciclo.
const isAgent = (id: string) => !!db.prepare("SELECT 1 FROM agents WHERE id=?").get(id);
const isNode = (id: string) => !!db.prepare("SELECT 1 FROM nodes WHERE id=?").get(id);

function checkDependency(source: string, target: string) {
  if (!isNode(source) || !isNode(target)) throw bad("Dependência só existe entre tarefas/habilidades; com agentes use chamada");
  // reject a dependency that would close a cycle: is `source` already downstream of `target`?
  const reach = db.prepare(
    `WITH RECURSIVE down(id) AS (
       SELECT ? UNION SELECT e.target FROM edges e JOIN down d ON e.source = d.id WHERE e.kind='dependency')
     SELECT 1 FROM down WHERE id = ?`,
  ).get(target, source);
  if (reach) throw bad("Essa dependência criaria um ciclo");
}

app.post("/api/edges", async (req) => {
  const b = obj(req.body);
  const source = str(b.source, "source", 100);
  const target = str(b.target, "target", 100);
  if (source === target) throw bad("Um ponto não pode se conectar a si mesmo");
  const kind = b.kind === "possible" ? "possible" : "dependency";
  for (const n of [source, target]) if (!isAgent(n) && !isNode(n)) throw bad("agente ou ponto inexistente");
  if (kind === "dependency") checkDependency(source, target);
  const id = randomUUID();
  try {
    db.prepare("INSERT INTO edges(id,source,target,kind) VALUES(?,?,?,?)").run(id, source, target, kind);
  } catch {
    throw new HttpError(409, "Conexão já existe");
  }
  return db.prepare("SELECT * FROM edges WHERE id=?").get(id);
});

app.patch("/api/edges/:id", async (req) => {
  const { id } = req.params as { id: string };
  const b = obj(req.body);
  const cur = db.prepare("SELECT * FROM edges WHERE id=?").get(id) as any;
  if (!cur) throw new HttpError(404, "Conexão não encontrada");
  const kind = b.kind === "possible" ? "possible" : "dependency";
  if (kind === "dependency" && cur.kind !== "dependency") checkDependency(cur.source, cur.target);
  db.prepare("UPDATE edges SET kind=? WHERE id=?").run(kind, id);
  return db.prepare("SELECT * FROM edges WHERE id=?").get(id);
});

app.delete("/api/edges/:id", async (req) => {
  db.prepare("DELETE FROM edges WHERE id=?").run((req.params as { id: string }).id);
  return { ok: true };
});

// ---------- settings / models ----------
const publicSettings = () => {
  const c = llmConfig();
  return { baseUrl: c.baseUrl, hasKey: !!c.apiKey, defaultModel: c.defaultModel, autoDiscover: c.autoDiscover, timezone: scheduleTz() };
};
app.get("/api/settings", async () => publicSettings());
/** Procura uma API de LLM compatível com OpenAI nos endereços locais usuais e salva a URL achada. */
app.post("/api/settings/discover", async () => {
  const found = await discoverLlm();
  return { found, ...publicSettings() };
});
app.put("/api/settings", async (req) => {
  const b = obj(req.body);
  if (b.baseUrl !== undefined) {
    const u = str(b.baseUrl, "baseUrl", 300);
    if (!/^https?:\/\//i.test(u)) throw bad("baseUrl deve começar com http:// ou https://");
    setSetting("llm_base_url", u);
  }
  if (typeof b.apiKey === "string" && b.apiKey.trim()) setSetting("llm_api_key", b.apiKey.trim());
  if (b.defaultModel !== undefined) setSetting("llm_default_model", str(b.defaultModel, "defaultModel", 200));
  if (b.autoDiscover !== undefined) setSetting("llm_auto_discover", b.autoDiscover ? "1" : "0");
  if (b.timezone !== undefined) {
    const tz = str(b.timezone, "timezone", 64).trim();
    if (!isValidTz(tz)) throw bad("Fuso horário inválido (use um nome IANA, ex.: UTC, America/Sao_Paulo)");
    if (tz !== scheduleTz()) { setSetting("timezone", tz); startScheduler(); }
  }
  return publicSettings();
});
app.get("/api/models", async () => ({ models: await listModels() }));

// ---------- multi chat ----------
app.get("/api/chats", async () => db.prepare("SELECT * FROM chats ORDER BY created_at DESC LIMIT 100").all());
app.post("/api/chats", async (req) => {
  const b = obj(req.body);
  const id = randomUUID();
  db.prepare("INSERT INTO chats(id,title,created_at) VALUES(?,?,?)").run(id, str(b.title, "title", 120, false) || "Novo chat", Date.now());
  return db.prepare("SELECT * FROM chats WHERE id=?").get(id);
});
app.delete("/api/chats/:id", async (req) => {
  db.prepare("DELETE FROM chats WHERE id=?").run((req.params as { id: string }).id);
  return { ok: true };
});
app.get("/api/chats/:id", async (req) => {
  const { id } = req.params as { id: string };
  const chat = db.prepare("SELECT * FROM chats WHERE id=?").get(id);
  if (!chat) throw new HttpError(404, "Chat não encontrado");
  const messages = db.prepare("SELECT * FROM chat_messages WHERE chat_id=? ORDER BY created_at, rowid").all(id);
  return { chat, messages };
});

/** Sends one prompt to several targets (agent and/or model) in parallel; each target keeps its own thread. */
app.post("/api/chats/:id/send", async (req) => {
  const { id } = req.params as { id: string };
  if (!db.prepare("SELECT 1 FROM chats WHERE id=?").get(id)) throw new HttpError(404, "Chat não encontrado");
  const b = obj(req.body);
  const prompt = str(b.prompt, "prompt", 20_000);
  if (!Array.isArray(b.targets) || b.targets.length === 0 || b.targets.length > 8) throw bad("targets: de 1 a 8 destinos");
  const defaultModel = llmConfig().defaultModel;

  const targets = (b.targets as unknown[]).map((t) => {
    const o = obj(t);
    const agentId = o.agentId ? str(o.agentId, "agentId", 100) : null;
    const agent = agentId ? (db.prepare("SELECT * FROM agents WHERE id=?").get(agentId) as any) : null;
    if (agentId && !agent) throw bad("agentId inexistente");
    const model = (typeof o.model === "string" && o.model.trim()) || agent?.model || defaultModel;
    if (model.length > 200) throw bad("model muito longo");
    return { agentId, agent, model, key: `${agentId ?? "-"}|${model}` };
  });
  if (new Set(targets.map((t) => t.key)).size !== targets.length) throw bad("destinos duplicados");

  const now = Date.now();
  const history = new Map<string, ChatMsg[]>();
  for (const t of targets) {
    const rows = db.prepare("SELECT role, content FROM chat_messages WHERE chat_id=? AND column_key=? AND error IS NULL ORDER BY created_at, rowid")
      .all(id, t.key) as { role: "user" | "assistant"; content: string }[];
    history.set(t.key, rows);
    db.prepare("INSERT INTO chat_messages(id,chat_id,column_key,agent_id,model,role,content,created_at) VALUES(?,?,?,?,?,?,?,?)")
      .run(randomUUID(), id, t.key, t.agentId, t.model, "user", prompt, now);
  }

  await Promise.all(targets.map(async (t) => {
    const hist = history.get(t.key)!;
    let content = "", error: string | null = null;
    try {
      content = t.agent
        ? await chatAsAgent(t.agent, hist, prompt, t.model)
        : await llmSlot(() => complete(t.model, [...hist, { role: "user", content: prompt }]));
    }
    catch (e) { error = e instanceof Error ? e.message : String(e); }
    db.prepare("INSERT INTO chat_messages(id,chat_id,column_key,agent_id,model,role,content,error,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(randomUUID(), id, t.key, t.agentId, t.model, "assistant", content, error, Date.now());
  }));

  return { messages: db.prepare("SELECT * FROM chat_messages WHERE chat_id=? ORDER BY created_at, rowid").all(id) };
});

// ---------- start ----------
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "0.0.0.0";
await app.listen({ port: PORT, host: HOST });
startScheduler();
console.log(`Servidor em http://${HOST}:${PORT}`);
console.log(`Token de acesso (cole no app): ${TOKEN}`);
{
  const c = llmConfig();
  if (!c.baseUrl || !c.apiKey)
    console.log("Aviso: nenhuma API de LLM configurada. O Syntra não traz API nem chave; informe a URL e a chave da sua API em ⚙ Configurações (ou FREELLMAPI_URL/FREELLMAPI_KEY).");
}
