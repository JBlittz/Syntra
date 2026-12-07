import cron from "node-cron";

/**
 * Um horário da lista de uma tarefa. Cada item tem a própria repetição e o próprio horário:
 * daily (todo dia), weekly (dias da semana), monthly (dia do mês), yearly (dia e mês) ou
 * custom (cron de 5 campos, só para agendamentos antigos).
 */
export type Repeat = "daily" | "weekly" | "monthly" | "yearly" | "custom";
export type ScheduleItem = {
  repeat: Repeat;
  hour: number; // 0-23
  minute: number; // 0-59
  days?: number[]; // weekly: 0 (domingo) a 6 (sábado)
  day?: number; // monthly/yearly: 1-31
  month?: number; // yearly: 1-12
  cron?: string; // custom
};

const MAX_ITEMS = 20;

function int(v: unknown, min: number, max: number, field: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new Error(`${field} deve ser um inteiro de ${min} a ${max}`);
  return v;
}

export function normalizeItem(raw: unknown): ScheduleItem {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("horário inválido");
  const r = raw as Record<string, unknown>;
  const repeat = r.repeat;
  if (repeat === "custom") {
    if (typeof r.cron !== "string" || !cron.validate(r.cron)) throw new Error("cron inválido (5 campos, ex.: 0 9 * * 1-5)");
    return { repeat, hour: 0, minute: 0, cron: r.cron.trim() };
  }
  if (repeat !== "daily" && repeat !== "weekly" && repeat !== "monthly" && repeat !== "yearly") {
    throw new Error("repetição inválida (use diário, semanal, mensal ou anual)");
  }
  const item: ScheduleItem = { repeat, hour: int(r.hour, 0, 23, "hora"), minute: int(r.minute, 0, 59, "minuto") };
  if (repeat === "weekly") {
    if (!Array.isArray(r.days) || r.days.length === 0) throw new Error("escolha ao menos um dia da semana");
    item.days = [...new Set(r.days.map((d) => int(d, 0, 6, "dia da semana")))].sort((a, b) => a - b);
  }
  if (repeat === "monthly" || repeat === "yearly") item.day = int(r.day, 1, 31, "dia");
  if (repeat === "yearly") item.month = int(r.month, 1, 12, "mês");
  return item;
}

export function parseSchedules(v: unknown): ScheduleItem[] {
  if (!Array.isArray(v)) throw new Error("schedules deve ser uma lista");
  if (v.length > MAX_ITEMS) throw new Error(`no máximo ${MAX_ITEMS} horários por tarefa`);
  return v.map(normalizeItem);
}

export function toCron(it: ScheduleItem): string {
  const hm = `${it.minute} ${it.hour}`;
  switch (it.repeat) {
    case "daily": return `${hm} * * *`;
    case "weekly": return `${hm} * * ${it.days!.join(",")}`;
    case "monthly": return `${hm} ${it.day} * *`;
    case "yearly": return `${hm} ${it.day} ${it.month} *`;
    case "custom": return it.cron!;
  }
}

/** Lê o JSON salvo no banco; ignora itens que deixaram de ser válidos. */
export function readSchedules(json: string | null | undefined): ScheduleItem[] {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v.flatMap((x) => { try { return [normalizeItem(x)]; } catch { return []; } }) : [];
  } catch {
    return [];
  }
}
