import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const DB_PATH = process.env.DB_PATH ?? "./data/app.db";
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  area TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#6ee7ff',
  system_prompt TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT 'auto',
  x REAL NOT NULL DEFAULT 0,
  y REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'task' CHECK (kind IN ('task','skill')),
  prompt TEXT NOT NULL DEFAULT '',
  tag TEXT NOT NULL DEFAULT 'chat',
  tier TEXT NOT NULL DEFAULT 'balanced',
  schedule TEXT,
  schedules TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  x REAL NOT NULL DEFAULT 0,
  y REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS edges (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  target TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'dependency' CHECK (kind IN ('dependency','possible')),
  UNIQUE (source, target)
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','ok','error')),
  output TEXT NOT NULL DEFAULT '',
  error TEXT,
  model TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS runs_node ON runs(node_id, started_at DESC);
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  column_key TEXT NOT NULL,
  agent_id TEXT,
  model TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_msgs ON chat_messages(chat_id, created_at);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Conexões ligam agentes e nós (sem FK): a limpeza é feita por gatilhos.
CREATE TRIGGER IF NOT EXISTS agents_del_edges AFTER DELETE ON agents BEGIN
  DELETE FROM edges WHERE source = OLD.id OR target = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS nodes_del_edges AFTER DELETE ON nodes BEGIN
  DELETE FROM edges WHERE source = OLD.id OR target = OLD.id;
END;
`);

// ---- migração de bancos antigos ----
// edges antigas tinham FK para nodes: recria sem FK para aceitar agentes.
const edgesSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='edges'").get() as { sql: string } | undefined)?.sql ?? "";
if (/REFERENCES\s+nodes/i.test(edgesSql)) {
  db.exec(`
    CREATE TABLE edges_new (
      id TEXT PRIMARY KEY, source TEXT NOT NULL, target TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'dependency' CHECK (kind IN ('dependency','possible')),
      UNIQUE (source, target));
    INSERT INTO edges_new SELECT id, source, target, kind FROM edges;
    DROP TABLE edges;
    ALTER TABLE edges_new RENAME TO edges;`);
}
const nodeCols = (db.prepare("PRAGMA table_info(nodes)").all() as { name: string }[]).map((c) => c.name);
if (!nodeCols.includes("tag")) db.exec("ALTER TABLE nodes ADD COLUMN tag TEXT NOT NULL DEFAULT 'chat'");
if (!nodeCols.includes("tier")) db.exec("ALTER TABLE nodes ADD COLUMN tier TEXT NOT NULL DEFAULT 'balanced'");
if (!nodeCols.includes("schedules")) db.exec("ALTER TABLE nodes ADD COLUMN schedules TEXT NOT NULL DEFAULT '[]'");
// cron único antigo -> lista de horários (item "custom")
for (const r of db.prepare("SELECT id, schedule FROM nodes WHERE schedule IS NOT NULL").all() as { id: string; schedule: string }[]) {
  db.prepare("UPDATE nodes SET schedules=?, schedule=NULL WHERE id=?").run(
    JSON.stringify([{ repeat: "custom", hour: 0, minute: 0, cron: r.schedule }]), r.id,
  );
}
// Habilidades não têm cronômetro.
db.exec("UPDATE nodes SET schedules='[]' WHERE kind='skill'");

// A run left as 'running' by a previous process can never finish: mark it.
db.prepare(
  "UPDATE runs SET status='error', error='Servidor reiniciou durante a execução', finished_at=? WHERE status='running'",
).run(Date.now());

export function getSetting(key: string): string | undefined {
  const row = db.prepare("SELECT value FROM settings WHERE key=?").get(key) as { value: string } | undefined;
  return row?.value;
}
export function setSetting(key: string, value: string) {
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
}
