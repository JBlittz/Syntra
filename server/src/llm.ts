import { getSetting } from "./db.js";

export type ChatMsg = { role: "system" | "user" | "assistant"; content: string };

export function llmConfig() {
  const baseUrl = (getSetting("llm_base_url") ?? process.env.FREELLMAPI_URL ?? "http://localhost:3001").replace(/\/+$/, "");
  const apiKey = getSetting("llm_api_key") ?? process.env.FREELLMAPI_KEY ?? "";
  const defaultModel = getSetting("llm_default_model") ?? process.env.FREELLMAPI_MODEL ?? "auto";
  return { baseUrl, apiKey, defaultModel };
}

const MAX_OUTPUT = 100_000;

/** OpenAI-compatible chat completion (the FreeLLMAPI proxy exposes this shape). */
export async function complete(model: string, messages: ChatMsg[], timeoutMs = 120_000): Promise<string> {
  const { baseUrl, apiKey } = llmConfig();
  if (!apiKey) throw new Error("Chave do FreeLLMAPI não configurada (Configurações).");
  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages, stream: false }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`FreeLLMAPI HTTP ${res.status}: ${text.slice(0, 300)}`);
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Resposta inválida do FreeLLMAPI (não é JSON).");
  }
  const out = data?.choices?.[0]?.message?.content;
  if (typeof out !== "string") throw new Error("Resposta do FreeLLMAPI sem choices[0].message.content.");
  return out.slice(0, MAX_OUTPUT);
}

export async function listModels(): Promise<string[]> {
  const { baseUrl, apiKey } = llmConfig();
  try {
    const res = await fetch(`${baseUrl}/v1/models`, {
      headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return ["auto"];
    const data: any = await res.json();
    const ids: string[] = Array.isArray(data?.data) ? data.data.map((m: any) => String(m.id)) : [];
    return ["auto", ...ids.filter((i) => i !== "auto")].slice(0, 500);
  } catch {
    return ["auto"];
  }
}

/** Tiny concurrency limiter: free tiers rate-limit, so keep parallel calls low. */
export function limiter(max: number) {
  let active = 0;
  const q: (() => void)[] = [];
  const next = () => {
    if (active >= max) return;
    const run = q.shift();
    if (run) { active++; run(); }
  };
  return <T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      q.push(() => {
        fn().then(resolve, reject).finally(() => { active--; next(); });
      });
      next();
    });
}
export const llmSlot = limiter(Number(process.env.LLM_CONCURRENCY ?? 2));
