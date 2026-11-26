#!/usr/bin/env node

// Layer 6: Destructive command blocker — preToolUse (Shell)
// Blocks rm -rf on root/home/parent, DROP TABLE, force push, .env reads.
// If blocked, the user can run the command manually in a separate terminal.

import { readHookInput, toolCommand, deny, pass } from "../cursor/hook-io";

const MANUAL = "If intentional, run manually in a separate terminal.";

/** Why `command` is refused, or null when it may run. */
export function destructiveReason(command: string): string | null {
  if (!command) return null;

  // Recursive deletion of root, home, or parent directory
  if (/rm\s+(-[a-zA-Z]*f[a-zA-Z]*\s+|(-[a-zA-Z]*\s+)*)(\/|~|\$HOME|\.\.)/.test(command)) {
    return `[Versus] Blocked destructive rm command targeting root, home, or parent directory. ${MANUAL}`;
  }
  // Database destruction
  if (/DROP\s+(TABLE|DATABASE)|TRUNCATE\s+TABLE|DELETE\s+FROM\s+\S+\s*;?\s*$/i.test(command)) {
    return `[Versus] Blocked destructive database command (DROP/TRUNCATE/DELETE without WHERE). ${MANUAL}`;
  }
  // Force pushes and hard resets
  if (/git\s+push\s+.*--force|git\s+push\s+-f\b|git\s+reset\s+--hard\s+(HEAD~|origin)/i.test(command)) {
    return `[Versus] Blocked force push or hard reset. ${MANUAL}`;
  }
  // .env reads (credential exposure)
  if (/(cat|less|head|tail|more|source|grep|sed|awk|bat)\s+\.env\b|echo.*\$\(.*\.env/.test(command)) {
    return "[Versus] Blocked .env file access. Credentials should not be read by the agent. " +
      "If needed, run manually in a separate terminal.";
  }
  return null;
}

async function main() {
  try {
    const reason = destructiveReason(toolCommand(await readHookInput()));
    if (reason) deny(reason);
    pass();
  } catch {
    pass();
  }
}

if (require.main === module) {
  main();
}
