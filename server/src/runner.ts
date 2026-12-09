import { randomUUID } from "node:crypto";
import { db } from "./db.js";
import { complete, llmConfig, llmSlot, type ChatMsg, type Tag, type Tier } from "./llm.js";

export type NodeRow = { id: string; agent_id: string; title: string; kind: "task" | "skill"; prompt: string; tag: Tag; tier: Tier };
export type AgentRow = { id: string; name: string; area: string; system_prompt: string; model: string };

/** Quem pode ser chamado por uma IA (ou por uma tarefa-ponte). */
type Callee = { id: string; label: string; type: "agent" | "skill" | "task"; desc: string; row: AgentRow | NodeRow };
type Ctx = { stack: string[]; budget: { left: number }; trigger: string };

const MAX_ROUNDS = 3; // rodadas de chamadas por IA
const MAX_DEPTH = 4; // profundidade de chamadas encadeadas
const MAX_CALLS = 24; // chamadas por execução raiz

const running = new Map<string, number>();
export const isRunning = (nodeId: string) => (running.get(nodeId) ?? 0) > 0;

function latestOk(nodeId: string): string | undefined {
  const r = db.prepare("SELECT output FROM runs WHERE node_id=? AND status='ok' ORDER BY started_at DESC LIMIT 1").get(nodeId) as
    | { output: string }
    | undefined;
  return r?.output;
}

export function upstreamOf(nodeId: string): NodeRow[] {
  return db
    .prepare(
      `SELECT n.* FROM edges e JOIN nodes n ON n.id = e.source
       WHERE e.target = ? AND e.kind = 'dependency'`,
    )
    .all(nodeId) as NodeRow[];
}

const oneLine = (s: string, n = 110) => s.replace(/\s+/g, " ").trim().slice(0, n);
const typeName = { agent: "agente", skill: "habilidade", task: "tarefa" } as const;

/** Regras do agente: vão para dentro de tudo que ele possui (habilidades e tarefas) e de si mesmo. */
export function systemPromptFor(agent: AgentRow): string {
  const parts = [];
  if (agent.system_prompt.trim()) parts.push(agent.system_prompt.trim());
  parts.push(`Você é o agente "${agent.name}"${agent.area ? ` da área "${agent.area}"` : ""}.`);
  return parts.join("\n\n");
}

/** Destinos que `entityId` pode chamar: conexões de saída e, para agentes, o que ele possui. */
function calleesOf(entityId: string, ownerOf?: AgentRow): Callee[] {
  const out: Callee[] = [];
  const seen = new Set<string>([entityId]);
  const add = (type: Callee["type"], row: AgentRow | NodeRow, desc: string, name: string) => {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    out.push({ id: row.id, label: name, type, desc: oneLine(desc), row });
  };
  const edges = db.prepare("SELECT target FROM edges WHERE source=? AND kind='possible' ORDER BY rowid").all(entityId) as { target: string }[];
  for (const { target } of edges) {
    const a = db.prepare("SELECT * FROM agents WHERE id=?").get(target) as AgentRow | undefined;
    if (a) { add("agent", a, a.area || a.system_prompt, a.name); continue; }
    const n = db.prepare("SELECT * FROM nodes WHERE id=?").get(target) as NodeRow | undefined;
    if (n) add(n.kind, n, n.prompt, n.title);
  }
  if (ownerOf) {
    const own = db.prepare("SELECT * FROM nodes WHERE agent_id=? ORDER BY rowid").all(ownerOf.id) as NodeRow[];
    for (const n of own) add(n.kind, n, n.prompt, n.title);
  }
  // rótulos únicos
  const count = new Map<string, number>();
  for (const c of out) {
    const k = c.label.toLowerCase();
    const i = (count.get(k) ?? 0) + 1;
    count.set(k, i);
    if (i > 1) c.label = `${c.label} #${i}`;
  }
  return out;
}

function callersOf(entityId: string): string[] {
  const rows = db.prepare("SELECT source FROM edges WHERE target=? AND kind='possible'").all(entityId) as { source: string }[];
  return rows.map((r) => {
    const a = db.prepare("SELECT name FROM agents WHERE id=?").get(r.source) as { name: string } | undefined;
    if (a) return a.name;
    return (db.prepare("SELECT title FROM nodes WHERE id=?").get(r.source) as { title: string } | undefined)?.title ?? "";
  }).filter(Boolean);
}

/** Texto que explica à IA que ela está numa rede e como chamar os vizinhos (de forma assíncrona). */
function networkPrompt(callees: Callee[], callers: string[]): string {
  if (!callees.length && !callers.length) return "";
  const lines = ["## Rede de IAs", "Você faz parte de uma rede de IAs que trabalham juntas e se comunicam entre si."];
  if (callers.length) lines.push(`Quem pode te chamar: ${callers.map((c) => `"${c}"`).join(", ")}. Quando você receber um pedido, responda de forma completa e objetiva: sua resposta volta para quem chamou.`);
  if (callees.length) {
    lines.push(
      "Você PODE e DEVE delegar a quem for mais adequado, em vez de tentar fazer tudo sozinho. Pontos que você pode chamar:",
      ...callees.map((c) => `- "${c.label}" (${typeName[c.type]})${c.desc ? `: ${c.desc}` : ""}`),
      "Para chamar, escreva na sua resposta um bloco por chamada:",
      '<chamar para="Nome exato">mensagem completa, com todo o contexto necessário</chamar>',
      "As chamadas são assíncronas: todas as que você escrever na mesma resposta rodam ao mesmo tempo. Depois de enviá-las, pare e aguarde; as respostas voltam em uma nova mensagem e então você continua. Quando tiver tudo, dê a resposta final SEM nenhum bloco <chamar>.",
      "Se não precisar de ninguém, responda diretamente.",
    );
  }
  return lines.join("\n");
}

const CALL_RE = /<chamar\s+para\s*=\s*"([^"]+)"\s*>([\s\S]*?)<\/chamar>/gi;
const parseCalls = (text: string) => [...text.matchAll(CALL_RE)].map((m) => ({ to: m[1].trim(), message: m[2].trim() }));
const stripCalls = (text: string) => text.replace(CALL_RE, "").trim();

/** Executa um destino chamado por outra IA/tarefa. Nunca lança: o erro volta como texto para quem chamou. */
async function invoke(c: Callee, message: string, ctx: Ctx): Promise<string> {
  if (ctx.stack.includes(c.id)) return `(chamada recusada: "${c.label}" já está em andamento nesta cadeia)`;
  if (ctx.stack.length >= MAX_DEPTH) return `(chamada recusada: profundidade máxima de ${MAX_DEPTH} chamadas encadeadas)`;
  if (ctx.budget.left <= 0) return `(chamada recusada: limite de ${MAX_CALLS} chamadas por execução)`;
  ctx.budget.left--;
  const sub: Ctx = { ...ctx, stack: [...ctx.stack, c.id] };
  try {
    return c.type === "agent"
      ? await converseAgent(c.row as AgentRow, [], message, sub)
      : await executeNode(c.row as NodeRow, message, sub, "call");
  } catch (e) {
    return `(erro ao executar "${c.label}": ${e instanceof Error ? e.message : String(e)})`;
  }
}

/**
 * Conversa com uma IA permitindo que ela chame vizinhos. Várias chamadas na mesma resposta rodam em paralelo;
 * as respostas voltam como nova mensagem até a IA dar a resposta final (ou estourar MAX_ROUNDS).
 */
async function converse(
  system: string, history: ChatMsg[], user: string, callees: Callee[], model: string, tag: Tag, tier: Tier, ctx: Ctx,
): Promise<string> {
  const msgs: ChatMsg[] = [{ role: "system", content: system }, ...history, { role: "user", content: user }];
  for (let round = 0; ; round++) {
    const out = await llmSlot(() => complete(model, msgs, { tag, tier }));
    const calls = callees.length ? parseCalls(out) : [];
    if (!calls.length) return out;
    if (round >= MAX_ROUNDS) return stripCalls(out) || out;
    const results = await Promise.all(
      calls.map(async (call) => {
        const target = callees.find((c) => c.label.toLowerCase() === call.to.toLowerCase());
        const res = target
          ? await invoke(target, call.message, ctx)
          : `(destino "${call.to}" não existe. Opções: ${callees.map((c) => `"${c.label}"`).join(", ")})`;
        return `### Resposta de "${target?.label ?? call.to}"\n${res}`;
      }),
    );
    msgs.push({ role: "assistant", content: out }, { role: "user", content: `Respostas das suas chamadas:\n\n${results.join("\n\n")}\n\nContinue a partir daqui.` });
  }
}

/** Um agente (cérebro/prompt pai) conversando; usado em chamadas e no multi chat. */
async function converseAgent(agent: AgentRow, history: ChatMsg[], user: string, ctx: Ctx, modelOverride?: string): Promise<string> {
  const callees = calleesOf(agent.id, agent);
  const system = [systemPromptFor(agent), networkPrompt(callees, callersOf(agent.id))].filter(Boolean).join("\n\n");
  const model = modelOverride || agent.model || llmConfig().defaultModel;
  return converse(system, history, user, callees, model, "chat", "balanced", ctx);
}

export function chatAsAgent(agent: AgentRow, history: ChatMsg[], prompt: string, model: string): Promise<string> {
  return converseAgent(agent, history, prompt, { stack: [agent.id], budget: { left: MAX_CALLS }, trigger: "chat" }, model);
}

const describeRun = (n: NodeRow, bridge: boolean) => (bridge ? "ponte" : n.tag === "chat" ? `chat/${n.tier}` : n.tag);

/**
 * Executa um nó e registra a execução.
 * - Habilidade: corpo + tag/estratégia de modelo; pode chamar vizinhos.
 * - Tarefa: ponte, sem modelo próprio; repassa a mensagem às habilidades/agentes conectados (em paralelo).
 *   Sem conexões, cai no agente dono em chat equilibrado.
 */
async function executeNode(node: NodeRow, message: string, ctx: Ctx, trigger: string): Promise<string> {
  const agent = db.prepare("SELECT * FROM agents WHERE id=?").get(node.agent_id) as AgentRow;
  const callees = calleesOf(node.id);
  const bridge = node.kind === "task" && callees.length > 0;
  const runId = randomUUID();
  running.set(node.id, (running.get(node.id) ?? 0) + 1);
  db.prepare("INSERT INTO runs(id,node_id,trigger,status,model,started_at) VALUES(?,?,?,?,?,?)").run(
    runId, node.id, trigger, "running", describeRun(node, bridge), Date.now(),
  );
  try {
    // dependências: rodam antes, a saída vira contexto
    const ctxParts: string[] = [];
    for (const up of upstreamOf(node.id)) {
      if (ctx.stack.includes(up.id)) continue;
      let out = latestOk(up.id);
      if (out === undefined && !isRunning(up.id)) {
        out = await executeNode(up, "", { ...ctx, stack: [...ctx.stack, up.id] }, ctx.trigger).catch(() => undefined);
      }
      if (out) ctxParts.push(`### ${up.title}\n${out}`);
    }
    const request = [
      ctxParts.length ? `Resultados das tarefas das quais esta depende:\n\n${ctxParts.join("\n\n")}\n\n---` : "",
      message.trim() ? `Pedido de quem te chamou:\n${message.trim()}\n` : "",
      `${node.kind === "skill" ? "Habilidade" : "Tarefa"}: ${node.title}`,
      node.prompt,
    ].filter(Boolean).join("\n");

    let output: string;
    if (bridge) {
      const parts = await Promise.all(callees.map(async (c) => `### ${c.label}\n${await invoke(c, request, ctx)}`));
      output = parts.join("\n\n");
    } else {
      const system = [
        systemPromptFor(agent),
        `Você está executando ${node.kind === "skill" ? "a habilidade" : "a tarefa"} "${node.title}".`,
        networkPrompt(node.kind === "skill" ? callees : [], callersOf(node.id)),
      ].filter(Boolean).join("\n\n");
      const tag = node.kind === "skill" ? node.tag : "chat";
      const tier = node.kind === "skill" ? node.tier : "balanced";
      output = await converse(system, [], request, node.kind === "skill" ? callees : [], "auto", tag, tier, ctx);
    }
    db.prepare("UPDATE runs SET status='ok', output=?, finished_at=? WHERE id=?").run(output, Date.now(), runId);
    return output;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    db.prepare("UPDATE runs SET status='error', error=?, finished_at=? WHERE id=?").run(msg, Date.now(), runId);
    throw e;
  } finally {
    const left = (running.get(node.id) ?? 1) - 1;
    if (left <= 0) running.delete(node.id); else running.set(node.id, left);
  }
}

/** Ponto de entrada de execução manual/agendada. Habilidades só rodam quando chamadas. */
export async function runNode(nodeId: string, trigger: "manual" | "schedule"): Promise<string> {
  const node = db.prepare("SELECT * FROM nodes WHERE id=?").get(nodeId) as NodeRow | undefined;
  if (!node) throw new Error("Nó não encontrado");
  if (node.kind === "skill") throw new Error("Habilidades são chamadas por tarefas ou agentes; não rodam sozinhas");
  if (isRunning(nodeId)) throw new Error("Já em execução");
  return executeNode(node, "", { stack: [nodeId], budget: { left: MAX_CALLS }, trigger }, trigger);
}

// Keep run history bounded (last 50 per node).
export function pruneRuns() {
  db.exec(`DELETE FROM runs WHERE id IN (
    SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY node_id ORDER BY started_at DESC) rn FROM runs) WHERE rn > 50)`);
}
