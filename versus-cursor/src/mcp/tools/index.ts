// Central registry of all MCP tools

import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { StateEngine } from "../../state/engine";

import { getPhaseStateTool, getDecisionsTool, getExitCriteriaTool, updateProjectSpecTool, handleGetPhaseState, handleGetDecisions, handleGetExitCriteria, handleUpdateProjectSpec } from "./state-tools";
import { advancePhaseTool, startIterationTool, startNewCycleTool, exportCycleTool, handleAdvancePhase, handleStartIteration, handleStartNewCycle, handleExportCycle } from "./transition-tools";
import { recordDecisionTool, updateScoreTool, markExitCriterionTool, recordActivatedLensesTool, handleRecordDecision, handleUpdateScore, handleMarkExitCriterion, handleRecordActivatedLenses } from "./record-tools";
import { checkSafeguardTool, checkAllSafeguardsTool, handleCheckSafeguard, handleCheckAllSafeguards } from "./safeguard-tools";
import { checkSpecsStatusTool, handleCheckSpecsStatus } from "./specs-tools";
import { initProjectTool, handleInitProject } from "./project-tools";
import { getPhaseGuidanceTool, handleGetPhaseGuidance } from "./guidance-tools";
import { Elicitor, askUserTool, handleAskUser } from "./ask-tools";

export const ALL_TOOLS: Tool[] = [
  getPhaseStateTool,
  getDecisionsTool,
  getExitCriteriaTool,
  advancePhaseTool,
  startIterationTool,
  recordDecisionTool,
  recordActivatedLensesTool,
  updateScoreTool,
  markExitCriterionTool,
  checkSafeguardTool,
  checkAllSafeguardsTool,
  checkSpecsStatusTool,
  initProjectTool,
  getPhaseGuidanceTool,
  updateProjectSpecTool,
  startNewCycleTool,
  exportCycleTool,
  askUserTool,
];

// Tools exempt from gateway guard (they are themselves the "context loading")
const GUARD_EXEMPT = new Set(["get_phase_state", "init_project", "start_new_cycle", "export_cycle", "ask_user"]);

const CONTEXT_WARNING =
  "MANDATORY ACTION: Call get_phase_state() and get_phase_guidance() BEFORE proceeding. " +
  "Without loaded context, your actions may be inconsistent with decisions already made in the project.";

/** A host without elicitation: ask_user still answers, telling the model to fall back. */
const NO_ELICITATION: Elicitor = { supportsElicitation: () => false, elicit: async () => ({ action: "cancel" }) };

export async function handleToolCall(
  toolName: string,
  args: Record<string, unknown>,
  engine: StateEngine,
  elicitor: Elicitor = NO_ELICITATION
): Promise<string> {
  const result =
    toolName === "ask_user"
      ? await handleAskUser(elicitor, args as { question?: string; options?: unknown; multi_select?: unknown; context?: string })
      : dispatch(toolName, args, engine);

  // Gateway guard: warns models that haven't loaded context
  if (!GUARD_EXEMPT.has(toolName) && engine.isContextStale()) {
    try {
      const parsed = JSON.parse(result);
      parsed._contextWarning = CONTEXT_WARNING;
      return JSON.stringify(parsed);
    } catch {
      return result;
    }
  }

  return result;
}

// --- Arg sanitizers: coerce types from LLMs that send strings instead of numbers/booleans ---

function toNumber(val: unknown): number | undefined {
  if (val === undefined || val === null) return undefined;
  const n = Number(val);
  return isNaN(n) ? undefined : n;
}

function toBoolean(val: unknown): boolean {
  if (typeof val === "boolean") return val;
  if (val === "true" || val === "1") return true;
  if (val === "false" || val === "0") return false;
  return Boolean(val);
}

function toStringArray(val: unknown): string[] | undefined {
  if (val === undefined || val === null) return undefined;
  if (Array.isArray(val)) return val.map(String);
  if (typeof val === "string") return [val];
  return undefined;
}

function sanitize(args: Record<string, unknown>): Record<string, unknown> {
  const out = { ...args };
  if ("phase" in out) out.phase = toNumber(out.phase);
  if ("target_phase" in out) out.target_phase = toNumber(out.target_phase);
  if ("cycle" in out) out.cycle = toNumber(out.cycle);
  if ("score" in out) out.score = toNumber(out.score);
  if ("met" in out) out.met = toBoolean(out.met);
  if ("stack" in out) out.stack = toStringArray(out.stack);
  if ("outOfScope" in out) out.outOfScope = toStringArray(out.outOfScope);
  if ("patterns" in out) out.patterns = toStringArray(out.patterns);
  if ("constraints" in out) out.constraints = toStringArray(out.constraints);
  if ("conditional" in out) out.conditional = toStringArray(out.conditional);
  return out;
}

function dispatch(
  toolName: string,
  rawArgs: Record<string, unknown>,
  engine: StateEngine
): string {
  const args = sanitize(rawArgs);
  switch (toolName) {
    case "get_phase_state":
      return handleGetPhaseState(engine);
    case "get_decisions":
      return handleGetDecisions(engine, args as { phase?: number });
    case "get_exit_criteria":
      return handleGetExitCriteria(engine, { phase: toNumber(args.phase) });
    case "advance_phase":
      return handleAdvancePhase(engine, args as { target_phase: number });
    case "start_iteration":
      return handleStartIteration(engine, args as { phase: number });
    case "record_decision":
      return handleRecordDecision(engine, args as { phase: number; category: string; content: string; proposedBy?: string; approvedBy?: string });
    case "record_activated_lenses":
      return handleRecordActivatedLenses(
        engine,
        args as unknown as { conditional: string[]; notActivated: { lens: string; reason: string }[] }
      );
    case "update_score":
      return handleUpdateScore(engine, args as { score: number; breakdown: any });
    case "mark_exit_criterion":
      return handleMarkExitCriterion(engine, args as { phase: number; criterion: string; met: boolean; details?: string; check_command?: string; check_expect?: string });
    case "check_safeguard":
      return handleCheckSafeguard(engine, args as { id: string });
    case "check_all_safeguards":
      return handleCheckAllSafeguards(engine);
    case "check_specs_status":
      return handleCheckSpecsStatus(engine);
    case "init_project":
      return handleInitProject(engine, args as { name: string; description: string; bootstrap_data?: Record<string, unknown> });
    case "get_phase_guidance":
      return handleGetPhaseGuidance(engine, args as { phase?: number });
    case "update_project_spec":
      return handleUpdateProjectSpec(engine, args as { stack?: string[]; outOfScope?: string[]; patterns?: string[]; constraints?: string[] });
    case "start_new_cycle":
      return handleStartNewCycle(engine);
    case "export_cycle":
      return handleExportCycle(engine, args as { cycle?: number });
    default:
      return JSON.stringify({ error: `Unknown tool: ${toolName}` });
  }
}
