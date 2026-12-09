import { useState } from "react";
import type { Repeat, ScheduleItem } from "./types";

const REPEATS: [Repeat, string][] = [["daily", "Diário"], ["weekly", "Semanal"], ["monthly", "Mensal"], ["yearly", "Anual"]];
const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const WEEKDAYS_LONG = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const pad = (n: number) => String(n).padStart(2, "0");

/** Texto curto de um horário, ex.: "Seg e Qua às 09:00". */
export function describe(it: ScheduleItem): string {
  const at = `${pad(it.hour)}:${pad(it.minute)}`;
  switch (it.repeat) {
    case "daily": return `Todo dia às ${at}`;
    case "weekly": {
      const d = (it.days ?? []).map((x) => WEEKDAYS[x]);
      return `${d.length ? d.join(", ") : "—"} às ${at}`;
    }
    case "monthly": return `Dia ${it.day} de cada mês às ${at}`;
    case "yearly": return `${it.day} de ${MONTHS[(it.month ?? 1) - 1]} às ${at}`;
    case "custom": return `Cron ${it.cron}`;
  }
}

const fresh = (repeat: Repeat, prev?: ScheduleItem): ScheduleItem => ({
  repeat, hour: prev?.hour ?? 9, minute: prev?.minute ?? 0,
  ...(repeat === "weekly" ? { days: prev?.days?.length ? prev.days : [1, 2, 3, 4, 5] } : {}),
  ...(repeat === "monthly" || repeat === "yearly" ? { day: prev?.day ?? 1 } : {}),
  ...(repeat === "yearly" ? { month: prev?.month ?? 1 } : {}),
});

function ItemEditor({ it, onChange }: { it: ScheduleItem; onChange: (n: ScheduleItem) => void }) {
  if (it.repeat === "custom") {
    return <label>Cron (agendamento antigo)<input value={it.cron ?? ""} onChange={(e) => onChange({ ...it, cron: e.target.value })} placeholder="m h dia mês dia-sem" /></label>;
  }
  return (
    <>
      <div className="seg" role="group" aria-label="Repetir">
        {REPEATS.map(([v, l]) => (
          <button key={v} type="button" className={it.repeat === v ? "on" : ""} aria-pressed={it.repeat === v} onClick={() => onChange(fresh(v, it))}>{l}</button>
        ))}
      </div>

      {it.repeat === "weekly" && (
        <div className="chips" role="group" aria-label="Dias da semana">
          {WEEKDAYS.map((w, i) => {
            const on = it.days?.includes(i) ?? false;
            return (
              <button key={w} type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} title={WEEKDAYS_LONG[i]}
                onClick={() => {
                  const days = on ? (it.days ?? []).filter((d) => d !== i) : [...(it.days ?? []), i].sort((a, b) => a - b);
                  onChange({ ...it, days });
                }}>{w}</button>
            );
          })}
        </div>
      )}

      {it.repeat === "yearly" && (
        <label>Mês
          <select value={it.month ?? 1} onChange={(e) => onChange({ ...it, month: Number(e.target.value) })}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
        </label>
      )}
      {(it.repeat === "monthly" || it.repeat === "yearly") && (
        <>
          <span className="lbl">Dia</span>
          <div className="chips days" role="group" aria-label="Dia">
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <button key={d} type="button" className={`chip${it.day === d ? " on" : ""}`} aria-pressed={it.day === d} onClick={() => onChange({ ...it, day: d })}>{d}</button>
            ))}
          </div>
          {(it.day ?? 0) > 28 && <p className="muted">Em meses mais curtos o dia {it.day} é pulado.</p>}
        </>
      )}

      <span className="lbl">Hora</span>
      <div className="chips hours" role="group" aria-label="Hora">
        {HOURS.map((h) => (
          <button key={h} type="button" className={`chip${it.hour === h ? " on" : ""}`} aria-pressed={it.hour === h} onClick={() => onChange({ ...it, hour: h })}>{pad(h)}</button>
        ))}
      </div>
      <span className="lbl">Minuto</span>
      <div className="chips minutes" role="group" aria-label="Minuto">
        {MINUTES.map((m) => (
          <button key={m} type="button" className={`chip${it.minute === m ? " on" : ""}`} aria-pressed={it.minute === m} onClick={() => onChange({ ...it, minute: m })}>{pad(m)}</button>
        ))}
        <input className="fine" type="number" min={0} max={59} value={it.minute} aria-label="Minuto exato"
          onChange={(e) => onChange({ ...it, minute: Math.min(59, Math.max(0, Math.round(Number(e.target.value) || 0))) })} />
      </div>
    </>
  );
}

/** Lista de horários: cada item tem a própria repetição (diário/semanal/mensal/anual) e o próprio horário. */
export default function SchedulePicker({ items, onChange }: { items: ScheduleItem[]; onChange: (n: ScheduleItem[]) => void }) {
  const [added, setAdded] = useState(-1); // item recém-criado abre já expandido
  const set = (i: number, n: ScheduleItem) => onChange(items.map((x, k) => (k === i ? n : x)));
  return (
    <div className="sched">
      {items.length === 0 && <p className="muted">Sem horários: a tarefa só roda manualmente.</p>}
      {items.map((it, i) => (
        <details key={i} className="sched-item" open={added === i ? true : undefined}>
          <summary>
            <span className="when">⏱ {describe(it)}</span>
            <button type="button" className="mini" aria-label="Remover horário" onClick={(e) => { e.preventDefault(); onChange(items.filter((_, k) => k !== i)); }}>✕</button>
          </summary>
          <ItemEditor it={it} onChange={(n) => set(i, n)} />
        </details>
      ))}
      <button type="button" onClick={() => { setAdded(items.length); onChange([...items, fresh("daily")]); }}>+ Horário</button>
    </div>
  );
}
