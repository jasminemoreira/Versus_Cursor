#!/usr/bin/env node

// Layer 3b: Test outcome recorder — postToolUse + postToolUseFailure (Shell)
// The counting half of safeguard S6. A PreToolUse hook cannot see the result of
// a run, so the old detector counted executions and blocked the final green run
// — the one moment where running tests is most legitimate (S4 requires it).
// This hook counts only FAILED runs; a passing run clears the counter.
//
// Bias is deliberate: only positive evidence of failure counts. When the output
// is ambiguous we record nothing — a false "failed" would push toward a bogus
// block, a missed failure only delays a legitimate one.

import { createHash } from "crypto";
import { StateEngine, LOOP_FAILURE_THRESHOLD } from "../state/engine";
import { TestProvenance } from "../state/types";
import { isTestCommand, loadExtraTestPatterns, testRunLocation } from "../shell/shell-parse";
import {
  HookInput, ShellOutcome, readHookInput, resolveWorkspace, toolCommand, toolCwd, shellOutcome, emitContext, pass,
} from "../cursor/hook-io";

// Cursor reports a Shell call in one of two events (measured, Cursor 3.32.4):
//   - exit 0      → postToolUse,        tool_output = '{"output": <stdout+stderr>, "exitCode": 0}'
//   - exit != 0   → postToolUseFailure, failure_type "error", error_message = <stdout+stderr>,
//                   NO exit code (only "it was not zero")
//   - denied / aborted → postToolUseFailure, failure_type "permission_denied" / is_interrupt
// Both events are registered for this script; shellOutcome() unifies them.

// Explicit "nothing failed" statements. Checked FIRST: "0 failed" and
// "failures: 0" contain the word "failed"/"failures" and would otherwise
// trip the failure markers below.
const CLEAN_MARKERS = [
  /\b0\s+(tests?\s+)?fail(ed|ures?|ing)?\b/i,
  /\bfail(ed|ures?)\s*[:=]\s*0\b/i,
  /\ball\s+tests?\s+passed\b/i,
  /\btest\s+result:\s*ok\b/i,          // cargo
  /^ok\s|^PASS\b/im,                    // go test / jest summary line
];

const PASS_MARKERS = [
  /\b\d+\s+(tests?\s+)?pass(ed|ing)\b/i,
  /\btests?:\s+\d+\s+passed/i,
  /\b\d+\s+passed\b/i,
  /=+\s*\d+\s+passed[^=]*=+/i,          // pytest summary
];

const FAIL_MARKERS = [
  /\bexit\s+code:?\s*[1-9]\d*\b/i,
  /\b[1-9]\d*\s+(tests?\s+)?fail(ed|ing|ures?)\b/i,
  /\bfail(ed|ures?)\s*[:=]\s*[1-9]\d*\b/i,
  /\bassertion(error| failed)\b/i,
  /\btest\s+result:\s*FAILED\b/i,
  /^FAIL\b/im,
  /\b(SyntaxError|ReferenceError|TypeError)\b/,
  /\bnpm\s+ERR!/i,
  /✗|✖|×/,
];

export function detectOutcome(output: string): "pass" | "fail" | "unknown" {
  const clean = CLEAN_MARKERS.some((p) => p.test(output));

  // A clean marker does not by itself mean success: "0 failed" can sit next to a
  // crash. Only a failure marker that is NOT explained by the clean phrasing counts.
  const failed = FAIL_MARKERS.some((p) => p.test(output));

  if (failed && !clean) return "fail";
  if (failed && clean) {
    // Both present — e.g. "0 failed" plus a stack trace. Trust the hard signals only.
    const hard = /\bexit\s+code:?\s*[1-9]\d*\b/i.test(output) || /^FAIL\b/im.test(output);
    return hard ? "fail" : "pass";
  }
  if (clean || PASS_MARKERS.some((p) => p.test(output))) return "pass";
  return "unknown";
}

/**
 * Language-agnostic exit status from a sanctioned `echo "VERSUS_TEST_EXIT=$?"` appended
 * to the test command. In Cursor this token takes PRECEDENCE over the harness exit code:
 * with `npm test; echo VERSUS_EXIT=$?` the shell's final status is the echo's 0, and Cursor
 * reports exitCode 0 for a failed suite (measured). It is a
 * NUMBER, not prose, so it works whatever language or format the runner prints in — which
 * is why the English-only output markers do not need to grow a translation per locale.
 * Returns the LAST occurrence (the final run in a multi-command block).
 */
export function detectExitCode(output: string): number | undefined {
  // VERSUS_EXIT (0.19.0) is the general form, also used for declared checks; VERSUS_TEST_EXIT stays valid.
  const ms = [...output.matchAll(/VERSUS_(?:TEST_)?EXIT=(\d+)/g)];
  return ms.length ? parseInt(ms[ms.length - 1][1], 10) : undefined;
}


type Outcome = ReturnType<typeof detectOutcome>;

export interface RunVerdict {
  outcome: Outcome;
  exitCode?: number;
  exitSource?: TestProvenance["exitSource"];
}

/**
 * The verdict on a finished Shell call. Precedence:
 *   1. the VERSUS_(TEST_)EXIT echo token — a number the command printed on purpose;
 *   2. the harness: exit 0 (postToolUse) is a pass; a non-zero exit is a fail, with its code
 *      when postToolUse carried one and without it when it came as postToolUseFailure;
 *   3. never the English output markers when the harness spoke — they are only for a
 *      payload that carries no status at all.
 */
export function runVerdict(sh: ShellOutcome): RunVerdict {
  const echo = detectExitCode(sh.output);
  if (typeof echo === "number") return { outcome: echo === 0 ? "pass" : "fail", exitCode: echo, exitSource: "echo" };
  if (sh.kind === "ok") return { outcome: "pass", exitCode: sh.exitCode, exitSource: "harness" };
  if (sh.kind === "error") {
    return typeof sh.exitCode === "number"
      ? { outcome: "fail", exitCode: sh.exitCode, exitSource: "harness" }
      : { outcome: "fail", exitSource: "harness" };
  }
  return { outcome: detectOutcome(sh.output) === "fail" ? "fail" : "unknown" };   // aborted mid-run
}

/** What test-outcome tells the model about this run (null = nothing). */
export function handleShellResult(engine: StateEngine, input: HookInput, workspace: string): string | null {
  const state = engine.getPhaseState();
  if (!state) return null;
  const sh = shellOutcome(input);
  if (!sh || sh.kind === "denied") return null;   // a denied command never ran

  const command = toolCommand(input);
  const output = sh.output;
  const verdict = runVerdict(sh);

  // Declared checks (0.19.0): a criterion that declared a mechanical check needs the engine to
  // SEE that command run. Matched on every Shell call, in any phase.
  const hits = sh.kind === "aborted" ? [] : engine.witnessChecks(command, output, verdict.exitCode);
  const checkNote = hits.length
    ? `[Versus] Declared check witnessed: ` +
      hits.map((h) => `${h.criterion} (Phase ${h.phase}) ${h.ok ? "✅ expected result" : "❌ NOT the expected result"}`).join("; ") + "."
    : null;

  // Recognized per simple command, heredoc bodies and quoted text excluded — a
  // `cat >> LOG.md <<EOF … npm test … EOF` is a write, not a run, and must not
  // overwrite a witnessed green lastTestOutcome.
  const extra = loadExtraTestPatterns(workspace);
  if (!isTestCommand(command, extra) || state.currentPhase < 5) return checkNote;

  // I.5: provenance. Does not prevent forgery — it makes a workaround legible in a post-mortem.
  const provenance: TestProvenance = {
    source: "harness",
    toolUseId: input.tool_use_id,
    sessionId: input.session_id,
    outputBytes: Buffer.byteLength(output, "utf-8"),
    outputSha256: createHash("sha256").update(output).digest("hex"),
    exitCode: verdict.exitCode,
    exitSource: verdict.exitSource,
  };
  // 0.18.0: where the suite actually ran. A pass from outside the project does not satisfy
  // tests_passing (witnessedTestPass) — and the record says so.
  const cwd = toolCwd(input, workspace);
  const loc = testRunLocation(command, cwd, workspace, extra);
  provenance.cwd = cwd;
  if (loc) {
    provenance.runDir = loc.runDir;
    if (loc.outsideWorkspace) provenance.outsideWorkspace = true;
  }

  // I.1: an `unknown` outcome is recorded like any other — it must not leave a stale `fail`
  // frozen in place. recordTestOutcome keeps it out of the S6 count.
  const { count } = engine.recordTestOutcome(command, verdict.outcome, provenance);

  if (provenance.outsideWorkspace && verdict.outcome === "pass") {
    return (
      `[Versus] This test run happened OUTSIDE the project (ran in ${provenance.runDir}). ` +
      `It is recorded, but it does not count as a witnessed run for tests_passing: run the suite from inside the project.`
    );
  }
  if (verdict.outcome === "fail" && count >= LOOP_FAILURE_THRESHOLD) {
    return (
      `[Versus] S6: ${count} consecutive failed runs with no diagnosis recorded. ` +
      `The next test run will be BLOCKED until you name the cause via ` +
      `record_decision(phase=${state.currentPhase}, category='diagnosis', content='...'). ` +
      `If you already know why this failed, record it now and keep going.`
    );
  }
  if (verdict.outcome === "fail" && count === LOOP_FAILURE_THRESHOLD - 1) {
    return (
      `[Versus] S6: ${count} failed runs in a row with no diagnosis recorded. ` +
      `Record the root cause of this failure with record_decision(category='diagnosis') ` +
      `before the next run, or S6 will block it.`
    );
  }
  return checkNote;
}

async function main() {
  try {
    const input = await readHookInput();
    const workspace = resolveWorkspace(input);
    const msg = handleShellResult(new StateEngine(workspace), input, workspace);
    if (msg) emitContext(input.hook_event_name || "postToolUse", msg);
    pass();
  } catch {
    pass();
  }
}

// Only run as a hook process — detectOutcome()/runVerdict() are imported by the test suite.
if (require.main === module) {
  main();
}
