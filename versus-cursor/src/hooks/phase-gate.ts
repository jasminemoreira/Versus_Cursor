#!/usr/bin/env node

// Layer 2: Tool blocking — preToolUse (Write|Delete|Shell)
// Blocks code editing in Phases 0-4.
//
// What is ALLOWED in Phases 0-4 (everything else inside the project is blocked):
//   - anything OUTSIDE the project (scratchpad, /tmp, ~/...): not the project's code;
//   - the methodology/config roots: specs/, .versus/, .cursor/ (anchored at the project
//     root — a `src/specs/Impl.swift` is code, a substring match would let it through);
//   - root config files: package.json, tsconfig*, README*, .gitignore, .mcp.json, .env*;
//   - documentation/data files anywhere (.md, .txt, .csv, .rst, .adoc): research notes,
//     decision logs and reports are not code.
//
// Cursor tool names (measured): `Write` covers create AND edit; `Delete` removes a file;
// `Shell` runs a command. The Claude port tested `tool_name === "Bash"`, which never matches
// in Cursor — shell writes (`cat > src/x <<EOF`, `sed -i`, `cp`) would walk past the gate.
// Here the obvious shell write routes are checked against the same rules as Write.

import * as path from "path";
import { StateEngine } from "../state/engine";
import { writeTargets } from "../shell/shell-parse";
import { HookInput, TOOL, readHookInput, resolveWorkspace, toolPath, toolCommand, toolCwd, deny, pass } from "../cursor/hook-io";

const ALLOWED_ROOT_DIRS = ["specs", ".versus", ".cursor"];
const ALLOWED_ROOT_FILES = [/^package\.json$/, /^tsconfig.*\.json$/, /^readme/i, /^\.gitignore$/, /^\.mcp\.json$/, /^\.env/];
const DOC_EXTENSIONS = new Set([".md", ".markdown", ".txt", ".csv", ".tsv", ".rst", ".adoc", ".log"]);

/** Whether writing `filePath` is allowed before Phase 5. Relative paths resolve against `cwd`. */
export function isAllowedPath(filePath: string, workspace: string, cwd: string = workspace): boolean {
  if (!filePath) return true;
  const abs = path.resolve(cwd, filePath.replace(/^~(?=\/|$)/, process.env.HOME || "~"));
  const rel = path.relative(path.resolve(workspace), abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return true;           // outside the project
  const parts = rel.split(path.sep).filter(Boolean);
  if (parts.length === 0) return true;
  if (ALLOWED_ROOT_DIRS.includes(parts[0])) return true;
  if (parts.length === 1 && ALLOWED_ROOT_FILES.some((re) => re.test(parts[0]))) return true;
  if (DOC_EXTENSIONS.has(path.extname(abs).toLowerCase())) return true;
  return false;
}

/** Paths a tool call would write or delete that the gate refuses in Phases 0-4. */
export function blockedTargets(input: HookInput, workspace: string): string[] {
  if (input.tool_name === TOOL.SHELL) {
    const cwd = toolCwd(input, workspace);
    return writeTargets(toolCommand(input)).filter((t) => !isAllowedPath(t, workspace, cwd));
  }
  if (input.tool_name === TOOL.WRITE || input.tool_name === TOOL.DELETE) {
    const fp = toolPath(input);
    return isAllowedPath(fp, workspace) ? [] : [fp];
  }
  return [];
}

export function gateReason(phase: number, tool: string | undefined, blocked: string[]): string {
  const how =
    tool === TOOL.SHELL ? "This shell command writes" :
    tool === TOOL.DELETE ? "Deleting" : "File";
  return (
    `[Versus] Blocked: Phase ${phase} does not allow code editing. ` +
    `${how}: ${blocked.join(", ")}. ` +
    (tool === TOOL.SHELL ? "Writing through the shell is gated the same as Write. " : "") +
    "Allowed before Phase 5: specs/, .versus/, .cursor/, root config files, documentation " +
    "files (.md/.txt/.csv), and anything outside the project. " +
    "Complete Phases 0→4 before implementing. " +
    "Use get_exit_criteria() to see what is missing."
  );
}

async function main() {
  try {
    const input = await readHookInput();
    const workspace = resolveWorkspace(input);
    const state = new StateEngine(workspace).getPhaseState();
    if (!state || state.currentPhase >= 5) pass();   // no project, or editing is allowed
    const blocked = blockedTargets(input, workspace);
    if (blocked.length === 0) pass();
    deny(gateReason(state.currentPhase, input.tool_name, blocked));
  } catch {
    pass();   // fail-open
  }
}

// Only run as a hook process — isAllowedPath()/blockedTargets() are imported by the test suite.
if (require.main === module) {
  main();
}
