# Documentação de referência: porte Versus → Cursor

Coletada em 2026-11-26. **As cópias (`docs/cursor/`, `openvsx-publishing.md`) ficam só localmente**: são conteúdo de terceiros e não vão para o repositório. As fontes oficiais são cursor.com/docs (hooks, mcp, extension-api, rules, skills, plugins, cli, permissions) e a wiki do Open VSX. Alvo: Cursor 3.32.4, baseado no VS Code 1.147.0. Cada arquivo indica no cabeçalho as fontes e o que é texto literal e o que é resumo.
Os resultados empíricos estão em [../spike/RESULTADOS.md](../spike/RESULTADOS.md). **Quando a documentação e o spike divergem, vale o spike.**

| Arquivo | Conteúdo |
|---|---|
| [cursor/hooks.md](cursor/hooks.md) | Página completa de hooks (literal) e trechos do changelog sobre hooks |
| [cursor/third-party-hooks.md](cursor/third-party-hooks.md) | Compatibilidade com hooks do Claude Code (não usada: decidimos por hooks nativos) |
| [cursor/mcp.md](cursor/mcp.md) | `mcp.json`, interpolação, aprovação, `permissions.json`, links de instalação |
| [cursor/mcp-extension-api.md](cursor/mcp-extension-api.md) | `vscode.cursor.mcp.registerServer()` |
| [cursor/rules.md](cursor/rules.md) | Regras `.mdc`, AGENTS.md, comandos |
| [cursor/skills.md](cursor/skills.md) | Agent Skills (SKILL.md) |
| [cursor/third-party-imports.md](cursor/third-party-imports.md) | O que o Cursor importa do Claude Code e como desligar |
| [cursor/plugins.md](cursor/plugins.md) | Cursor Plugins (`.cursor-plugin/plugin.json`) |
| [cursor/extensions.md](cursor/extensions.md) | Compatibilidade de extensões, detecção do Cursor, Open VSX |
| [cursor/permissions.md](cursor/permissions.md) | Run modes, `permissions.json` (`mcpAllowlist`, `terminalAllowlist`) |
| [cursor/cli.md](cursor/cli.md) | CLI `agent`: modo headless, hooks e MCP no CLI |
| [openvsx-publishing.md](openvsx-publishing.md) | Publicação no Open VSX |

## Fatos-chave para o porte
- **Hooks:** formato nativo do Cursor (decisão de 2026-11-26). `beforeSubmitPrompt.additional_context` funciona mas **não é documentado**. O limite é de ~10k caracteres (empírico); acima dele o texto é descartado inteiro. No deny, colocar o motivo em `user_message` **e** em `agent_message`. No Stop, usar `loop_count` + `loop_limit`.
- **MCP:** registrar com `vscode.cursor.mcp.registerServer()` a cada ativação, checando antes se a API existe. Para o CLI e os testes automatizados, usar `.cursor/mcp.json` com `${workspaceFolder}`. Liberação prévia: `mcpAllowlist` em `.cursor/permissions.json`, que substitui o allowlist do usuário, ou um hook `beforeMCPExecution`.
- **Extensão:** `engines.vscode ^1.85.0` é compatível. Para detectar o Cursor, usar `vscode.env.appName === "Cursor"` / `vscode.cursorVersion`. Sem APIs propostas. A distribuição é pelo Open VSX ou por instalação manual do VSIX.
- **Coexistência com o Versus_Claude:** os hooks do `.claude/settings.json` são importados sempre, com uma chave global que o CLI ignora. O `init` precisa detectar e avisar.
- **Testes automatizados:** o CLI `agent -p --trust --force --approve-mcps --output-format stream-json` roda hooks, MCP e regras (ainda não instalado nesta máquina).
- **Alternativa de empacotamento:** um Cursor Plugin junta hooks, MCP, regras e skills. A sidebar continua exigindo o VSIX.
