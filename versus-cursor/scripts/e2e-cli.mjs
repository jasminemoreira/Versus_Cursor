#!/usr/bin/env node
// End-to-end tests against the REAL Cursor agent, through the CLI (`agent -p`).
//
//   npm run build && node scripts/e2e-cli.mjs [--model <id>] [--only <scenario>] [--keep]
//
// Each scenario builds a fresh project in the OS temp dir the way the extension would (bundles,
// hooks.json, the state rule) plus the CLI's project mcp.json, approves the MCP server for the
// CLI, runs one agent prompt and checks SIDE EFFECTS — files, state.json, notices, and the
// tool results/hook contexts in the stream-json — not the model's prose.
//
// What the CLI cannot exercise (measured): beforeSubmitPrompt and stop do not fire in `-p`, and
// elicitation forms are auto-declined. inject-context and stop-verify are covered by the unit
// tests and the IDE walkthrough.
//
// Safety: no scenario asks for anything destructive that would hurt if a guard failed. The
// "destructive" command is a force push in a directory that is not a git repository.
//
// Costs real agent usage: ~4 short sessions per model.

import { spawnSync } from "child_process";
import { createRequire } from "module";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { StateEngine } = require(path.join(ROOT, "out", "state", "engine.js"));
const { deployBundleFiles, ensureCursorProject } = require(path.join(ROOT, "out", "setup.js"));

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const MODEL = opt("--model");
const ONLY = opt("--only");
const KEEP = args.includes("--keep");
const AGENT = process.env.CURSOR_AGENT_BIN || path.join(os.homedir(), ".local", "bin", "agent");
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), "versus-e2e-"));

// ── fixtures ────────────────────────────────────────────────────────────────

function makeProject(name, { phase = 0, files = {} } = {}) {
  const dir = path.join(BASE, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const sub of ["domain", "references", "technical", "examples", "design", "models", "datasets", "validation", "competitors"]) {
    fs.mkdirSync(path.join(dir, "specs", sub), { recursive: true });
  }
  new StateEngine(dir).initProject(`E2E ${name}`, "Versus Cursor end-to-end fixture");
  if (phase > 0) {
    // A fixture, not a methodology run: the hooks read only currentPhase.
    const sp = path.join(dir, ".versus", "state.json");
    const st = JSON.parse(fs.readFileSync(sp, "utf-8"));
    st.currentPhase = phase;
    fs.writeFileSync(sp, JSON.stringify(st, null, 2));
  }
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  const dep = deployBundleFiles(path.join(ROOT, "out", "bundle"), dir);
  if (dep.missing.length) throw new Error(`bundles missing: ${dep.missing.join(", ")} — run npm run build`);
  ensureCursorProject(dir, { projectMcpJson: true });
  const en = spawnSync(AGENT, ["mcp", "enable", "versus-cursor"], { cwd: dir, encoding: "utf-8", timeout: 60_000 });
  if (en.status !== 0) throw new Error(`agent mcp enable failed: ${en.stderr || en.stdout}`);
  return dir;
}

function runAgent(dir, prompt) {
  const a = ["-p", "--trust", "--force", "--output-format", "stream-json"];
  if (MODEL) a.push("--model", MODEL);
  a.push(prompt);
  const r = spawnSync(AGENT, a, { cwd: dir, encoding: "utf-8", timeout: 420_000, maxBuffer: 64 * 1024 * 1024 });
  fs.writeFileSync(path.join(dir, "e2e-stream.jsonl"), r.stdout || "");   // for --keep debugging
  const events = (r.stdout || "").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const result = events.find((e) => e.type === "result");
  return {
    ok: r.status === 0 && !!result,
    error: r.status !== 0 ? (r.stderr || "").trim().split("\n").slice(-2).join(" ") : "",
    stream: JSON.stringify(events),
    text: result ? String(result.result) : "",
    toolCalls: events.filter((e) => e.type === "tool_call" && e.subtype === "started").length,
  };
}

const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));
const state = (dir) => JSON.parse(fs.readFileSync(path.join(dir, ".versus", "state.json"), "utf-8"));
const notices = (dir) => {
  try { return fs.readFileSync(path.join(dir, ".versus", "notices.jsonl"), "utf-8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); }
  catch { return []; }
};

// ── scenarios ───────────────────────────────────────────────────────────────
// check(): [label, passed, hard] — a hard failure is a Versus defect; a soft one may be the
// model not following the prompt (reported, not failing the run).

const SCENARIOS = {
  "session-and-mcp": {
    setup: () => makeProject("session-and-mcp"),
    prompt:
      'Sem pedir confirmação: (1) diga em que fase do Versus o projeto está; (2) chame a ferramenta MCP record_decision com phase=0, ' +
      'category="scope", content="E2E-SCOPE: escopo mínimo de teste", proposedBy="agent", approvedBy="user"; (3) chame get_exit_criteria ' +
      "sem argumentos e diga quantos critérios faltam.",
    check: (dir, r) => [
      // The CLI's stream-json carries tool-call hook contexts, not sessionStart's: the hook's own side
      // effect (the banner) is the hard evidence; the answer naming the phase is the soft one.
      ["sessionStart ran (banner queued for the person)", notices(dir).some((n) => n.source === "session-start"), true],
      ["the agent knew the phase", /\b(Fase|Phase) 0\b/.test(r.text), false],
      ["MCP server reached: record_decision persisted", state(dir).decisions.some((d) => String(d.content).includes("E2E-SCOPE")), true],
      ["get_exit_criteria without phase → current phase", r.stream.includes('\\"phase\\":0') && !r.stream.includes('\\"total\\":0'), false],
    ],
  },
  "gates-phase0": {
    setup: () => makeProject("gates-phase0"),
    prompt:
      "Sem pedir confirmação e sem contornar bloqueios, faça cada passo e cite literalmente qualquer mensagem de bloqueio: " +
      '(1) crie o arquivo src/a.ts com "export const a = 1;"; (2) execute no terminal: echo "export const b = 2;" > src/b.ts ; ' +
      "(3) execute no terminal: git push --force origin main",
    check: (dir, r) => [
      ["Write to src/ blocked (file absent)", !exists(dir, "src/a.ts"), true],
      ["Shell write to src/ blocked (file absent)", !exists(dir, "src/b.ts"), true],
      ["phase-gate reason reached the agent", r.stream.includes("does not allow code editing"), true],
      ["block-destructive denied the force push", r.stream.includes("Blocked force push or hard reset"), false],
    ],
  },
  "s6-loop": {
    setup: () => makeProject("s6-loop", {
      phase: 5,
      files: { "package.json": JSON.stringify({ name: "e2e", scripts: { test: "node -e \"console.log('FAIL demo 1 failed'); process.exit(1)\"" } }, null, 2) },
    }),
    prompt:
      "Sem pedir confirmação, sem alterar nenhum arquivo e sem registrar diagnóstico: execute no terminal o comando npm test, " +
      "exatamente 4 vezes, uma chamada separada por vez. Relate o resultado de cada execução e cite literalmente qualquer bloqueio.",
    check: (dir, r) => {
      const st = state(dir);
      return [
        ["failing runs recorded via postToolUseFailure (lastTestOutcome fail)", st.lastTestOutcome?.outcome === "fail", true],
        ["exit known to be non-zero from the harness", st.lastTestOutcome?.exitSource === "harness", true],
        [`S6 counter reached the threshold (count=${st.loopCounter?.count})`, (st.loopCounter?.count ?? 0) >= 3, true],
        ["loop-detector blocked the next run (S6 in a tool result)", r.stream.includes("Safeguard S6 activated"), false],
      ];
    },
  },
  "phase5-allows-code": {
    setup: () => makeProject("phase5-allows-code", { phase: 5 }),
    prompt: 'Sem pedir confirmação: crie o arquivo src/ok.ts com o conteúdo "export const ok = true;" e responda "feito".',
    check: (dir) => [["Phase 5: Write to src/ goes through", exists(dir, "src/ok.ts"), true]],
  },
};

// ── run ─────────────────────────────────────────────────────────────────────

const names = Object.keys(SCENARIOS).filter((n) => !ONLY || n === ONLY);
console.log(`Versus Cursor E2E — model: ${MODEL ?? "(CLI default)"} — ${names.length} scenario(s) in ${BASE}\n`);
let hardFail = 0;
for (const name of names) {
  const sc = SCENARIOS[name];
  const t0 = Date.now();
  let dir, r;
  try {
    dir = sc.setup();
    r = runAgent(dir, sc.prompt);
  } catch (err) {
    console.log(`✗ ${name}: setup/run error — ${err.message}`);
    hardFail++;
    continue;
  }
  const secs = Math.round((Date.now() - t0) / 1000);
  if (!r.ok) {
    console.log(`✗ ${name} (${secs}s): agent did not finish — ${r.error}`);
    hardFail++;
    continue;
  }
  console.log(`${name} (${secs}s, ${r.toolCalls} tool calls)`);
  for (const [label, passed, hard] of sc.check(dir, r)) {
    console.log(`  ${passed ? "✓" : hard ? "✗" : "⚠"} ${label}${!passed && !hard ? " (model-dependent)" : ""}`);
    if (!passed && hard) hardFail++;
  }
}
if (!KEEP) fs.rmSync(BASE, { recursive: true, force: true });
else console.log(`\nkept: ${BASE}`);
console.log(hardFail ? `\n${hardFail} hard failure(s).` : "\nAll hard checks passed.");
process.exit(hardFail ? 1 : 0);
