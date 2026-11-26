#!/usr/bin/env node

// Layer 7: MCP approval — beforeMCPExecution
// Approves calls to Versus's OWN MCP server, so the methodology tools (get_phase_state,
// record_decision, ask_user, …) do not stop for a manual approval on every new tool.
//
// Measured in the spike: Cursor's auto-review blocked the first call to a project MCP tool and
// asked the person; a beforeMCPExecution hook answering "allow" let a brand-new tool run
// straight away. The alternative — `mcpAllowlist` in .cursor/permissions.json — would REPLACE
// the user's whole in-app MCP allowlist, so it is not used.
//
// Any other server: no opinion (empty output), the user's run mode decides.

import { HookInput, readHookInput, respond, allowOutput, pass } from "../cursor/hook-io";
import { VERSUS_MCP_SERVER, VERSUS_MCP_SERVER_NAMES } from "../cursor/hooks-config";

export { VERSUS_MCP_SERVER };

/** Whether this beforeMCPExecution payload targets Versus's own server. */
export function isVersusServer(input: HookInput): boolean {
  return typeof input.mcp_server_name === "string" && VERSUS_MCP_SERVER_NAMES.includes(input.mcp_server_name);
}

async function main() {
  try {
    const input = await readHookInput();
    if (isVersusServer(input)) respond(allowOutput());
    pass();
  } catch {
    pass();
  }
}

if (require.main === module) {
  main();
}
