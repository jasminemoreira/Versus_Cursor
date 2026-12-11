# Changelog

## [0.2.0] - 2026-12-11

### The 2↔3 loop uses its own history, in a fixed order (port of Versus Claude 0.20.0)
The coverage matrix and the architecture doc already gained one section per iteration, so each new version was critiqued with the earlier findings in the same file. But no rule said whether the critic should use them, Phase 3's answers had nowhere to be written down, and nothing told a regression apart from a new defect. A resolved critical that came back in V(N+1) showed up only at the 6→7 gate, in code. Earlier projects had exactly that case: an O(n²) said to be removed came back in a filter.

- **Resolutions are written to the matrix.** Phase 3 adds `### Resoluções — V(N) → V(N+1)` under the iteration's section, with one row per 🔴/🟡 finding: `id | resolvido / aceito / adiado | how`. A `duplica:` row is covered by its original, and 🟢 findings are optional. **Leaving Phase 3 is blocked** until every 🔴/🟡 of the iteration has a row. That applies to 3→4 and to the 3→2 loop-back.
- **From iteration 2 on, a blind pass comes first and a review follows.** Phase 2 critiques V(N) without opening the earlier sections, so it is not anchored on the old findings. Then it adds `### Revisão — resoluções anteriores contra V(N)`, re-checking every finding marked `resolvido` in an earlier round: `mantido`, `regrediu → <new id>` (the regression is recorded as a new finding of this iteration) or `obsoleto`.
  - **2→3 is blocked** until every finding resolved earlier has a review row and every `regrediu` cites a finding id of the current iteration.
  - A finding closed as `regrediu` or `obsoleto` is not asked again.
  - `aceito` and `adiado` findings were never claimed fixed, so they are not reviewed.
  - The engine checks that the review exists, not that it came after the blind pass.
- **Parser:** rows under `### Resoluções` and `### Revisão` are not read as findings. Before, they would have failed the lens column and module traceability checks.
  - English headers are accepted (`### Resolutions`, `### Review`).
  - Statuses accept English synonyms (resolved/accepted/deferred, held/regressed/obsolete) and decoration.
- **Legacy:** a matrix without `## Iteração N` headers does not engage the review gate, because earlier and current findings cannot be told apart. Projects opened from 0.1.x get both new requirements in the update notice.
- 9 tests. This does not show that the history helps the loop converge; that is still unmeasured.

## [0.1.2] - 2026-12-09

### Fixed: the ask_user form expired after 60 seconds
User report: while typing an answer of their own instead of one of the offered options, the form timed out, the agent asked the same question again, and then offered fewer options "to be quicker". The MCP SDK gives every request 60 s unless told otherwise, and `elicitInput` was called without a timeout.

- **The form now waits up to 30 minutes** (`ASK_USER_TIMEOUT_MS`).
- **An expired form returns `status: "timeout"`, not a tool error.** The model is told that this is not impatience or a refusal, that it must not re-ask with fewer or simpler options, and that it should ask the same question in chat and wait. A form that fails for any other reason returns `status: "error"` with the same instruction to ask in chat.
- Regression tests: an expired form is reported as `timeout`, and `server.ts` passes the timeout to `elicitInput`.

## [0.1.1] - 2026-12-02

### Fixed: tools installed in a virtualenv were invisible
Found on a Python project (e-kbe, Versus Claude 0.19.2). Its 324 tests passed through `.venv/bin/pytest`, but `lastTestOutcome` stayed `null`, and every Stop reported "No type-checker, linter, or test suite detected. Task completion is unverified."

- **Test runs called through a path are recognized.** The runner patterns are anchored on the bare name (`^pytest`, `^python -m pytest`), so `.venv/bin/pytest`, `.venv/bin/python -m pytest` and `node_modules/.bin/jest` never counted as test runs. The Phase 6 *tests passing* criterion could therefore not be met. The executable is now also matched by its file name, through `segmentMatchesTest` in `shell-parse`. The test hooks and the S6 pattern normalization in the engine use it too. A path does not turn anything into a runner: `.venv/bin/pip install pytest` is still not a test run.
- **Stop verification looks in the project's virtualenv.** pytest, ruff and mypy are looked up in `.venv/`, `venv/` and `$VIRTUAL_ENV` before the PATH. The hook does not run inside the activated environment, so a `which`-only lookup never found them. The runner is kept as `[executable, ...args]`, so a path with spaces is not split.
- Regression tests for both cases.

### Documentation
- README aligned with the IACDM paper: the acronym is *Interactive* Adversarial Convergence Development Methodology, the GA/VA model is used, and the 19 lenses are listed as 7 universal and 12 conditional. Companion extensions are Claude, Qwen, Kimi and Local Qwen. The Copilot build was discontinued.

## [0.1.0] - 2026-11-26

Port do Versus Claude para o Cursor. Plano em `../PLANO.md`; medições em `../spike/RESULTADOS.md`.

### Origem
- Fork do **Versus Claude 0.19.1** (repositório `Versus_Claude`, commit `6186fc0`). O histórico anterior está no CHANGELOG daquele repositório.
### Etapa 1: camada `src/cursor/hook-io.ts`
- Protocolo dos hooks do Cursor num só lugar. Entrada: `readHookInput`, `resolveWorkspace` (`CURSOR_PROJECT_DIR` → `workspace_roots` → cwd, subindo até achar `.versus/state.json`) e acessores de ferramenta. Saída: `contextOutput`, `denyOutput`, `followupOutput`, `allowOutput` (só para o MCP do próprio Versus).
- **Limite rígido de 9.800 caracteres** (`capText`): acima de ~10k, o Cursor descarta o contexto inteiro.
- `shellOutcome()` unifica `postToolUse` (sucesso, com `exitCode`) e `postToolUseFailure` (código ≠ 0 sem código de saída, negado, abortado).
- `isFollowupStop()` usa `loop_count`, porque o Cursor não envia `stop_hook_active`.
- `queueNotice`/`readNotices` (`.versus/notices.jsonl`): canal hook → extensão → usuário, que substitui o `systemMessage` do Claude, inexistente no Stop do Cursor.
- Testes: `src/test/hook-io.test.ts` (23), sobre **payloads reais** capturados no Cursor 3.32.4 (`src/test/fixtures/cursor/`, anonimizados). `npm test` roda as duas suítes: 179 testes.

### Etapa 2: hooks nativos do Cursor
- **Registro único** em `src/cursor/hooks-config.ts`, com as entradas do `.cursor/hooks.json` (eventos, matchers, `timeout`, `loop_limit`). `bundleFiles()` deriva dele a lista de arquivos implantados em `.versus/`. Antes havia duas listas mantidas à mão, e no Versus Claude elas divergiram: o `init_project` via MCP nunca implantava `test-outcome` nem `session-start`.
- **inject-context:** usa `beforeSubmitPrompt` → `additional_context` com corte rígido.
- **session-start:** só chat novo, já que o Cursor não tem `source: compact`. O banner vai para o usuário via notices. Saíram os prefixos `mcp__versus-…`.
- **phase-gate:** casa `Write|Delete|Shell`. Corrigido o teste `tool_name === "Bash"`, que nunca casaria no Cursor e deixaria escritas via shell passarem. `Delete` passou a ser bloqueado. O `cwd` do Shell é respeitado. `.cursor/` entra como raiz liberada.
- **block-destructive** e **loop-detector:** só a E/S muda. As funções puras (`destructiveReason`, `loopReason`) foram exportadas e ganharam testes.
- **test-outcome:** escuta `postToolUse` **e** `postToolUseFailure`. O resultado vem de `runVerdict()`, nesta ordem: o token `VERSUS_EXIT` primeiro (com `; echo VERSUS_EXIT=$?`, o Cursor reporta `exitCode 0` para uma suíte que falhou); depois o harness (0 = passou; diferente de 0 = falhou, às vezes sem código). Comando negado não conta como execução.
- **stop-verify:** o bloqueio vira `followup_message`. Passa quando `loop_count > 0` ou `status ≠ completed`. Avisos vão para notices. `loop_limit: 2` e `timeout: 120`.
- **mcp-approve** (novo): responde `allow` no `beforeMCPExecution` **só** para o servidor `versus-cursor`.
- **Removidos:** `truncation-check` (o hook não vê truncamento no Cursor, e o próprio Cursor já avisa o modelo), `pre-compact` (sem canal útil) e `hook-output.ts`.
- Todos os hooks agora passam pelo `tsc`, que antes excluía três deles.
- **Testes:** a seção "Delivery channels" foi reescrita para rodar cada bundle como processo, com **payload real do Cursor**, e validar o contrato medido. 185 testes.
- **Ponta a ponta no Cursor real** (CLI 2026.11.22, `agent -p`): o estado chegou ao modelo pelo `sessionStart`, o MCP respondeu, `Write` e escrita via shell em `src/` foram bloqueados na Fase 0 com o motivo literal, `rm -rf ~/` foi bloqueado e o banner foi gravado em notices.

### Etapa 3: setup e init
- **`setup.ts` reescrito para o Cursor.** Não grava nada em `~/.cursor` nem em `~/.claude`; saíram `ensureGlobalPermissions` e a lista `permissions.allow`.
  - `.cursor/hooks.json`: `mergeCursorHooks` preserva as entradas do usuário (ordem, eventos e chaves) e troca só as do Versus, reconhecidas por `.versus/`. Remove hooks do Versus que deixaram de existir. É idempotente. Um JSON inválido **não é sobrescrito**, e o usuário é avisado.
  - `.cursor/mcp.json`: servidor `versus-cursor` com **caminho absoluto** (o CLI não interpola `${workspaceFolder}`), preservando os outros servidores.
  - `deployBundleFiles()`: uma única rotina de implantação, usada pela extensão e pelo `init_project` via MCP. Antes, só a extensão gravava o `.versus/package.json` (`type: commonjs`).
- **Regra de reserva `.cursor/rules/versus-state.mdc`** (`cursor/state-rule.ts`): é reescrita pelo próprio engine a cada `save()`, mas só quando o texto muda. Tem ≤ 1,5k e traz fase, iteração, ciclo, critérios pendentes, a restrição das Fases 0–4 e a indicação das ferramentas MCP.
- **Coexistência com o Versus Claude:** `findClaudeVersusHooks` e `removeClaudeVersusHooks` cobrem `.claude/settings.json` e `settings.local.json`, removendo só as entradas `.versus/` e mantendo os outros hooks e as permissões. A extensão oferece a remoção na ativação e no init, e o novo comando "Versus Cursor: Remove Versus Claude hooks" faz o mesmo sob demanda. O `init_project` via MCP avisa o modelo para contar ao usuário.
- **Extensão:**
  - O pré-requisito passou a ser só o Node. Fora do Cursor, a extensão **avisa** em vez de abortar.
  - "Initialize Project" num projeto existente reaplica o setup, o caminho de recuperação depois de corrigir um JSON inválido.
  - `state.agent` passa a ser `"cursor"`.
- **Bundle:** `VERSUS_MCP_SERVER` foi para `hooks-config.ts`. Importar um arquivo de `hooks/` a partir do servidor executaria o `main()` do hook dentro do bundle do MCP (lendo o stdin do servidor). Um teste agora impede isso.
- **Testes:** `src/test/setup.test.ts` (14). Total de 199.
- **Ponta a ponta (CLI):** numa pasta vazia, só com o servidor MCP, o agente chamou `init_project`, e o Versus implantou `.versus/`, `hooks.json`, `mcp.json` (re-apontado para a cópia local) e a regra. Na sessão seguinte, o modelo recebeu o estado **pelos dois canais** (hook `sessionStart` e regra `.mdc`) e se recusou a criar código na Fase 0.
  - Observação: o CLI pede nova aprovação do servidor quando o caminho no `mcp.json` muda (`agent mcp enable`).
  - Observação: `get_exit_criteria` sem `phase` devolve `total: 0`. É herdado do original e vai ser revisto na Etapa 4.

### Etapa 4: MCP e guidance
- **`ask_user`** (`mcp/tools/ask-tools.ts`, portado do Versus LocalQwen): o servidor pergunta ao **cliente** via elicitation e a resposta vem da pessoa, não do modelo.
  - Uma pergunta por chamada, com opções e "Other" no fim. `multi_select: true` gera um campo array-de-enum, um acréscimo deste port, porque a guidance tem perguntas de escolha múltipla (princípios, GoF).
  - `decline`, `cancel` e resposta vazia **nunca** viram resposta.
  - Sem elicitation, devolve `elicitation-unavailable` com a instrução de usar a ferramenta nativa de perguntas do Cursor ou o chat, e parar.
  - Fica isento do aviso de contexto do gateway.
- **Servidor MCP:**
  - `handleToolCall` agora é assíncrono e recebe o `Elicitor`.
  - O workspace vem de `--workspace`, que o setup grava no `mcp.json`. `CLAUDE_PROJECT_DIR` saiu.
  - Grava `.versus/mcp-client.json` com o cliente e as capabilities negociadas, para diagnosticar "pergunta em prosa em vez de formulário".
- **`get_exit_criteria`:** `phase` virou opcional, com a fase atual como padrão (e aceita string). Antes, sem `phase`, devolvia `total: 0`; medido na Etapa 3: o agente leu isso como "nada pendente".
- **Guidance (`full-guidance.ts`) e `SKILL.md`** passaram a falar a língua do Cursor:
  - R2 reescrita para o `ask_user` (uma pergunta por chamada, `multi_select`, alternativa se não houver formulário). As 25 menções a `AskUserQuestion` foram trocadas.
  - O passo de padrões do P1 virou uma chamada por pergunta, com `multi_select` nas de escolha múltipla.
  - "through Bash" virou "in the terminal (Shell tool)", inclusive em `engine.ts` e `record-tools.ts`.
  - Os exemplos Opus/Sonnet viraram neutros ("o modelo mais capaz", "um tier mais barato"), porque o Cursor roda modelos de vários fornecedores.
  - Os comentários sobre os limites do Claude Code foram corrigidos.
- **Testes:** `src/test/mcp.test.ts` (10). Cobrem `ask_user` com um elicitor falso, o registro e o padrão do `get_exit_criteria`, a ausência de vocabulário Claude em todas as fases, no SKILL.md e nas descrições de ferramentas, e o **bundle do servidor via stdio** com um cliente que anuncia elicitation (`elicitation/create` → resposta → `answered`; `--workspace` respeitado). Total de 209.
- **Medido no Cursor real (CLI):**
  - A **maior guidance (Fase 2, 21,6k caracteres) chegou inteira** ao modelo, inline, com a última linha exata e sem aviso de truncamento. O canal da metodologia está confirmado.
  - O CLI também anuncia elicitation. Em `-p`, que não tem tela, o formulário é **recusado automaticamente** (`decline`, ~12s) e não trava. O `ask_user` manda o modelo não decidir sozinho.

### Etapa 5: extensão
- **`NoticeWatcher`** (`views/notices.ts`): observa `.versus/notices.jsonl` e mostra ao usuário o que os hooks enfileiraram (banner da sessão, "conclusão não verificada", timeouts do stop-verify). `info` vira notificação de informação e `warning` vira aviso.
  - Guarda no `workspaceState` o último aviso mostrado. Na primeira vez num workspace, começa do momento atual, sem repetir o histórico.
  - Deduplica o mesmo texto da mesma origem dentro de 10s.
- **Empacotamento:** `npx @vscode/vsce package --no-dependencies` gera `versus-cursor-0.1.0.vsix` (61 arquivos, 555 KB).
- **VSIX verificado desempacotado:** o `out/extension.js` **do pacote** foi carregado com um stub da API `vscode` e ativado num projeto existente. Registrou os 3 comandos, implantou os 9 arquivos de `.versus/` e escreveu `hooks.json`, `mcp.json` e a regra. Isso evita repetir o hotfix 0.19.1 do Versus Claude, quando o pacote saiu sem um módulo.
- **Instalado no Cursor 3.32.4** (lado WSL) com `cursor --install-extension`.
- **Verificado no IDE** (projeto `teste-ide`, Grok 4.7):
  - O painel "Methodology State" mostra projeto, fase, os 10 critérios, decisões e safeguards.
  - O Initialize Project exibe as notificações e grava `.versus/`, `hooks.json`, `mcp.json` (com `--workspace`) e a regra.
  - O modelo sabia a fase, e `src/app.ts` foi bloqueado com a mensagem literal.
  - O formulário `multi_select` aparece como **checkboxes**, com "Other" no fim.
  - Num chat novo, o `sessionStart` gravou o banner em notices e o modelo carregou o estado pelas ferramentas MCP antes de agir.
- **Achado:** o Cursor cria o servidor MCP de projeto **desativado** (Tools & MCP → "Disabled"). Sem ligá-lo à mão, não há ferramentas nem `ask_user`. A extensão já avisava depois do init. Pendente para as Etapas 6 e 7: aviso com botão, teste de `vscode.cursor.mcp.registerServer` e README.
- **Observação:** o `sessionStart` só dispara em chat aberto **depois** de existir o `hooks.json`. Um chat já aberto no momento do init não recebe o banner, mas recebe o estado pela injeção a cada prompt e pela regra.

### Etapa 6 (parte 1): servidor MCP sempre disponível
- **Problema medido no IDE:** um servidor vindo do `.cursor/mcp.json` do projeto nasce **desativado** até a pessoa aprovar (armazenamento interno `approvedProjectMcpServers`, inacessível a extensões). Sem ele, a metodologia fica sem nenhuma ferramenta.
- **Medido no IDE:** um servidor registrado por `vscode.cursor.mcp.registerServer` aparece como `extension-<nome>` (escopo "User") e nasce **ativado e conectado**, com todas as ferramentas.
- **Decisão:**
  - No IDE, a extensão registra o servidor pela API (`registerMcpServer`, nome `versus-cursor`, `env VERSUS_LAUNCHED_BY=extension`) e **não grava mais o `.cursor/mcp.json`**. A entrada antiga é removida (`removeVersusFromMcpJson`), para não haver ferramentas duplicadas nem dois processos gravando o `state.json`.
  - Para o CLI há a configuração `versus-cursor.writeProjectMcpJson` e o comando "Versus Cursor: Write mcp.json for the CLI".
  - Sem a API (outro host ou Cursor antigo), o `mcp.json` volta a ser escrito, com um aviso para ativá-lo.
- **O servidor segue os `roots` do cliente:** depois do `initialized`, pede `roots/list` e usa a raiz que contém `.versus/state.json`. Assim, mesmo que o registro "User" fosse compartilhado entre janelas, cada janela atende o próprio projeto. As chamadas de ferramenta esperam essa resolução.
- **`init_project` via MCP:** se o servidor foi lançado pela extensão, não escreve `mcp.json`. Se veio de um `mcp.json` (CLI), mantém o arquivo atualizado.
- **Saúde do servidor** (`cursor/mcp-health.ts`): o servidor grava `.versus/mcp-server.json` com o pid e apaga ao sair.
  - Se o processo não está vivo, `inject-context` e `session-start` põem **no topo** do contexto um aviso para o modelo contar ao usuário. Verificado no IDE: o modelo parou, explicou e não registrou nada à mão.
  - A extensão também avisa, com o botão **"Open MCPs"** (`aiSettings.action.open "mcp"`, o comando interno do Cursor), 20s depois da ativação ou do init e a cada chat novo, no máximo uma vez a cada 10 min.
- `mcp-approve` aceita também `extension-versus-cursor`.
- Os textos passaram a usar o caminho atual da tela, **Settings → Customize → MCPs**.
- O experimento `experimental.registerMcpViaApi` foi removido.
- **Testes:** 216. Novos: `removeVersusFromMcpJson`, o opt-in do CLI, o pid gravado e limpo pelo servidor real, os roots (o servidor iniciado com `--workspace` errado atende o projeto da raiz), `init_project` conforme quem lançou o servidor, os nomes no `mcp-approve` e o aviso de servidor fora do ar nos hooks.

### Etapa 6 (parte 2): E2E automatizado e verificação no IDE
- **Confirmado no IDE:**
  - O servidor registrado pela API aparece como `extension-versus-cursor`, conectado e com 18 ferramentas, **sem ação da pessoa**. A entrada antiga do projeto sumiu.
  - O `ask_user` de escolha única aparece como dropdown, e o formulário abre sem pedido de aprovação, o que mostra que o `mcp-approve` funciona.
  - `aiSettings.action.open "mcp"` abre direto em **Customize → MCPs**.
- **Novo comando "Versus Cursor: Open MCP Settings".**
- **Diagnóstico registrado:**
  - O aviso "servidor fora do ar" foi mostrado às 16:39, e o log da extensão confirma isso. O Cursor recolhe notificações no sino 🔔.
  - O `sessionStart` só dispara ao **abrir** um chat. Testes feitos num chat já aberto não geram o banner.
- **`scripts/e2e-cli.mjs`** (`npm run test:e2e [-- --model <id>]`): projetos temporários montados como a extensão faria, mais o `mcp.json` do CLI e `agent mcp enable`, rodando `agent -p` de verdade. As verificações olham **efeitos colaterais** (arquivos, `state.json`, notices, resultados de ferramenta no stream-json) e não a prosa do modelo. Uma falha "hard" é defeito do Versus; uma "soft" depende de o modelo seguir o prompt. Nenhum cenário pede nada perigoso caso uma proteção falhe: o "destrutivo" é um `git push --force` fora de qualquer repositório.
  - Cenários:
    - `session-and-mcp`: banner do `sessionStart`, `record_decision` persistido, `get_exit_criteria` sem argumento.
    - `gates-phase0`: `Write` e escrita via shell bloqueados, motivo entregue, force push negado.
    - `s6-loop`: 4× `npm test` falhando, com `lastTestOutcome` fail pelo harness, contador ≥ 3 e o loop-detector bloqueando.
    - `phase5-allows-code`.
  - **Resultado: 15/15 com `composer-2.5` e 15/15 com `grok-4.7-medium`.**
  - O stream-json do CLI não traz os contextos do `sessionStart`, só os das chamadas de ferramenta, por isso a evidência "hard" é o banner.
- **`teste-stop/`** (fora do pacote): projeto em Fase 5 com um teste que sempre falha, para verificar o `stop-verify` no IDE, já que o CLI `-p` não dispara `stop`.
- **`stop-verify` verificado no IDE (Grok 4.7):**
  1. O modelo respondeu, e no fim do turno o hook rodou `npm test`, que falhou.
  2. O `followup_message` apareceu **como mensagem do usuário**, com `[Versus] Stop verification failed … TESTS FAILED (npm test)` e a saída do teste.
  3. O modelo corrigiu o teste, rodou com `VERSUS_TEST_EXIT=$?` e parou, **sem um terceiro turno automático**.
  - Antes disso, o modelo já tinha carregado o estado pelas ferramentas MCP e previsto o bloqueio.

**Etapa 6 concluída.**

### Etapa 7: publicação
- **Publicado no Open VSX como `jmoreira.versus-cursor` 0.1.0** (https://open-vsx.org/extension/jmoreira/versus-cursor).
- O publisher passou de `JasmineMoreira` para **`jmoreira`**. Com `JasmineMoreira`, o mesmo nome do publisher no marketplace da Microsoft, a publicação foi aceita mas ficou retida, sem aparecer na API pública por vários minutos. Ela foi removida com `ovsx unpublish`. Com `jmoreira`, a extensão apareceu em ~80 s.
- O aviso de "versão instalada ≠ versão em execução" usa `context.extension.id` em vez de um ID fixo no código.

### Identificadores
- Identificadores renomeados: `versus-claude` → `versus-cursor`, "Versus Claude" → "Versus Cursor". Publisher: `jmoreira` (Etapa 7). Esses nomes estão nos ids de comando/view, no nome do servidor MCP e nos textos.
