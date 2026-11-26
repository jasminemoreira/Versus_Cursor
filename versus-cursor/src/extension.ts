// Extension Core — lifecycle, component registration
// No files are created in a workspace without a Versus project; everything starts with the
// explicit "Initialize Project" action (or the init_project MCP tool).

import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import { spawnSync } from "child_process";
import { SidebarProvider } from "./views/sidebar";
import { NoticeWatcher } from "./views/notices";
import {
  ensureCursorProject, ensureSpecsReadme, deployBundleFiles, removeClaudeVersusHooks, findClaudeVersusHooks,
  ProjectSetupReport, HOOKS_REL, MCP_REL,
} from "./setup";
import { VERSUS_VERSION } from "./version";
import { mcpServerHealth } from "./cursor/mcp-health";
import { VERSUS_MCP_SERVER } from "./cursor/hooks-config";

let sidebarProvider: SidebarProvider | undefined;
let outputChannel: vscode.OutputChannel;

function log(msg: string) {
  outputChannel?.appendLine(`[Versus Cursor] ${new Date().toISOString()} ${msg}`);
}

/** Node.js runs the hooks and the MCP server: without it nothing works. */
function checkNode(): boolean {
  const r = spawnSync("node", ["--version"], { encoding: "utf-8" });
  if (r.status === 0 && !r.error) return true;
  vscode.window
    .showErrorMessage(
      "Versus Cursor requires **Node.js** (it runs the hooks and the MCP server). Install it and restart Cursor.",
      "Download Node.js"
    )
    .then((a) => { if (a) vscode.env.openExternal(vscode.Uri.parse("https://nodejs.org/en/download")); });
  return false;
}

/** The hooks, the MCP registration and the rule are Cursor features. Elsewhere: warn, don't abort. */
function checkHost(): void {
  if (/cursor/i.test(vscode.env.appName)) return;
  log(`Host is "${vscode.env.appName}", not Cursor.`);
  vscode.window.showWarningMessage(
    `Versus Cursor is running in ${vscode.env.appName}. Its hooks, MCP server and rules are read only by Cursor's agent — ` +
    "here the sidebar works, the methodology enforcement does not."
  );
}

/** Copies the bundles and refreshes the Cursor config; reports problems to the person. */
function setupProject(extensionPath: string, workspacePath: string): ProjectSetupReport {
  const deploy = deployBundleFiles(path.join(extensionPath, "out", "bundle"), workspacePath);
  if (deploy.missing.length) {
    vscode.window.showErrorMessage(
      `Versus Cursor ${VERSUS_VERSION}: ${deploy.missing.length} bundle(s) missing from the extension, NOT deployed to this ` +
      `project: ${deploy.missing.join(", ")}. Their hooks will fail silently. Reinstall the extension.`
    );
  }
  // Without the extension API the project mcp.json is the only way to provide the server.
  const report = ensureCursorProject(workspacePath, { projectMcpJson: wantsProjectMcpJson() || !hasMcpApi() });
  for (const [file, result] of [[HOOKS_REL, report.hooks], [MCP_REL, report.mcp]] as const) {
    if (result === "invalid") {
      vscode.window.showErrorMessage(
        `Versus Cursor: ${file} is not valid JSON, so Versus did not touch it. Fix the file and run "Versus Cursor: Initialize Project" again ` +
        "(an existing project is only refreshed)."
      );
    }
  }
  log(`setup: deployed=[${deploy.deployed.join(",")}] hooks=${report.hooks} mcp=${report.mcp} rule=${report.rule}`);
  if (report.claudeVersusHooks.length) offerClaudeHookRemoval(workspacePath, report.claudeVersusHooks);
  return report;
}

/**
 * Cursor imports Claude Code hooks (.claude/settings*.json) by default, globally. A project that
 * also has Versus Claude would run both sets on every event.
 */
function offerClaudeHookRemoval(workspacePath: string, found: string[]): void {
  log(`Versus Claude hooks in this project: ${found.join("; ")}`);
  vscode.window
    .showWarningMessage(
      `This project also has Versus Claude hooks (${found.join("; ")}). Cursor imports Claude Code hooks, so both would run on ` +
      "every event (double injection, the test suite run twice at each stop). Remove the Versus Claude entries? " +
      "Other Claude hooks are kept; Versus Claude can re-add them if you open the project in Claude Code.",
      "Remove Versus Claude hooks",
      "Keep both"
    )
    .then((a) => {
      if (a !== "Remove Versus Claude hooks") return;
      const n = removeClaudeVersusHooks(workspacePath);
      log(`Removed ${n} Versus Claude hook entr${n === 1 ? "y" : "ies"}.`);
      vscode.window.showInformationMessage(`Versus Cursor: removed ${n} Versus Claude hook entr${n === 1 ? "y" : "ies"}.`);
    });
}

/** Cursor's extension API for MCP servers (absent in VS Code and older Cursor builds). */
function hasMcpApi(): boolean {
  return typeof (vscode as any).cursor?.mcp?.registerServer === "function";
}

/** Write the project .cursor/mcp.json for the CLI (`agent`)? Off by default: the IDE uses the API registration. */
function wantsProjectMcpJson(): boolean {
  return vscode.workspace.getConfiguration("versus-cursor").get<boolean>("writeProjectMcpJson") === true;
}

/** Cursor's own command: opens Cursor Settings on the MCP section (found in Cursor 3.32.4's workbench;
 *  the screen is Settings → Customize → MCPs). */
const OPEN_MCP_SETTINGS: [string, string] = ["aiSettings.action.open", "mcp"];
const MCP_NAG_INTERVAL_MS = 10 * 60_000;
let lastMcpNag = 0;

/**
 * Cursor creates a project's MCP server DISABLED until the person approves it (measured). Without it the
 * methodology has no tools. Checked a little after activation/init (Cursor starts servers with the window)
 * and whenever a new chat starts; at most once per 10 minutes.
 */
function checkMcpServer(workspacePath: string, reason: string): void {
  if (!fs.existsSync(path.join(workspacePath, ".versus", "state.json"))) return;
  if (mcpServerHealth(workspacePath) === "running") return;
  if (Date.now() - lastMcpNag < MCP_NAG_INTERVAL_MS) return;
  lastMcpNag = Date.now();
  log(`MCP server '${VERSUS_MCP_SERVER}' not running (${reason}).`);
  vscode.window
    .showWarningMessage(
      `Versus Cursor: the '${VERSUS_MCP_SERVER}' MCP server is not running, so the methodology has no tools (phase guidance, ` +
      "decisions, questions). In Cursor Settings → Customize → MCPs, check that 'extension-versus-cursor' is connected and on; " +
      "if it is missing, reload the window.",
      "Open MCPs"
    )
    .then((a) => { if (a) vscode.commands.executeCommand(...OPEN_MCP_SETTINGS); });
}

let registeredMcp = false;

/**
 * Registers the project's MCP server through Cursor's extension API.
 *
 * Measured in Cursor 3.32.4: an extension-registered server is listed as `extension-versus-cursor`
 * and starts ENABLED, with its tools; a server from the project's .cursor/mcp.json starts DISABLED
 * until the person approves it. env VERSUS_LAUNCHED_BY tells the server not to write a project
 * mcp.json from init_project (that would be a second, disabled copy). The server picks the project
 * from the window's MCP roots, so a registration shared across windows still serves the right one.
 * Returns false when the API is not there (another host, an older Cursor).
 */
function registerMcpServer(workspacePath: string): boolean {
  const api = (vscode as any).cursor?.mcp;
  if (typeof api?.registerServer !== "function") {
    log("vscode.cursor.mcp.registerServer is not available in this host.");
    return false;
  }
  try {
    if (registeredMcp) api.unregisterServer?.(VERSUS_MCP_SERVER);
    api.registerServer({
      name: VERSUS_MCP_SERVER,
      server: {
        command: "node",
        args: [path.join(workspacePath, ".versus", "server.js"), "--workspace", workspacePath],
        env: { VERSUS_LAUNCHED_BY: "extension" },
      },
    });
    registeredMcp = true;
    log(`MCP server '${VERSUS_MCP_SERVER}' registered through vscode.cursor.mcp.registerServer.`);
    return true;
  } catch (err) {
    log(`registerServer threw ${String(err)}`);
    return false;
  }
}

/** The IDE path, or — without the API — the project mcp.json (written by setupProject), which the person has to enable. */
function provideMcpServer(workspacePath: string): void {
  if (registerMcpServer(workspacePath)) return;
  if (!hasMcpApi()) {
    vscode.window
      .showWarningMessage(
        "Versus Cursor: this Cursor cannot register MCP servers from extensions, so 'versus-cursor' was written to " +
          ".cursor/mcp.json. Turn it on in Cursor Settings → Customize → MCPs.",
        "Open MCPs"
      )
      .then((a) => { if (a) vscode.commands.executeCommand(...OPEN_MCP_SETTINGS); });
  }
}

export function activate(context: vscode.ExtensionContext) {
  outputChannel = vscode.window.createOutputChannel("Versus Cursor");
  context.subscriptions.push(outputChannel);
  log(`Activating extension ${VERSUS_VERSION} in ${vscode.env.appName}...`);

  if (!checkNode()) {
    log("Node.js missing — activation aborted.");
    return;
  }
  checkHost();

  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (!workspaceFolders || workspaceFolders.length === 0) {
    log("No workspace open — activation aborted.");
    return;
  }

  const workspacePath = workspaceFolders[0].uri.fsPath;
  const extensionPath = context.extensionPath;
  log(`Workspace: ${workspacePath}`);

  try {
    // Register TreeView sidebar (read-only — does not create files)
    sidebarProvider = new SidebarProvider(workspacePath);
    const treeView = vscode.window.createTreeView("versus-cursor.phaseView", {
      treeDataProvider: sidebarProvider,
      showCollapseAll: true,
    });
    context.subscriptions.push(treeView);

    context.subscriptions.push(
      vscode.commands.registerCommand("versus-cursor.refreshView", () => {
        sidebarProvider?.refresh();
      })
    );

    // Command: initialize project (the way to create Versus files in the workspace)
    context.subscriptions.push(
      vscode.commands.registerCommand("versus-cursor.initProject", async () => {
        try {
          const { StateEngine } = await import("./state/engine");
          const engine = new StateEngine(workspacePath);
          const existing = engine.getPhaseState();
          if (existing) {
            // An existing project: refresh its bundles and config (the recovery path after
            // fixing an invalid hooks.json/mcp.json).
            setupProject(extensionPath, workspacePath);
            vscode.window.showInformationMessage(
              `Project '${existing.projectName}' already exists (Phase ${existing.currentPhase}). Its Versus files were refreshed.`
            );
            return;
          }

          const name = await vscode.window.showInputBox({ prompt: "Project name", placeHolder: "my-project" });
          if (!name) return;
          const description = await vscode.window.showInputBox({ prompt: "Brief description", placeHolder: "Project description..." });
          if (!description) return;

          engine.initProject(name, description);
          for (const dir of ["domain", "references", "technical", "examples", "design", "models", "datasets", "validation", "competitors"]) {
            fs.mkdirSync(path.join(workspacePath, "specs", dir), { recursive: true });
          }
          ensureSpecsReadme(workspacePath);
          setupProject(extensionPath, workspacePath);

          sidebarProvider?.refresh();
          provideMcpServer(workspacePath);
          setTimeout(() => checkMcpServer(workspacePath, "after init"), 20_000);
          vscode.window.showInformationMessage(
            `Project '${name}' initialized. Phase 0 — Problem Discovery. Tip: type "retomar Versus" in chat anytime to recover methodology context.`
          );
          vscode.window.showInformationMessage(
            "Versus Cursor: open a NEW chat — a chat opened before this step does not get the session start."
          );
          vscode.window
            .showWarningMessage(
              "⚠️ Populate ./specs/ before starting Phase 0 — the AI reads from there. Key dirs: domain, references, technical, examples.",
              "Open specs/"
            )
            .then((action) => {
              if (action === "Open specs/") {
                vscode.commands.executeCommand("revealInExplorer", vscode.Uri.file(path.join(workspacePath, "specs")));
              }
            });
          log("initProject: completed successfully.");
        } catch (err) {
          log(`initProject ERROR: ${String(err)}`);
          vscode.window.showErrorMessage(`Versus Cursor: Error initializing project: ${String(err)}`);
        }
      })
    );

    // Command: the MCP screen (Settings → Customize → MCPs), where 'extension-versus-cursor' lives
    context.subscriptions.push(
      vscode.commands.registerCommand("versus-cursor.openMcpSettings", () => {
        log(`openMcpSettings: server ${mcpServerHealth(workspacePath)}`);
        return vscode.commands.executeCommand(...OPEN_MCP_SETTINGS);
      })
    );

    // Command: project .cursor/mcp.json for the CLI (`agent`), remembered per workspace
    context.subscriptions.push(
      vscode.commands.registerCommand("versus-cursor.writeCliMcpJson", async () => {
        if (!fs.existsSync(path.join(workspacePath, ".versus", "state.json"))) {
          vscode.window.showWarningMessage("Versus Cursor: initialize the project first.");
          return;
        }
        await vscode.workspace.getConfiguration("versus-cursor").update("writeProjectMcpJson", true, vscode.ConfigurationTarget.Workspace);
        const r = ensureCursorProject(workspacePath, { projectMcpJson: true });
        vscode.window.showInformationMessage(
          `Versus Cursor: .cursor/mcp.json ${r.mcp === "invalid" ? "is not valid JSON — not touched" : "has 'versus-cursor' for the CLI"}. ` +
            "In the CLI, approve it once with `agent mcp enable versus-cursor`. In the IDE, keep the project entry OFF " +
            "(Settings → Customize → MCPs) — 'extension-versus-cursor' already serves it."
        );
      })
    );

    // Command: remove Versus Claude hooks Cursor would also run here
    context.subscriptions.push(
      vscode.commands.registerCommand("versus-cursor.removeClaudeHooks", () => {
        const found = findClaudeVersusHooks(workspacePath);
        if (!found.length) {
          vscode.window.showInformationMessage("Versus Cursor: no Versus Claude hooks in this project.");
          return;
        }
        offerClaudeHookRemoval(workspacePath, found);
      })
    );

    // What the hooks need the PERSON to see (session banner, unverified completion, timeouts)
    context.subscriptions.push(new NoticeWatcher(workspacePath, context.workspaceState, log, (n) => {
      // A new chat started (session-start banner): is the MCP server there for it?
      if (n.source === "session-start") setTimeout(() => checkMcpServer(workspacePath, "new chat"), 3_000);
    }));

    // An initialized project: keep bundles and config current with this build (maintenance)
    const statePath = path.join(workspacePath, ".versus", "state.json");
    if (fs.existsSync(statePath)) {
      setupProject(extensionPath, workspacePath);
      provideMcpServer(workspacePath);
      setTimeout(() => checkMcpServer(workspacePath, "after activation"), 20_000);
      log("Existing project detected — bundles and Cursor config refreshed.");
    } else {
      log("No Versus project in this workspace — nothing to do on activation.");
    }

    // A window keeps running the Versus it activated with. Installing a new version does not
    // redeploy .versus/ in already-open windows, so offer the reload that does.
    context.subscriptions.push(
      vscode.extensions.onDidChange(() => {
        const installed = vscode.extensions.getExtension("JasmineMoreira.versus-cursor")?.packageJSON?.version;
        if (installed && installed !== VERSUS_VERSION && fs.existsSync(statePath)) {
          vscode.window
            .showWarningMessage(
              `Versus Cursor ${installed} is installed, but this window is still running ${VERSUS_VERSION}: this ` +
              `project's .versus/ hooks and server stay on ${VERSUS_VERSION} until the window reloads.`,
              "Reload Window"
            )
            .then((a) => { if (a === "Reload Window") vscode.commands.executeCommand("workbench.action.reloadWindow"); });
        }
      })
    );

    log("Activation completed successfully.");
  } catch (err) {
    log(`ACTIVATION ERROR: ${String(err)}`);
    vscode.window.showErrorMessage(`Versus Cursor: Activation error — ${String(err)}`);
  }
}

export function deactivate() {
  sidebarProvider?.dispose();
  if (registeredMcp) {
    try { (vscode as any).cursor?.mcp?.unregisterServer?.(VERSUS_MCP_SERVER); } catch { /* window closing */ }
  }
}
