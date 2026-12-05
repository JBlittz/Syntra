# Neural Agents

Mapa neural de agentes de IA: cada **área** é um agente (hub), cada **ponto** é uma tarefa ou habilidade,
e as **linhas** mostram dependências (sólida, com seta) ou conexões possíveis (tracejada).
Tem agendamento (cron) e um **multi chat** que envia a mesma mensagem a vários agentes/modelos em colunas.
Fala com o **FreeLLMAPI** (endpoint compatível com OpenAI: `POST /v1/chat/completions`).

```
app/      React + Vite + @xyflow/react (mapa)  +  src-tauri/ (shell desktop/mobile)
server/   Node 22 + Fastify + SQLite (node:sqlite) + node-cron
```

O servidor guarda os dados, roda os agendamentos e guarda a chave do FreeLLMAPI. O app (desktop ou celular) só se conecta a ele.

## Rodar

```bash
# 1) servidor (precisa de Node 22; testado na 22.23)
cd server && npm install
FREELLMAPI_URL=http://localhost:3001 FREELLMAPI_KEY=sua-chave npm start
# imprime o "Token de acesso" — cole no app em ⚙

# 2) app no navegador (dev)
cd app && npm install && npm run dev        # http://localhost:5173
```

Sem FreeLLMAPI à mão: `node server/scripts/mock-llm.mjs` (simulador na porta 3001) e
`TOKEN=<token> node server/scripts/seed-demo.mjs` (mapa de exemplo).

Servidor em Docker: `docker build -t neural-server server && docker run -d -p 8787:8787 -v na-data:/data -e FREELLMAPI_URL=... -e FREELLMAPI_KEY=... neural-server`.

## Como usar

- **+ Agente** cria uma área; toque nele para editar (nome, cor, modelo, instruções) e adicionar **+ Tarefa / + Habilidade**.
- **⤳ Conectar**: toque no ponto de origem e depois no destino. A origem roda antes e sua saída vira contexto do destino.
  Toque na linha para trocar entre *Dependência* e *Possível* (só visual) ou remover. Ciclos são recusados.
- Em cada tarefa: instrução, agendamento (presets ou cron de 5 campos), ▶ Executar, histórico de execuções.
- **Multi chat**: escolha agente e/ou modelo, **+ Coluna** (até 8), envie. Cada coluna mantém sua própria conversa.

## Desktop / celular (Tauri 2)

```bash
cd app
npm run tauri dev              # desktop
npm run tauri build            # instalador/binário desktop
npm run tauri android init && npm run tauri android build   # Android (exige Android SDK/NDK)
npm run tauri ios init                                      # iOS (exige macOS + Xcode)
```

Para "portátil" sem instalar nada, `npm run build` gera `app/dist/` (caminhos relativos): abra de qualquer hospedagem estática.

## Segurança

- O servidor exige `Authorization: Bearer <token>` em tudo (exceto `/api/health`). Use um token longo.
- Fora da sua rede local, coloque o servidor atrás de HTTPS (proxy reverso, Tailscale, etc.). A chave do FreeLLMAPI nunca volta para o app.
- No Android, conexão HTTP puro com o servidor pode ser bloqueada pelo sistema; prefira HTTPS.

## Testes

`cd server && npm test` — 6 testes de integração contra um FreeLLMAPI simulado (auth, CRUD, ciclos, dependências, erro, multi chat, segredo).

## Branches e releases

- `prod`: onde o trabalho é feito.
- `master` (padrão): só versões de release, marcadas com tag (`v0.1`, …).

Detalhes em [CONTRIBUTING.md](CONTRIBUTING.md).
