// MCP layer tests: ask_user (elicitation), the tool registry, get_exit_criteria's default, the
// guidance text (no Claude Code vocabulary), and the bundled server talking to a client that
// offers elicitation, the way Cursor does (clientInfo cursor-vscode, elicitation: {form: {}}).

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { spawn } from "child_process";
import { ASK_USER_TIMEOUT_MS, Elicitor, handleAskUser, OTHER_OPTION, ELICITATION_UNAVAILABLE } from "../mcp/tools/ask-tools";
import { ALL_TOOLS, handleToolCall } from "../mcp/tools/index";
import { getPhaseGuidanceText } from "../rules/full-guidance";
import { StateEngine } from "../state/engine";
import { rootPaths, projectRoot } from "../cursor/mcp-health";
import { isVersusServer } from "../hooks/mcp-approve";
import { handleInitProject } from "../mcp/tools/project-tools";

const SERVER_JS = path.join(__dirname, "..", "bundle", "server.js");
const SKILL_MD = path.join(__dirname, "..", "..", "..", "SKILL.md");

let ws: string;
const pending: Promise<void>[] = [];

function test(name: string, fn: () => void | Promise<void>) {
  const run = async () => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), "versus-mcp-"));
    try {
      await fn();
      console.log(`  ✓ ${name}`);
    } catch (err) {
      console.error(`  ✗ ${name}`);
      console.error(`    ${err}`);
      process.exitCode = 1;
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  };
  // Sequential: each test starts after the previous one finished (shared `ws`).
  const prev = pending[pending.length - 1] ?? Promise.resolve();
  pending.push(prev.then(run));
}

/** A fake client: records the form it was shown and answers with `reply`. */
function fakeElicitor(reply: Awaited<ReturnType<Elicitor["elicit"]>>, supported = true) {
  const shown: Parameters<Elicitor["elicit"]>[0][] = [];
  const e: Elicitor = {
    supportsElicitation: () => supported,
    elicit: async (p) => { shown.push(p); return reply; },
  };
  return { e, shown };
}

console.log("\n=== MCP: ask_user ===\n");

test("single choice: a form with the options + Other; the user's pick comes back", async () => {
  const { e, shown } = fakeElicitor({ action: "accept", content: { answer: "Hexagonal" } });
  const r = JSON.parse(await handleAskUser(e, { question: "Architecture?", options: ["Layered (Recommended) — simple", "Hexagonal"], context: "P1" }));
  assert.strictEqual(r.status, "answered");
  assert.strictEqual(r.answer, "Hexagonal");
  const ans = (shown[0].requestedSchema.properties as any).answer;
  assert.strictEqual(ans.type, "string");
  assert.deepStrictEqual(ans.enum, ["Layered (Recommended) — simple", "Hexagonal", OTHER_OPTION]);
  assert.ok(shown[0].message.startsWith("P1"), "context first, then the question");
  assert.deepStrictEqual(Object.keys(shown[0].requestedSchema.properties), ["answer"], "one field: no two-step form");
});

test("multi_select: an array-of-enum field; all picks come back", async () => {
  const { e, shown } = fakeElicitor({ action: "accept", content: { answer: ["SOLID", "DDD"] } });
  const r = JSON.parse(await handleAskUser(e, { question: "Principles?", options: ["SOLID", "KISS+YAGNI", "DDD"], multi_select: true }));
  assert.deepStrictEqual(r.answer, ["SOLID", "DDD"]);
  const ans = (shown[0].requestedSchema.properties as any).answer;
  assert.strictEqual(ans.type, "array");
  assert.deepStrictEqual(ans.items.enum, ["SOLID", "KISS+YAGNI", "DDD", OTHER_OPTION]);
});

test("open question: a free-text field", async () => {
  const { e, shown } = fakeElicitor({ action: "accept", content: { answer: "a tax calculator" } });
  const r = JSON.parse(await handleAskUser(e, { question: "What is the product?" }));
  assert.strictEqual(r.answer, "a tax calculator");
  assert.deepStrictEqual((shown[0].requestedSchema.properties as any).answer, { type: "string", title: "Your answer" });
});

test("Other → ask again without options; decline/cancel/empty never become an answer", async () => {
  const other = JSON.parse(await handleAskUser(fakeElicitor({ action: "accept", content: { answer: OTHER_OPTION } }).e, { question: "Q?", options: ["a"] }));
  assert.strictEqual(other.status, "open-answer-requested");
  for (const action of ["decline", "cancel"] as const) {
    const r = JSON.parse(await handleAskUser(fakeElicitor({ action }).e, { question: "Q?", options: ["a"] }));
    assert.strictEqual(r.status, action);
    assert.ok(!("answer" in r));
  }
  const empty = JSON.parse(await handleAskUser(fakeElicitor({ action: "accept", content: {} }).e, { question: "Q?", options: ["a"] }));
  assert.strictEqual(empty.status, "empty");
});

test("0.1.2: a form that expires is a timeout, not a refusal; the model is told not to rush the user", async () => {
  const expired: Elicitor = {
    supportsElicitation: () => true,
    elicit: async () => { throw Object.assign(new Error("MCP error -32001: Request timed out"), { code: -32001 }); },
  };
  const r = JSON.parse(await handleAskUser(expired, { question: "Q?", options: ["a"] }));
  assert.strictEqual(r.status, "timeout");
  assert.strictEqual(r.question, "Q?", "the question comes back so it can be asked again in chat");
  assert.ok(r.instruction.includes("Do NOT re-ask with fewer or simpler options"));
  const broken: Elicitor = { supportsElicitation: () => true, elicit: async () => { throw new Error("connection closed"); } };
  const b = JSON.parse(await handleAskUser(broken, { question: "Q?" }));
  assert.strictEqual(b.status, "error");
  assert.ok(b.instruction.includes("in chat"));
});

test("0.1.2: the form waits for the person, not for the SDK's 60 s request default", () => {
  assert.ok(ASK_USER_TIMEOUT_MS >= 10 * 60_000, "typing an answer in your own words takes minutes");
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "mcp", "server.ts"), "utf-8");
  assert.ok(/elicitInput\([^;]*\{ timeout: ASK_USER_TIMEOUT_MS \}\)/.test(src), "server.ts must pass the timeout to elicitInput");
});

test("a host without elicitation: a plain fallback instruction, no form", async () => {
  const { e, shown } = fakeElicitor({ action: "cancel" }, false);
  const r = JSON.parse(await handleAskUser(e, { question: "Q?", options: ["a", "b"], multi_select: "true" }));
  assert.strictEqual(r.status, ELICITATION_UNAVAILABLE);
  assert.ok(/STOP your turn/.test(r.instruction));
  assert.strictEqual(r.multi_select, true);
  assert.strictEqual(shown.length, 0);
  assert.ok(JSON.parse(await handleAskUser(e, {})).error, "a question is required");
});

console.log("\n=== MCP: registry and tools ===\n");

test("ask_user is registered and answers through handleToolCall (no elicitor = fallback)", async () => {
  assert.ok(ALL_TOOLS.some((t) => t.name === "ask_user"));
  const engine = new StateEngine(ws);
  const r = JSON.parse(await handleToolCall("ask_user", { question: "Q?" }, engine));
  assert.strictEqual(r.status, ELICITATION_UNAVAILABLE);
  assert.ok(!("_contextWarning" in r), "asking the user is never blocked by the context guard");
});

test("get_exit_criteria defaults to the current phase (it returned total 0 without `phase`)", async () => {
  const engine = new StateEngine(ws);
  engine.initProject("Demo", "d");
  const none = JSON.parse(await handleToolCall("get_exit_criteria", {}, engine));
  assert.strictEqual(none.phase, 0);
  assert.ok(none.total > 0);
  const str = JSON.parse(await handleToolCall("get_exit_criteria", { phase: "0" }, engine));
  assert.strictEqual(str.total, none.total, "a phase sent as a string is coerced");
  const schema = ALL_TOOLS.find((t) => t.name === "get_exit_criteria")!.inputSchema as any;
  assert.deepStrictEqual(schema.required, []);
});

console.log("\n=== MCP: guidance text speaks Cursor ===\n");

test("no Claude Code tool names or model names in any phase's guidance, the SKILL.md or tool descriptions", () => {
  const texts: [string, string][] = [];
  for (let p = 0; p <= 7; p++) texts.push([`phase ${p}`, getPhaseGuidanceText(p)]);
  texts.push(["SKILL.md", fs.readFileSync(SKILL_MD, "utf-8")]);
  texts.push(["tool descriptions", JSON.stringify(ALL_TOOLS)]);
  for (const [where, t] of texts) {
    for (const bad of [/AskUserQuestion/, /\bmultiSelect\b/, /\bOpus\b/, /\bSonnet\b/, /\bHaiku\b/, /through Bash/, /mcp__versus/]) {
      assert.ok(!bad.test(t), `${where}: ${bad}`);
    }
  }
  const p1 = getPhaseGuidanceText(1);
  assert.ok(p1.includes("ask_user") && p1.includes("multi_select: true"), "R2 and the P1 multi-select questions name the tool");
});

console.log("\n=== MCP: the bundled server with a Cursor-like client ===\n");

/** Line-delimited JSON-RPC client over the server's stdio. */
function startServer(workspace: string) {
  const proc = spawn(process.execPath, [SERVER_JS, "--workspace", workspace], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  const waiters: ((m: any) => boolean)[] = [];
  const seen: any[] = [];
  proc.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      seen.push(msg);
      for (let k = waiters.length - 1; k >= 0; k--) if (waiters[k](msg)) waiters.splice(k, 1);
    }
  });
  const send = (m: unknown) => proc.stdin.write(JSON.stringify(m) + "\n");
  const wait = (pred: (m: any) => boolean, ms = 10_000) =>
    new Promise<any>((resolve, reject) => {
      const hit = seen.find(pred);
      if (hit) return resolve(hit);
      const t = setTimeout(() => reject(new Error("timeout waiting for server message")), ms);
      waiters.push((m) => (pred(m) ? (clearTimeout(t), resolve(m), true) : false));
    });
  return { proc, send, wait };
}

test("ask_user over stdio: the server asks the CLIENT (elicitation/create) and returns the person's answer", async () => {
  new StateEngine(ws).initProject("Demo", "d");
  const s = startServer(ws);
  try {
    s.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
      protocolVersion: "2025-11-25",
      capabilities: { elicitation: { form: {} }, roots: { listChanged: false } },
      clientInfo: { name: "cursor-vscode", version: "1.0.0" },
    } });
    await s.wait((m) => m.id === 1);
    s.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    s.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const list = await s.wait((m) => m.id === 2);
    assert.ok(list.result.tools.some((t: any) => t.name === "ask_user"));
    s.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "ask_user", arguments: { question: "Scope?", options: ["v1 only (Recommended)", "everything"] } } });
    const req = await s.wait((m) => m.method === "elicitation/create");
    assert.deepStrictEqual(req.params.requestedSchema.properties.answer.enum, ["v1 only (Recommended)", "everything", OTHER_OPTION]);
    s.send({ jsonrpc: "2.0", id: req.id, result: { action: "accept", content: { answer: "everything" } } });
    const res = await s.wait((m) => m.id === 3);
    const body = JSON.parse(res.result.content[0].text);
    assert.strictEqual(body.status, "answered");
    assert.strictEqual(body.answer, "everything");
    const diag = JSON.parse(fs.readFileSync(path.join(ws, ".versus", "mcp-client.json"), "utf-8"));
    assert.strictEqual(diag.client, "cursor-vscode 1.0.0");
    assert.strictEqual(diag.askUser, "form (elicitation)");
  } finally {
    s.proc.kill();
  }
});

test("the server records its pid while it runs and clears it when stdin closes (Cursor disables project servers)", async () => {
  new StateEngine(ws).initProject("Pid", "d");
  const { mcpServerHealth } = await import("../cursor/mcp-health");
  assert.strictEqual(mcpServerHealth(ws), "not-running");
  const s = startServer(ws);
  try {
    s.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
    await s.wait((m) => m.id === 1);
    s.send({ jsonrpc: "2.0", method: "notifications/initialized" });   // recorded after the project is resolved
    const file = path.join(ws, ".versus", "mcp-server.json");
    for (let i = 0; i < 50 && !fs.existsSync(file); i++) await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(JSON.parse(fs.readFileSync(file, "utf-8")).pid, s.proc.pid);
    assert.strictEqual(mcpServerHealth(ws), "running");
    const exited = new Promise((r) => s.proc.on("exit", r));
    s.proc.stdin.end();
    await exited;
    assert.ok(!fs.existsSync(file), "cleared on exit");
    assert.strictEqual(mcpServerHealth(ws), "not-running");
  } finally {
    s.proc.kill();
  }
});

test("rootPaths / projectRoot: file URIs → paths; the root with a project wins", () => {
  assert.deepStrictEqual(rootPaths([{ uri: "file:///home/a%20b/p" }, { uri: "https://x" }, { uri: "nope" }, { uri: "file:///c:/w" }]), ["/home/a b/p", "c:/w"]);
  const proj = path.join(ws, "b");
  new StateEngine(proj).initProject("B", "d");
  assert.strictEqual(projectRoot([path.join(ws, "a"), proj]), proj);
  assert.strictEqual(projectRoot([path.join(ws, "a")]), undefined);
});

test("mcp-approve recognises the extension-registered name (extension-versus-cursor) and the mcp.json one", () => {
  assert.ok(isVersusServer({ mcp_server_name: "versus-cursor" }));
  assert.ok(isVersusServer({ mcp_server_name: "extension-versus-cursor" }));
  assert.ok(!isVersusServer({ mcp_server_name: "extension-versus-cursor-api" }));
  assert.ok(!isVersusServer({ mcp_server_name: "github" }));
  assert.ok(!isVersusServer({}));
});

test("init_project: a server launched by the extension does not write a project mcp.json; one from mcp.json keeps it", () => {
  const a = path.join(ws, "ide"), b = path.join(ws, "cli");
  fs.mkdirSync(a); fs.mkdirSync(b);
  const prev = process.env.VERSUS_LAUNCHED_BY;
  try {
    process.env.VERSUS_LAUNCHED_BY = "extension";
    assert.strictEqual(JSON.parse(handleInitProject(new StateEngine(a), { name: "A", description: "d" })).success, true);
    assert.ok(!fs.existsSync(path.join(a, ".cursor", "mcp.json")), "the IDE already has the server");
    delete process.env.VERSUS_LAUNCHED_BY;
    handleInitProject(new StateEngine(b), { name: "B", description: "d" });
    assert.ok(fs.existsSync(path.join(b, ".cursor", "mcp.json")), "a CLI session keeps its mcp.json current");
  } finally {
    if (prev === undefined) delete process.env.VERSUS_LAUNCHED_BY; else process.env.VERSUS_LAUNCHED_BY = prev;
  }
});

test("the server follows the client's ROOTS to the window's project, whatever --workspace says", async () => {
  const other = path.join(ws, "other"); fs.mkdirSync(other);          // --workspace: no project
  const proj = path.join(ws, "proj");
  new StateEngine(proj).initProject("FromRoots", "d");
  const s = startServer(other);
  try {
    s.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
      protocolVersion: "2025-11-25", capabilities: { roots: { listChanged: false } }, clientInfo: { name: "cursor-vscode", version: "1.0.0" },
    } });
    await s.wait((m) => m.id === 1);
    s.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    const req = await s.wait((m) => m.method === "roots/list");
    s.send({ jsonrpc: "2.0", id: req.id, result: { roots: [{ uri: "file://" + other, name: "other" }, { uri: "file://" + proj, name: "proj" }] } });
    s.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_phase_state", arguments: {} } });
    const r = await s.wait((m) => m.id === 2);
    assert.ok(r.result.content[0].text.includes("FromRoots"));
    await new Promise((res) => setTimeout(res, 200));
    assert.ok(fs.existsSync(path.join(proj, ".versus", "mcp-server.json")), "liveness recorded for the resolved project");
  } finally {
    s.proc.kill();
  }
});

test("the server uses --workspace, not its cwd", async () => {
  new StateEngine(ws).initProject("FromArg", "d");
  const s = startServer(ws);
  try {
    s.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
    await s.wait((m) => m.id === 1);
    s.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    s.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_phase_state", arguments: {} } });
    const r = await s.wait((m) => m.id === 2);
    assert.ok(r.result.content[0].text.includes("FromArg"));
  } finally {
    s.proc.kill();
  }
});

Promise.all(pending).then(() => console.log("\n=== MCP tests completed ==="));
