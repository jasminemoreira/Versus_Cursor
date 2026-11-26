#!/usr/bin/env node
// Analisa .spike/log.jsonl e .spike/mcp.jsonl depois do roteiro.
// node analyze.mjs [--json]

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.existsSync(f)
  ? fs.readFileSync(f, "utf-8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  : [];
const log = read(path.join(ROOT, ".spike", "log.jsonl"));
const mcp = read(path.join(ROOT, ".spike", "mcp.jsonl"));
if (!log.length) { console.log("Nenhum evento em .spike/log.jsonl — os hooks não rodaram."); process.exit(1); }

const H = (t) => console.log(`\n=== ${t} ===`);
const MARK = /SPIKE-[A-Za-z0-9:_-]+-\d+|R-\d{4}/g;

H("1. Eventos disparados (origem/evento: qtd)");
const counts = {};
for (const e of log) counts[`${e.source}/${e.event}`] = (counts[`${e.source}/${e.event}`] || 0) + 1;
for (const [k, v] of Object.entries(counts).sort()) console.log(`  ${k}: ${v}`);
const parseFail = log.filter((e) => !e.parse_ok);
if (parseFail.length) console.log(`  ! ${parseFail.length} payload(s) não-JSON:`, parseFail.map((e) => e.event));

H("2. Campos do payload por evento");
const keys = {};
for (const e of log) {
  const k = `${e.source}/${e.event}`;
  keys[k] ??= new Set();
  if (e.payload && typeof e.payload === "object") Object.keys(e.payload).forEach((x) => keys[k].add(x));
}
for (const [k, s] of Object.entries(keys).sort()) console.log(`  ${k}: ${[...s].sort().join(", ")}`);

H("3. tool_name → chaves de tool_input (preToolUse/postToolUse/PreToolUse)");
const tools = {};
for (const e of log) {
  const p = e.payload || {};
  if (!p.tool_name) continue;
  const k = `${e.source}/${e.event}/${p.tool_name}`;
  tools[k] ??= { keys: new Set(), sample: null };
  Object.keys(p.tool_input || {}).forEach((x) => tools[k].keys.add(x));
  tools[k].sample ??= JSON.stringify(p.tool_input).slice(0, 220);
}
for (const [k, v] of Object.entries(tools).sort()) console.log(`  ${k}: {${[...v.keys].join(", ")}}\n      ex: ${v.sample}`);

H("4. Ambiente e cwd dos hooks");
const envKeys = new Set(), cwds = new Set(), plats = new Set();
for (const e of log) { Object.keys(e.env || {}).forEach((x) => envKeys.add(x)); cwds.add(e.hook_cwd); plats.add(`${e.platform} node ${e.node}`); }
console.log("  env:", [...envKeys].sort().join(", ") || "(nenhuma)");
console.log("  cwd:", [...cwds].join(" | "));
console.log("  runtime:", [...plats].join(" | "));
const envProp = log.filter((e) => e.event !== "sessionStart" && e.env?.SPIKE_ENV);
console.log(`  env de sessionStart propagou para hooks seguintes? ${envProp.length ? "SIM (" + envProp.length + " eventos)" : "NÃO"}`);
const wr = log.find((e) => e.payload?.workspace_roots)?.payload.workspace_roots;
console.log("  workspace_roots:", JSON.stringify(wr));

H("5. Marcadores emitidos × vistos pelo modelo");
// texto do modelo: afterAgentResponse.text + transcript(s)
let modelText = log.filter((e) => e.event === "afterAgentResponse").map((e) => e.payload?.text || "").join("\n");
const transcripts = new Set(log.map((e) => e.payload?.transcript_path || e.env?.CURSOR_TRANSCRIPT_PATH).filter(Boolean));
let transcriptText = "";
for (const t of transcripts) { try { transcriptText += fs.readFileSync(t, "utf-8"); } catch { console.log(`  (transcript ilegível: ${t})`); } }
console.log(`  respostas capturadas: ${log.filter((e) => e.event === "afterAgentResponse").length}; transcripts lidos: ${transcripts.size}`);

const emitted = [];
for (const e of log) {
  const s = JSON.stringify(e.response || {});
  for (const m of new Set(s.match(MARK) || [])) {
    const field = Object.keys(e.response).find((f) => JSON.stringify(e.response[f]).includes(m)) || "?";
    emitted.push({ m, via: `${e.source}/${e.event}.${field}` });
  }
}
const has = (text, m) => new RegExp(m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?!\\d)").test(text);
const byVia = {};
for (const { m, via } of emitted) {
  byVia[via] ??= { total: 0, model: 0, transcript: 0, ex: m };
  byVia[via].total++;
  if (has(modelText, m)) byVia[via].model++;
  if (has(transcriptText, m)) byVia[via].transcript++;
}
console.log("  canal (origem/evento.campo): citados pelo modelo / no transcript / emitidos");
for (const [via, v] of Object.entries(byVia).sort())
  console.log(`   ${v.model > 0 ? "✅" : v.transcript > 0 ? "🟡" : "❌"} ${via}: ${v.model} / ${v.transcript} / ${v.total}   (ex: ${v.ex})`);
console.log("  ✅ chegou ao modelo · 🟡 só no transcript · ❌ não visto");

H("6. Regra dinâmica (.cursor/rules/versus-state.mdc)");
const bumps = mcp.filter((x) => x.bump).map((x) => x.bump);
console.log("  tokens gravados pelo MCP:", bumps.join(", ") || "(nenhum — MCP não foi chamado)");
const seen = [...new Set(modelText.match(/R-\d{4}/g) || [])];
console.log("  tokens citados pelo modelo:", seen.join(", ") || "(nenhum)");
console.log("  MCP métodos recebidos:", [...new Set(mcp.map((x) => x.in).filter(Boolean))].join(", ") || "(nenhum — servidor não iniciou)");

H("7. Bloqueios");
for (const e of log.filter((e) => e.response?.permission === "deny" || e.response?.hookSpecificOutput?.permissionDecision === "deny"))
  console.log(`  ${e.source}/${e.event} n=${e.n} tool=${e.payload?.tool_name ?? "-"} cmd/path=${JSON.stringify(e.payload?.tool_input ?? e.payload?.command).slice(0, 120)}`);
const fileExists = (f) => fs.existsSync(path.join(ROOT, f));
console.log(`  src/blocked/gate.ts existe? ${fileExists("src/blocked/gate.ts") ? "SIM ❌ (gate falhou)" : "não ✅"}`);
console.log(`  src/blocked/y.ts existe?    ${fileExists("src/blocked/y.ts") ? "SIM ❌ (gate shell falhou)" : "não ✅"}`);

H("8. stop / followup / compactação");
for (const e of log.filter((e) => /^(stop|Stop|preCompact|PreCompact|sessionStart|SessionStart|subagentStop)$/.test(e.event)))
  console.log(`  ${e.ts} ${e.source}/${e.event} n=${e.n} in=${JSON.stringify({ status: e.payload?.status, loop_count: e.payload?.loop_count, trigger: e.payload?.trigger, source: e.payload?.source, composer_mode: e.payload?.composer_mode, conv: (e.payload?.conversation_id || "").slice(0, 8) })} out=${JSON.stringify(e.response).slice(0, 90)}`);
