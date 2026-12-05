import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { Agent, Chat, ChatMessage } from "./types";

type Target = { agentId?: string; model?: string };
const keyOf = (t: Target, agents: Agent[]) => {
  const a = t.agentId ? agents.find((x) => x.id === t.agentId) : undefined;
  return `${t.agentId ?? "-"}|${t.model || a?.model || ""}`;
};

export default function MultiChat({ agents, models, fail }: { agents: Agent[]; models: string[]; fail: (e: unknown) => void }) {
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<ChatMessage[]>([]);
  const [targets, setTargets] = useState<Target[]>([]);
  const [pickAgent, setPickAgent] = useState("");
  const [pickModel, setPickModel] = useState("");
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);

  const loadChats = useCallback(() => api.chats().then(setChats).catch(fail), [fail]);
  useEffect(() => { loadChats(); }, [loadChats]);

  const open = async (id: string) => {
    try {
      const r = await api.chat(id);
      setChatId(id);
      setMsgs(r.messages);
      // restore the columns this chat already has
      const seen = new Map<string, Target>();
      r.messages.forEach((m) => seen.has(m.column_key) || seen.set(m.column_key, { agentId: m.agent_id ?? undefined, model: m.model }));
      setTargets([...seen.values()]);
    } catch (e) { fail(e); }
  };

  const newChat = async () => {
    try {
      const c = await api.addChat("Chat " + new Date().toLocaleString("pt-BR"));
      await loadChats();
      setChatId(c.id); setMsgs([]);
    } catch (e) { fail(e); }
  };

  const addTarget = () => {
    const t: Target = { agentId: pickAgent || undefined, model: pickModel.trim() || undefined };
    if (!t.agentId && !t.model) return fail(new Error("Escolha um agente e/ou um modelo."));
    if (targets.some((x) => keyOf(x, agents) === keyOf(t, agents))) return;
    if (targets.length >= 8) return fail(new Error("Máximo de 8 colunas."));
    setTargets([...targets, t]);
  };

  const send = async () => {
    if (!chatId || !prompt.trim() || !targets.length || sending) return;
    setSending(true);
    try {
      const r = await api.send(chatId, prompt, targets);
      setMsgs(r.messages);
      setPrompt("");
    } catch (e) { fail(e); } finally { setSending(false); }
  };

  const columns = useMemo(() => {
    const keys = new Map<string, Target>();
    targets.forEach((t) => keys.set(keyOf(t, agents), t));
    msgs.forEach((m) => keys.has(m.column_key) || keys.set(m.column_key, { agentId: m.agent_id ?? undefined, model: m.model }));
    return [...keys.entries()].map(([key, t]) => {
      const a = t.agentId ? agents.find((x) => x.id === t.agentId) : undefined;
      return { key, target: t, label: a ? a.name : "Sem agente", model: key.split("|")[1] || t.model || "padrão", color: a?.color ?? "#94a3b8" };
    });
  }, [targets, msgs, agents]);

  return (
    <div className="chat">
      <div className="chat-side">
        <button className="primary" onClick={newChat}>+ Novo chat</button>
        <div className="chat-list">
          {chats.map((c) => (
            <div key={c.id} className={`chat-item${c.id === chatId ? " on" : ""}`} onClick={() => open(c.id)}>
              <span>{c.title}</span>
              <button aria-label="Apagar chat" onClick={(e) => {
                e.stopPropagation();
                if (confirm("Apagar este chat?")) api.delChat(c.id).then(() => { if (c.id === chatId) { setChatId(null); setMsgs([]); } return loadChats(); }).catch(fail);
              }}>🗑</button>
            </div>
          ))}
          {!chats.length && <p className="muted">Nenhum chat ainda.</p>}
        </div>
      </div>

      <div className="chat-main">
        {!chatId ? <p className="muted pad">Crie ou escolha um chat.</p> : (
          <>
            <div className="targets">
              <select value={pickAgent} onChange={(e) => setPickAgent(e.target.value)} aria-label="Agente">
                <option value="">Sem agente</option>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <input list="chat-models" value={pickModel} onChange={(e) => setPickModel(e.target.value)} placeholder="modelo (opcional)" aria-label="Modelo" />
              <datalist id="chat-models">{models.map((m) => <option key={m} value={m} />)}</datalist>
              <button onClick={addTarget}>+ Coluna</button>
              {targets.map((t) => (
                <span key={keyOf(t, agents)} className="chip">
                  {(t.agentId && agents.find((a) => a.id === t.agentId)?.name) || "Sem agente"} · {t.model || agents.find((a) => a.id === t.agentId)?.model || "padrão"}
                  <button aria-label="Remover coluna" onClick={() => setTargets(targets.filter((x) => x !== t))}>✕</button>
                </span>
              ))}
            </div>

            <div className="columns">
              {columns.length === 0 && <p className="muted pad">Adicione ao menos uma coluna (agente e/ou modelo).</p>}
              {columns.map((c) => (
                <section key={c.key} className="col" style={{ ["--c" as string]: c.color }}>
                  <header><b>{c.label}</b><small>{c.model}</small></header>
                  <div className="thread">
                    {msgs.filter((m) => m.column_key === c.key).map((m) => (
                      <div key={m.id} className={`bubble ${m.role}${m.error ? " err" : ""}`}>{m.error ? `Erro: ${m.error}` : m.content}</div>
                    ))}
                    {sending && targets.some((t) => keyOf(t, agents) === c.key) && <div className="bubble assistant muted">…</div>}
                  </div>
                </section>
              ))}
            </div>

            <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
              <textarea rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Mensagem para todas as colunas…"
                onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
              <button className="primary" disabled={sending || !prompt.trim() || !targets.length}>{sending ? "Enviando…" : `Enviar (${targets.length})`}</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
