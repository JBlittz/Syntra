import cron, { type ScheduledTask } from "node-cron";
import { db } from "./db.js";
import { runNode, pruneRuns } from "./runner.js";

const tasks = new Map<string, ScheduledTask>();
const TZ = process.env.TZ || "America/Sao_Paulo";

export const isValidCron = (expr: string) => cron.validate(expr);

export function reschedule(nodeId: string) {
  tasks.get(nodeId)?.stop();
  tasks.delete(nodeId);
  const n = db.prepare("SELECT id, schedule, enabled FROM nodes WHERE id=?").get(nodeId) as
    | { id: string; schedule: string | null; enabled: number }
    | undefined;
  if (!n || !n.enabled || !n.schedule || !cron.validate(n.schedule)) return;
  const t = cron.schedule(
    n.schedule,
    () => {
      runNode(n.id, "schedule").then(pruneRuns).catch((e) => console.error(`[cron] ${n.id}:`, e instanceof Error ? e.message : e));
    },
    { timezone: TZ },
  );
  tasks.set(n.id, t);
}

export function unschedule(nodeId: string) {
  tasks.get(nodeId)?.stop();
  tasks.delete(nodeId);
}

export function startScheduler() {
  const rows = db.prepare("SELECT id FROM nodes WHERE schedule IS NOT NULL").all() as { id: string }[];
  rows.forEach((r) => reschedule(r.id));
  console.log(`[cron] ${tasks.size} tarefa(s) agendada(s) (fuso ${TZ})`);
}
