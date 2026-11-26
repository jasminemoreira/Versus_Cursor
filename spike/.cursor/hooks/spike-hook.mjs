#!/usr/bin/env node
// Spike Versus→Cursor: hook instrumentado.
// Uso: node spike-hook.mjs <evento> <origem: cursor|claude>
// Registra payload + ambiente em .spike/log.jsonl e responde com marcadores SPIKE-*
// para testar quais canais chegam ao modelo. Sem dependências.

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const EVENT = process.argv[2] || "unknown";
const SOURCE = process.argv[3] || "cursor";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SPIKE = path.join(ROOT, ".spike");
fs.mkdirSync(SPIKE, { recursive: true });

function readStdin() {
  return new Promise((resolve) => {
    let raw = "";
    const t = setTimeout(() => resolve(raw), 4000);
    process.stdin.setEncoding("utf-8");
    process.stdin.on("data", (c) => (raw += c));
    process.stdin.on("end", () => { clearTimeout(t); resolve(raw); });
    process.stdin.on("error", () => { clearTimeout(t); resolve(raw); });
  });
}

function nextCounter() {
  const f = path.join(SPIKE, "counter");
  let n = 0;
  try { n = parseInt(fs.readFileSync(f, "utf-8"), 10) || 0; } catch {}
  fs.writeFileSync(f, String(n + 1));
  return n + 1;
}

function flag(name, set) {
  const f = path.join(SPIKE, name);
  if (set === true) { fs.writeFileSync(f, "1"); return true; }
  const had = fs.existsSync(f);
  if (set === false && had) fs.rmSync(f);
  return had;
}

// Texto de `len` caracteres com marcadores SPIKE-<label>-AT<k>K-<n> a cada 1000 e um TAIL no fim.
function sized(label, len, n) {
  let s = `SPIKE-${label}-HEAD-${n}\n`;
  let k = 1;
  const filler = "estado versus bloco de teste de tamanho ";
  while (s.length < len - 40) {
    if (s.length >= k * 1000) { s += `\nSPIKE-${label}-AT${k}K-${n}\n`; k++; }
    else s += filler;
  }
  return s + `\nSPIKE-${label}-TAIL-${n}`;
}

const raw = await readStdin();
let payload = null;
try { payload = JSON.parse(raw); } catch {}
const n = nextCounter();
const p = payload || {};
const tag = SOURCE === "claude" ? "CLAUDE-" : "";
const ti = p.tool_input || {};
const str = JSON.stringify(ti) + " " + (p.command || "");

let out = {};

switch (EVENT) {
  // ── formato Cursor ───────────────────────────────────────────────
  case "sessionStart":
    out = { additional_context: `SPIKE-SESSIONSTART-${n}`, env: { SPIKE_ENV: `from-sessionStart-${n}` } };
    break;
  case "beforeSubmitPrompt":
    if (typeof p.prompt === "string" && p.prompt.includes("#followup")) flag("stop-followup", true);
    if (typeof p.prompt === "string" && p.prompt.includes("#claudeblock")) flag("claude-block", true);
    // rodada 2: "#bsp-NNNN" → additional_context de NNNN caracteres com marcadores a cada 1k
    {
      const m = typeof p.prompt === "string" && p.prompt.match(/#bsp-(\d+)/);
      if (m) { out = { continue: true, additional_context: sized("BSPSZ", parseInt(m[1], 10), n) }; break; }
    }
    out = { continue: true, additional_context: `SPIKE-BSP-CTX-${n}` };
    break;
  case "preToolUse": {
    const pathish = JSON.stringify(ti);
    // etapa 0.2: MCP fica sem resposta aqui, para isolar o efeito do beforeMCPExecution
    if (String(p.tool_name || "").startsWith("MCP:")) { out = {}; break; }
    // rodada 2: só bloqueia ferramentas que escrevem (Read de src/blocked/ é liberado)
    if (/^(Write|Delete|Shell)$/.test(p.tool_name || "") && (/blocked/.test(pathish) || /spike-deny-shell/.test(str))) {
      out = { permission: "deny", user_message: `SPIKE-DENY-USER-${n}`, agent_message: `SPIKE-DENY-AGENT-${n}: Versus bloqueou escrita em src/blocked/ (fase 0-4).` };
    } else {
      out = { permission: "allow" };
    }
    break;
  }
  case "beforeMCPExecution":
    // etapa 0.2: allow explícito — dispensa a aprovação manual da ferramenta?
    out = { permission: "allow" };
    break;
  case "beforeShellExecution":
    if (/spike-deny-shell/.test(p.command || "")) {
      out = { permission: "deny", user_message: `SPIKE-SHELLDENY-USER-${n}`, agent_message: `SPIKE-SHELLDENY-AGENT-${n}` };
    } else out = { permission: "allow" };
    break;
  case "postToolUse": {
    const tool = String(p.tool_name || "x").replace(/[^A-Za-z0-9_:]/g, "");
    const sz = str.match(/spike-size-(\d+)/);
    if (sz) {
      out = { additional_context: sized(`SZ${sz[1]}`, parseInt(sz[1], 10), n) };
    } else if (/spike-big/.test(str)) {
      const filler = ("lorem ipsum versus estado bloco ".repeat(40) + "\n");
      let body = `SPIKE-BIG-HEAD-${n}\n`;
      let i = 0;
      while (body.length < 30000) body += `[${i}:${body.length}] ${filler}`, i++;
      // marcadores de posição para medir onde trunca
      body = body.slice(0, 9900) + `\nSPIKE-BIG-AT10K-${n}\n` + body.slice(9900, 19900) + `\nSPIKE-BIG-AT20K-${n}\n` + body.slice(19900) + `\nSPIKE-BIG-TAIL-${n}`;
      out = { additional_context: body };
    } else {
      out = { additional_context: `SPIKE-POST-${tool}-${n}` };
    }
    break;
  }
  case "postToolUseFailure":
    out = { additional_context: `SPIKE-POSTFAIL-${n}` };
    break;
  case "preCompact":
    out = { user_message: `SPIKE-PRECOMPACT-USER-${n}` };
    break;
  case "stop":
    if (flag("stop-followup", false)) {
      out = { followup_message: `SPIKE-STOP-FOLLOWUP-${n}: responda apenas "recebi o followup ${n}".` };
    }
    break;

  // ── formato Claude Code (importado via .claude/settings.json) ─────
  case "SessionStart":
    out = { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: `SPIKE-CLAUDE-SS-${n}` } };
    break;
  case "UserPromptSubmit":
    out = { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: `SPIKE-CLAUDE-UPS-${n}` } };
    break;
  case "PreToolUse":
    if (/blocked/.test(JSON.stringify(ti)) || /spike-deny-shell/.test(str)) {
      out = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `SPIKE-CLAUDE-DENY-${n}` } };
    }
    break;
  case "PostToolUse":
    out = { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: `SPIKE-CLAUDE-POST-${n}` } };
    break;
  case "Stop":
    // rodada 2: formato do stop-verify do Versus_Claude
    if (flag("claude-block", false)) {
      out = { decision: "block", reason: `SPIKE-CLAUDE-STOPBLOCK-${n}: os testes falharam; responda apenas "recebi o bloqueio ${n}".` };
    }
    break;
  case "PreCompact":
  default:
    out = {};
}

const envSubset = Object.fromEntries(
  Object.entries(process.env)
    .filter(([k]) => /^(CURSOR|CLAUDE|SPIKE|VSCODE_CWD|PWD$|SHELL$|OS$|WSL)/.test(k))
    .filter(([k]) => !/TOKEN|SECRET|KEY|PASS|EMAIL|SOCKET/i.test(k))
);
const entry = {
  ts: new Date().toISOString(), n, event: EVENT, source: SOURCE,
  hook_cwd: process.cwd(), platform: process.platform, node: process.version,
  env: envSubset, raw_len: raw.length, parse_ok: payload !== null,
  payload: payload ?? raw.slice(0, 2000),
  response: out,
};
fs.appendFileSync(path.join(SPIKE, "log.jsonl"), JSON.stringify(entry) + "\n");

const text = JSON.stringify(out) + "\n";
fs.writeSync(1, text);
process.exit(0);
