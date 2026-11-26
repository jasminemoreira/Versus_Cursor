// Cursor hook runtime — the I/O contract shared by every Versus hook process.
//
// Everything here was MEASURED in Cursor 3.32.4 (spike, 2026-11-26 — see
// ../../spike/RESULTADOS.md); where the docs disagree, the measurement wins:
//
// INPUT (JSON on stdin; hooks run with cwd = project root)
//   - common: conversation_id, generation_id, session_id, hook_event_name, cursor_version,
//     workspace_roots[], transcript_path, model. Env: CURSOR_PROJECT_DIR (+ CLAUDE_PROJECT_DIR alias).
//   - tool_name: "Write" (create AND edit, {file_path, content} with the WHOLE file),
//     "Delete" {file_path}, "Shell" {command, cwd, timeout}, "Read", "Grep", "MCP:<tool>".
//     Paths arrive absolute.
//   - postToolUse(Shell): tool_output is a JSON STRING {"output","exitCode"} — success only.
//   - A Shell command that exits non-zero does NOT fire postToolUse: it fires
//     postToolUseFailure with failure_type "error", error_message = the output, no exit code.
//     A denied call: failure_type "permission_denied". An aborted one: is_interrupt true.
//   - stop: status, loop_count (0 on the first stop; >0 after a followup). There is NO
//     stop_hook_active.
//
// OUTPUT (JSON on stdout, exit 0)
//   - additional_context reaches the model on beforeSubmitPrompt (UNDOCUMENTED field),
//     sessionStart, postToolUse. Over ~10k characters the text is DROPPED ENTIRELY (9.8k
//     arrived whole, 15k and 20k arrived as nothing) — so every context is hard-capped.
//   - deny: permission "deny". The model receives `Rejected: <user_message>`; agent_message
//     did NOT reach it (the docs say the opposite), so the reason goes in both.
//   - "allow" is emitted ONLY for Versus's own MCP server (beforeMCPExecution — skips the
//     manual approval of its tools). For anything else it would override the user's run
//     mode (auto-run a command the user meant to approve). Passing = empty object.
//   - stop: followup_message becomes a new USER turn. Bounded by loop_limit in hooks.json.
//
// Everything fails open: unreadable input, no project or a crash never stops the session.

import * as fs from "fs";
import * as path from "path";

export interface HookInput {
  hook_event_name?: string;
  conversation_id?: string;
  generation_id?: string;
  session_id?: string;
  cursor_version?: string;
  workspace_roots?: string[];
  transcript_path?: string;
  model?: string;
  cwd?: string;
  // beforeSubmitPrompt
  prompt?: string;
  // preToolUse / postToolUse / postToolUseFailure
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_use_id?: string;
  tool_output?: string;
  error_message?: string;
  failure_type?: string;
  is_interrupt?: boolean;
  // beforeMCPExecution
  mcp_server_name?: string;
  // stop
  status?: string;
  loop_count?: number;
  // preCompact
  trigger?: string;
  context_usage_percent?: number;
}

/** Tool names as Cursor sends them (measured). */
export const TOOL = {
  WRITE: "Write",
  DELETE: "Delete",
  SHELL: "Shell",
  READ: "Read",
  GREP: "Grep",
} as const;

/** Largest context Versus sends. Over ~10k Cursor drops the text entirely; 9.8k arrived whole. */
export const CONTEXT_CAP = 9_800;

const TRUNCATION_NOTE = "\n…[truncated by Versus to fit Cursor's context limit]";

/** Hard cap: the result is ALWAYS <= cap (a dropped context is worse than a cut one). */
export function capText(text: string, cap = CONTEXT_CAP): string {
  if (text.length <= cap) return text;
  return text.slice(0, Math.max(0, cap - TRUNCATION_NOTE.length)) + TRUNCATION_NOTE;
}

// ── input ─────────────────────────────────────────────────────────────────────

const STDIN_TIMEOUT_MS = 5_000;

/** Parses a raw payload. Anything that is not a JSON object becomes {}. */
export function parseHookInput(raw: string): HookInput {
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as HookInput) : {};
  } catch {
    return {};
  }
}

/** Reads the stdin payload. Resolves {} on timeout, empty or malformed input. */
export function readHookInput(): Promise<HookInput> {
  return new Promise((resolve) => {
    let raw = "";
    let settled = false;
    const done = (v: HookInput) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => {
      process.stdin.destroy();
      done(parseHookInput(raw));
    }, STDIN_TIMEOUT_MS);
    process.stdin.setEncoding("utf-8");
    process.stdin.on("data", (c) => { raw += c; });
    process.stdin.on("error", () => done({}));
    process.stdin.on("end", () => done(parseHookInput(raw)));
  });
}

function hasState(dir: string): boolean {
  return fs.existsSync(path.join(dir, ".versus", "state.json"));
}

function walkUp(start: string): string | null {
  let cur = path.resolve(start);
  for (;;) {
    if (hasState(cur)) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

/**
 * The Versus project this invocation belongs to.
 *
 * Candidates, in order: CURSOR_PROJECT_DIR, each workspace root (multi-root windows), the
 * payload cwd, the process cwd. The first one with .versus/state.json at or above it wins.
 * Without a project, returns the first candidate, so the caller sees "no project" and
 * stays out of the way.
 */
export function resolveWorkspace(input: HookInput, env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): string {
  const candidates = [
    env.CURSOR_PROJECT_DIR,
    ...(Array.isArray(input.workspace_roots) ? input.workspace_roots : []),
    input.cwd,
    cwd,
  ].filter((c): c is string => typeof c === "string" && c.length > 0);
  for (const c of candidates) {
    const found = walkUp(c);
    if (found) return found;
  }
  return path.resolve(candidates[0] ?? cwd);
}

/** File path a Write/Delete/Read call targets ("" when none). */
export function toolPath(input: HookInput): string {
  const v = input.tool_input?.["file_path"];
  return typeof v === "string" ? v : "";
}

/** Command of a Shell call ("" when none). */
export function toolCommand(input: HookInput): string {
  const v = input.tool_input?.["command"];
  return typeof v === "string" ? v : "";
}

/** Directory a Shell call ran in. Cursor sends cwd "" for the project root. */
export function toolCwd(input: HookInput, workspace: string): string {
  const v = input.tool_input?.["cwd"];
  return typeof v === "string" && v.length > 0 ? path.resolve(workspace, v) : workspace;
}

export type ShellOutcome =
  | { kind: "ok"; exitCode: number; output: string }
  | { kind: "error"; exitCode: number | null; output: string }   // non-zero exit; postToolUseFailure gives no code
  | { kind: "denied" | "aborted"; exitCode: null; output: string };

/**
 * The result of a Shell call, from either event that reports it:
 * postToolUse (success, exit code known) or postToolUseFailure (non-zero exit, denied, aborted).
 * Null when the payload is not a finished Shell call.
 */
export function shellOutcome(input: HookInput): ShellOutcome | null {
  if (input.tool_name !== TOOL.SHELL) return null;
  if (input.hook_event_name === "postToolUseFailure") {
    const output = typeof input.error_message === "string" ? input.error_message : "";
    if (input.failure_type === "permission_denied") return { kind: "denied", exitCode: null, output };
    if (input.is_interrupt) return { kind: "aborted", exitCode: null, output };
    return { kind: "error", exitCode: null, output };
  }
  if (typeof input.tool_output !== "string") return null;
  try {
    const o = JSON.parse(input.tool_output);
    const exitCode = typeof o?.exitCode === "number" ? o.exitCode : 0;
    const output = typeof o?.output === "string" ? o.output : "";
    return exitCode === 0 ? { kind: "ok", exitCode, output } : { kind: "error", exitCode, output };
  } catch {
    return { kind: "ok", exitCode: 0, output: input.tool_output };
  }
}

/** True when this stop comes after a followup Versus (or anyone) already sent. */
export function isFollowupStop(input: HookInput): boolean {
  return typeof input.loop_count === "number" && input.loop_count > 0;
}

// ── output (pure builders — what the tests check) ──────────────────────────────

/** Context for the model on beforeSubmitPrompt / sessionStart / postToolUse(Failure). */
export function contextOutput(event: string, text: string): Record<string, unknown> {
  const additional_context = capText(text);
  return event === "beforeSubmitPrompt" ? { continue: true, additional_context } : { additional_context };
}

/** Blocks the pending tool call (preToolUse). */
export function denyOutput(reason: string): Record<string, unknown> {
  const r = capText(reason);
  return { permission: "deny", user_message: r, agent_message: r };
}

/**
 * Approves a call. ONLY for beforeMCPExecution of Versus's own MCP server: measured to skip
 * the manual approval of its tools. Never for Shell/Write — it would override the run mode.
 */
export function allowOutput(): Record<string, unknown> {
  return { permission: "allow" };
}

/** Ends the turn with a new user message (stop). */
export function followupOutput(text: string): Record<string, unknown> {
  return { followup_message: capText(text) };
}

// ── process exit helpers ───────────────────────────────────────────────────────

/** Writes all of `text` synchronously (an exit right after an async pipe write truncates it). */
function writeAllSync(text: string): void {
  const buf = Buffer.from(text, "utf-8");
  let off = 0;
  while (off < buf.length) {
    try {
      off += fs.writeSync(1, buf, off);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EAGAIN") continue;
      throw err;
    }
  }
}

export function respond(output: Record<string, unknown>): never {
  writeAllSync(JSON.stringify(output) + "\n");
  process.exit(0);
}

export function emitContext(event: string, text: string): never { return respond(contextOutput(event, text)); }
export function deny(reason: string): never { return respond(denyOutput(reason)); }
export function followup(text: string): never { return respond(followupOutput(text)); }

/** Lets the action proceed, says nothing. (Never "allow": that would override the run mode.) */
export function pass(): never { return respond({}); }

// ── notices: hook → extension → user ───────────────────────────────────────────
//
// Cursor's stop hook has no user-only channel (Claude's systemMessage). Warnings that must
// reach the PERSON without becoming a model turn are appended here; the extension watches
// the file and shows them.

export const NOTICES_FILE = "notices.jsonl";
const MAX_NOTICE_LINES = 50;

export interface Notice { ts: string; source: string; level: "info" | "warning"; text: string }

export function queueNotice(workspace: string, source: string, text: string, level: Notice["level"] = "warning"): void {
  const dir = path.join(workspace, ".versus");
  if (!fs.existsSync(dir)) return;
  const file = path.join(dir, NOTICES_FILE);
  const line = JSON.stringify({ ts: new Date().toISOString(), source, level, text } satisfies Notice);
  try {
    let lines: string[] = [];
    try { lines = fs.readFileSync(file, "utf-8").split("\n").filter(Boolean); } catch { /* new file */ }
    lines.push(line);
    fs.writeFileSync(file, lines.slice(-MAX_NOTICE_LINES).join("\n") + "\n", "utf-8");
  } catch { /* best effort */ }
}

/** Notices written after `sinceIso` (the extension tracks what it has shown). */
export function readNotices(workspace: string, sinceIso = ""): Notice[] {
  try {
    return fs.readFileSync(path.join(workspace, ".versus", NOTICES_FILE), "utf-8")
      .split("\n").filter(Boolean)
      .map((l) => { try { return JSON.parse(l) as Notice; } catch { return null; } })
      .filter((n): n is Notice => !!n && typeof n.text === "string" && n.ts > sinceIso);
  } catch {
    return [];
  }
}
