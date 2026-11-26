# Spike Versus → Cursor: resultados

Feito em 2026-11-26, no Cursor 3.32.4 (WSL Ubuntu-22.04), com o modelo grok-4.7-medium em modo Agent.
Logs: `.spike/rodada1.jsonl` e `.spike/log.jsonl` (rodada 2). Para reproduzir, siga o `ROTEIRO.md` e rode `node analyze.mjs`.

## Veredito
O porte é viável e mais simples do que a análise previa. Todos os canais que o Versus usa têm equivalente funcionando. A maior parte dos hooks do Versus_Claude já roda no Cursor sem alteração, pela importação de hooks de terceiros. Faltam dois ajustes de código, `Shell` e `loop_count`, e uma decisão sobre a execução duplicada.

## Canais (o que chega ao modelo)

| Canal | Formato Cursor | Formato Claude (importado) | Observação |
|---|---|---|---|
| Contexto a cada prompt | ✅ `beforeSubmitPrompt.additional_context`, campo **não documentado** | ✅ `UserPromptSubmit.hookSpecificOutput.additionalContext` | Limite entre 9,8k e 20k caracteres. Acima do limite o contexto é **descartado inteiro**, não truncado. |
| Contexto após ferramenta | ✅ `postToolUse.additional_context` | ✅ `PostToolUse.hookSpecificOutput.additionalContext` | Limite entre 9k e 15k. Acima dele também é descartado inteiro. |
| Contexto no início da sessão | ✅ `sessionStart.additional_context` (+ `env` propagado para os hooks seguintes) | ✅ `SessionStart` | Só roda em chat **novo**. Não roda de novo depois da compactação. |
| Bloquear uma ferramenta | ✅ `preToolUse` com `permission:"deny"` | ✅ `permissionDecision:"deny"` | O modelo recebe `Error/Rejected: <user_message>`, concatenado com o `permissionDecisionReason` do Claude e acrescido de "Agent note: Do not suggest workarounds". O `agent_message` **não** chega. |
| Continuar ao fim do turno | ✅ `stop.followup_message` | ✅ `Stop` com `decision:"block"` + `reason` | Vira uma mensagem de usuário visível. O payload traz `loop_count`, **não** `stop_hook_active`. |
| Regra `alwaysApply` reescrita | ✅ | n/a | O MCP reescreveu a regra e o token novo foi visto já no prompt seguinte. |
| `preCompact` | `user_message` só na tela | n/a | O payload traz `trigger`, `context_usage_percent`, `context_tokens`, `context_window_size`, `messages_to_compact` e `is_first_compaction`. |

## Ferramentas (`tool_name` → `tool_input`)
- `Write {file_path, content}`: cobre edição **e** criação. O `content` é o arquivo inteiro, sem old/new. O `afterFileEdit` traz `edits[{old_string,new_string}]`.
- `Delete {file_path}`, `Read {file_path}`, `Grep {pattern, file_path, output_mode}`.
- `Shell {command, cwd, timeout}`. Os hooks Claude importados **também recebem `"Shell"`, não `"Bash"`**. O matcher `Bash` funciona por mapeamento, mas o `tool_name` não é traduzido no payload.
- `MCP:<tool>`, com `tool_input` como string JSON nos eventos `before/afterMCPExecution`.
- Caminhos absolutos. O hook roda com cwd na raiz do projeto. Existem `CURSOR_PROJECT_DIR`, `CLAUDE_PROJECT_DIR`, `CURSOR_TRANSCRIPT_PATH`, `workspace_roots` e `sandbox:true` no Shell.

## Bugs e ajustes que o porte precisa
1. **phase-gate:** `tool_name === "Bash"` → aceitar `"Shell"` também. Sem isso, escritas via shell (`echo > src/x`) passam pelo gate no Cursor. O matcher também precisa incluir `Delete`.
2. **stop-verify:** usa `stop_hook_active`, que não existe no Cursor. Os hooks Claude importados têm `loop_limit = null`, então um teste sempre falhando gera **loop infinito**. Usar `loop_count > 0`, ou configurar `loop_limit` no `.cursor/hooks.json`.
3. **Execução duplicada:** com `.claude/settings.json` e `.cursor/hooks.json` presentes, os dois conjuntos rodam em todo evento. O stop-verify rodaria a suíte de testes duas vezes e a injeção iria em dobro. O porte deve escrever **só** em `.cursor/hooks.json` e detectar ou avisar quando houver hooks do Versus_Claude no projeto.
4. **Limite de ~10k:** manter o orçamento atual do Versus (≤ 9,8k por bloco). Passar do limite faz o texto **sumir por completo**, não ser cortado.
5. **MCP:** a "revisão automática" do Cursor bloqueou a primeira chamada MCP e pediu aprovação. As ferramentas `versus-cursor` precisam ir para o allowlist pela UI ou pela documentação de instalação. O `permissions.allow` do Claude não vale aqui.
6. **Pós-compactação:** não há `SessionStart(compact)`. A recuperação fica com a injeção a cada prompt, que já carrega o estado. A instrução ao resumidor (o PreCompact do Claude) não tem equivalente.

## Decisão de arquitetura (2026-11-26)
Os hooks que importam serão **reescritos nativamente para o Cursor**: configurados em `.cursor/hooks.json` e no formato de E/S do Cursor (`additional_context`, `permission`, `followup_message`, `loop_count`). **Não** usaremos a importação de hooks no formato Claude, para não ter uma arquitetura mista Claude/Cursor. Os itens 1 e 2 acima passam a valer para o código novo: tratar `Shell`/`Delete` e usar `loop_count`, com `loop_limit` explícito. O item 3 se reduz a detectar ou avisar quando houver hooks do Versus_Claude num projeto aberto no Cursor.

## Etapa 0.3: CLI (2026-11-26)
- Instalado o `agent` 2026.11.22 (`~/.local/bin/agent`), com login feito.
- `agent -p --trust --force --approve-mcps --output-format stream-json` em modo headless **dispara os hooks do projeto**: `sessionStart` e `sessionEnd`, nos dois formatos, Cursor e Claude importado. O payload é igual ao do IDE.
- Na primeira tentativa a conta tinha atingido o limite semanal. Depois da assinatura, o cenário rodou completo, com duas chamadas `-p` (a segunda via `--resume`) e o modelo "Auto".

**O que o CLI `-p` faz e não faz:**

| Item | CLI `-p` |
|---|---|
| `sessionStart` (`additional_context`) | ✅ chega ao modelo |
| `preToolUse` com deny em `Write` | ✅ bloqueia, e o motivo chega ao modelo |
| `postToolUse.additional_context` | ✅ chega ao modelo |
| Regra `alwaysApply` | ✅ |
| **`beforeSubmitPrompt`** | ❌ **não dispara**, nem no primeiro prompt nem no `--resume`. O modelo confirmou que não recebeu `hooks_context`. |
| **`stop`** | ❌ **não dispara**, então `followup_message` não é testável pelo CLI |
| MCP com `${workspaceFolder}` | ❌ "Connection failed". **A variável não é interpolada no CLI.** Com caminho absoluto funciona. |
| Aprovação do MCP | O CLI exige `agent mcp enable <nome>` (aprovação local) ou `--approve-mcps` |

**Truncamento:**
- **Shell:** o hook recebe a saída bruta em `tool_output` (`{"output","exitCode"}`), cortada em ~1,16 MB **sem marcador**. Já o modelo recebe outra coisa: `Command output has been written to: <arquivo> (1942.3 KB, 300000 lines)`. O próprio Cursor redireciona a saída grande para um arquivo e avisa o modelo.
- **Grep:** o hook recebe só `{"pattern","success"}`, **sem os resultados**. O modelo recebe o aviso explícito do Cursor: `[Results truncated. Showing 316 of at least 2000 matching lines. Use offset=316 …]`.
- **Conclusão:** o `truncation-check` do Versus **não tem como funcionar** no Cursor, porque o hook não vê o truncamento. Ele também **não é necessário**, porque o Cursor já avisa o modelo de forma explícita.

**Consequências para o plano:**
- O `truncation-check` sai do porte.
- O `.cursor/mcp.json` passa a usar **caminho absoluto**, que funciona no IDE e no CLI.
- O E2E pelo CLI cobre `sessionStart`, phase-gate, block-destructive, loop-detector, test-outcome e MCP.
- `inject-context` (`beforeSubmitPrompt`) e `stop-verify` (`stop`) ficam com testes unitários mais o roteiro manual no IDE.

## Etapa 0.2: perguntas ao usuário no IDE (2026-11-26)
- **Elicitation MCP funciona.** O Cursor se apresenta como `clientInfo: cursor-vscode`, com protocolo `2025-11-25` e a capability `elicitation: {form: {}}`. Ele também anuncia a extensão MCP Apps (`io.modelcontextprotocol/ui`). O `spike_ask` mostrou o formulário e devolveu `action=accept content={"choice":"Beta"}`, que foi a escolha da pessoa.
- **O Cursor tem uma ferramenta nativa de perguntas.** Ela aparece como um painel "Questions" com opções A/B/C, "Other…", "Skip" e "Continue", equivalente ao `AskUserQuestion` do Claude Code. Não passou pelos hooks `preToolUse` (nenhum evento registrado).
- **`beforeMCPExecution` com `allow`:** a ferramenta nova (`spike_ask`) rodou logo depois do hook. Falta a confirmação visual de que nenhum pedido de aprovação apareceu.
- **Decisão para a Etapa 4:** usar `ask_user` via elicitation, portado do Versus_LocalQwen. É o servidor quem garante que a resposta vem da pessoa, não do modelo. A ferramenta nativa "Questions" fica como alternativa citada na guidance.

**Etapa 0 concluída.**

## Medições durante a implementação (2026-11-26)
- **Shell com código ≠ 0** → dispara só `postToolUseFailure` (`failure_type: "error"`, `error_message` = stdout+stderr completos, ~70k medidos, **sem código de saída**). Abortado → `is_interrupt: true`.
- **`cmd; echo VERSUS_EXIT=$?`** → o Cursor reporta `exitCode: 0`, que é o código do echo. O token tem precedência.
- **Resultado MCP grande:** 21,6k caracteres (`get_phase_guidance` da Fase 2) chegaram inteiros e inline ao modelo.
- **Elicitation no CLI `-p`:** o cliente anuncia a capability, mas recusa o formulário (`decline`) em ~12s. Não trava.
- **Caminho do servidor MCP alterado** → o CLI exige nova aprovação (`agent mcp enable`).

## Dúvidas que ficaram em aberto
- O limite exato de tamanho, entre 9,8k e 15k. Uma busca binária resolve, se for preciso.
- O comportamento com outros modelos (Claude/GPT no Cursor). O `beforeSubmitPrompt.additional_context` não é documentado e pode mudar entre versões. A regra `.mdc` dinâmica fica como **canal reserva**.
- O CLI `cursor-agent` e os cloud agents não foram testados.
