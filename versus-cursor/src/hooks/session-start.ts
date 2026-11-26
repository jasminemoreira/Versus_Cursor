#!/usr/bin/env node

// Layer 0: Session start — sessionStart
//
// Fires when a NEW chat starts (measured: not after compaction — Cursor has no
// "source: compact"; the per-prompt injection covers recovery). Carries the state itself
// plus the instruction to load the methodology, so the model starts informed before it
// calls any tool. In the CLI (`agent -p`) this is the ONLY context hook that fires.
//
// The banner ("📍 Versus ativo — Fase N") goes to the PERSON through the notices file:
// sessionStart has no user-visible output field in Cursor.

import { StateEngine } from "../state/engine";
import { buildInjection } from "./state-block";
import { getPhaseDefinition } from "../rules/phases";
import { VERSUS_VERSION } from "../version";
import { readHookInput, resolveWorkspace, emitContext, pass, capText, queueNotice } from "../cursor/hook-io";
import { mcpServerHealth, MCP_DOWN_WARNING } from "../cursor/mcp-health";

/** Budget for the embedded state block; the instructions around it are ~1.2K. */
const STATE_BUDGET = 7_200;

export const NO_PROJECT =
  "[Versus] This workspace has Versus hooks but no initialized project (.versus/state.json is missing). " +
  "Before anything else, look at the init_project tool description: it has a BOOTSTRAP PROTOCOL for brownfield " +
  "projects (workspace with existing code) that requires reading surface files, presenting a proposal, getting " +
  "user confirmation, then calling init_project with bootstrap_data. For an empty workspace (greenfield), ask the " +
  "user for a project name and description, then call init_project directly.";

export function sessionStartText(engine: StateEngine): string {
  const state = engine.getPhaseState();
  if (!state) return NO_PROJECT;

  const steps = [
    "1. Call the versus-cursor MCP tool get_phase_state().",
    "2. Call get_phase_guidance(). The methodology text comes ONLY from this call.",
  ];
  if (state.currentPhase === 6) {
    steps.push("3. Call get_decisions(phase=6) to recover testing progress. Manual testing spans sessions.");
  }
  const head =
    "[Versus] Versus manages the IACDM methodology in this project. Before reading files or exploring the codebase, run:\n" +
    steps.join("\n") +
    "\nDO NOT read .versus/state.json or .versus/server.js directly: use the MCP tools (record_decision, update_score, " +
    "mark_exit_criterion, advance_phase).";

  const stateBlock = buildInjection(engine, STATE_BUDGET) ?? "";
  return capText(`${head}\n\nCurrent state (snapshot at session start):\n${stateBlock}`);
}

/** The banner for the PERSON (via notices). It was once an instruction to the model, which
 *  never followed it in 3 real sessions — so it is mechanical. */
export function sessionBanner(engine: StateEngine): string | null {
  const st = engine.getPhaseState();
  if (!st) return null;
  const p = st.currentPhase;
  return (
    `📍 Versus ${VERSUS_VERSION} ativo — ` +
    `Fase ${p} (${getPhaseDefinition(p)?.name ?? "?"}), iteração ${st.currentIteration}, ciclo ${engine.currentCycle()}.`
  );
}

async function main() {
  try {
    const input = await readHookInput();
    const workspace = resolveWorkspace(input);
    const engine = new StateEngine(workspace);
    const banner = sessionBanner(engine);
    if (banner) queueNotice(workspace, "session-start", banner, "info");
    const text = sessionStartText(engine);
    // A project without a running server: the warning goes first (no project: init needs the server too).
    emitContext("sessionStart", mcpServerHealth(workspace) === "running" ? text : `${MCP_DOWN_WARNING}\n\n${text}`);
  } catch {
    pass();
  }
}

if (require.main === module) {
  main();
}
