#!/usr/bin/env node

// Layer 4: Stop verification — stop
// Before the agent finishes, runs the project's type-check, lint and tests. A failure sends
// the agent back to work with the errors; it cannot declare "Done!" on broken code.
// Fail-open: if no toolchain is detected, the PERSON is warned, the agent is not blocked.
//
// Cursor (measured): the block is a `followup_message`, which becomes a new USER turn. The
// payload has loop_count (0 on the first stop) and NO stop_hook_active — the Claude version's
// "already blocked once" check never fired there, and Claude-format hooks run with no
// loop_limit, so a suite that keeps failing would loop forever. Here: loop_count > 0 passes,
// and hooks.json also sets loop_limit. There is no user-only output on stop, so warnings go
// to the notices file and the extension shows them.

import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { StateEngine } from "../state/engine";
import { readHookInput, resolveWorkspace, isFollowupStop, followup, pass, queueNotice } from "../cursor/hook-io";

// Total budget for all checks. Cursor kills this hook at 120s (timeout in cursor/hooks-config.ts); stay under
// it so a slow toolchain yields a clear "unverified" note instead of a killed hook.
const TOTAL_BUDGET_MS = 110_000;
const PER_CHECK_MAX_MS = 60_000;
let startedAt = Date.now();

/** Checks that ran out of time. A timeout is NOT a failure: the ESJUD study's Xcode suite
 *  took 120–185s, the hook killed it at 60s and reported "TESTS FAILED" with no error line
 *  in the output — two manual re-runs were green. Timeouts are reported as unverified. */
const timedOut: string[] = [];

function run(cmd: string, args: string[], cwd: string): { ok: boolean; output: string } {
  const label = [cmd, ...args].join(" ");
  const remaining = TOTAL_BUDGET_MS - (Date.now() - startedAt);
  if (remaining < 5_000) {
    timedOut.push(`${label} (not started — time budget exhausted)`);
    return { ok: true, output: "" };
  }
  const budget = Math.min(PER_CHECK_MAX_MS, remaining);
  const result = spawnSync(cmd, args, {
    cwd,
    encoding: "utf-8",
    timeout: budget,
    shell: true,
  });
  const output = ((result.stdout || "") + (result.stderr || "")).trim();
  const err = result.error as NodeJS.ErrnoException | undefined;
  if (err?.code === "ETIMEDOUT" || (result.status === null && result.signal)) {
    timedOut.push(`${label} (exceeded ${Math.round(budget / 1000)}s)`);
    return { ok: true, output };
  }
  return { ok: result.status === 0, output };
}

export interface StopReport { kind: "block" | "warn" | "pass"; text: string }

/** Runs the checks the project's toolchain offers and says what to do with the result. */
/**
 * Where to run a Python tool from: the project's virtualenv first (`.venv/`, `venv/`,
 * then `$VIRTUAL_ENV`), the PATH last. Undefined when it is nowhere. The hook does not
 * run inside the project's activated environment, so a `which`-only lookup missed every
 * tool installed in a venv, and a project with pytest + ruff there was reported as having
 * "No type-checker, linter, or test suite". Returned quoted when the path has spaces
 * (run() goes through a shell).
 */
function findPythonTool(name: string, workspacePath: string): string | undefined {
  const fs = require("fs");
  const path = require("path");
  const win = process.platform === "win32";
  const envs = [path.join(workspacePath, ".venv"), path.join(workspacePath, "venv"), process.env.VIRTUAL_ENV]
    .filter((d): d is string => !!d);
  for (const env of envs) {
    const p = path.join(env, win ? "Scripts" : "bin", win ? `${name}.exe` : name);
    if (fs.existsSync(p)) return /\s/.test(p) ? `"${p}"` : p;
  }
  const onPath = spawnSync(win ? "where" : "which", [name], { encoding: "utf-8", shell: true });
  return onPath.status === 0 ? name : undefined;
}

export function verify(workspace: string): StopReport {
  startedAt = Date.now();
  timedOut.length = 0;
  const errors: string[] = [];
  let checksRun = 0;

  // --- TypeScript type-check ---
  if (fs.existsSync(path.join(workspace, "tsconfig.json"))) {
    checksRun++;
    const r = run("npx", ["tsc", "--noEmit"], workspace);
    if (!r.ok) {
      const lines = r.output.split("\n").slice(0, 30).join("\n");
      errors.push(`TYPE CHECK FAILED:\n${lines}`);
    }
  }

  // --- ESLint ---
  const eslintConfigs = [
    ".eslintrc", ".eslintrc.js", ".eslintrc.json", ".eslintrc.yml",
    "eslint.config.js", "eslint.config.mjs", "eslint.config.ts",
  ];
  if (eslintConfigs.some((c) => fs.existsSync(path.join(workspace, c)))) {
    checksRun++;
    const r = run("npx", ["eslint", ".", "--quiet"], workspace);
    if (!r.ok) {
      const lines = r.output.split("\n").slice(0, 30).join("\n");
      errors.push(`LINT FAILED:\n${lines}`);
    }
  }

  // --- Python: mypy ---
  const hasPython = ["pyproject.toml", "setup.py", "setup.cfg"]
    .some((f) => fs.existsSync(path.join(workspace, f)));
  if (hasPython) {
    const mypyConf = fs.existsSync(path.join(workspace, "mypy.ini"));
    let mypyInPyproject = false;
    try {
      const pyproject = fs.readFileSync(path.join(workspace, "pyproject.toml"), "utf-8");
      mypyInPyproject = pyproject.includes("[tool.mypy]");
    } catch { /* ignore */ }

    if (mypyConf || mypyInPyproject) {
      checksRun++;
      const r = run(findPythonTool("mypy", workspace) ?? "mypy", ["."], workspace);
      if (!r.ok) {
        const lines = r.output.split("\n").slice(0, 30).join("\n");
        errors.push(`MYPY FAILED:\n${lines}`);
      }
    }

    // ruff
    const ruff = findPythonTool("ruff", workspace);
    if (ruff) {
      checksRun++;
      const r = run(ruff, ["check", "."], workspace);
      if (!r.ok) {
        const lines = r.output.split("\n").slice(0, 30).join("\n");
        errors.push(`RUFF FAILED:\n${lines}`);
      }
    }
  }

  // --- Rust ---
  if (fs.existsSync(path.join(workspace, "Cargo.toml"))) {
    checksRun++;
    const r = run("cargo", ["check"], workspace);
    if (!r.ok) {
      const lines = r.output.split("\n").slice(0, 30).join("\n");
      errors.push(`CARGO CHECK FAILED:\n${lines}`);
    }
  }

  // --- Test suite ---
  let testRunner: string[] = []; // [executable, ...args]: the executable may be a venv path
  if (fs.existsSync(path.join(workspace, "package.json"))) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(workspace, "package.json"), "utf-8"));
      const testScript = pkg?.scripts?.test || "";
      if (testScript && !testScript.includes("no test specified")) {
        testRunner = ["npm", "test"];
      }
    } catch { /* ignore */ }
  } else if (hasPython) {
    const pytest = findPythonTool("pytest", workspace);
    if (pytest) {
      testRunner = [pytest, "--tb=short", "-q"];
    }
  } else if (fs.existsSync(path.join(workspace, "Cargo.toml"))) {
    testRunner = ["cargo", "test"];
  }

  if (testRunner.length) {
    checksRun++;
    const r = run(testRunner[0], testRunner.slice(1), workspace);
    if (!r.ok) {
      const lines = r.output.split("\n").slice(-30).join("\n");
      errors.push(`TESTS FAILED (${testRunner.join(" ")}):\n${lines}`);
    }
  }

  // --- Report ---
  const timeoutNote = timedOut.length
    ? `Not verified — timed out (a timeout is not a failure; run these yourself and report the result): ` +
      `${timedOut.join("; ")}.`
    : "";
  if (errors.length > 0) {
    return {
      kind: "block",
      text:
        `[Versus] Stop verification failed (${checksRun} checks ran). ` +
        `Fix these errors before completing:\n\n${errors.join("\n\n")}` +
        (timeoutNote ? `\n\n${timeoutNote}` : ""),
    };
  } else if (timeoutNote) {
    return { kind: "warn", text: `[Versus] ${timeoutNote}` };
  } else if (checksRun === 0) {
    return {
      kind: "warn",
      text: "[Versus] No type-checker, linter, or test suite detected. Task completion is unverified.",
    };
  }
  return { kind: "pass", text: "" };
}

async function main() {
  try {
    const input = await readHookInput();
    // A stop after our own followup: the agent already had its retry. (Cursor also caps
    // the loop with loop_limit; this is the hook's own guard.)
    if (isFollowupStop(input)) pass();
    // The user aborted or the turn errored: not a "Done!" to verify.
    if (input.status && input.status !== "completed") pass();

    const workspace = resolveWorkspace(input);
    const state = new StateEngine(workspace).getPhaseState();
    // No project, or before implementation (Phases 0-4): nothing to verify.
    if (!state || state.currentPhase < 5) pass();

    const report = verify(workspace);
    if (report.kind === "block") followup(report.text);
    if (report.kind === "warn") queueNotice(workspace, "stop-verify", report.text);
    pass();
  } catch {
    pass();
  }
}

if (require.main === module) {
  main();
}
