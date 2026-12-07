# Visão arquitetural

> Estado atual verificado do sistema. Mudanças propostas vão para decisions.md.
> Última atualização: 2026-12-07

## Módulos e fronteiras
- **app** (React/Vite, empacotável em Tauri) só fala com o servidor via HTTP (app/src/api.ts; URL e token no localStorage).
- **server** (Fastify) expõe `/api/*`: health, graph, agents, nodes (+run, runs), edges, settings (+discover), models, chats (+send). Dados em SQLite (db.ts). Origem: index.ts.
- Nós têm `kind` task|skill, `tag` e `tier` (runner.ts). Arestas têm tipo `dependency` (sólida) ou chamada (README).

## Fluxos principais
- Execução de nó: runner.ts roda dependências upstream, passa a saída como contexto; IAs podem delegar via `<chamar para="Nome">` com limites de rodadas/profundidade/chamadas.
- Agendamento: scheduler.ts registra cron por nó a partir de schedule.ts.
- Chamadas ao LLM passam por `llmSlot` (limitador de concorrência) em llm.ts.

## Dependências externas e integrações
- FreeLLMAPI (`/v1/chat/completions`); URL/chave/modelo em `settings` ou env; descoberta automática de URL (llm.ts).

## Pontos de atenção
- Segurança: token Bearer em todas as rotas; chave do LLM nunca exposta.

## Não verificado
- Detalhes internos de MapView/Editor/MultiChat e do shell Tauri.
