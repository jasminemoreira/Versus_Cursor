#!/usr/bin/env node

// Layer 3: Loop detection — preToolUse (Shell)
// Blocks a test run only when the previous LOOP_FAILURE_THRESHOLD runs failed
// with no diagnosis recorded between them. Counting happens in test-outcome.ts
// (postToolUse/postToolUseFailure), the only place the result of a run is visible.
//
// Safeguard S6: "STOP if debugging by trial-and-error instead of naming a cause"

import { StateEngine, LOOP_FAILURE_THRESHOLD } from "../state/engine";
import { isTestCommand, loadExtraTestPatterns } from "../shell/shell-parse";
import { readHookInput, resolveWorkspace, toolCommand, deny, pass } from "../cursor/hook-io";

export function loopReason(count: number, pattern: string, phase: number): string {
  return (
    `[Versus] Safeguard S6 activated: ${count} consecutive FAILED runs of "${pattern}" ` +
    `with no diagnosis recorded between them (threshold: ${LOOP_FAILURE_THRESHOLD}).\n` +
    `This is the signature of blind debugging — changing things and re-running in the hope one sticks.\n\n` +
    `To continue, name the cause. Call:\n` +
    `  record_decision(phase=${phase}, category='diagnosis', content='<root cause of the failure and the fix it implies>')\n` +
    `That clears the counter immediately and the next run goes through.\n\n` +
    `If you cannot name a cause, that IS the finding — S6 applies:\n` +
    `1. Does this bug have a known solution? (Tier 2 — find a reference implementation)\n` +
    `2. Check specs/technical/ and specs/examples/\n` +
    `3. If not found, reconsider the approach and record that as the diagnosis.\n\n` +
    `Note: a PASSING run never counts toward this — verification is never blocked.`
  );
}

async function main() {
  try {
    const input = await readHookInput();
    const workspace = resolveWorkspace(input);
    const engine = new StateEngine(workspace);
    const state = engine.getPhaseState();
    // No project, before Phase 5, or nothing accumulated — nothing to block.
    if (!state || state.currentPhase < 5 || !engine.isLoopBlocked()) pass();
    if (!isTestCommand(toolCommand(input), loadExtraTestPatterns(workspace))) pass();
    const counter = engine.getLoopCounter();
    deny(loopReason(counter.count, counter.pattern, state.currentPhase));
  } catch {
    pass();
  }
}

if (require.main === module) {
  main();
}
