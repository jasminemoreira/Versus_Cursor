# Versus for Cursor

**IACDM (Interactive Adversarial Convergence Development Methodology) orchestrator for Cursor's agent.**

An original methodology created by [Jasmine Moreira](https://github.com/jasminemoreira) that transforms LLMs from reactive code generators into disciplined agents following a structured 8-phase process — from problem discovery to delivery with tests and post-review.

## Why?

AI coding tools share one limitation: **zero internal verification capability**. They generate statistically plausible output without distinguishing correct code from incorrect code. The METR study (2025) showed experienced developers using AI tools were actually **19% slower** — despite believing they were 20% faster.

**The real distinction isn't between tools — it's between process and no process.**

Versus implements the GA/VA (Generative Agent / Verification Agent) model: the AI generates, external agents (automated tests + human operator) verify at discrete **gates**. The gates are enforced by a state machine outside the model — the agent may request advancement, not grant it. Errors are caught at the earliest possible phase, not in production.

## Features

- **8 sequential phases** with verifiable exit criteria — no skipping steps
- **8 safeguards (S0–S7)** against common agent errors (premature convergence, scope creep, blind debugging, reimplementation)
- **Convergence score** (0–100) that gates advancement until the problem is truly understood
- **18 MCP tools** — state, decisions, exit criteria, transitions, phase guidance, meta-iteration (v1→v2) and **`ask_user`**
- **Decisions asked through a form** (`ask_user`, MCP elicitation): the answer comes from you, not from the model — single choice, multiple choice or free text
- **Code blocked in Phases 0–4** — create, edit, delete, and shell writes (`cat > src/…`, `sed -i`, `cp`)
- **Witnessed tests** — a test run counts only when the hook sees it; three failures without a diagnosis block the next run (S6)
- **Stop verification** — in Phases 5+, type-check, lint and tests run before the agent can finish
- **State on every prompt** + an always-applied `.cursor/rules` summary as a backup channel
- **MCP server registered by the extension** — enabled out of the box, no manual approval; health-checked, with a warning to the model and to you if it is down
- **Adversarial critique** with up to 19 specialized lenses — 7 universal + 12 conditional (8 situational, 4 domain transfer); in a pre-registered 12-project experiment, every lens found defects no other lens found
- **Brownfield bootstrap** — take over an existing codebase, Phase 0 runs in delta mode
- **Sidebar** with the methodology state in real time

## How It Works

```
Phase 0: Problem Discovery    → HSA 5-level exploration (score >= 90 to advance)
Phase 1: Architecture         → Define modules, interfaces, patterns
Phase 2: Adversarial Critique → Attack the architecture with up to 19 specialized lenses
Phase 3: Simplification       → Address criticals, simplify (loops with Phase 2)
Phase 4: Convergence Gate     → < 15% structural change, zero criticals (operator decides)
Phase 5: Implementation       → Code the final architecture
Phase 6: Tests                → 100% passing + exploratory testing
Phase 7: Post-Review          → Double-loop learning: evaluate product AND process
```

### Phase 0: Hierarchical Semantic Analysis (HSA)

The most distinctive contribution. Structures problem exploration in 5 levels, each building on the previous:

| Level | Focus | What is sought |
|---|---|---|
| 1. Domain | Universe where the problem exists | Vocabulary, theoretical/technical field, tools, state of the art |
| 2. Problem | What needs to be solved | 5W1H: who, what, when, where, why, how solved today |
| 3. Elements | Parts composing the problem | Components, entities, actors, constraints |
| 4. Processes | How parts relate | Flows, transformations, dependencies, feedback cycles |
| 5. Product | Expected outcome | Deliverables, acceptance criteria, success metrics |

### Context Efficiency

The methodology maximizes `E = I₀/C` (relevant information / total context consumed) through granularization: each session focuses on one module with just its interface signatures, so `C` stays bounded and `I₀` remains a large fraction of it — while in a monolithic session `E` tends to zero as the system grows. (`E` is a conceptual definition, not a measured metric.)

## Quick Start

1. Open your project in Cursor and accept **Trust** (project hooks run only in trusted workspaces).
2. Command Palette (`Ctrl+Shift+P`) → **Versus Cursor: Initialize Project**.
3. **Settings → Customize → MCPs**: `extension-versus-cursor` should be connected (**Versus Cursor: Open MCP Settings** opens it).
4. Open a **new chat** in Agent mode and describe what you want to build — the agent loads the methodology and starts Phase 0.
5. Lost context? Type **`retomar Versus`**.

## Cursor Hooks

Written to `.cursor/hooks.json`, merged with your own hooks (yours are never touched).

| Hook | Event | Function |
|---|---|---|
| **session-start** | `sessionStart` | State + instructions when a chat opens; session banner for you |
| **inject-context** | `beforeSubmitPrompt` | Current state on every prompt (warnings first) |
| **phase-gate** | `preToolUse` (Write/Delete/Shell) | Blocks code changes in Phases 0–4 |
| **block-destructive** | `preToolUse` (Shell) | Blocks `rm -rf` of root/home/parent, DROP/TRUNCATE, force push, `.env` reads |
| **loop-detector** | `preToolUse` (Shell) | Blocks a test run after 3 consecutive failures with no diagnosis (S6) |
| **test-outcome** | `postToolUse` + `postToolUseFailure` (Shell) | Records witnessed test runs and declared checks |
| **mcp-approve** | `beforeMCPExecution` | Lets Versus's own tools run without a manual approval (other servers: your run mode decides) |
| **stop-verify** | `stop` | Type-check, lint and tests before the turn ends (one retry, then it lets the agent stop) |

**Loop detection counts failures, not executions.** Re-running after a named fix is normal debugging, so only a *failed* run accumulates; a passing run or `record_decision(category='diagnosis')` clears the counter. Verification is never blockable: the green run always goes through.

## The 8 Safeguards

| ID | Name | Protects Against |
|---|---|---|
| S0 | Problem Convergence | Advancing without understanding the problem |
| S1 | Anti-Bug | Simplification that introduces bugs |
| S2 | Stopping Criterion | AI deciding when to stop (user's decision) |
| S3 | Premature Convergence | Stopping iteration too early |
| S4 | Explicit Verification | Skipping human validation at gates |
| S5 | Scope Preservation | Scope creep during critique-simplification |
| S6 | Do Not Reimplement | Recreating what already exists |
| S7 | Sequence Discipline | Starting tangential discussions during implementation |

## The GA/VA Model

```
P₀ → G₀ → P₁ → G₁ → ... → Pₙ → Gₙ → delivery
      ↑              ↑                    ↑
  VA evaluates   VA evaluates        VA evaluates
```

- **GA (Generative Agent):** The LLM. Produces artifacts without verification capability.
- **VA-automatic:** Tests, linters, compilers — binary verdict on formalizable properties.
- **VA-human:** The operator — evaluates semantic adequacy, usability, domain correctness.
- **Gate (Gₖ):** Discrete point where progression requires VA approval. Rejection feeds concrete error information back to the GA.

## LLM Compatibility

The methodology needs strict instruction following, reliable MCP tool calling and long-context reasoning. Mechanics verified in Cursor with `composer-2.5` and `grok-4.7-medium`. Use your most capable model for Phases 0–4 (design); the **LLM Switch Point at Phase 4** lets you move to a cheaper one for Phases 5–7 without losing context — everything is persisted in `.versus/state.json` and `specs/`.

## Requirements

| Requirement | Minimum | Why |
|---|---|---|
| **Cursor** | 3.x (verified on 3.32.4) | Hooks, MCP extension API, rules |
| **Node.js** | >= 18 | Runs the hooks and the MCP server |

> **Node.js is mandatory.** Without it the hooks and the MCP server cannot start. Install from [nodejs.org](https://nodejs.org).

## Known Limitations

- The `agent` CLI in `-p` mode does not fire `beforeSubmitPrompt` or `stop`; for the CLI, run **Versus Cursor: Write mcp.json for the CLI** and `agent mcp enable versus-cursor`.
- `sessionStart` fires only when a chat is opened — start a new chat after initializing.
- Cursor imports Claude Code hooks by default; in a project that also has Versus for Claude, Versus Cursor offers to remove Versus Claude's entries so both do not run.

## Companion Extensions

[Versus for Claude](https://github.com/jasminemoreira/Versus-Claude) (Claude Code), [Versus for Qwen](https://github.com/jasminemoreira/Versus-Qwen) (Qwen Code), [Versus for Kimi](https://github.com/jasminemoreira/Versus-Kimi) (Kimi Code) and [Versus for Local Qwen](https://github.com/jasminemoreira/Versus-LocalQwen) (Ollama in VS Code) — same `.versus/state.json` format.

## References

- Source methodology: **[Versus](https://github.com/jasminemoreira/Versus)** — canonical repository with the methodology's theory, history, and evolution.
- Academic paper: **[arxiv:2604.16399](https://arxiv.org/abs/2604.16399)** — formal description of IACDM.

## License

[MIT](LICENSE) — Created by [Jasmine Moreira](https://github.com/jasminemoreira).
