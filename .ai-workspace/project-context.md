# Contexto do projeto

> Somente fatos verificados. Cada item cita a origem. Atualize com data ao mudar.
> Última atualização: 2026-12-07 — por: Claude Code

## Visão geral
Syntra: mapa de agentes de IA (áreas = agentes, pontos = tarefas/habilidades, linhas = chamada/dependência), com agendamento cron e multi chat. Fala com o FreeLLMAPI (compatível com OpenAI, `POST /v1/chat/completions`). Origem: README.md, CLAUDE.md.

## Stack
| Item | Valor | Origem |
|---|---|---|
| Servidor | Node 22, Fastify ^5, node-cron ^4, SQLite via `node:sqlite`, TypeScript rodado por tsx (sem build) | server/package.json, CLAUDE.md |
| App | React ^19, Vite ^8, @xyflow/react ^12, TypeScript ^7 | app/package.json |
| Shell desktop/mobile | Tauri 2 (`com.syntra.app`) | app/src-tauri/tauri.conf.json |
| Testes | `tsx --test src/*.test.ts` (node:test) | server/package.json |
| CI | Não identificado (sem .github/workflows) | ls |
| Docker | Mencionado no README (`docker build ... server`); Dockerfile não verificado | README.md |

## Estrutura e módulos
| Caminho | Responsabilidade | Origem |
|---|---|---|
| server/src/index.ts | Rotas HTTP, auth Bearer, validação | CLAUDE.md, grep de rotas |
| server/src/db.ts | Schema SQLite (agents, nodes, edges, runs, chats, chat_messages, settings) | db.ts |
| server/src/runner.ts | Executa nó; dependências upstream primeiro; chamadas entre IAs | runner.ts |
| server/src/scheduler.ts, schedule.ts | Agendamento cron; itens de horário (daily/weekly/monthly/yearly/custom) | arquivos |
| server/src/llm.ts | Cliente FreeLLMAPI, descoberta, limitador (LLM_CONCURRENCY) | llm.ts |
| server/src/smoke.test.ts | Testes de integração (servidor + FreeLLMAPI falso) | CLAUDE.md |
| server/scripts/ | mock-llm.mjs (porta 3001), seed-demo.mjs | CLAUDE.md |
| app/src/ | api.ts, MapView, Editor, MultiChat, Settings, SchedulePicker, types | ls |
| app/src-tauri/ | Shell Tauri | ls |

## Comandos
| Finalidade | Comando | Origem | Executado? |
|---|---|---|---|
| Testes server | `cd server && npm ci && npm test` | CLAUDE.md | Não executado |
| Typecheck server | `cd server && npm run typecheck` | CLAUDE.md | Não executado |
| Rodar server (8787) | `cd server && npm start` | CLAUDE.md | Não executado |
| Build app | `cd app && npm ci && npm run build` | CLAUDE.md | Não executado |
| Dev app | `cd app && npm run dev` (5173) | CLAUDE.md | Não executado |
| Lint | Não identificado | — | — |

## Convenções
- Trabalhar sempre em `prod`; `master` só releases (merge de prod + tag `v0.1`…) — CLAUDE.md, CONTRIBUTING.md
- UI, erros da API e docs em pt-BR — CLAUDE.md
- Toda rota exige `Authorization: Bearer`, exceto `/api/health` — CLAUDE.md
- Chave do FreeLLMAPI só no servidor; nunca devolvida pela API (teste "settings never leak the key") — CLAUDE.md
- Sem ciclos em dependências (checado em POST/PATCH /api/edges) — CLAUDE.md
- Não versionar data/, .env, node_modules/, dist/, src-tauri/target e gen — CLAUDE.md, .gitignore
- Rodar test + typecheck (server) e build (app) antes de commitar código — CLAUDE.md

## Restrições técnicas
- Node 22 (README diz testado na 22.23) — README.md
- Env: PORT (8787), HOST, APP_TOKEN, TOKEN_FILE, DB_PATH, TZ (padrão America/Sao_Paulo), FREELLMAPI_URL/KEY/MODEL, LLM_CONCURRENCY (2) — grep em server/src (apenas nomes)
- Limites de execução: 3 rodadas, profundidade 4, 24 chamadas por execução raiz — runner.ts

## Git
Branch atual: prod; padrão: master; remotas: origin/master, origin/prod, origin/ccr-6dca4edb-fux127. Origem: git branch.

## Não verificado / desconhecido
- Resultado atual de testes/build; Dockerfile; lint; CI; conteúdo detalhado de app/src-tauri/src.
