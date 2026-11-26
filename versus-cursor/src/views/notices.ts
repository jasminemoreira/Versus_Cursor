// Shows the PERSON what the hooks queued in .versus/notices.jsonl.
//
// Cursor's stop and sessionStart hooks have no user-only output (Claude Code's systemMessage):
// whatever they print goes to the model, or — for stop — becomes a new user turn. So the hooks
// that need to tell the person something (the session banner, "task completion is unverified",
// "verification timed out") append a line to the notices file, and this watcher shows it.

import * as vscode from "vscode";
import { readNotices, NOTICES_FILE, Notice } from "../cursor/hook-io";

const LAST_SHOWN_KEY = "versus-cursor.lastNoticeShown";
/** The same text from the same source within this window is shown once (stop can fire in bursts). */
const DEDUP_MS = 10_000;

export class NoticeWatcher implements vscode.Disposable {
  private readonly watcher: vscode.FileSystemWatcher;
  private lastShown: string;
  private readonly recent = new Map<string, number>();

  constructor(
    private readonly workspacePath: string,
    private readonly state: vscode.Memento,
    private readonly log: (msg: string) => void,
    private readonly onNotice: (n: Notice) => void = () => {},
  ) {
    // First run in this workspace: start from now — old notices are history, not news.
    this.lastShown = state.get<string>(LAST_SHOWN_KEY) ?? new Date().toISOString();
    this.watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(workspacePath, `.versus/${NOTICES_FILE}`)
    );
    this.watcher.onDidCreate(() => this.check());
    this.watcher.onDidChange(() => this.check());
    // Notices written while the window was closed or reloading.
    this.check();
  }

  check(): void {
    const fresh = readNotices(this.workspacePath, this.lastShown);
    if (!fresh.length) return;
    this.lastShown = fresh[fresh.length - 1].ts;
    void this.state.update(LAST_SHOWN_KEY, this.lastShown);
    for (const n of fresh) {
      this.show(n);
      this.onNotice(n);
    }
  }

  private show(n: Notice): void {
    const key = `${n.source}\u0000${n.text}`;
    const now = Date.now();
    if (now - (this.recent.get(key) ?? 0) < DEDUP_MS) return;
    this.recent.set(key, now);
    this.log(`notice [${n.source}/${n.level}] ${n.text}`);
    if (n.level === "info") vscode.window.showInformationMessage(n.text);
    else vscode.window.showWarningMessage(n.text);
  }

  dispose(): void {
    this.watcher.dispose();
  }
}
