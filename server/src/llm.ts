import { getSetting, setSetting } from "./db.js";

export type ChatMsg = { role: "system" | "user" | "assistant"; content: string };

/** Tipo de modelo pedido ao FreeLLMAPI (abas da tela "Modelos") e estratégia de roteamento do chat. */
export const TAGS = ["chat", "image", "video", "audio", "decision", "search"] as const;
export const TIERS = ["balanced", "smartest", "fastest", "reliable"] as const;
export type Tag = (typeof TAGS)[number];
export type Tier = (typeof TIERS)[number];

export function llmConfig() {
  const baseUrl = (getSetting("llm_base_url") ?? process.env.FREELLMAPI_URL ?? "http://localhost:3001").replace(/\/+$/, "");
  const apiKey = getSetting("llm_api_key") ?? process.env.FREELLMAPI_KEY ?? "";
  const defaultModel = getSetting("llm_default_model") ?? process.env.FREELLMAPI_MODEL ?? "auto";
  const autoDiscover = (getSetting("llm_auto_discover") ?? "1") === "1";
  return { baseUrl, apiKey, defaultModel, autoDiscover };
}

const MAX_OUTPUT = 100_000;

export type CompleteOpts = { tag?: Tag; tier?: Tier; timeoutMs?: number };

/**
 * OpenAI-compatible chat completion (the FreeLLMAPI proxy exposes this shape).
 * `tag` e `tier` escolhem o tipo de modelo e a estratégia de roteamento: vão no corpo
 * (`model_type`, `routing_strategy`) e em cabeçalhos (`x-model-type`, `x-routing-strategy`).
 */
export async function complete(model: string, messages: ChatMsg[], opts: CompleteOpts = {}): Promise<string> {
  const { apiKey, autoDiscover } = llmConfig();
  if (!apiKey) throw new Error("Chave do FreeLLMAPI não configurada (Configurações).");
  const tag = opts.tag ?? "chat";
  const tier = tag === "chat" ? opts.tier ?? "balanced" : undefined;
  const send = async (baseUrl: string) => {
    const headers: Record<string, string> = { "content-type": "application/json", authorization: `Bearer ${apiKey}`, "x-model-type": tag };
    if (tier) headers["x-routing-strategy"] = tier;
    return fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, messages, stream: false, model_type: tag, ...(tier ? { routing_strategy: tier } : {}) }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
    });
  };
  let res: Response;
  try {
    res = await send(llmConfig().baseUrl);
  } catch (e) {
    // Servidor inacessível: se a busca automática estiver ligada, procura de novo e tenta mais uma vez.
    const found = autoDiscover ? await discoverLlm() : null;
    if (!found) throw new Error(`Não consegui falar com o FreeLLMAPI (${llmConfig().baseUrl}).`);
    res = await send(found);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`FreeLLMAPI HTTP ${res.status}: ${text.slice(0, 300)}`);
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Resposta inválida do FreeLLMAPI (não é JSON).");
  }
  let out = data?.choices?.[0]?.message?.content;
  // imagem/vídeo/áudio podem devolver um link em vez de texto
  if (typeof out !== "string") out = data?.data?.[0]?.url ?? data?.url;
  if (typeof out !== "string") throw new Error("Resposta do FreeLLMAPI sem choices[0].message.content.");
  return out.slice(0, MAX_OUTPUT);
}

const DISCOVER_HOSTS = ["localhost", "127.0.0.1", "host.docker.internal"];
const DISCOVER_PORTS = [3001, 3000, 4000, 8080, 8000, 5000, 3333, 3002];

/**
 * Procura um servidor compatível com OpenAI (GET /v1/models) nos endereços locais usuais, começando
 * pelo que já está configurado. Salva e devolve a URL achada, ou null. Não envia a chave a ninguém.
 */
export async function discoverLlm(): Promise<string | null> {
  const own = Number(process.env.PORT ?? 8787);
  const cur = llmConfig().baseUrl;
  const urls = new Set<string>([cur]);
  if (process.env.FREELLMAPI_URL) urls.add(process.env.FREELLMAPI_URL.replace(/\/+$/, ""));
  for (const p of DISCOVER_PORTS) if (p !== own) for (const h of DISCOVER_HOSTS) urls.add(`http://${h}:${p}`);
  const probe = async (u: string): Promise<{ u: string; strong: boolean } | null> => {
    try {
      const r = await fetch(`${u}/v1/models`, { signal: AbortSignal.timeout(1500) });
      const body: any = await r.json().catch(() => null);
      if (r.ok && Array.isArray(body?.data)) return { u, strong: true };
      // 401/403 com JSON: provável API compatível que exige chave
      if ((r.status === 401 || r.status === 403) && body && typeof body === "object" && !u.endsWith(`:${own}`)) return { u, strong: false };
    } catch { /* inacessível */ }
    return null;
  };
  const hits = (await Promise.all([...urls].map(probe))).filter((h): h is { u: string; strong: boolean } => !!h);
  const best = hits.find((h) => h.strong) ?? hits[0];
  if (!best) return null;
  if (best.u !== cur) setSetting("llm_base_url", best.u);
  return best.u;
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
