import cron, { type ScheduledTask } from "node-cron";
import { db, getSetting } from "./db.js";
import { runNode, pruneRuns } from "./runner.js";
import { readSchedules, toCron } from "./schedule.js";

const tasks = new Map<string, ScheduledTask[]>();

/** Fuso dos agendamentos: Configurações > variável TZ > UTC. */
export const scheduleTz = () => getSetting("timezone") || process.env.TZ || "UTC";

export function isValidTz(tz: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

export const isValidCron = (expr: string) => cron.validate(expr);

/** (Re)agenda uma tarefa: um cron por item da lista de horários. */
export function reschedule(nodeId: string) {
  unschedule(nodeId);
  const n = db.prepare("SELECT id, kind, schedules, enabled FROM nodes WHERE id=?").get(nodeId) as
    | { id: string; kind: string; schedules: string; enabled: number }
    | undefined;
  if (!n || !n.enabled || n.kind !== "task") return;
  const list = readSchedules(n.schedules).map(toCron).filter((c) => cron.validate(c));
  if (!list.length) return;
  tasks.set(
    n.id,
    list.map((expr) =>
      cron.schedule(
        expr,
        () => {
          runNode(n.id, "schedule").then(pruneRuns).catch((e) => console.error(`[cron] ${n.id}:`, e instanceof Error ? e.message : e));
        },
        { timezone: scheduleTz() },
      ),
    ),
  );
}

export function unschedule(nodeId: string) {
  tasks.get(nodeId)?.forEach((t) => t.stop());
  tasks.delete(nodeId);
}

/** (Re)agenda todas as tarefas; usado na inicialização e quando o fuso muda. */
export function startScheduler() {
  [...tasks.keys()].forEach(unschedule);
  const rows = db.prepare("SELECT id FROM nodes WHERE schedules != '[]'").all() as { id: string }[];
  rows.forEach((r) => reschedule(r.id));
  const total = [...tasks.values()].reduce((a, t) => a + t.length, 0);
  console.log(`[cron] ${total} horário(s) agendado(s) em ${tasks.size} tarefa(s) (fuso ${scheduleTz()})`);
}
