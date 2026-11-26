// The Versus entries of .cursor/hooks.json — the single registry of which script runs on
// which Cursor event. setup (Etapa 3) merges these into the project's file; the tests check
// that every script named here is bundled and deployed.
//
// No module here has a main(): in an esbuild bundle `require.main === module` is true for every
// module inlined into the entry, so importing a hook file from the MCP server would RUN that hook
// inside the server (reading the server's stdin). Shared constants live here, not in hooks/.
//
// Matchers are regexes on Cursor's tool type (measured names: Write, Delete, Shell, Read,
// Grep, MCP:<tool>). Commands run with cwd = project root (Cursor docs, confirmed in the spike),
// so a relative `.versus/x.js` path is enough and survives moving the project.

export interface CursorHookEntry {
  command: string;
  matcher?: string;
  timeout?: number;
  loop_limit?: number | null;
}

/** Name of Versus's MCP server: in .cursor/mcp.json (CLI) and in vscode.cursor.mcp.registerServer (IDE). */
export const VERSUS_MCP_SERVER = "versus-cursor";

/** Names under which Cursor may report it (beforeMCPExecution's mcp_server_name). Measured: an
 *  extension-registered server is listed as `extension-<name>`. */
export const VERSUS_MCP_SERVER_NAMES = [VERSUS_MCP_SERVER, `extension-${VERSUS_MCP_SERVER}`];

/** Marks an entry as Versus's own: setup replaces exactly these and leaves the user's alone. */
export const VERSUS_HOOK_MARK = ".versus/";

const node = (script: string) => `node ${VERSUS_HOOK_MARK}${script}.js`;

export function buildCursorHooks(): Record<string, CursorHookEntry[]> {
  return {
    sessionStart: [{ command: node("session-start") }],
    beforeSubmitPrompt: [{ command: node("inject-context") }],
    preToolUse: [
      { matcher: "Write|Delete|Shell", command: node("phase-gate") },
      { matcher: "Shell", command: node("block-destructive") },
      { matcher: "Shell", command: node("loop-detector") },
    ],
    postToolUse: [{ matcher: "Shell", command: node("test-outcome") }],
    // A command that exits non-zero fires ONLY this event — failing test runs live here.
    postToolUseFailure: [{ matcher: "Shell", command: node("test-outcome") }],
    beforeMCPExecution: [{ command: node("mcp-approve") }],
    // timeout: stop-verify budgets 110s for the checks. loop_limit: one retry after a failed
    // verification, then the agent may stop (stop-verify itself also passes when loop_count > 0).
    stop: [{ command: node("stop-verify"), timeout: 120, loop_limit: 2 }],
  };
}

/** Script names (without .js) the registry references. */
export function registeredScripts(): string[] {
  const names = new Set<string>();
  for (const entries of Object.values(buildCursorHooks())) {
    for (const e of entries) {
      const m = /\.versus\/([\w-]+)\.js/.exec(e.command);
      if (m) names.add(m[1]);
    }
  }
  return [...names];
}

/** Every file deployed to <project>/.versus/: the registered hook scripts plus the MCP server.
 *  The one list both deployers (extension activation and MCP init_project) use — two hand-kept
 *  lists drifted in the Claude version (init_project never deployed test-outcome/session-start). */
export function bundleFiles(): string[] {
  return [...registeredScripts().map((s) => `${s}.js`), "server.js"];
}
