// Fake FreeLLMAPI (OpenAI-compatible) for offline development: node scripts/mock-llm.mjs
import { createServer } from "node:http";
const PORT = Number(process.env.MOCK_PORT ?? 3001);
createServer((req, res) => {
  let data = "";
  req.on("data", (c) => (data += c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "auto" }, { id: "mock-fast" }, { id: "mock-smart" }] }));
    const b = JSON.parse(data || "{}");
    const last = b.messages?.at(-1)?.content ?? "";
    res.end(JSON.stringify({ choices: [{ message: { content: `[mock:${b.model}] Resposta simulada para: ${String(last).slice(0, 120)}` } }] }));
  });
}).listen(PORT, () => console.log(`mock LLM em http://localhost:${PORT}`));
