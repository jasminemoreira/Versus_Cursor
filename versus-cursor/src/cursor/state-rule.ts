// The backup channel: an always-applied Cursor rule with a SHORT summary of the state.
//
// The full state reaches the model on every prompt through beforeSubmitPrompt — a field Cursor
// does not document. If a Cursor update drops it, this rule still tells the model where the
// project stands and that the methodology comes from the MCP tools. Measured in the spike:
// a rule rewritten mid-chat was seen by the model on the very next prompt.
//
// Pure rendering from PhaseState (no StateEngine import: the engine calls this on every save,
// so importing it back would be a cycle). Written only when the text changes.

import * as fs from "fs";
import * as path from "path";
import { PhaseState } from "../state/types";
import { getPhaseDefinition, getExitCriteriaForPhase } from "../rules/phases";

export const STATE_RULE_REL = path.join(".cursor", "rules", "versus-state.mdc");
/** Kept small on purpose: it rides along every request, and the full state comes from the hook. */
export const STATE_RULE_CAP = 1_500;

export function renderStateRule(st: PhaseState): string {
  const phase = st.currentPhase;
  const cycle = (st.history ?? []).filter((h) => h.from === 7 && h.to === 0).length + 1;
  const met = new Set(st.exitCriteria.filter((c) => c.phase === phase && c.met).map((c) => c.criterion));
  const pending = getExitCriteriaForPhase(phase).map((d) => d.criterion).filter((c) => !met.has(c));

  const lines = [
    "---",
    "description: Versus (IACDM) — current methodology state. Written by the Versus Cursor extension; do not edit.",
    "alwaysApply: true",
    "---",
    `# Versus — Phase ${phase} (${getPhaseDefinition(phase)?.name ?? "?"})`,
    `Project "${st.projectName}" · iteration ${st.currentIteration} · cycle ${cycle}.`,
    `Pending exit criteria: ${pending.length ? pending.join(", ") : "none"}.`,
  ];
  if (phase < 5) lines.push("Phases 0-4: DO NOT implement code — only specs/, docs and the methodology tools.");
  lines.push(
    "Before acting, call the versus-cursor MCP tools get_phase_state() and get_phase_guidance(): " +
    "the methodology text comes only from them. Record progress with record_decision / mark_exit_criterion; " +
    "never edit .versus/state.json by hand.",
  );
  let text = lines.join("\n") + "\n";
  if (text.length > STATE_RULE_CAP) {
    // Only the pending list can grow; shorten it rather than the instructions.
    const short = pending.slice(0, 6).join(", ") + (pending.length > 6 ? `, … +${pending.length - 6}` : "");
    text = text.replace(/^Pending exit criteria: .*$/m, `Pending exit criteria: ${short}.`);
  }
  return text;
}

/** Writes the rule when its text changed. Never throws: the state save must not fail on it. */
export function syncStateRule(workspace: string, st: PhaseState | null): boolean {
  if (!st) return false;
  try {
    const file = path.join(workspace, STATE_RULE_REL);
    const text = renderStateRule(st);
    if (fs.existsSync(file) && fs.readFileSync(file, "utf-8") === text) return false;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, "utf-8");
    return true;
  } catch {
    return false;
  }
}
