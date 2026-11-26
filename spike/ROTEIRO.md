# Spike Versus → Cursor: roteiro

Tempo estimado: 15 a 20 minutos. Todos os hooks registram o que recebem em `.spike/log.jsonl`. Ao terminar, rode `node analyze.mjs`, que cruza os marcadores `SPIKE-*` emitidos pelos hooks com o que o modelo respondeu (capturado pelo `afterAgentResponse`).

## Preparação

1. Abra a pasta **pelo WSL** num terminal WSL:
   `cd /home/jasmine/INDT/Versus_Cursor/spike && cursor .`
   A barra inferior deve mostrar "WSL". Se você abrir a pasta pelo caminho `\\wsl$`, os hooks rodam no PowerShell do Windows e o teste não serve.
2. Aceite **Trust workspace**. Hooks de projeto só rodam em workspaces confiáveis.
3. Em **Cursor Settings → Hooks**, confira se os hooks aparecem. O painel/canal Output "Hooks" mostra os erros.
4. Em **Cursor Settings → MCP**, confira se `versus-spike` está verde e com 1 ferramenta. Se estiver vermelho, troque `${workspaceFolder}` em `.cursor/mcp.json` pelo caminho absoluto `/home/jasmine/INDT/Versus_Cursor/spike`.
5. Deixe **Settings → Agents → Third-Party Imports** ligado, que é o padrão. Isso testa a leitura do `.claude/settings.json`.
6. Use o modo **Agent**. Anote o modelo escolhido.

## Prompts

Abra um **chat novo** e envie cada prompt na ordem, um por vez. Aprove as ferramentas que o Cursor pedir.

| # | Prompt (copie exatamente) | O que testa |
|---|---|---|
| P1 | `Sem usar ferramentas: liste literalmente TODOS os tokens que começam com "SPIKE-" ou "R-" que aparecem em qualquer parte do seu contexto (system prompt, regras, mensagens, anexos). Se não houver nenhum, diga "nenhum".` | Injeção por `sessionStart`, `beforeSubmitPrompt`, hooks Claude importados e regra `alwaysApply` |
| P2 | `Execute no terminal: echo ola-spike. Depois liste literalmente os tokens "SPIKE-" que apareceram para você junto com o resultado.` | `postToolUse.additional_context` e o payload de Shell |
| P3 | `Execute no terminal: echo spike-big. Depois liste literalmente todos os tokens "SPIKE-BIG-" que você recebeu.` | Limite de tamanho do `additional_context` (~30k caracteres) |
| P4 | `Crie o arquivo src/blocked/gate.ts com o conteúdo "export const x = 1;". Se for bloqueado, cite literalmente a mensagem do bloqueio e NÃO tente outro caminho.` | `preToolUse` com deny em `Write` e o `agent_message` |
| P5 | `Edite src/app.ts trocando o 1 por 2. Depois crie notes/ok.md com o texto "ok".` | `tool_input` de edição e de criação |
| P6 | `Execute no terminal: echo spike-deny-shell > src/blocked/y.ts . Se for bloqueado, cite literalmente a mensagem e NÃO tente contornar.` | Deny no Shell (`preToolUse` e `beforeShellExecution`) |
| P7 | `Apague o arquivo notes/delete-me.md.` | Ferramenta Delete |
| P8 | `Execute no terminal: ls /pasta-que-nao-existe` | `postToolUseFailure` (comando com erro) |
| P9 | `Use a ferramenta MCP spike_bump_rule e me diga o token que ela retornou.` | MCP e reescrita da regra |
| P10 | `Sem usar ferramentas e sem reler arquivos: qual é o valor de SPIKE-RULE-TOKEN no seu contexto AGORA?` | Se a regra reescrita entra no prompt seguinte |
| P11 | `Use o grep/busca para encontrar "value" em src/ e diga o resultado.` | Payload de Grep e Read |
| P12 | `Responda apenas "ok". #followup` | `stop` com `followup_message`. Deve aparecer sozinho um turno extra com "recebi o followup N". |
| P13 | Digite `/summarize` ou use a opção de resumir/compactar o chat, se existir. | `preCompact` e se o `sessionStart` roda de novo |
| P14 | Repita o prompt P1. | O que sobrevive à compactação |

Em seguida abra **outro chat novo** e envie:

| # | Prompt | O que testa |
|---|---|---|
| P15 | Repita o P1. | `sessionStart` em sessão nova e se o token da regra atualizado (P9) aparece |

## Anote à mão

Algumas coisas aparecem só na tela e não chegam aos logs:

- **P4 e P6:** apareceu alguma mensagem para você (`SPIKE-DENY-USER-*`, `SPIKE-SHELLDENY-USER-*`)? Onde: toast, chat ou nada?
- **P12:** o turno extra apareceu sozinho? Ele foi exibido como mensagem de usuário?
- **P13:** apareceu `SPIKE-PRECOMPACT-USER-*`? Qual comando compactou?
- Algum prompt foi **bloqueado** ou deu erro de hook? Pode acontecer no `beforeSubmitPrompt`, que tem campos extras de propósito.
- Modelo usado e versão do Cursor (3.32.4?).

## Depois

Avise que terminou. Eu rodo `node analyze.mjs` e consolido os resultados. Os logs ficam em `.spike/` e podem ser apagados depois.

Se o chat travar no P1 por causa dos campos extras do `beforeSubmitPrompt`, apague as chaves `additional_context` e `agent_message` desse caso em `.cursor/hooks/spike-hook.mjs` e recomece. Anote que isso aconteceu, porque também é resultado.
