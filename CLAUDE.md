# CLAUDE.md

Neural Agents: mapa de agentes de IA (áreas = agentes, pontos = tarefas/habilidades, linhas = dependências),
com agendamento cron e multi chat. Fala com o FreeLLMAPI (API compatível com OpenAI, `POST /v1/chat/completions`).
Visão de uso: [README.md](README.md).

## Regras de branch (obrigatórias)

- Trabalhe **sempre** em `prod`. Commits de desenvolvimento vão para `prod`.
- `master` é a branch padrão e guarda **só releases**. Não commite direto nela.
- Release: mesclar `prod` em `master` e criar a tag de versão (`v0.1`, …).
- Detalhes: [CONTRIBUTING.md](CONTRIBUTING.md).

## Estrutura

```
server/   Node 22 + Fastify 5 + SQLite (node:sqlite) + node-cron. TypeScript rodado via tsx (sem build).
  src/index.ts      rotas HTTP, auth por Bearer token, validação de entrada
  src/db.ts         schema SQLite (agents, nodes, edges, runs, chats, chat_messages, settings)
  src/runner.ts     executa um nó: roda dependências upstream antes e passa a saída como contexto
  src/scheduler.ts  agenda nós com cron (fuso via TZ, padrão America/Sao_Paulo)
  src/llm.ts        cliente FreeLLMAPI + limitador de concorrência (LLM_CONCURRENCY)
  src/smoke.test.ts testes de integração (sobe o servidor e um FreeLLMAPI falso)
  scripts/          mock-llm.mjs (FreeLLMAPI falso, porta 3001), seed-demo.mjs (mapa de exemplo)
app/      React 19 + Vite + @xyflow/react. Shell desktop/mobile em app/src-tauri (Tauri 2).
  src/api.ts        cliente HTTP; URL e token do servidor ficam no localStorage
  src/MapView.tsx   mapa (React Flow); src/Editor.tsx painel lateral; src/MultiChat.tsx; src/Settings.tsx
```

## Comandos

```bash
cd server && npm ci && npm test        # testes de integração
cd server && npm run typecheck
cd server && npm start                 # servidor na porta 8787
cd app && npm ci && npm run build      # typecheck + build do app (app/dist)
cd app && npm run dev                  # http://localhost:5173
```

Rode `npm test` e `npm run typecheck` (server) e `npm run build` (app) antes de commitar mudanças de código.

## Convenções

- Textos da interface, mensagens de erro da API e documentação em português (pt-BR).
- Toda rota exige `Authorization: Bearer <token>`, exceto `/api/health`. Não abra exceções.
- A chave do FreeLLMAPI fica só no servidor (tabela `settings` ou env). Nunca a devolva em respostas da API;
  há teste cobrindo isso ("settings never leak the key").
- Dependências entre tarefas não podem formar ciclo (checado em `POST/PATCH /api/edges`).
- Não versione `data/`, `.env`, `node_modules/`, `dist/` nem os artefatos do Tauri (`target/`, `gen/`).
