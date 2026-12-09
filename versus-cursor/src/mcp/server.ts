#!/usr/bin/env node

// MCP Server — standalone process (stdio)
// Started by Cursor from .cursor/mcp.json (`node <project>/.versus/server.js --workspace <project>`),
// or manually the same way.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { StateEngine } from "../state/engine";
import { VERSUS_VERSION } from "../version";
import * as fs from "fs";
import * as path from "path";
import { ALL_TOOLS, handleToolCall } from "./tools/index";
import { ASK_USER_TIMEOUT_MS, Elicitor } from "./tools/ask-tools";
import { recordServerStart, rootPaths, projectRoot } from "../cursor/mcp-health";

function getWorkspacePath(): string {
  // Priority: --workspace arg (written by setup) > VERSUS_WORKSPACE env > cwd (Cursor starts
  // project servers in the project root — measured — so cwd is a sound last resort).
  const args = process.argv.slice(2);
  const wsIndex = args.indexOf("--workspace");
  if (wsIndex !== -1 && args[wsIndex + 1]) {
    return args[wsIndex + 1];
  }
  if (process.env.VERSUS_WORKSPACE) {
    return process.env.VERSUS_WORKSPACE;
  }
  return process.cwd();
}

async function main() {
  let workspacePath = getWorkspacePath();
  let engine = new StateEngine(workspacePath);
  engine.load();

  const server = new Server(
    {
      name: "versus-cursor",
      version: VERSUS_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // Asking the user through the protocol instead of through the model (ask_user). The capability
  // is negotiated at initialize, so it is read per call, after the client connected.
  const elicitor: Elicitor = {
    supportsElicitation: () => server.getClientCapabilities()?.elicitation !== undefined,
    // Cast at the adapter: the tool describes its form with a plain object so it stays testable
    // without the SDK; the client validates the schema anyway.
    elicit: (params) =>
      server.elicitInput({ ...params, mode: "form" } as Parameters<typeof server.elicitInput>[0], { timeout: ASK_USER_TIMEOUT_MS }) as ReturnType<Elicitor["elicit"]>,
  };

  // What the client offered, on disk: whether questions reach a person through a form or end
  // up as prose is decided by this negotiation, and the symptom looks the same as a model
  // ignoring its instructions. One file, overwritten each start, in the project's .versus/.
  // Which project is this connection for? The extension registers the server through Cursor's API, whose
  // scope shows as "User" — if that registration were shared across windows, --workspace alone could point a
  // window at another window's project. Cursor's client offers `roots` (the window's folders): the root that
  // holds .versus/state.json wins. Tool calls wait for this to settle.
  let rootsSettled: () => void = () => {};
  const ready = new Promise<void>((r) => { rootsSettled = r; });
  const resolveRoots = async () => {
    try {
      if (!server.getClientCapabilities()?.roots) return;
      const { roots } = await server.listRoots(undefined, { timeout: 5_000 });
      const found = projectRoot(rootPaths(roots));
      if (found && path.resolve(found) !== path.resolve(workspacePath)) {
        process.stderr.write(`[versus] workspace from client roots: ${found} (was ${workspacePath})\n`);
        workspacePath = found;
        engine = new StateEngine(workspacePath);
        engine.load();
      }
    } catch { /* keep --workspace */ } finally {
      rootsSettled();
    }
  };

  server.oninitialized = () => {
    void resolveRoots().then(() => afterInit());
  };
  const afterInit = () => {
    const caps = server.getClientCapabilities() ?? {};
    const info = server.getClientVersion();
    const line = {
      at: new Date().toISOString(),
      client: `${info?.name ?? "unknown"} ${info?.version ?? ""}`.trim(),
      capabilities: Object.keys(caps).sort(),
      askUser: caps.elicitation ? "form (elicitation)" : "fallback: chat / native question tool",
    };
    process.stderr.write(`[versus] ${JSON.stringify(line)}\n`);
    try {
      const dir = path.join(workspacePath, ".versus");
      if (fs.existsSync(dir)) fs.writeFileSync(path.join(dir, "mcp-client.json"), JSON.stringify(line, null, 2) + "\n");
    } catch { /* diagnostics only */ }
    // Liveness record for the hooks and the extension (cursor/mcp-health.ts): "no server" must be
    // visible, not silent. Written for the RESOLVED workspace.
    process.on("exit", recordServerStart(workspacePath, VERSUS_VERSION));
  };

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: ALL_TOOLS };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {
      // Reload state from disk before every call: hooks (test-outcome, loop-detector)
      // run in separate processes and write state.json, so the server's in-memory
      // copy would otherwise be stale — the tests_passing gate reads what the
      // test-outcome hook witnessed. The engine saves after every mutation, so
      // disk is authoritative; reloading only picks up out-of-process writes.
      await ready;
      engine.load();
      const result = await handleToolCall(name, (args ?? {}) as Record<string, unknown>, engine, elicitor);
      return {
        content: [{ type: "text" as const, text: result }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ error: `Internal error: ${String(err)}` }),
          },
        ],
        isError: true,
      };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => process.exit(0));
  process.stdin.on("end", () => process.exit(0));
}

main().catch((err) => {
  process.stderr.write(`Versus MCP Server fatal: ${String(err)}\n`);
  process.exit(1);
});
