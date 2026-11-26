#!/usr/bin/env node

// Layer 1: Context injection — beforeSubmitPrompt
// Injects the methodology STATE before every user message.
//
// Channel: `additional_context` on beforeSubmitPrompt. NOT in Cursor's docs (they list only
// `continue` and `user_message`), but measured to reach the model in Cursor 3.32.4 — every
// prompt of the spike. Over ~10k characters Cursor drops the text ENTIRELY, so the block is
// budgeted (INJECT_BUDGET) and then hard-capped by hook-io.
//
// Not fired by the CLI's `agent -p` (measured): there, sessionStart carries the state.

import { StateEngine } from "../state/engine";
import { buildInjection } from "./state-block";
import { readHookInput, resolveWorkspace, emitContext, pass } from "../cursor/hook-io";
import { mcpServerHealth, MCP_DOWN_WARNING } from "../cursor/mcp-health";

export { buildInjection, INJECT_BUDGET } from "./state-block";

async function main() {
  try {
    const input = await readHookInput();
    const workspace = resolveWorkspace(input);
    const text = buildInjection(new StateEngine(workspace));
    if (text === null) pass();
    // First, so the cap never cuts it: without the server the model has no methodology tools.
    emitContext("beforeSubmitPrompt", mcpServerHealth(workspace) === "running" ? text : `${MCP_DOWN_WARNING}\n\n${text}`);
  } catch {
    pass();
  }
}

// Only run as a hook process — buildInjection() is imported by the test suite.
if (require.main === module) {
  main();
}
