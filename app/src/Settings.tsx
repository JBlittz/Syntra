import { useEffect, useState } from "react";
import { api, loadConn, saveConn } from "./api";

export default function Settings({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [conn, setConn] = useState(loadConn());
  const [llm, setLlm] = useState({ baseUrl: "", apiKey: "", defaultModel: "auto", hasKey: false, autoDiscover: true });
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api.settings().then((s) => setLlm((l) => ({ ...l, baseUrl: s.baseUrl, defaultModel: s.defaultModel, hasKey: s.hasKey, autoDiscover: s.autoDiscover }))).catch(() => {});
  }, []);

  const save = async () => {
    setMsg("");
    saveConn(conn);
    try {
      const s = await api.putSettings({ baseUrl: llm.baseUrl || undefined, apiKey: llm.apiKey || undefined, defaultModel: llm.defaultModel || undefined, autoDiscover: llm.autoDiscover });
      setLlm({ ...llm, apiKey: "", hasKey: s.hasKey });
      setMsg("Salvo.");
      onSaved();
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };

  const discover = async () => {
    setMsg("Procurando o FreeLLMAPI…");
    try {
      const r = await api.discoverLlm();
      if (r.found) { setLlm((l) => ({ ...l, baseUrl: r.found! })); setMsg(`Encontrado em ${r.found}.`); onSaved(); }
      else setMsg("Não encontrei nenhum FreeLLMAPI nos endereços locais usuais. Informe a URL manualmente.");
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <div className="modal" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>Configurações</h2>
        <h3>Servidor do app</h3>
        <label>Endereço<input value={conn.url} onChange={(e) => setConn({ ...conn, url: e.target.value })} placeholder="https://meu-servidor:8787" autoCapitalize="none" /></label>
        <label>Token de acesso<input type="password" value={conn.token} onChange={(e) => setConn({ ...conn, token: e.target.value })} autoComplete="off" /></label>
        <h3>FreeLLMAPI (guardado no servidor)</h3>
        <label>URL<input value={llm.baseUrl} onChange={(e) => setLlm({ ...llm, baseUrl: e.target.value })} placeholder="http://localhost:3001" autoCapitalize="none" /></label>
        <label className="check"><input type="checkbox" checked={llm.autoDiscover} onChange={(e) => setLlm({ ...llm, autoDiscover: e.target.checked })} /> Procurar o FreeLLMAPI automaticamente (se a URL parar de responder)</label>
        <div className="row"><button onClick={discover}>🔍 Procurar agora</button></div>
        <label>Chave {llm.hasKey && <small>(já definida — deixe vazio para manter)</small>}
          <input type="password" value={llm.apiKey} onChange={(e) => setLlm({ ...llm, apiKey: e.target.value })} autoComplete="off" />
        </label>
        <label>Modelo padrão<input value={llm.defaultModel} onChange={(e) => setLlm({ ...llm, defaultModel: e.target.value })} /></label>
        {msg && <p className="muted">{msg}</p>}
        <div className="row"><button className="primary" onClick={save}>Salvar</button><button onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  );
}
