// MCP Tools: detailed behavioral instructions per phase

import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { StateEngine } from "../../state/engine";
import { getPhaseDefinition } from "../../rules/phases";
import { getPhaseGuidanceText } from "../../rules/full-guidance";

export const getPhaseGuidanceTool: Tool = {
  name: "get_phase_guidance",
  description:
    "Returns the methodology guidance for the current (or specified) phase: the global rules, " +
    "activation triggers and anti-patterns, plus that phase's full instructions. This is where " +
    "the methodology text comes from. The per-message context carries only the state and does NOT " +
    "include it. Call it at the start of every session, after every context compaction, and right " +
    "after every advance_phase.",
  inputSchema: {
    type: "object" as const,
    properties: {
      phase: {
        type: "number",
        description: "Phase number (0-7). If omitted, uses the current phase.",
      },
    },
    required: [],
  },
};

export function handleGetPhaseGuidance(engine: StateEngine, args: { phase?: number }): string {
  const state = engine.getPhaseState();
  if (!state) {
    return JSON.stringify({
      error: "Project not initialized. Call init_project first.",
    });
  }

  const phase = args.phase ?? state.currentPhase;

  if (phase < 0 || phase > 7) {
    return JSON.stringify({ error: `Invalid phase: ${phase}. Use 0-7.` });
  }

  // 0.18.0: the real text again. 0.16.8 had turned this into a pointer to guidance it
  // assumed was injected every message. Hook context is capped (~10k in Cursor, dropped whole
  // above that), so the methodology text travels here, in the MCP result.
  return JSON.stringify({
    phase,
    currentPhase: state.currentPhase,
    name: getPhaseDefinition(phase)?.name ?? "Unknown",
    guidance: getPhaseGuidanceText(phase),
  });
}
