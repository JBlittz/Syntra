import type { Agent, Chat, ChatMessage, Edge, Graph, Run, TaskNode } from "./types";

export type Conn = { url: string; token: string };
const KEY = "syntra.conn";
const LEGACY_KEY = "neural-agents.conn"; // nome antigo do projeto: mantém conexões já salvas

export function loadConn(): Conn {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY) ?? "null");
    if (c && typeof c.url === "string" && typeof c.token === "string") return c;
  } catch { /* ignore */ }
  return { url: "http://localhost:8787", token: "" };
}
export function saveConn(c: Conn) {
  localStorage.setItem(KEY, JSON.stringify({ url: c.url.trim().replace(/\/+$/, ""), token: c.token.trim() }));
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const c = loadConn();
  let res: Response;
  try {
    res = await fetch(c.url + path, {
      method,
      headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Não consegui falar com o servidor. Confira o endereço em ⚙.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 401 ? "Token inválido (⚙)." : data?.error ?? `Erro ${res.status}`);
  return data as T;
}

export type LlmSettings = { baseUrl: string; hasKey: boolean; defaultModel: string; autoDiscover: boolean; timezone: string };

export const api = {
  graph: () => req<Graph>("GET", "/api/graph"),
  addAgent: (b: Partial<Agent>) => req<Agent>("POST", "/api/agents", b),
  patchAgent: (id: string, b: Partial<Agent>) => req<Agent>("PATCH", `/api/agents/${id}`, b),
  delAgent: (id: string) => req("DELETE", `/api/agents/${id}`),
  addNode: (b: Partial<TaskNode>) => req<TaskNode>("POST", "/api/nodes", b),
  patchNode: (id: string, b: Partial<TaskNode>) => req<TaskNode>("PATCH", `/api/nodes/${id}`, b),
  delNode: (id: string) => req("DELETE", `/api/nodes/${id}`),
  runNode: (id: string) => req("POST", `/api/nodes/${id}/run`),
  runs: (id: string) => req<Run[]>("GET", `/api/nodes/${id}/runs`),
  addEdge: (source: string, target: string, kind: Edge["kind"] = "possible") => req<Edge>("POST", "/api/edges", { source, target, kind }),
  patchEdge: (id: string, kind: Edge["kind"]) => req<Edge>("PATCH", `/api/edges/${id}`, { kind }),
  delEdge: (id: string) => req("DELETE", `/api/edges/${id}`),
  settings: () => req<LlmSettings>("GET", "/api/settings"),
  putSettings: (b: { baseUrl?: string; apiKey?: string; defaultModel?: string; autoDiscover?: boolean; timezone?: string }) =>
    req<LlmSettings>("PUT", "/api/settings", b),
  discoverLlm: () => req<LlmSettings & { found: string | null }>("POST", "/api/settings/discover"),
  models: () => req<{ models: string[] }>("GET", "/api/models"),
  chats: () => req<Chat[]>("GET", "/api/chats"),
  addChat: (title: string) => req<Chat>("POST", "/api/chats", { title }),
  delChat: (id: string) => req("DELETE", `/api/chats/${id}`),
  chat: (id: string) => req<{ chat: Chat; messages: ChatMessage[] }>("GET", `/api/chats/${id}`),
  send: (id: string, prompt: string, targets: { agentId?: string; model?: string }[]) =>
    req<{ messages: ChatMessage[] }>("POST", `/api/chats/${id}/send`, { prompt, targets }),
};
