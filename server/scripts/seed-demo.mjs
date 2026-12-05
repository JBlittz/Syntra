// Seeds a small demo map. Usage: TOKEN=... node scripts/seed-demo.mjs [http://localhost:8787]
const API = process.argv[2] ?? "http://localhost:8787";
const H = { authorization: `Bearer ${process.env.TOKEN}`, "content-type": "application/json" };
const post = async (p, b) => {
  const r = await fetch(API + p, { method: "POST", headers: H, body: JSON.stringify(b) });
  if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`);
  return r.json();
};
const agents = [
  ["Marketing", "Marketing", "#f472b6", 0, 0],
  ["Financeiro", "Finanças", "#fbbf24", 560, 40],
  ["Operações", "Operações", "#34d399", 280, 480],
];
const ag = {};
for (const [name, area, color, x, y] of agents) ag[name] = await post("/api/agents", { name, area, color, x, y, system_prompt: `Você é especialista em ${area}.` });
const t = async (agent, title, kind, prompt, dx, dy, schedule) =>
  post("/api/nodes", { agent_id: ag[agent].id, title, kind, prompt, schedule, x: ag[agent].x + 40 + dx, y: ag[agent].y + 40 + dy });
const pesquisa = await t("Marketing", "Pesquisa de tendências", "task", "Liste 3 tendências do setor.", -170, 30, "0 9 * * 1-5");
const post1 = await t("Marketing", "Rascunho de post", "task", "Escreva um post curto com base nas tendências.", -120, 160);
const tom = await t("Marketing", "Tom de voz", "skill", "Descreva o tom de voz da marca.", 150, 110);
const fluxo = await t("Financeiro", "Fluxo de caixa semanal", "task", "Resuma o fluxo de caixa.", 170, -20, "0 8 * * 1");
const relat = await t("Financeiro", "Relatório para diretoria", "task", "Monte um relatório executivo.", 150, 150);
const agenda = await t("Operações", "Agenda da semana", "task", "Monte a agenda semanal.", -150, 150);
const estoque = await t("Operações", "Checar estoque", "task", "Verifique o estoque crítico.", 160, 140, "0 */6 * * *");
await post("/api/edges", { source: pesquisa.id, target: post1.id });
await post("/api/edges", { source: tom.id, target: post1.id });
await post("/api/edges", { source: fluxo.id, target: relat.id });
await post("/api/edges", { source: estoque.id, target: relat.id, kind: "possible" });
await post("/api/edges", { source: post1.id, target: agenda.id, kind: "possible" });
console.log("demo ok");
