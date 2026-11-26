// Cursor hook I/O layer tests. Inputs are REAL payloads captured from Cursor 3.32.4
// (src/test/fixtures/cursor, anonymised), so a test here fails when our idea of the
// protocol drifts from what Cursor actually sends.

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { spawnSync } from "child_process";
import {
  HookInput, TOOL, CONTEXT_CAP, capText, parseHookInput, resolveWorkspace, toolPath, toolCommand, toolCwd,
  shellOutcome, isFollowupStop, contextOutput, denyOutput, followupOutput, allowOutput,
  queueNotice, readNotices, NOTICES_FILE,
} from "../cursor/hook-io";

const FIXTURES = path.join(__dirname, "..", "..", "src", "test", "fixtures", "cursor");
const HOOK_IO_JS = path.join(__dirname, "..", "cursor", "hook-io.js");

function fixture(name: string): HookInput {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, `${name}.json`), "utf-8"));
}

let tmp: string;

function test(name: string, fn: () => void) {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "versus-hookio-"));
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err}`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function mkProject(dir: string): string {
  fs.mkdirSync(path.join(dir, ".versus"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".versus", "state.json"), "{}");
  return dir;
}

/** Runs a snippet against the compiled hook-io in a separate process, like a real hook. */
function runSnippet(body: string, stdin = ""): { stdout: string; status: number | null } {
  const script = `const io = require(${JSON.stringify(HOOK_IO_JS)});\n${body}`;
  const r = spawnSync(process.execPath, ["-e", script], { input: stdin, encoding: "utf-8", timeout: 15_000 });
  return { stdout: r.stdout ?? "", status: r.status };
}

console.log("\n=== Cursor hook I/O: fixtures ===\n");

test("every fixture is a real payload whose hook_event_name matches its file", () => {
  const files = fs.readdirSync(FIXTURES).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 15, `expected the captured set, got ${files.length}`);
  for (const f of files) {
    const p = fixture(f.replace(/\.json$/, ""));
    assert.strictEqual(p.hook_event_name, f.split("-")[0].replace(/\.json$/, ""), f);
    assert.ok(Array.isArray(p.workspace_roots) && p.workspace_roots.length > 0, `${f}: workspace_roots`);
    assert.ok(!JSON.stringify(p).includes("jasmine"), `${f}: not anonymised`);
  }
});

console.log("\n=== Cursor hook I/O: input ===\n");

test("parseHookInput: objects pass, anything else is {}", () => {
  assert.deepStrictEqual(parseHookInput('{"a":1}'), { a: 1 });
  for (const bad of ["", "nope", "[1,2]", "null", "42"]) assert.deepStrictEqual(parseHookInput(bad), {}, bad);
});

test("resolveWorkspace: CURSOR_PROJECT_DIR with a project wins", () => {
  const proj = mkProject(path.join(tmp, "p"));
  assert.strictEqual(resolveWorkspace({}, { CURSOR_PROJECT_DIR: proj }, "/"), proj);
});

test("resolveWorkspace: multi-root picks the root that has the project", () => {
  const a = path.join(tmp, "a"); fs.mkdirSync(a);
  const b = mkProject(path.join(tmp, "b"));
  assert.strictEqual(resolveWorkspace({ workspace_roots: [a, b] }, {}, "/"), b);
});

test("resolveWorkspace: walks up from a subdirectory", () => {
  const proj = mkProject(path.join(tmp, "p"));
  const sub = path.join(proj, "src", "deep"); fs.mkdirSync(sub, { recursive: true });
  assert.strictEqual(resolveWorkspace({}, { CURSOR_PROJECT_DIR: sub }, "/"), proj);
});

test("resolveWorkspace: no project → the first candidate (caller sees 'no project')", () => {
  const a = path.join(tmp, "a"); fs.mkdirSync(a);
  assert.strictEqual(resolveWorkspace({ workspace_roots: [a] }, { CURSOR_PROJECT_DIR: a }, "/"), a);
  assert.strictEqual(resolveWorkspace({}, {}, tmp), tmp);
});

test("tool accessors read the measured shapes (Write create/edit, Delete, Shell)", () => {
  const create = fixture("preToolUse-Write-create");
  assert.strictEqual(create.tool_name, TOOL.WRITE);
  assert.ok(path.isAbsolute(toolPath(create)) && toolPath(create).endsWith("src/blocked/gate.ts"));
  const edit = fixture("preToolUse-Write-edit");
  assert.strictEqual(edit.tool_name, TOOL.WRITE, "an edit is a Write too");
  assert.strictEqual(typeof edit.tool_input?.content, "string", "Write carries the whole file");
  assert.ok(toolPath(fixture("preToolUse-Delete")).endsWith("notes/delete-me.md"));
  const sh = fixture("preToolUse-Shell");
  assert.strictEqual(sh.tool_name, TOOL.SHELL);
  assert.ok(toolCommand(sh).includes("spike-deny-shell"));
  assert.strictEqual(toolPath(sh), "");
  assert.strictEqual(toolCommand(create), "");
});

test("toolCwd: Cursor's empty cwd means the project root", () => {
  assert.strictEqual(toolCwd(fixture("preToolUse-Shell"), "/w"), "/w");
  assert.strictEqual(toolCwd({ tool_input: { cwd: "sub" } }, "/w"), path.resolve("/w", "sub"));
});

test("shellOutcome: success comes from postToolUse with an exit code", () => {
  const o = shellOutcome(fixture("postToolUse-Shell"));
  assert.deepStrictEqual(o, { kind: "ok", exitCode: 0, output: "ola-spike\n" });
});

test("shellOutcome: a non-zero exit arrives ONLY as postToolUseFailure, with the output and no code", () => {
  const o = shellOutcome(fixture("postToolUseFailure-Shell"));
  assert.strictEqual(o?.kind, "error");
  assert.strictEqual(o?.exitCode, null);
  assert.ok(o?.output.includes("No such file or directory"));
});

test("shellOutcome: denied and aborted are not test results", () => {
  assert.strictEqual(shellOutcome(fixture("postToolUseFailure-Shell-denied"))?.kind, "denied");
  assert.strictEqual(shellOutcome(fixture("postToolUseFailure-Shell-aborted"))?.kind, "aborted");
});

test("shellOutcome: other tools, pre-events and odd outputs", () => {
  assert.strictEqual(shellOutcome(fixture("postToolUse-Grep")), null);
  assert.strictEqual(shellOutcome(fixture("preToolUse-Shell")), null, "no output before the call");
  const nz = { tool_name: "Shell", hook_event_name: "postToolUse", tool_output: '{"output":"x","exitCode":3}' };
  assert.deepStrictEqual(shellOutcome(nz), { kind: "error", exitCode: 3, output: "x" });
  const raw = { tool_name: "Shell", hook_event_name: "postToolUse", tool_output: "plain text" };
  assert.deepStrictEqual(shellOutcome(raw), { kind: "ok", exitCode: 0, output: "plain text" });
});

test("isFollowupStop: loop_count, not stop_hook_active (which Cursor never sends)", () => {
  assert.strictEqual(isFollowupStop(fixture("stop")), false);
  assert.strictEqual(isFollowupStop(fixture("stop-followup")), true);
  assert.strictEqual(isFollowupStop({}), false);
  assert.ok(!("stop_hook_active" in fixture("stop")));
});

console.log("\n=== Cursor hook I/O: output contract ===\n");

const ALLOWED_KEYS: Record<string, Set<string>> = {
  beforeSubmitPrompt: new Set(["continue", "additional_context"]),
  sessionStart: new Set(["additional_context"]),
  postToolUse: new Set(["additional_context"]),
  postToolUseFailure: new Set(["additional_context"]),
};

test("capText: always within the cap; a cut text says so", () => {
  assert.strictEqual(capText("short"), "short");
  const exact = "x".repeat(CONTEXT_CAP);
  assert.strictEqual(capText(exact), exact);
  assert.strictEqual(capText(exact + "x").length, CONTEXT_CAP, "one character over is already cut");
  assert.strictEqual(capText("w".repeat(12_000)).length, CONTEXT_CAP, "the measured drop zone (10k–15k) is cut, not passed");
  const cut = capText("y".repeat(50_000));
  assert.strictEqual(cut.length, CONTEXT_CAP);
  assert.ok(cut.endsWith("Cursor's context limit]"));
  assert.ok(CONTEXT_CAP < 10_000, "9.8k arrived whole; 15k was dropped entirely");
});

test("contextOutput: right keys per event, never over the cap", () => {
  for (const [event, keys] of Object.entries(ALLOWED_KEYS)) {
    const o = contextOutput(event, "z".repeat(40_000));
    for (const k of Object.keys(o)) assert.ok(keys.has(k), `${event}: unexpected key ${k}`);
    assert.ok(String(o.additional_context).length <= CONTEXT_CAP, event);
  }
  assert.strictEqual(contextOutput("beforeSubmitPrompt", "x").continue, true, "the prompt must go through");
});

test("denyOutput: the reason in user_message (reaches the model) AND agent_message", () => {
  const o = denyOutput("Phase 2: code is blocked");
  assert.deepStrictEqual(o, { permission: "deny", user_message: "Phase 2: code is blocked", agent_message: "Phase 2: code is blocked" });
  assert.ok(String(denyOutput("r".repeat(30_000)).user_message).length <= CONTEXT_CAP);
});

test("followupOutput / allowOutput shapes", () => {
  assert.deepStrictEqual(followupOutput("fix the tests"), { followup_message: "fix the tests" });
  assert.deepStrictEqual(allowOutput(), { permission: "allow" });
});

console.log("\n=== Cursor hook I/O: as a process ===\n");

test("readHookInput reads a real payload from stdin", () => {
  const r = runSnippet(
    "io.readHookInput().then((i) => io.respond({ seen: i.tool_name, event: i.hook_event_name }));",
    fs.readFileSync(path.join(FIXTURES, "preToolUse-Write-create.json"), "utf-8"),
  );
  assert.strictEqual(r.status, 0);
  assert.deepStrictEqual(JSON.parse(r.stdout), { seen: "Write", event: "preToolUse" });
});

test("readHookInput fails open on garbage and on empty stdin", () => {
  for (const stdin of ["not json", ""]) {
    const r = runSnippet("io.readHookInput().then((i) => io.respond({ keys: Object.keys(i).length }));", stdin);
    assert.strictEqual(r.status, 0, JSON.stringify(stdin));
    assert.deepStrictEqual(JSON.parse(r.stdout), { keys: 0 });
  }
});

test("deny / emitContext / followup / pass: one JSON line on stdout, exit 0", () => {
  const cases: [string, (o: any) => void][] = [
    ['io.deny("blocked")', (o) => assert.strictEqual(o.permission, "deny")],
    ['io.emitContext("beforeSubmitPrompt", "state")', (o) => assert.deepStrictEqual(o, { continue: true, additional_context: "state" })],
    ['io.followup("again")', (o) => assert.strictEqual(o.followup_message, "again")],
    ["io.pass()", (o) => assert.deepStrictEqual(o, {})],
  ];
  for (const [call, check] of cases) {
    const r = runSnippet(call);
    assert.strictEqual(r.status, 0, call);
    assert.strictEqual(r.stdout.trim().split("\n").length, 1, call);
    check(JSON.parse(r.stdout));
  }
});

test("a large context leaves the process whole and capped (no pipe truncation)", () => {
  const r = runSnippet('io.emitContext("postToolUse", "é".repeat(200000))');
  assert.strictEqual(r.status, 0);
  const o = JSON.parse(r.stdout);
  assert.strictEqual(String(o.additional_context).length, CONTEXT_CAP);
});

console.log("\n=== Cursor hook I/O: notices ===\n");

test("queueNotice: nothing without .versus/; appends, keeps the last 50", () => {
  queueNotice(tmp, "stop-verify", "lost");
  assert.ok(!fs.existsSync(path.join(tmp, ".versus", NOTICES_FILE)));
  mkProject(tmp);
  for (let i = 0; i < 60; i++) queueNotice(tmp, "stop-verify", `n${i}`);
  const all = readNotices(tmp);
  assert.strictEqual(all.length, 50);
  assert.strictEqual(all[0].text, "n10");
  assert.strictEqual(all[49].text, "n59");
  assert.strictEqual(all[0].level, "warning");
});

test("readNotices: only what came after the last one shown; tolerates a corrupt line", () => {
  mkProject(tmp);
  queueNotice(tmp, "a", "first", "info");
  const seen = readNotices(tmp)[0].ts;
  fs.appendFileSync(path.join(tmp, ".versus", NOTICES_FILE), "{broken\n");
  const later = new Date(Date.parse(seen) + 1000).toISOString();
  fs.appendFileSync(path.join(tmp, ".versus", NOTICES_FILE), JSON.stringify({ ts: later, source: "b", level: "warning", text: "second" }) + "\n");
  assert.deepStrictEqual(readNotices(tmp, seen).map((n) => n.text), ["second"]);
  assert.deepStrictEqual(readNotices(path.join(tmp, "nowhere")), []);
});

console.log("\n=== Hook I/O tests completed ===");
