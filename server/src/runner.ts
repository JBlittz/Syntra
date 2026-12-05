import { randomUUID } from "node:crypto";
import { db } from "./db.js";
import { complete, llmConfig, llmSlot, type ChatMsg } from "./llm.js";

type NodeRow = { id: string; agent_id: string; title: string; kind: string; prompt: string };
type AgentRow = { id: string; name: string; area: string; system_prompt: string; model: string };

const running = new Set<string>();
export const isRunning = (nodeId: string) => running.has(nodeId);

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

export function systemPromptFor(agent: AgentRow): string {
  const parts = [];
  if (agent.system_prompt.trim()) parts.push(agent.system_prompt.trim());
  parts.push(`Você é o agente "${agent.name}"${agent.area ? ` da área "${agent.area}"` : ""}.`);
  return parts.join("\n\n");
}

/**
 * Runs one node. Upstream dependencies with no successful output yet are run first
 * (`visited` guards against cycles). Throws if the node is already running.
 */
export async function runNode(nodeId: string, trigger: "manual" | "schedule", visited = new Set<string>()): Promise<string> {
  if (visited.has(nodeId)) return latestOk(nodeId) ?? "";
  visited.add(nodeId);

  const node = db.prepare("SELECT * FROM nodes WHERE id=?").get(nodeId) as NodeRow | undefined;
  if (!node) throw new Error("Nó não encontrado");
  if (running.has(nodeId)) throw new Error("Já em execução");
  const agent = db.prepare("SELECT * FROM agents WHERE id=?").get(node.agent_id) as AgentRow;

  running.add(nodeId);
  const runId = randomUUID();
  const model = agent.model || llmConfig().defaultModel;
  db.prepare("INSERT INTO runs(id,node_id,trigger,status,model,started_at) VALUES(?,?,?,?,?,?)").run(
    runId, nodeId, trigger, "running", model, Date.now(),
  );

  try {
    const ctx: string[] = [];
    for (const up of upstreamOf(nodeId)) {
      let out = latestOk(up.id);
      if (out === undefined && !running.has(up.id)) {
        out = await runNode(up.id, trigger, visited).catch(() => undefined);
      }
      if (out) ctx.push(`### ${up.title}\n${out}`);
    }
    const user = [
      ctx.length ? `Resultados das tarefas das quais esta depende:\n\n${ctx.join("\n\n")}\n\n---\n` : "",
      `Tarefa: ${node.title}`,
      node.prompt,
    ].filter(Boolean).join("\n");
    const messages: ChatMsg[] = [
      { role: "system", content: systemPromptFor(agent) },
      { role: "user", content: user },
    ];
    const output = await llmSlot(() => complete(model, messages));
    db.prepare("UPDATE runs SET status='ok', output=?, finished_at=? WHERE id=?").run(output, Date.now(), runId);
    return output;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    db.prepare("UPDATE runs SET status='error', error=?, finished_at=? WHERE id=?").run(msg, Date.now(), runId);
    throw e;
  } finally {
    running.delete(nodeId);
  }
}

// Keep run history bounded (last 50 per node).
export function pruneRuns() {
  db.exec(`DELETE FROM runs WHERE id IN (
    SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY node_id ORDER BY started_at DESC) rn FROM runs) WHERE rn > 50)`);
}
