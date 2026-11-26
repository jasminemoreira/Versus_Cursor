// Project setup for Cursor — no external dependencies (only fs/path).
// Used by both extension.ts (activation, Initialize Project) and project-tools.ts (MCP init_project).
//
// What a Versus project gets, all inside the project:
//   .versus/                  state.json + bundles (deployed elsewhere: bundleFiles())
//   .cursor/hooks.json        Versus entries MERGED with the user's own hooks
//   .cursor/mcp.json          ONLY on request (CLI use): the "versus-cursor" server, ABSOLUTE path
//                             (the CLI does not interpolate ${workspaceFolder} — measured)
//   .cursor/rules/versus-state.mdc   written by the engine on every save (cursor/state-rule.ts)
//   specs/README.md
//
// In the IDE the server is registered by the extension through vscode.cursor.mcp.registerServer:
// measured, that server starts ENABLED, while a project mcp.json server starts DISABLED until the
// person approves it. Both at once would give the model every tool twice and two processes writing
// state.json — so the project entry is written only when asked for (CLI), and removed otherwise.
//
// Nothing is written to ~/.cursor or ~/.claude. Tool approval for the Versus MCP server comes
// from the mcp-approve hook, not from permissions.json (whose mcpAllowlist would REPLACE the
// user's whole in-app list).

import * as fs from "fs";
import * as path from "path";
import { buildCursorHooks, bundleFiles, CursorHookEntry, VERSUS_HOOK_MARK, VERSUS_MCP_SERVER } from "./cursor/hooks-config";
import { VERSUS_VERSION } from "./version";
import { syncStateRule } from "./cursor/state-rule";

const SPECS_README_CONTENT = `# specs/ — Material de referência para a metodologia

O agente do Cursor lê destes diretórios durante as fases 0-7. Popule com
conteúdo do seu projeto antes de iniciar cada fase.

## Como operar o Versus

**Retomar contexto:** digite \`retomar Versus\` no chat. O agente recarrega
a fase atual, decisões e instruções. Use sempre que o chat perder contexto
(conversa longa, resumo/compactação, troca de modelo).

**Servidor MCP não aparece:** abra Cursor Settings → Customize → MCPs e
confira se \`extension-versus-cursor\` está conectado. Um chat já aberto
antes da inicialização pode precisar ser reaberto.

## Subdiretórios

- **domain/** — conhecimento de domínio, glossário, regras de negócio, invariantes
- **references/** — papers, artigos, documentação externa citada no design
- **technical/** — algoritmos, fórmulas, parâmetros numéricos com fontes
- **examples/** — implementações de referência (para port em S6 Tier 2)
- **design/** — mockups, wireframes, referências de UX
- **models/** — modelos de domínio, modelos de dados, relacionamentos
- **datasets/** — dados de teste, entradas de exemplo, saídas esperadas
- **validation/** — critérios de aceitação, cenários de teste, métricas de sucesso
- **competitors/** — produtos similares analisados em P0

## Qual pasta alimenta qual fase

- **Fase 0-1:** domain, references, technical, competitors
- **Fase 1:** + examples, design, models
- **Fase 5:** technical, examples, models, datasets
- **Fase 6:** validation, datasets
`;

/**
 * Writes specs/README.md if it does not already exist.
 * Never overwrites — respects user customizations.
 * Returns true if the file was created.
 */
export function ensureSpecsReadme(workspace: string): boolean {
  const readmePath = path.join(workspace, "specs", "README.md");
  if (fs.existsSync(readmePath)) return false;
  fs.mkdirSync(path.dirname(readmePath), { recursive: true });
  fs.writeFileSync(readmePath, SPECS_README_CONTENT, "utf-8");
  return true;
}

// ── JSON helpers ──────────────────────────────────────────────────────────────

type Json = Record<string, any>;

/** Reads a JSON object. Missing → {}. Unparseable → null (the caller must not overwrite it). */
function readJsonObject(file: string): Json | null {
  if (!fs.existsSync(file)) return {};
  try {
    const v = JSON.parse(fs.readFileSync(file, "utf-8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", "utf-8");
}

/** Result of touching one config file. `invalid`: the file exists but is not valid JSON — left untouched.
 *  `removed`: our entry was taken out; `absent`: there was nothing of ours to remove. */
export type FileResult = "created" | "updated" | "unchanged" | "invalid" | "removed" | "absent";

// ── .cursor/hooks.json ────────────────────────────────────────────────────────

export const HOOKS_REL = path.join(".cursor", "hooks.json");

const isVersusEntry = (e: unknown): boolean =>
  !!e && typeof e === "object" && typeof (e as CursorHookEntry).command === "string" &&
  (e as CursorHookEntry).command.includes(VERSUS_HOOK_MARK);

/**
 * Pure merge: the user's entries stay, in their order; Versus's entries (recognised by the
 * `.versus/` path in their command) are replaced by the current registry. Events where Versus
 * no longer registers anything lose only the Versus entries (e.g. an older build's hook).
 */
export function mergeCursorHooks(existing: Json): Json {
  const out: Json = { ...existing, version: typeof existing.version === "number" ? existing.version : 1 };
  const hooks: Json = existing.hooks && typeof existing.hooks === "object" && !Array.isArray(existing.hooks)
    ? { ...existing.hooks } : {};
  const ours = buildCursorHooks();
  for (const event of new Set([...Object.keys(hooks), ...Object.keys(ours)])) {
    const current: unknown[] = Array.isArray(hooks[event]) ? hooks[event] : [];
    const merged = [...current.filter((e) => !isVersusEntry(e)), ...(ours[event] ?? [])];
    if (merged.length) hooks[event] = merged;
    else delete hooks[event];
  }
  out.hooks = hooks;
  return out;
}

export function ensureCursorHooks(workspace: string): FileResult {
  const file = path.join(workspace, HOOKS_REL);
  const existed = fs.existsSync(file);
  const current = readJsonObject(file);
  if (current === null) return "invalid";
  const merged = mergeCursorHooks(current);
  if (existed && JSON.stringify(merged) === JSON.stringify(current)) return "unchanged";
  writeJson(file, merged);
  return existed ? "updated" : "created";
}

// ── .cursor/mcp.json ──────────────────────────────────────────────────────────

export const MCP_REL = path.join(".cursor", "mcp.json");

export function mcpServerEntry(workspace: string): Json {
  return { command: "node", args: [path.join(workspace, ".versus", "server.js"), "--workspace", workspace] };
}

export function ensureMcpJson(workspace: string): FileResult {
  const file = path.join(workspace, MCP_REL);
  const existed = fs.existsSync(file);
  const current = readJsonObject(file);
  if (current === null) return "invalid";
  const servers: Json = current.mcpServers && typeof current.mcpServers === "object" ? current.mcpServers : {};
  const want = mcpServerEntry(workspace);
  if (existed && JSON.stringify(servers[VERSUS_MCP_SERVER]) === JSON.stringify(want)) return "unchanged";
  writeJson(file, { ...current, mcpServers: { ...servers, [VERSUS_MCP_SERVER]: want } });
  return existed ? "updated" : "created";
}

/** Takes the Versus entry out of .cursor/mcp.json (other servers stay; a file left empty is deleted). */
export function removeVersusFromMcpJson(workspace: string): FileResult {
  const file = path.join(workspace, MCP_REL);
  if (!fs.existsSync(file)) return "absent";
  const current = readJsonObject(file);
  if (current === null) return "invalid";
  const servers: Json = current.mcpServers && typeof current.mcpServers === "object" ? { ...current.mcpServers } : {};
  if (!(VERSUS_MCP_SERVER in servers)) return "absent";
  delete servers[VERSUS_MCP_SERVER];
  const rest = { ...current, mcpServers: servers };
  if (Object.keys(servers).length === 0 && Object.keys(rest).length === 1) fs.unlinkSync(file);
  else writeJson(file, rest);
  return "removed";
}

// ── coexistence with Versus Claude ───────────────────────────────────────────
//
// Cursor imports Claude Code hooks from .claude/settings*.json ("Third-Party Imports", ON by
// default, global, all-or-nothing; the CLI ignores the toggle). A project that also has Versus
// Claude would run BOTH sets on every event: double injection, stop-verify running the suite
// twice, Claude-format stop hooks with no loop limit. Detect it and offer to remove them.

export const CLAUDE_SETTINGS_FILES = [path.join(".claude", "settings.json"), path.join(".claude", "settings.local.json")];

/** Versus Claude hook commands found in the project's Claude settings, as "file: event". */
export function findClaudeVersusHooks(workspace: string): string[] {
  const found: string[] = [];
  for (const rel of CLAUDE_SETTINGS_FILES) {
    const s = readJsonObject(path.join(workspace, rel));
    if (!s?.hooks || typeof s.hooks !== "object") continue;
    for (const [event, groups] of Object.entries<any>(s.hooks)) {
      if (!Array.isArray(groups)) continue;
      if (groups.some((g) => Array.isArray(g?.hooks) && g.hooks.some(isVersusEntry))) found.push(`${rel}: ${event}`);
    }
  }
  return found;
}

/** Removes Versus Claude hook entries (and only those) from the Claude settings. Returns how many. */
export function removeClaudeVersusHooks(workspace: string): number {
  let removed = 0;
  for (const rel of CLAUDE_SETTINGS_FILES) {
    const file = path.join(workspace, rel);
    const s = readJsonObject(file);
    if (!s?.hooks || typeof s.hooks !== "object" || !fs.existsSync(file)) continue;
    let changed = false;
    for (const [event, groups] of Object.entries<any>(s.hooks)) {
      if (!Array.isArray(groups)) continue;
      const kept = groups
        .map((g) => {
          if (!Array.isArray(g?.hooks)) return g;
          const hooks = g.hooks.filter((h: unknown) => !isVersusEntry(h));
          removed += g.hooks.length - hooks.length;
          if (hooks.length !== g.hooks.length) changed = true;
          return { ...g, hooks };
        })
        .filter((g) => !Array.isArray(g?.hooks) || g.hooks.length > 0);
      if (kept.length) s.hooks[event] = kept;
      else delete s.hooks[event];
    }
    if (changed) writeJson(file, s);
  }
  return removed;
}

// ── .versus/ bundles ──────────────────────────────────────────────────────────

export interface DeployReport { deployed: string[]; missing: string[] }

/**
 * Copies the hook/server bundles from `bundleDir` to <workspace>/.versus/ (only changed files),
 * plus .versus/package.json pinning CommonJS and .versus/VERSION.
 *
 * package.json: a project whose own package.json says "type":"module" makes Node treat every
 * .js under it as ESM — these CommonJS bundles would crash with "require is not defined".
 * The nearest package.json wins, so one in .versus/ immunizes them.
 */
export function deployBundleFiles(bundleDir: string, workspace: string): DeployReport {
  const target = path.join(workspace, ".versus");
  fs.mkdirSync(target, { recursive: true });
  const pkg = JSON.stringify({ type: "commonjs" }, null, 2) + "\n";
  const pkgPath = path.join(target, "package.json");
  if (!fs.existsSync(pkgPath) || fs.readFileSync(pkgPath, "utf-8") !== pkg) fs.writeFileSync(pkgPath, pkg);

  const report: DeployReport = { deployed: [], missing: [] };
  for (const file of bundleFiles()) {
    const src = path.join(bundleDir, file);
    const dest = path.join(target, file);
    if (!fs.existsSync(src)) { report.missing.push(file); continue; }
    const content = fs.readFileSync(src);
    if (fs.existsSync(dest) && content.equals(fs.readFileSync(dest))) continue;
    fs.writeFileSync(dest, content);
    report.deployed.push(file);
  }
  // Which Versus is deployed in this project, readable by people and by the audit.
  fs.writeFileSync(path.join(target, "VERSION"), VERSUS_VERSION + "\n");
  return report;
}

// ── everything at once ────────────────────────────────────────────────────────

export interface ProjectSetupReport {
  hooks: FileResult;
  mcp: FileResult;
  rule: boolean;
  specsReadme: boolean;
  /** Versus Claude hooks Cursor would ALSO run here (see removeClaudeVersusHooks). */
  claudeVersusHooks: string[];
}

export interface SetupOptions {
  /** Write the project .cursor/mcp.json entry (CLI use). Default false: in the IDE the extension
   *  registers the server through Cursor's API, and the entry is REMOVED to avoid a second server. */
  projectMcpJson?: boolean;
}

/** Writes/refreshes the Cursor config of an initialized project. Idempotent. */
export function ensureCursorProject(workspace: string, opts: SetupOptions = {}): ProjectSetupReport {
  const statePath = path.join(workspace, ".versus", "state.json");
  const state = readJsonObject(statePath);
  return {
    hooks: ensureCursorHooks(workspace),
    mcp: opts.projectMcpJson ? ensureMcpJson(workspace) : removeVersusFromMcpJson(workspace),
    rule: state && fs.existsSync(statePath) ? syncStateRule(workspace, state as any) : false,
    specsReadme: ensureSpecsReadme(workspace),
    claudeVersusHooks: findClaudeVersusHooks(workspace),
  };
}
