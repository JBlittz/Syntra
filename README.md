# Syntra

Mapa neural de agentes de IA: cada **área** é um agente (hub), cada **ponto** é uma tarefa ou habilidade,
e as **linhas** mostram conexões entre agentes, tarefas e habilidades: *chamada* (tracejada: a origem pode chamar o destino) ou *dependência* (sólida: a origem roda antes e alimenta o destino).
Tem agendamento (cron) e um **multi chat** que envia a mesma mensagem a vários agentes/modelos em colunas.
Fala com o **FreeLLMAPI** (endpoint compatível com OpenAI: `POST /v1/chat/completions`).

```
app/      React + Vite + @xyflow/react (mapa)  +  src-tauri/ (shell desktop/mobile)
server/   Node 22 + Fastify + SQLite (node:sqlite) + node-cron
```

O servidor guarda os dados, roda os agendamentos e guarda a chave da sua API de LLM. O app (desktop ou celular) só se conecta a ele.

## Traga a sua própria API

O Syntra **não inclui nenhuma API, chave, modelo ou servidor de IA**, nem aponta para serviços de terceiros ou do autor.
Para usar, cada pessoa precisa ter a **própria** API compatível com OpenAI (por exemplo, um FreeLLMAPI que você mesmo rode)
e informar a URL e a chave dela:

- no app, em **⚙ Configurações → Sua API de LLM**; ou
- no servidor, pelas variáveis `FREELLMAPI_URL` e `FREELLMAPI_KEY` (veja `server/.env.example`).

Sem isso, agentes, tarefas e o multi chat retornam o erro "Configure a URL/chave da sua API de LLM". Seus dados, sua chave
e seu token ficam só no seu servidor (`data/`, fora do git).

## Rodar

```bash
# 1) servidor (precisa de Node 22; testado na 22.23)
cd server && npm install
FREELLMAPI_URL=<url-da-sua-api> FREELLMAPI_KEY=<sua-chave> npm start   # ou configure depois no app (⚙)
# imprime o "Token de acesso" — cole no app em ⚙

# 2) app no navegador (dev)
cd app && npm install && npm run dev        # http://localhost:5173
```

Sem API à mão (só para testar a interface): `node server/scripts/mock-llm.mjs` (simulador local na porta 3001, respostas falsas;
use `http://localhost:3001` como URL e qualquer texto como chave) e
`TOKEN=<token> node server/scripts/seed-demo.mjs` (mapa de exemplo).

Servidor em Docker: `docker build -t syntra-server server && docker run -d -p 8787:8787 -v syntra-data:/data -e FREELLMAPI_URL=... -e FREELLMAPI_KEY=... syntra-server`.

## Como usar

- **Agente** = cérebro/prompt pai de uma área. Pode chamar outros; não tem cronômetro; suas regras valem para tudo que ele possui.
- **Habilidade** = corpo + **tag obrigatória** (Chat — padrão —, Imagem, Vídeo, Áudio, Decisão, Search). Se for Chat, escolhe a
  estratégia: Equilibrado (padrão), Mais inteligente, Mais rápido ou Mais confiável. Sem cronômetro: só roda quando uma tarefa ou agente a chama.
- **Tarefa** = ponte: mensagem + cronômetro, sem escolha de modelo; chama as habilidades e agentes conectados (em paralelo).
- **⤳ Conectar**: toque na origem e depois no destino (agentes também). *Chamada*: a origem recebe na mensagem a lista de quem
  pode chamar, com o formato `<chamar para="Nome">…</chamar>`, e é instruída a delegar e se comunicar; várias chamadas na mesma
  resposta rodam de forma assíncrona e as respostas voltam para ela (limites: 3 rodadas, 4 níveis, 24 chamadas por execução).
  *Dependência* (só entre tarefas/habilidades): a origem roda antes e sua saída vira contexto; ciclos são recusados.
- A tag e a estratégia vão ao FreeLLMAPI em `POST /v1/chat/completions` como `model_type` / `routing_strategy` (corpo) e
  `x-model-type` / `x-routing-strategy` (cabeçalhos) — ajuste em `server/src/llm.ts` se o seu FreeLLMAPI usar outro formato.
- Em cada tarefa: mensagem, **lista de horários** (▶ Executar e histórico também). Cada horário tem a própria repetição
  (Diário, Semanal com dias da semana, Mensal com dia, Anual com dia e mês) e a própria hora/minuto, escolhidos por marcadores clicáveis.
- **Configurações → Fuso horário**: fuso dos agendamentos (padrão **UTC**; ex.: `America/Sao_Paulo`). Também pode vir da variável `TZ`.
- **Configurações → Procurar uma API local automaticamente**: procura uma API compatível com OpenAI na sua própria máquina
  (localhost/portas usuais) se a URL estiver vazia ou parar de responder. Nunca procura fora da sua máquina/rede.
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
- Fora da sua rede local, coloque o servidor atrás de HTTPS (proxy reverso, Tailscale, etc.). A chave da sua API nunca volta para o app.
- No Android, conexão HTTP puro com o servidor pode ser bloqueada pelo sistema; prefira HTTPS.

## Testes

`cd server && npm test` — 11 testes de integração contra um FreeLLMAPI simulado (auth, CRUD, ciclos, dependências, erro, multi chat, segredo, habilidades/tags, chamadas entre IAs, busca automática, fuso horário).

## Branches e releases

- `prod`: onde o trabalho é feito.
- `master` (padrão): só versões de release, marcadas com tag (`v0.1`, …).

Detalhes em [CONTRIBUTING.md](CONTRIBUTING.md).

## Licença

[MIT](LICENSE).
