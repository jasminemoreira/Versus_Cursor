#!/usr/bin/env node
// MCP stdio mínimo (sem dependências) para o spike.
// Ferramenta spike_bump_rule: reescreve .cursor/rules/versus-state.mdc com um token novo,
// simulando o MCP do Versus atualizando o estado "always applied".

import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const RULE = path.join(ROOT, ".cursor", "rules", "versus-state.mdc");
const LOG = path.join(ROOT, ".spike", "mcp.jsonl");
fs.mkdirSync(path.dirname(LOG), { recursive: true });

const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
const log = (o) => fs.appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");

function bump() {
  const token = "R-" + Math.floor(1000 + Math.random() * 9000);
  fs.writeFileSync(RULE, `---\ndescription: Versus state (spike)\nalwaysApply: true\n---\nSPIKE-RULE-TOKEN: ${token}\n`);
  log({ bump: token });
  return token;
}

// Pedidos servidor→cliente (elicitation) aguardando resposta, por id.
const pending = new Map();
let clientCaps = null;

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  log({ in: msg.method ?? "(response)", id: msg.id, ...(msg.method === "initialize" ? { params: msg.params } : {}), ...(msg.method ? {} : { result: msg.result, error: msg.error }) });
  // resposta do cliente a um pedido nosso
  if (!msg.method && msg.id !== undefined && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
    return;
  }
  if (msg.id === undefined) return; // notificação
  if (msg.method === "initialize") clientCaps = msg.params?.capabilities ?? null;
  if (msg.method === "tools/call" && msg.params?.name === "spike_ask") {
    const supports = !!clientCaps?.elicitation;
    log({ elicitation_supported: supports, clientCaps });
    if (!supports) {
      send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "SPIKE-ELICIT-UNSUPPORTED: o cliente não anunciou a capability elicitation." }] } });
      return;
    }
    const reqId = "elicit-" + Date.now();
    const timer = setTimeout(() => {
      pending.delete(reqId);
      log({ elicit_timeout: reqId });
      send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "SPIKE-ELICIT-TIMEOUT: sem resposta do cliente em 120s." }] } });
    }, 120000);
    pending.set(reqId, (resp) => {
      clearTimeout(timer);
      log({ elicit_response: resp });
      const r = resp.result ?? {};
      send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: `SPIKE-ELICIT-RESULT action=${r.action} content=${JSON.stringify(r.content ?? null)} error=${JSON.stringify(resp.error ?? null)}` }] } });
    });
    send({ jsonrpc: "2.0", id: reqId, method: "elicitation/create", params: {
      message: "Spike Versus: qual opção você escolhe? (teste de elicitation)",
      requestedSchema: {
        type: "object",
        properties: {
          choice: { type: "string", title: "Opção", enum: ["Alfa", "Beta", "Gama"] },
          note: { type: "string", title: "Comentário (opcional)" },
        },
        required: ["choice"],
      },
    } });
    return;
  }
  switch (msg.method) {
    case "initialize":
      send({ jsonrpc: "2.0", id: msg.id, result: {
        protocolVersion: msg.params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "versus-spike", version: "0.0.1" },
      } });
      break;
    case "tools/list":
      send({ jsonrpc: "2.0", id: msg.id, result: { tools: [{
        name: "spike_bump_rule",
        description: "Spike: rewrites the always-applied Versus state rule with a new SPIKE-RULE-TOKEN and returns it.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
      }, {
        name: "spike_ask",
        description: "Spike: asks the human a multiple-choice question through MCP elicitation and returns the answer.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
      }] } });
      break;
    case "tools/call": {
      const token = bump();
      send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: `New SPIKE-RULE-TOKEN written to the rule file: ${token}` }] } });
      break;
    }
    case "ping":
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
      break;
    default:
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
  }
});
