// Is the versus-cursor MCP server actually running for this project?
//
// Measured in the IDE: Cursor creates a project's MCP server (from .cursor/mcp.json) DISABLED
// until the person approves it (internal `approvedProjectMcpServers`, not reachable from an
// extension). The extension now registers the server through Cursor's API, which starts enabled —
// but the registration can still fail, the person can turn it off, or Node can be missing. Without
// the server the methodology has no tools — no get_phase_guidance, no record_decision, no ask_user —
// and the model only sees the injected state, so it improvises. The server writes a pid file when it starts; hooks and the extension
// check that the process is alive and say so plainly.

import * as fs from "fs";
import * as path from "path";

export const MCP_PID_FILE = "mcp-server.json";

export interface McpServerRecord { pid: number; startedAt: string; version: string }

/** Called by the server at startup. Returns the cleanup to run on exit. */
export function recordServerStart(workspace: string, version: string): () => void {
  const file = path.join(workspace, ".versus", MCP_PID_FILE);
  try {
    if (!fs.existsSync(path.dirname(file))) return () => {};
    const rec: McpServerRecord = { pid: process.pid, startedAt: new Date().toISOString(), version };
    fs.writeFileSync(file, JSON.stringify(rec, null, 2) + "\n");
  } catch {
    return () => {};
  }
  return () => {
    try {
      // Only our own record: another window may have started a newer server since.
      const cur = JSON.parse(fs.readFileSync(file, "utf-8")) as McpServerRecord;
      if (cur.pid === process.pid) fs.unlinkSync(file);
    } catch { /* gone already */ }
  };
}

export type McpHealth = "running" | "not-running";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";   // exists, owned by someone else
  }
}

export function mcpServerHealth(workspace: string): McpHealth {
  try {
    const rec = JSON.parse(fs.readFileSync(path.join(workspace, ".versus", MCP_PID_FILE), "utf-8")) as McpServerRecord;
    return Number.isInteger(rec.pid) && rec.pid > 0 && alive(rec.pid) ? "running" : "not-running";
  } catch {
    return "not-running";
  }
}

/** The line hooks put FIRST in the model's context when the server is down. */
export const MCP_DOWN_WARNING =
  "⚠ [Versus] The versus-cursor MCP server is NOT running, so the methodology tools (get_phase_guidance, " +
  "record_decision, mark_exit_criterion, advance_phase, ask_user) are unavailable. TELL THE USER NOW: open Cursor " +
  "Settings → Customize → MCPs and check that 'extension-versus-cursor' is connected and turned on (if it is missing, " +
  "reload the window; the Versus notification has a button for the MCPs screen), then start a new chat. Do not do " +
  "methodology work (decisions, criteria, phase changes) without the tools, and never edit .versus/state.json by hand.";

// ── which project a server connection is for ─────────────────────────────────

/** file:// URIs of the client's roots → local paths (others ignored). */
export function rootPaths(roots: { uri: string }[]): string[] {
  const out: string[] = [];
  for (const r of roots) {
    try {
      const u = new URL(r.uri);
      if (u.protocol === "file:") out.push(decodeURIComponent(u.pathname.replace(/^\/([A-Za-z]:)/, "$1")));
    } catch { /* not a URI */ }
  }
  return out;
}

/** The root that holds a Versus project, if any. */
export function projectRoot(paths: string[]): string | undefined {
  return paths.find((p) => fs.existsSync(path.join(p, ".versus", "state.json")));
}
