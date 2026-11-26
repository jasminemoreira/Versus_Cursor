// Project setup tests: .cursor/hooks.json merge, .cursor/mcp.json, the state rule, bundle
// deployment and coexistence with Versus Claude.

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import {
  mergeCursorHooks, ensureCursorHooks, ensureMcpJson, findClaudeVersusHooks, removeClaudeVersusHooks,
  deployBundleFiles, ensureCursorProject, removeVersusFromMcpJson, HOOKS_REL, MCP_REL,
} from "../setup";
import { buildCursorHooks, bundleFiles, VERSUS_MCP_SERVER } from "../cursor/hooks-config";
import { renderStateRule, STATE_RULE_REL, STATE_RULE_CAP } from "../cursor/state-rule";
import { StateEngine } from "../state/engine";

const BUNDLE_DIR = path.join(__dirname, "..", "bundle");
const SRC = path.join(__dirname, "..", "..", "src");

let ws: string;

function test(name: string, fn: () => void) {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), "versus-setup-"));
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err}`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
}

const read = (rel: string) => JSON.parse(fs.readFileSync(path.join(ws, rel), "utf-8"));
const write = (rel: string, v: unknown) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), typeof v === "string" ? v : JSON.stringify(v, null, 2));
};

/** What Versus Claude 0.19.1 writes into .claude/settings.json (setup.ts buildOrchestratorHooks). */
function versusClaudeSettings(workspace: string) {
  const cmd = (s: string) => ({ type: "command", command: `node "${path.join(workspace, ".versus", s + ".js")}"` });
  return {
    permissions: { allow: ["mcp__versus-claude__get_phase_state", "Read"] },
    hooks: {
      UserPromptSubmit: [{ hooks: [cmd("inject-context")] }],
      PreToolUse: [
        { matcher: "Edit|Write|MultiEdit|NotebookEdit|Bash", hooks: [cmd("phase-gate")] },
        { matcher: "Bash", hooks: [cmd("loop-detector")] },
        { matcher: "Bash", hooks: [{ type: "command", command: "my-own-linter.sh" }] },
      ],
      Stop: [{ hooks: [{ ...cmd("stop-verify"), timeout: 120 }] }],
      Notification: [{ hooks: [{ type: "command", command: "notify-send done" }] }],
    },
  };
}

console.log("\n=== Setup: .cursor/hooks.json ===\n");

test("merge into nothing: version 1 and exactly the registry", () => {
  const m = mergeCursorHooks({});
  assert.strictEqual(m.version, 1);
  assert.deepStrictEqual(m.hooks, buildCursorHooks());
});

test("merge keeps the user's hooks (order, other events, other keys) and replaces only Versus's", () => {
  const existing = {
    version: 1,
    custom: "kept",
    hooks: {
      preToolUse: [
        { matcher: "Shell", command: "node scripts/audit.js" },
        { matcher: "Write", command: "node .versus/phase-gate.js" },            // an older Versus entry
      ],
      postToolUse: [{ command: "node .versus/truncation-check.js", matcher: "Grep" }], // removed in 0.1.0
      afterFileEdit: [{ command: "prettier --write" }],
    },
  };
  const m = mergeCursorHooks(existing);
  assert.strictEqual(m.custom, "kept");
  assert.deepStrictEqual(m.hooks.afterFileEdit, [{ command: "prettier --write" }], "an event Versus does not use is untouched");
  assert.deepStrictEqual(m.hooks.preToolUse[0], { matcher: "Shell", command: "node scripts/audit.js" }, "the user's entry first, as it was");
  assert.deepStrictEqual(m.hooks.preToolUse.slice(1), buildCursorHooks().preToolUse);
  assert.ok(!JSON.stringify(m.hooks.postToolUse).includes("truncation-check"), "a Versus hook no longer registered is dropped");
  assert.deepStrictEqual(mergeCursorHooks(m), m, "idempotent");
});

test("ensureCursorHooks: created → unchanged → updated; an invalid file is left alone", () => {
  assert.strictEqual(ensureCursorHooks(ws), "created");
  assert.strictEqual(ensureCursorHooks(ws), "unchanged");
  const h = read(HOOKS_REL);
  h.hooks.stop = [{ command: "node .versus/stop-verify.js" }];   // stale Versus entry
  write(HOOKS_REL, h);
  assert.strictEqual(ensureCursorHooks(ws), "updated");
  assert.deepStrictEqual(read(HOOKS_REL).hooks.stop, buildCursorHooks().stop);
  write(HOOKS_REL, "{ not json");
  assert.strictEqual(ensureCursorHooks(ws), "invalid");
  assert.strictEqual(fs.readFileSync(path.join(ws, HOOKS_REL), "utf-8"), "{ not json", "never overwrite what we cannot read");
});

console.log("\n=== Setup: .cursor/mcp.json ===\n");

test("ensureMcpJson: absolute path (the CLI does not interpolate ${workspaceFolder}); other servers kept", () => {
  write(MCP_REL, { mcpServers: { other: { command: "x" } }, extra: true });
  assert.strictEqual(ensureMcpJson(ws), "updated");
  const m = read(MCP_REL);
  assert.deepStrictEqual(m.mcpServers.other, { command: "x" });
  assert.strictEqual(m.extra, true);
  const entry = m.mcpServers[VERSUS_MCP_SERVER];
  assert.strictEqual(entry.command, "node");
  assert.ok(path.isAbsolute(entry.args[0]) && entry.args[0] === path.join(ws, ".versus", "server.js"));
  assert.ok(!JSON.stringify(m).includes("${"), "no variables");
  assert.strictEqual(ensureMcpJson(ws), "unchanged");
});

test("ensureMcpJson: created from nothing; invalid left alone", () => {
  assert.strictEqual(ensureMcpJson(ws), "created");
  write(MCP_REL, "[]");
  assert.strictEqual(ensureMcpJson(ws), "invalid");
});

console.log("\n=== Setup: state rule ===\n");

test("the engine writes the always-applied rule on every save", () => {
  const engine = new StateEngine(ws);
  engine.initProject("Demo", "desc");
  const file = path.join(ws, STATE_RULE_REL);
  const text = fs.readFileSync(file, "utf-8");
  assert.ok(text.startsWith("---\n") && /\nalwaysApply: true\n/.test(text), "Cursor rule frontmatter");
  assert.ok(text.includes("Phase 0 (Problem Discovery)") && text.includes('Project "Demo"'));
  assert.ok(text.includes("DO NOT implement code"));
  assert.ok(text.includes("get_phase_guidance()"));
  assert.ok(text.length <= STATE_RULE_CAP);
  const crit = engine.getExitCriteriaWithDefs(0)[0].criterion;
  assert.ok(text.includes(crit), "pending criteria listed");
  engine.markExitCriterion(0, crit, true);
  assert.ok(!fs.readFileSync(file, "utf-8").split("\n").find((l) => l.startsWith("Pending"))!.includes(crit), "follows the state");
});

test("the rule is not rewritten when nothing in it changed", () => {
  const engine = new StateEngine(ws);
  engine.initProject("Demo", "desc");
  const file = path.join(ws, STATE_RULE_REL);
  fs.utimesSync(file, new Date(2000, 0, 1), new Date(2000, 0, 1));
  engine.recordDecision(0, "scope", "something");   // a save that does not change the rule
  assert.strictEqual(fs.statSync(file).mtime.getFullYear(), 2000);
});

test("renderStateRule: Phase 5 drops the restriction; a huge pending list stays under the cap", () => {
  const engine = new StateEngine(ws);
  const st = engine.initProject("P".repeat(200), "d");
  st.currentPhase = 5;
  const t = renderStateRule(st);
  assert.ok(!t.includes("DO NOT implement code"));
  assert.ok(t.length <= STATE_RULE_CAP);
});

console.log("\n=== Setup: bundles ===\n");

test("deployBundleFiles: every registered script + server + CommonJS pin + VERSION; then nothing to do", () => {
  const r = deployBundleFiles(BUNDLE_DIR, ws);
  assert.deepStrictEqual(r.missing, []);
  assert.deepStrictEqual(r.deployed.sort(), bundleFiles().sort());
  for (const f of bundleFiles()) assert.ok(fs.existsSync(path.join(ws, ".versus", f)), f);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(ws, ".versus", "package.json"), "utf-8")), { type: "commonjs" });
  assert.ok(fs.existsSync(path.join(ws, ".versus", "VERSION")));
  assert.deepStrictEqual(deployBundleFiles(BUNDLE_DIR, ws).deployed, []);
  assert.deepStrictEqual(deployBundleFiles(path.join(ws, "nowhere"), ws).missing.sort(), bundleFiles().sort());
});

test("every hooks.json command points at a file the deploy puts in .versus/", () => {
  deployBundleFiles(BUNDLE_DIR, ws);
  for (const entries of Object.values(buildCursorHooks())) {
    for (const e of entries) {
      const rel = /node (\S+)/.exec(e.command)![1];
      assert.ok(fs.existsSync(path.join(ws, rel)), `${e.command}: Cursor runs it from the project root`);
    }
  }
});

test("no non-hook module imports a hook file (its main() would run inside the MCP server bundle)", () => {
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".ts") ? [path.join(d, e.name)] : []);
  for (const f of walk(SRC)) {
    const rel = path.relative(SRC, f);
    if (rel.startsWith("hooks" + path.sep) || rel.startsWith("test" + path.sep)) continue;
    const imports = [...fs.readFileSync(f, "utf-8").matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    for (const i of imports) assert.ok(!/(^|\/)hooks\//.test(i), `${rel} imports ${i}`);
  }
});

console.log("\n=== Setup: coexistence with Versus Claude ===\n");

test("finds Versus Claude hooks; removal keeps the user's own Claude hooks and permissions", () => {
  write(".claude/settings.json", versusClaudeSettings(ws));
  assert.deepStrictEqual(findClaudeVersusHooks(ws).sort(),
    [".claude/settings.json: PreToolUse", ".claude/settings.json: Stop", ".claude/settings.json: UserPromptSubmit"].map((s) => s.replace(/\//g, path.sep)).sort());
  assert.strictEqual(removeClaudeVersusHooks(ws), 4);
  const s = read(".claude/settings.json");
  assert.deepStrictEqual(s.permissions, versusClaudeSettings(ws).permissions);
  assert.deepStrictEqual(s.hooks.PreToolUse, [{ matcher: "Bash", hooks: [{ type: "command", command: "my-own-linter.sh" }] }]);
  assert.ok(!("UserPromptSubmit" in s.hooks) && !("Stop" in s.hooks));
  assert.ok("Notification" in s.hooks);
  assert.deepStrictEqual(findClaudeVersusHooks(ws), []);
  assert.strictEqual(removeClaudeVersusHooks(ws), 0);
});

test("no .claude/ at all: nothing found, nothing written", () => {
  assert.deepStrictEqual(findClaudeVersusHooks(ws), []);
  assert.strictEqual(removeClaudeVersusHooks(ws), 0);
  assert.ok(!fs.existsSync(path.join(ws, ".claude")));
});

test("ensureCursorProject on an initialized project reports everything, including the coexistence", () => {
  new StateEngine(ws).initProject("Demo", "d");
  write(".claude/settings.local.json", versusClaudeSettings(ws));
  const r = ensureCursorProject(ws);
  assert.strictEqual(r.hooks, "created");
  assert.strictEqual(r.mcp, "absent", "IDE default: the extension registers the server; no project mcp.json");
  assert.ok(!fs.existsSync(path.join(ws, MCP_REL)));
  assert.strictEqual(r.specsReadme, true);
  assert.ok(fs.existsSync(path.join(ws, STATE_RULE_REL)));
  assert.ok(r.claudeVersusHooks.length > 0 && r.claudeVersusHooks.every((x) => x.includes("settings.local.json")));
  const again = ensureCursorProject(ws);
  assert.strictEqual(again.hooks, "unchanged");
  assert.strictEqual(again.mcp, "absent");
  assert.strictEqual(ensureCursorProject(ws, { projectMcpJson: true }).mcp, "created", "CLI opt-in");
  assert.strictEqual(ensureCursorProject(ws, { projectMcpJson: true }).mcp, "unchanged");
  assert.strictEqual(ensureCursorProject(ws).mcp, "removed", "opt-out removes the entry again (no duplicate server in the IDE)");
});

test("removeVersusFromMcpJson: only our entry goes; a file left empty is deleted; invalid untouched", () => {
  assert.strictEqual(removeVersusFromMcpJson(ws), "absent");
  write(MCP_REL, { mcpServers: { [VERSUS_MCP_SERVER]: { command: "node" }, other: { command: "x" } } });
  assert.strictEqual(removeVersusFromMcpJson(ws), "removed");
  assert.deepStrictEqual(read(MCP_REL), { mcpServers: { other: { command: "x" } } });
  assert.strictEqual(removeVersusFromMcpJson(ws), "absent");
  write(MCP_REL, { mcpServers: { [VERSUS_MCP_SERVER]: { command: "node" } } });
  assert.strictEqual(removeVersusFromMcpJson(ws), "removed");
  assert.ok(!fs.existsSync(path.join(ws, MCP_REL)), "nothing else in it: the file goes");
  write(MCP_REL, "{oops");
  assert.strictEqual(removeVersusFromMcpJson(ws), "invalid");
  assert.strictEqual(fs.readFileSync(path.join(ws, MCP_REL), "utf-8"), "{oops");
});

console.log("\n=== Setup tests completed ===");
