# Plano de implementação: Versus Cursor

Base: **Versus_Claude 0.19.1**. Insumos: [spike/RESULTADOS.md](spike/RESULTADOS.md) (comportamento medido no Cursor 3.32.4) e [docs/](docs/README.md) (documentação oficial). Quando os dois divergem, vale o spike.

## 1. Decisões já tomadas
- **Hooks nativos do Cursor**, configurados em `.cursor/hooks.json` e no formato de E/S do Cursor. Nada do formato Claude, nada de `.claude/settings.json`, nenhuma arquitetura mista.
- **Fork do Versus_Claude** (não do Versus_Kimi), seguindo o padrão do Kimi: uma camada `src/cursor/hook-io.ts` isola o protocolo do agente e o resto do código fica igual ao original.
- **Distribuição em VSIX**, pelo Open VSX e por instalação manual. O Cursor Plugin fica como alternativa futura; a sidebar exige a extensão de qualquer forma.

## 2. Arquitetura alvo

```
Extensão VSIX (versus-cursor)
 ├─ sidebar + comandos (init, refresh)
 ├─ init → grava no projeto:
 │    .versus/            state.json + bundles (server.js + hooks *.js)
 │    .cursor/hooks.json  entradas do Versus (mescladas com as do usuário)
 │    .cursor/mcp.json    servidor "versus-cursor" (caminho absoluto)
 │    .cursor/rules/versus-state.mdc   resumo do estado (canal reserva)
 │    specs/
 └─ observa .versus/notices.jsonl → mostra avisos dos hooks ao usuário

Agente do Cursor
 ├─ beforeSubmitPrompt → inject-context   (estado a cada prompt, ≤ 9,8k)
 ├─ sessionStart       → session-start    (bootstrap/sem-projeto, chat novo)
 ├─ preToolUse Write|Delete|Shell → phase-gate
 ├─ preToolUse Shell   → block-destructive, loop-detector
 ├─ postToolUse Shell  → test-outcome
 ├─ stop               → stop-verify      (followup_message, loop_limit 2)
 └─ MCP versus-cursor  → ferramentas atuais + ask_user (elicitation)
```

**Por que `.cursor/mcp.json` e não `vscode.cursor.mcp.registerServer()`:** o arquivo foi validado no spike, funciona também no CLI (necessário para os testes automatizados) e mantém o mesmo modelo de "tudo local no projeto" do Versus_Claude. Já o `registerServer` não persiste, não aparece no CLI e não foi testado.

## 3. Mapa de módulos

| Módulo (Versus_Claude) | Linhas | Ação |
|---|---|---|
| `state/engine.ts`, `state/types.ts` | ~2.000 | **Reaproveitar.** Acrescentar um gancho `onStateChange` que regrava a regra `.mdc`. |
| `rules/phases.ts`, `lenses.ts`, `safeguards.ts` | ~470 | Reaproveitar sem mudanças |
| `rules/full-guidance.ts` + `SKILL.md` | ~1.000 | **Adaptar o texto:** `AskUserQuestion` → `ask_user` (25 ocorrências), remover os prefixos `mcp__versus-claude__`, trocar as menções a Bash/Claude Code. |
| `shell/shell-parse.ts` | 323 | Reaproveitar sem mudanças |
| `mcp/server.ts` + `mcp/tools/*` | ~1.400 | Renomear o servidor e trocar `.mcp.json`/`settings.json` em `project-tools`. Somar `ask-tools` do Versus_LocalQwen. |
| `hooks/hook-output.ts` | 36 | **Substituir** por `cursor/hook-io.ts` |
| `hooks/*` (10 scripts) | ~1.200 | **Reescrever a E/S** (seção 4). A lógica de decisão é mantida. |
| `setup.ts` | 292 | **Reescrever**: hooks.json, mcp.json, regra, aviso de coexistência |
| `extension.ts`, `views/sidebar.ts` | ~590 | Adaptar: pré-requisitos (Cursor em vez de `anthropic.claude-code`), ids `versus-cursor.*`, observador de avisos |
| `test/engine.test.ts` | 2.192 (166 testes) | Portar e acrescentar testes de canal e de E/S do Cursor |
| `scripts/bundle.mjs`, `audit-delivery.mjs` | | Atualizar a lista de entradas |

Cerca de 75% do código passa sem mudança de lógica.

## 4. Hooks: mapeamento e mudanças

Referência de E/S medida no spike:
- **Entrada:** `tool_name` ∈ `Write`/`Delete`/`Shell`/`Read`/`Grep`/`MCP:x`. `Write` traz `{file_path, content}` e cobre edição e criação. `Shell` traz `{command, cwd, timeout}`. O `tool_output` do Shell é uma string JSON no formato `{"output", "exitCode"}`. O Stop traz `loop_count`. O diretório do projeto vem em `CURSOR_PROJECT_DIR` ou `workspace_roots[0]`.
- **Saída:** contexto em `additional_context` (até ~9,8k; acima disso o texto é **descartado inteiro**). Bloqueio em `permission:"deny"`, com o motivo em `user_message` **e** em `agent_message`. Stop em `followup_message`.

| Hook | Evento / matcher | Mudança |
|---|---|---|
| inject-context | `beforeSubmitPrompt` | Saída `{continue:true, additional_context}`. Corte **rígido** em 9.800 caracteres; hoje o limite é brando. |
| session-start | `sessionStart` | Só o ramo "startup" (texto sem projeto/bootstrap e estado). O ramo "compact" sai: não há evento equivalente, e a injeção a cada prompt cobre esse caso. |
| phase-gate | `preToolUse` `Write\|Delete\|Shell` | Corrigir `tool_name === "Bash"` → `"Shell"`. `Delete` passa a ser bloqueado nas fases 0–4. Os caminhos chegam absolutos. |
| block-destructive | `preToolUse` `Shell` | Só a E/S |
| loop-detector | `preToolUse` `Shell` | Só a E/S |
| test-outcome | `postToolUse` **e** `postToolUseFailure` `Shell` | Um comando que sai com código ≠ 0 **só** dispara `postToolUseFailure` (`error_message` = saída, sem código de saída). Medido na Etapa 1. Usar `shellOutcome()` do hook-io: `ok`/`error`/`denied`/`aborted`. Saída em `additional_context`. **A verificar na Etapa 2:** se `error_message` traz a saída completa (stdout+stderr) de um teste longo. |
| truncation-check | (removido) | Medido na 0.3: o hook não vê o truncamento (no Grep chega só `{pattern, success}`; no Shell, a saída bruta sem marcador), e o Cursor já avisa o modelo de forma explícita. |
| stop-verify | `stop` com `loop_limit: 2`, `timeout: 120` | `stop_hook_active` → `loop_count > 0`. O bloqueio vira `followup_message`. Os avisos não bloqueantes (sem canal no Stop) vão para `.versus/notices.jsonl` e a extensão mostra a notificação. |
| pre-compact | (removido) | `preCompact` só aceita `user_message`. Opcional: um aviso ao usuário. |

## 5. Etapas

### Etapa 0: Preparação e verificações (1 dia)
- 0.1 Criar `Versus_Cursor/versus-cursor/` a partir do Versus_Claude 0.19.1 (sem os `.vsix` antigos). Ajustar `package.json` (`name`, `displayName`, ids `versus-cursor.*`, versão 0.1.0, keywords) e `version.ts`.
- 0.2 Fazer um mini-spike com o kit existente (~30 min de prompts):
  - **elicitation MCP no Cursor**: o Cursor renderiza o diálogo e devolve a resposta?
  - existe uma ferramenta nativa de pergunta ao usuário no agente do Cursor?
  - formato de saída **truncada** do Shell e do Grep;
  - se um `beforeMCPExecution` com `allow` dispensa a aprovação manual.
- 0.3 Instalar o CLI (`agent`) no WSL e validar `agent -p --trust --force --approve-mcps` com o kit do spike. Isso define se a Etapa 6 terá E2E automatizado.

### Etapa 1: Camada `cursor/hook-io.ts` (1 dia)
`readHookInput()` (stdin com timeout, fail-open), `resolveWorkspace()` (`CURSOR_PROJECT_DIR` → `workspace_roots[0]` → cwd, subindo até achar `.versus/state.json`), `deny(reason)`, `context(text)`, `followup(text)`, `notice(text)` e `capText(9800)`. Escrita síncrona no stdout, como no Kimi. Inclui testes de forma da saída, um por canal.

### Etapa 2: Hooks (2–3 dias)
Reescrever os 8 hooks conforme a seção 4, cada um com testes a partir dos payloads reais registrados em `spike/.spike/*.jsonl`, que viram fixtures. Atualizar o `bundle.mjs`.

### Etapa 3: Setup e init (1,5 dia)
- `ensureCursorHooks()`: mescla as entradas do Versus no `.cursor/hooks.json`, identificando-as pelo caminho `.versus/`. Substitui só as entradas do Versus e preserva as do usuário. Grava `version: 1`, `loop_limit` e `timeout`.
- `ensureMcpJson()` em `.cursor/mcp.json` com **caminho absoluto** para `.versus/server.js`. O `${workspaceFolder}` não é interpolado no CLI (medido na 0.3).
- `writeStateRule()` em `.cursor/rules/versus-state.mdc` (`alwaysApply`, ≤ 1,5k: fase, iteração, critérios pendentes, "chame get_phase_state"). É chamado pelo `onStateChange` do engine.
- **Coexistência:** se `.claude/settings.json` tiver hooks `.versus/` do Versus_Claude, avisar o usuário. Os hooks seriam importados pelo Cursor e rodariam em dobro. Oferecer a remoção dessas entradas.
- Retirar `ensureGlobalPermissions` (não existe no Cursor).

### Etapa 4: MCP e guidance (2 dias)
- Renomear o servidor para `versus-cursor` e atualizar as mensagens de `init_project` (paths novos, "retomar Versus").
- Trazer `ask-tools.ts` do Versus_LocalQwen (`ask_user` via elicitation). Se a 0.2 mostrar que o Cursor não suporta elicitation, usar como fallback a ferramenta nativa do Cursor ou opções numeradas no chat.
- Adaptar `full-guidance.ts` e `SKILL.md` (seção 3). Revisar a tabela de modelos do README (o Cursor roda Claude, GPT, Gemini e Grok).

### Etapa 5: Extensão (1 dia)
Pré-requisitos: Node e `vscode.env.appName === "Cursor"`. Fora do Cursor, avisar em vez de abortar. Sidebar e comandos renomeados. `FileSystemWatcher` em `.versus/notices.jsonl` para mostrar os avisos. Na ativação, atualizar os bundles e o hooks.json de projetos existentes, como o Versus_Claude já faz.

### Etapa 6: Testes (2–3 dias)
- Unitários: portar os 166 testes do engine e acrescentar os de hook-io e dos hooks com fixtures reais.
- E2E pelo CLI: script que cria um projeto temporário, roda o `init`, faz `agent mcp enable versus-cursor` e executa `agent -p --trust --force` com cenários. Cenários:
  - estado no `sessionStart`;
  - bloqueio de `Write`/`Delete`/`Shell` na fase 0;
  - block-destructive;
  - loop-detector e test-outcome;
  - ferramentas MCP.

  Ganha um asserto em cima dos logs. **O `-p` não dispara `beforeSubmitPrompt` nem `stop`** (medido na 0.3), então `inject-context` e `stop-verify` ficam com testes unitários (fixtures reais) mais o roteiro manual no IDE.
- Manual: roteiro curto no IDE, nos moldes do `spike/ROTEIRO.md`, cobrindo sidebar, init, avisos e um ciclo P0→P1.

### Etapa 7: Empacotamento e publicação (1 dia)
README e CHANGELOG, `.vscodeignore`, `vsce package`. Conta Eclipse e namespace no Open VSX, `npx ovsx publish` ([docs/openvsx-publishing.md](docs/openvsx-publishing.md)). Teste de instalação limpa no Cursor.

**Total estimado: 11–13 dias de trabalho.** As etapas 1→2→3 são sequenciais. A 4 e a 5 podem andar em paralelo à 2.

## 6. Decisões pendentes
1. **Aprovação das ferramentas MCP.** Na primeira chamada, a revisão automática do Cursor pediu confirmação. As opções:
   - (a) o init grava `mcpAllowlist` em `.cursor/permissions.json`. Resolve, mas **substitui** o allowlist de MCP do usuário inteiro.
   - (b) um hook `beforeMCPExecution` devolve `allow` para `versus-cursor`. Depende do resultado da 0.2.
   - (c) instruir o usuário a aprovar com "sempre permitir".

   Recomendação: **(b) se a 0.2 confirmar, senão (c)**. Descartar a (a).
2. **Namespace no Open VSX:** `JasmineMoreira`, igual ao publisher atual?
3. **Versão inicial:** 0.1.0 (produto novo) ou seguir a numeração do Versus_Claude (0.19.x)?

## 7. Riscos

| Risco | Mitigação |
|---|---|
| `beforeSubmitPrompt.additional_context` não é documentado e pode sumir numa versão do Cursor | Regra `.mdc` como canal reserva. Teste E2E que detecta a regressão. Checar o changelog a cada versão. |
| Limite de ~10k caracteres por contexto, com descarte total acima dele | Corte rígido em 9.800 e um teste que garante o tamanho |
| Elicitation pode não funcionar no Cursor | Verificar na 0.2, com fallback definido na Etapa 4 |
| Hooks do Versus_Claude importados em projetos mistos | Detecção e aviso no init (Etapa 3) |
| Comportamento diferente entre modelos (só o Grok foi testado) | E2E com 2–3 modelos na Etapa 6 |
| Cloud agents não rodam `sessionStart` nem hooks de MCP | Documentar como fora do escopo da 0.1 |
