export type Agent = {
  id: string; name: string; area: string; color: string;
  system_prompt: string; model: string; x: number; y: number;
};
export type Tag = "chat" | "image" | "video" | "audio" | "decision" | "search";
export type Tier = "balanced" | "smartest" | "fastest" | "reliable";
export type TaskNode = {
  id: string; agent_id: string; title: string; kind: "task" | "skill";
  prompt: string; tag: Tag; tier: Tier; schedule: string | null; enabled: number; x: number; y: number;
  last_status: "running" | "ok" | "error" | null; last_finished: number | null;
};
/** source/target podem ser id de agente ou de ponto (tarefa/habilidade). */
export type Edge = { id: string; source: string; target: string; kind: "dependency" | "possible" };
export type Graph = { agents: Agent[]; nodes: TaskNode[]; edges: Edge[] };
export type Run = {
  id: string; node_id: string; trigger: string; status: "running" | "ok" | "error";
  output: string; error: string | null; model: string | null; started_at: number; finished_at: number | null;
};
export type Chat = { id: string; title: string; created_at: number };
export type ChatMessage = {
  id: string; chat_id: string; column_key: string; agent_id: string | null; model: string;
  role: "user" | "assistant"; content: string; error: string | null; created_at: number;
};
export type Selection =
  | { type: "agent"; id: string }
  | { type: "node"; id: string }
  | { type: "edge"; id: string }
  | null;
