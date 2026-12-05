import { useEffect, useState } from "react";
import { api } from "./api";
import type { Agent, Graph, Run, Selection, TaskNode } from "./types";

const PRESETS: [string, string][] = [
  ["Sem agendamento", ""],
  ["Toda hora", "0 * * * *"],
  ["Todo dia às 9h", "0 9 * * *"],
  ["Dias úteis às 9h", "0 9 * * 1-5"],
  ["Segunda às 9h", "0 9 * * 1"],
  ["Dia 1 do mês às 9h", "0 9 1 * *"],
];
const fmt = (t: number | null) => (t ? new Date(t).toLocaleString("pt-BR") : "—");

type Common = { graph: Graph; models: string[]; reload: () => Promise<void>; fail: (e: unknown) => void; select: (s: Selection) => void };

export default function Editor(p: Common & { selection: NonNullable<Selection>; onClose: () => void; newPos: (agentId: string) => { x: number; y: number } }) {
  const { selection, graph } = p;
  let body: React.ReactNode = null;
  if (selection.type === "agent") {
    const a = graph.agents.find((x) => x.id === selection.id);
    if (a) body = <AgentForm key={a.id} agent={a} {...p} />;
  } else if (selection.type === "node") {
    const n = graph.nodes.find((x) => x.id === selection.id);
    if (n) body = <NodeForm key={n.id} node={n} {...p} />;
  } else {
    const e = graph.edges.find((x) => x.id === selection.id);
    if (e) body = <EdgeForm key={e.id} edgeId={e.id} {...p} />;
  }
  if (!body) return null;
  return (
    <aside className="panel">
      <button className="close" onClick={p.onClose} aria-label="Fechar">✕</button>
      {body}
    </aside>
  );
}

function AgentForm({ agent, models, reload, fail, select, graph, newPos }: Common & { agent: Agent; newPos: (id: string) => { x: number; y: number } }) {
  const [d, setD] = useState({ name: agent.name, area: agent.area, color: agent.color, model: agent.model, system_prompt: agent.system_prompt });
  const dirty = JSON.stringify(d) !== JSON.stringify({ name: agent.name, area: agent.area, color: agent.color, model: agent.model, system_prompt: agent.system_prompt });
  const set = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setD({ ...d, [k]: e.target.value });
  const count = graph.nodes.filter((n) => n.agent_id === agent.id).length;

  const addNode = async (kind: "task" | "skill") => {
    try {
      const n = await api.addNode({ agent_id: agent.id, title: kind === "task" ? "Nova tarefa" : "Nova habilidade", kind, ...newPos(agent.id) });
      await reload();
      select({ type: "node", id: n.id });
    } catch (e) { fail(e); }
  };

  return (
    <>
      <h2>Agente</h2>
      <label>Nome<input value={d.name} onChange={set("name")} maxLength={100} /></label>
      <label>Área<input value={d.area} onChange={set("area")} maxLength={100} placeholder="Marketing, Financeiro…" /></label>
      <div className="row">
        <label>Cor<input type="color" value={d.color} onChange={set("color")} /></label>
        <label className="grow">Modelo<input list="models" value={d.model} onChange={set("model")} /></label>
      </div>
      <label>Instruções do agente<textarea rows={5} value={d.system_prompt} onChange={set("system_prompt")} placeholder="Papel, tom, regras…" /></label>
      <div className="row">
        <button className="primary" disabled={!dirty || !d.name.trim()} onClick={() => api.patchAgent(agent.id, d).then(reload).catch(fail)}>Salvar</button>
        <button onClick={() => addNode("task")}>+ Tarefa</button>
        <button onClick={() => addNode("skill")}>+ Habilidade</button>
      </div>
      <button className="danger" onClick={() => {
        if (confirm(`Apagar "${agent.name}" e suas ${count} tarefa(s)?`)) api.delAgent(agent.id).then(() => { select(null); return reload(); }).catch(fail);
      }}>Apagar agente</button>
      <datalist id="models">{models.map((m) => <option key={m} value={m} />)}</datalist>
    </>
  );
}

function NodeForm({ node, graph, models, reload, fail, select }: Common & { node: TaskNode }) {
  const init = { title: node.title, prompt: node.prompt, kind: node.kind, agent_id: node.agent_id, schedule: node.schedule ?? "", enabled: !!node.enabled };
  const [d, setD] = useState(init);
  const [runs, setRuns] = useState<Run[]>([]);
  const dirty = JSON.stringify(d) !== JSON.stringify(init);

  useEffect(() => {
    let alive = true;
    const load = () => api.runs(node.id).then((r) => alive && setRuns(r)).catch(() => {});
    load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); };
  }, [node.id]);

  const ins = graph.edges.filter((e) => e.target === node.id);
  const outs = graph.edges.filter((e) => e.source === node.id);
  const title = (id: string) => graph.nodes.find((n) => n.id === id)?.title ?? "?";
  const last = runs[0];
  const busy = last?.status === "running";

  return (
    <>
      <h2>{d.kind === "skill" ? "Habilidade" : "Tarefa"}</h2>
      <label>Título<input value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} maxLength={200} /></label>
      <div className="row">
        <label className="grow">Tipo
          <select value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as "task" | "skill" })}>
            <option value="task">Tarefa</option><option value="skill">Habilidade</option>
          </select>
        </label>
        <label className="grow">Agente
          <select value={d.agent_id} onChange={(e) => setD({ ...d, agent_id: e.target.value })}>
            {graph.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      </div>
      <label>Instrução<textarea rows={5} value={d.prompt} onChange={(e) => setD({ ...d, prompt: e.target.value })} placeholder="O que o agente deve fazer…" /></label>
      <div className="row">
        <label className="grow">Agendamento
          <select value={PRESETS.some(([, v]) => v === d.schedule) ? d.schedule : "custom"} onChange={(e) => e.target.value !== "custom" && setD({ ...d, schedule: e.target.value })}>
            {PRESETS.map(([l, v]) => <option key={l} value={v}>{l}</option>)}
            <option value="custom">Personalizado (cron)</option>
          </select>
        </label>
        <label className="grow">Cron<input value={d.schedule} onChange={(e) => setD({ ...d, schedule: e.target.value })} placeholder="m h dia mês dia-sem" /></label>
      </div>
      <label className="check"><input type="checkbox" checked={d.enabled} onChange={(e) => setD({ ...d, enabled: e.target.checked })} /> Agendamento ativo</label>
      <div className="row">
        <button className="primary" disabled={!dirty || !d.title.trim()} onClick={() => api.patchNode(node.id, { ...d, schedule: d.schedule.trim() || null, enabled: d.enabled ? 1 : 0 }).then(reload).catch(fail)}>Salvar</button>
        <button disabled={busy || dirty} title={dirty ? "Salve antes de executar" : ""} onClick={() => api.runNode(node.id).then(() => api.runs(node.id).then(setRuns)).then(reload).catch(fail)}>{busy ? "Executando…" : "▶ Executar"}</button>
      </div>

      <h3>Conexões</h3>
      {ins.length + outs.length === 0 && <p className="muted">Use “Conectar” na barra e toque em dois pontos.</p>}
      {ins.map((e) => <div key={e.id} className="link" onClick={() => select({ type: "edge", id: e.id })}>← {e.kind === "dependency" ? "depende de" : "possível com"} <b>{title(e.source)}</b></div>)}
      {outs.map((e) => <div key={e.id} className="link" onClick={() => select({ type: "edge", id: e.id })}>→ {e.kind === "dependency" ? "alimenta" : "possível com"} <b>{title(e.target)}</b></div>)}

      <h3>Execuções</h3>
      {runs.length === 0 && <p className="muted">Nenhuma ainda.</p>}
      {runs.slice(0, 5).map((r, i) => (
        <details key={r.id} open={i === 0}>
          <summary><span className={`dot s-${r.status}`} /> {fmt(r.started_at)} · {r.trigger === "schedule" ? "agendada" : "manual"}{r.model ? ` · ${r.model}` : ""}</summary>
          {r.status === "error" ? <pre className="out err">{r.error}</pre> : <pre className="out">{r.status === "running" ? "…" : r.output}</pre>}
        </details>
      ))}
      <button className="danger" onClick={() => {
        if (confirm(`Apagar "${node.title}"?`)) api.delNode(node.id).then(() => { select(null); return reload(); }).catch(fail);
      }}>Apagar</button>
      <datalist id="models">{models.map((m) => <option key={m} value={m} />)}</datalist>
    </>
  );
}

function EdgeForm({ edgeId, graph, reload, fail, select }: Common & { edgeId: string }) {
  const e = graph.edges.find((x) => x.id === edgeId)!;
  const t = (id: string) => graph.nodes.find((n) => n.id === id)?.title ?? "?";
  return (
    <>
      <h2>Conexão</h2>
      <p><b>{t(e.source)}</b> → <b>{t(e.target)}</b></p>
      <div className="row">
        <button className={e.kind === "dependency" ? "primary" : ""} onClick={() => api.patchEdge(e.id, "dependency").then(reload).catch(fail)}>Dependência</button>
        <button className={e.kind === "possible" ? "primary" : ""} onClick={() => api.patchEdge(e.id, "possible").then(reload).catch(fail)}>Possível</button>
      </div>
      <p className="muted">Dependência: a saída da origem vai como contexto para o destino e a origem roda antes. Possível: só indica relação, não afeta execução.</p>
      <button className="danger" onClick={() => api.delEdge(e.id).then(() => { select(null); return reload(); }).catch(fail)}>Remover conexão</button>
    </>
  );
}
