# Handoff TASK-AAAAMMDD-NNN — <título curto>

- **Estado:** Awaiting approval   <!-- Awaiting approval | Approved | In progress | Completed | Blocked | Rejected -->
- **Criado por:** Claude Code em AAAA-MM-DD
- **Executor:** Cline
- **Aprovação do usuário:** <pendente | citação/data da aprovação em chat>
- **Relatório esperado em:** `.ai-workspace/handoffs/TASK-AAAAMMDD-NNN-report.md`

> Este documento é autocontido. Você (Cline) não tem acesso à conversa que o originou. Em caso de dúvida ou contradição, pare e reporte `Blocked`; não adivinhe.

## 1. Objetivo
<resultado esperado em 1–3 frases>

## 2. Contexto
<o mínimo necessário; links para `project-context.md` / decisões em vez de cópias. Marque o que é verificado e o que é suposição.>

## 3. Arquivos relevantes
| Caminho | Papel | Pode editar? |
|---|---|---|

## 4. Escopo permitido
- <arquivos/diretórios/módulos que podem ser criados ou alterados>

## 5. Alterações proibidas
- Qualquer arquivo fora do escopo permitido.
- Instalar/atualizar dependências, mudar configs de build/CI, renomear/mover módulos, a menos que listado acima.
- <itens específicos>

## 6. Decisões técnicas aprovadas
- <DEC-NNN ou decisão explícita; não altere sem justificar e parar para aprovação>

## 7. Requisitos
- R1: ...

## 8. Critérios de aceitação
- [ ] CA1: <verificável>

## 9. Instruções de implementação
1. <passos sugeridos, convenções a seguir, padrões existentes a imitar (com caminhos)>

## 10. Verificação esperada
| Verificação | Comando / método | Resultado esperado |
|---|---|---|
> Execute e registre a saída real. Se algo não puder ser executado, diga por quê. Não declare sucesso sem execução.

## 11. Procedimento do Cline
1. Leia este handoff e só os documentos que ele cita.
2. Em modo Plan, apresente seu plano ao usuário e aguarde a aprovação dele antes de implementar.
3. Após aprovado: defina Estado `In progress` aqui e na sua linha de `coordination/task-board.md`.
4. Implemente apenas o escopo permitido. Se precisar sair dele, pare e marque `Blocked`.
5. Escreva o relatório e defina Estado `Completed` (ou `Blocked`). Não edite mais nada neste arquivo.

## 12. Formato do relatório final (`...-report.md`)
1. **Estado final:** Completed | Blocked, e resumo (2–5 linhas).
2. **Arquivos alterados:** lista com o que mudou em cada um.
3. **Critérios de aceitação:** CA → atendido / não atendido / não verificado, com evidência.
4. **Verificações executadas:** comando e saída real; o que não foi executado e por quê.
5. **Desvios do plano ou do escopo** e justificativa (ou "nenhum").
6. **Pontos em aberto, riscos e dúvidas.**
7. **Verificado × inferido × desconhecido.**
> Sem credenciais ou segredos.
