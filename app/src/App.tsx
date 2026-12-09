import { useCallback, useEffect, useRef, useState } from "react";
import { api, loadConn } from "./api";
import type { Graph, Selection } from "./types";
import MapView from "./MapView";
import Editor from "./Editor";
import MultiChat from "./MultiChat";
import Settings from "./Settings";

const EMPTY: Graph = { agents: [], nodes: [], edges: [] };
const COLORS = ["#6ee7ff", "#f472b6", "#a3e635", "#fbbf24", "#c084fc", "#fb7185", "#34d399", "#60a5fa"];

export default function App() {
  const [graph, setGraph] = useState<Graph>(EMPTY);
  const [sel, setSel] = useState<Selection>(null);
  const [view, setView] = useState<"map" | "chat">("map");
  const [connect, setConnect] = useState(false);
  const [models, setModels] = useState<string[]>(["auto"]);
  const [settings, setSettings] = useState(() => !loadConn().token);
  const [toast, setToast] = useState("");
  const toastTimer = useRef<number>(0);

  const fail = useCallback((e: unknown) => {
    setToast(e instanceof Error ? e.message : String(e));
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 6000);
  }, []);

  const reload = useCallback(async () => {
    try { setGraph(await api.graph()); } catch (e) { fail(e); }
  }, [fail]);

  const loadModels = useCallback(() => api.models().then((r) => setModels(r.models)).catch(() => {}), []);

  useEffect(() => {
    if (!loadConn().token) return;
    reload(); loadModels();
    const t = setInterval(() => { if (!document.hidden) api.graph().then(setGraph).catch(() => {}); }, 5000);
    return () => clearInterval(t);
  }, [reload, loadModels]);

  // Drop a selection whose target no longer exists.
  useEffect(() => {
    if (!sel) return;
    const exists = sel.type === "agent" ? graph.agents.some((a) => a.id === sel.id)
      : sel.type === "node" ? graph.nodes.some((n) => n.id === sel.id) : graph.edges.some((e) => e.id === sel.id);
    if (!exists && graph !== EMPTY) setSel(null);
  }, [graph, sel]);

  const newPos = (agentId: string) => {
    const a = graph.agents.find((x) => x.id === agentId);
    const n = graph.nodes.filter((x) => x.agent_id === agentId).length;
    const ang = n * 2.399963; // golden angle spreads points around the hub
    const r = 150 + 22 * Math.sqrt(n);
    return { x: Math.round((a?.x ?? 0) + 30 + Math.cos(ang) * r), y: Math.round((a?.y ?? 0) + 30 + Math.sin(ang) * r) };
  };

  const addAgent = async () => {
    try {
      const i = graph.agents.length;
      const a = await api.addAgent({ name: `Agente ${i + 1}`, color: COLORS[i % COLORS.length], x: (i % 3) * 520, y: Math.floor(i / 3) * 460 });
      await reload();
      setSel({ type: "agent", id: a.id });
    } catch (e) { fail(e); }
  };

  const connectNodes = async (source: string, target: string) => {
    try { await api.addEdge(source, target, "possible"); await reload(); } catch (e) { fail(e); }
  };

  const move = (type: "agent" | "node", id: string, x: number, y: number) => {
    (type === "agent" ? api.patchAgent(id, { x, y }) : api.patchNode(id, { x, y })).catch(fail);
  };

  return (
    <div className="app">
      <header className="top">
        <b className="brand">◉<span className="lg"> Syntra</span></b>
        <nav>
          <button className={view === "map" ? "on" : ""} onClick={() => setView("map")}>Mapa</button>
          <button className={view === "chat" ? "on" : ""} onClick={() => setView("chat")}>Multi chat</button>
        </nav>
        {view === "map" && (
          <div className="tools">
            <button onClick={addAgent}>+ Agente</button>
            <button className={connect ? "on" : ""} onClick={() => setConnect(!connect)} title="Toque em dois pontos ou agentes para ligar" aria-label="Conectar">⤳<span className="lg"> Conectar</span></button>
          </div>
        )}
        <button className="gear" onClick={() => setSettings(true)} aria-label="Configurações">⚙</button>
      </header>

      <main>
        {view === "map" ? (
          <>
            <MapView graph={graph} selection={sel} connectMode={connect} onSelect={setSel} onConnect={connectNodes} onMove={move} />
            {graph.agents.length === 0 && <div className="empty">Comece criando um agente (uma área): <b>+ Agente</b></div>}
            {connect && <div className="hint">Modo conectar: toque na origem e depois no destino (agente, tarefa ou habilidade). A origem passa a poder chamar o destino.</div>}
            {sel && <Editor selection={sel} graph={graph} models={models} reload={reload} fail={fail} select={setSel} onClose={() => setSel(null)} newPos={newPos} />}
          </>
        ) : (
          <MultiChat agents={graph.agents} models={models} fail={fail} />
        )}
      </main>

      {toast && <div className="toast" role="alert" onClick={() => setToast("")}>{toast}</div>}
      {settings && <Settings onClose={() => setSettings(false)} onSaved={() => { reload(); loadModels(); }} />}
    </div>
  );
}
