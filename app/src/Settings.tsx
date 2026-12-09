import { useEffect, useState } from "react";
import { api, loadConn, saveConn } from "./api";

const TIMEZONES = ["UTC", ...(() => { try { return Intl.supportedValuesOf("timeZone"); } catch { return []; } })().filter((z) => z !== "UTC")];

export default function Settings({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [conn, setConn] = useState(loadConn());
  const [llm, setLlm] = useState({ baseUrl: "", apiKey: "", defaultModel: "auto", hasKey: false, autoDiscover: true, timezone: "UTC" });
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api.settings().then((s) => setLlm((l) => ({ ...l, baseUrl: s.baseUrl, defaultModel: s.defaultModel, hasKey: s.hasKey, autoDiscover: s.autoDiscover, timezone: s.timezone }))).catch(() => {});
  }, []);

  const save = async () => {
    setMsg("");
    saveConn(conn);
    try {
      const s = await api.putSettings({ baseUrl: llm.baseUrl || undefined, apiKey: llm.apiKey || undefined, defaultModel: llm.defaultModel || undefined, autoDiscover: llm.autoDiscover, timezone: llm.timezone.trim() || undefined });
      setLlm({ ...llm, apiKey: "", hasKey: s.hasKey });
      setMsg("Salvo.");
      onSaved();
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };

  const discover = async () => {
    setMsg("Procurando uma API de LLM local…");
    try {
      const r = await api.discoverLlm();
      if (r.found) { setLlm((l) => ({ ...l, baseUrl: r.found! })); setMsg(`Encontrado em ${r.found}.`); onSaved(); }
      else setMsg("Não encontrei nenhuma API de LLM nos endereços locais usuais. Informe a URL da sua API manualmente.");
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <div className="modal" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>Configurações</h2>
        <h3>Servidor do app</h3>
        <label>Endereço<input value={conn.url} onChange={(e) => setConn({ ...conn, url: e.target.value })} placeholder="https://meu-servidor:8787" autoCapitalize="none" /></label>
        <label>Token de acesso<input type="password" value={conn.token} onChange={(e) => setConn({ ...conn, token: e.target.value })} autoComplete="off" /></label>
        <h3>Sua API de LLM (guardada no seu servidor)</h3>
        <p className="muted">O Syntra não inclui nenhuma API, chave ou servidor de IA. Informe a URL e a chave da <b>sua própria</b> API
          compatível com OpenAI (por exemplo, um FreeLLMAPI que você mesmo rode). Sem isso, agentes, tarefas e o multi chat não funcionam.</p>
        {(!llm.baseUrl || !llm.hasKey) && <p className="muted">⚠ Nenhuma API configurada ainda.</p>}
        <label>URL da sua API<input value={llm.baseUrl} onChange={(e) => setLlm({ ...llm, baseUrl: e.target.value })} placeholder="ex.: http://localhost:3001" autoCapitalize="none" /></label>
        <label className="check"><input type="checkbox" checked={llm.autoDiscover} onChange={(e) => setLlm({ ...llm, autoDiscover: e.target.checked })} /> Procurar uma API local automaticamente (se a URL estiver vazia ou parar de responder)</label>
        <div className="row"><button onClick={discover}>🔍 Procurar agora</button></div>
        <label>Chave da sua API {llm.hasKey && <small>(já definida — deixe vazio para manter)</small>}
          <input type="password" value={llm.apiKey} onChange={(e) => setLlm({ ...llm, apiKey: e.target.value })} autoComplete="off" />
        </label>
        <label>Modelo padrão<input value={llm.defaultModel} onChange={(e) => setLlm({ ...llm, defaultModel: e.target.value })} /></label>
        <h3>Agendamentos</h3>
        <label>Fuso horário<input list="tz-list" value={llm.timezone} onChange={(e) => setLlm({ ...llm, timezone: e.target.value })} placeholder="UTC" autoCapitalize="none" /></label>
        <datalist id="tz-list">{TIMEZONES.map((z) => <option key={z} value={z} />)}</datalist>
        <p className="muted">Os horários das tarefas seguem este fuso (padrão: UTC). Ex.: America/Sao_Paulo, Europe/Lisbon.</p>
        {msg && <p className="muted">{msg}</p>}
        <div className="row"><button className="primary" onClick={save}>Salvar</button><button onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  );
}
