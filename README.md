# Versus for Cursor

**IACDM (Interactive Adversarial Convergence Development Methodology) orchestrator for Cursor's agent.**

An original methodology created by [Jasmine Moreira](https://github.com/jasminemoreira) that transforms LLMs from reactive code generators into disciplined agents following a structured 8-phase process — from problem discovery to delivery with tests and post-review.

Versus for Cursor is the Cursor port of [Versus for Claude](https://github.com/jasminemoreira/Versus-Claude): the same methodology engine, rules and MCP tools, wired to Cursor's own hooks, MCP and rules.

## The Problem: the Verification Gap

In 2025, AI-assisted development reached critical mass. Platforms like Lovable, Cursor, Claude Code, and ChatGPT allow anyone to generate complete applications from natural language. The phenomenon — dubbed *vibe coding* by Andrej Karpathy — transformed the perception of who can build software and how fast.

The empirical data tells a different story:

- **METR study (2025):** in a randomized controlled trial, 16 experienced developers using Cursor Pro with Claude 3.5/3.7 Sonnet predicted AI would make them 24% faster and afterwards believed they had been 20% faster. Measured: they were **19% slower** — a 39-point gap between perception and reality. (Other trials report gains; the paper discusses why they disagree.)
- **CVE-2025-48757 (Lovable):** 10.3% of 1,645 showcase apps (170) exposed sensitive data through misconfigured or absent Row Level Security — 303 endpoints leaking names, emails, payment data, and API keys.
- **Stack Overflow 2025:** the first significant decline in positive sentiment toward AI tools (from over 70% to 60%), even as adoption rose to 84%; only 3% of developers report high trust in AI output accuracy.

**The critical observation:** these problems aren't tool-specific. Lovable uses Claude. Claude Code uses Claude. ChatGPT uses GPT. Cursor uses both. All operate as stochastic generators: `P(token_n | context)`. None of them verify what they produce internally: absent external tool use, semantic verification capability is **zero** in all cases.

The real distinction isn't between tools. It's between two modes of operation:

| Without methodology | With Iterative Convergence |
|---|---|
| `prompt → GA → artifact → delivery` | `design → G₀ → critique → G₁ → ... → Gₙ → delivery` |
| Verification gap open | Discrete gates with VA-automatic and VA-human |
| Errors detected at `t = production` | Errors detected at `t = gate_k` (earliest possible phase) |
| Perception: +20% / Reality: −19% (METR) | Measurable at each gate (concrete feedback) |

**Iterative Convergence was born from this observation:** the quality of AI-assisted software is determined by the process, not the tool.

## Three Core Theses

1. **The quality of AI-assisted software is determined by the quality of the design that precedes code generation**, not by the generative capability of the model.
2. **AI is most productive when operating on granular work units** with explicit scope, documented assumptions, and well-defined interfaces — maximizing the useful-information/context-consumed ratio.
3. **Deep understanding of the problem is a precondition for any technical decision.** Understanding the wrong problem is orders of magnitude more expensive than understanding it slowly.

## The GA/VA Model: External Verification

An LLM (the **Generative Agent**, GA) has no internal function `V(artifact) → {correct, incorrect}`. This is the **verification gap**: the space between what is generated and what is verifiable by the generator itself.

The methodology closes this gap by instituting **external Verification Agents** (VA) at discrete **gates**:

```
P₀ → G₀ → P₁ → G₁ → ... → Pₙ → Gₙ → delivery
      ↑              ↑                    ↑
  VA evaluates   VA evaluates        VA evaluates
  (rejects →     (rejects →          (rejects →
   feedback)      feedback)           feedback)
```

- **VA-automatic:** tests, linters, compilers, type checkers — binary verdict on specific properties.
- **VA-human:** the operator — evaluates semantic adequacy, usability, domain correctness, and properties that escape automatic verification.

**The gate is enforced, not conventional.** Phase advancement is a function that can fail: a state machine external to the model refuses the transition while any exit criterion is unmet or any applicable safeguard is violated. The agent may request advancement; it cannot grant it. Some criteria cannot be satisfied by assertion at all — the architecture, the coverage matrix, and the post-review lessons must exist as files under `specs/`, and *tests passing* is recorded only by the hook that observes the test run.

**Key properties:**
- *Generative invariance:* the methodology doesn't improve the model. It improves the process.
- *Observability:* each gate makes artifact properties observable that would be invisible without external verification.
- *Temporal error localization:* errors are detected at `t = gate_k`, always before delivery.
- *Reconditioning quality:* when a VA rejects an artifact, the feedback constitutes concrete information that conditions the next generation — intuitively superior to the original prompt, though not yet empirically measured.

## The 8 Phases

| # | Phase | Purpose | Principal artifact |
|---|---|---|---|
| 0 | Problem Discovery | Understand domain and problem before any technical solution | Validated document (score ≥90/100) + specs/ populated |
| 1 | Architecture | Define modules, interfaces, and technical contracts | Architecture V1 (~2k tokens) |
| 2 | Adversarial Critique | Attack architecture with up to 19 specialized lenses (7 universal + up to 12 conditional) | Coverage matrix (modules × lenses) |
| 3 | Simplification | Simplify without introducing bugs; generate V(N+1) | Simplified architecture |
| 4 | Convergence Gate | Validate convergence with rigorous criteria | Final approved architecture |
| 5 | Code Implementation | Implement without regression; one module at a time | Functional code |
| 6 | Tests | Test against interfaces; mandatory manual testing | 100% tests passing |
| 7 | Post-Review | Systematic learning; methodology evolution | Lessons + method improvement proposal |

Phases 2-3 form an iterative loop that repeats until convergence. **The stopping criterion belongs to the operator:** structural change below 15% between consecutive versions, zero critical findings, and every important finding resolved or explicitly deferred with rationale. In the paper's validation batch (12 projects of 8–12 modules) the loop ran 2–4 times per project. Phase 7 implements **double-loop learning** (Argyris, 1977): evaluating both the product and the process itself. After Phase 7, the methodology offers **meta-iteration** (v1.0 → v2.0): reset to Phase 0 while preserving all decisions, specs/, and project context as baseline for the next cycle.

## Phase 0: Hierarchical Semantic Analysis (HSA)

Phase 0 is the most distinctive contribution. It formalizes an observation: **understanding the wrong problem is orders of magnitude more expensive than understanding it slowly** (consistent with Boehm's cost-of-change curves).

Each iteration of Phase 0 runs four steps — *collection* (structured questions), *teach-back* (the AI restates the problem in domain language), *confrontation* (the operator corrects it), and *convergence assessment* (a 0–100 score over 10 weighted criteria). The teach-back inverts the direction of agreement bias: instead of the AI confirming it understood, the human judges whether the AI's explanation matches the intended problem. The gate requires a score ≥ 90 **and** explicit operator confirmation — 90 is sufficient; do not aim for 100.

The HSA structures exploration in five levels, each building on the previous:

| Level | Focus | What is sought |
|---|---|---|
| 1. Domain | The universe where the problem exists | Vocabulary, theoretical field, technical field, methodologies, tools, state of the art |
| 2. Problem | What needs to be solved | 5W1H: who, what, when, where, why, how is it solved today |
| 3. Elements | The parts that compose the problem | Components, entities, resources, actors, constraints |
| 4. Processes | How the parts relate | Flows, transformations, dependencies, events, feedback cycles |
| 5. Product | What is expected at the end | Deliverables, acceptance criteria, result format, success metrics |

The hierarchy enforces **epistemic order** (understand the domain before decomposing the problem), **structure-dynamics separation** (elements vs. processes as orthogonal dimensions), and **early shared vocabulary** (terminological ambiguities resolved at the cheapest possible level).

## Adversarial Critique with Specialized Lenses

Phase 2 applies up to 19 specialized lenses, each with its own central question, in three categories. The principle: **a lens is legitimate only if removing it exposes a class of failure that no other lens detects.**

**Universal lenses (7 — always applied):**

| Universal lens | Central question |
|---|---|
| Assumptions | What does this design assume as truth without declaring it? |
| Architectural | Can each module be replaced, removed, or tested in isolation? |
| Implementability | Can I code this module in one session with available context? |
| Scientific | Does every value, formula, and algorithm have a verifiable reference? |
| Security | How would an attacker exploit this surface with minimal effort? |
| Performance | Where are the bottlenecks and what is the asymptotic behavior? |
| Regulatory | Does every normative requirement have traceability to a module? |

**Situational lenses (8 — activated by project context):** Resilience, UI/UX, Migration / Coexistence, Sustainability / Proportionality, Ethical / Human Impact, Process / Workflow, Governance / Accountability, Observability / Operability.

**Domain Transfer lenses (4 — activated by signal detection):** Control Engineering, Game Theory, Linguistics / Grammar, Mechanical Engineering. They import invariants from domains outside software engineering to expose failure classes that software vocabulary cannot name.

Every conditional lens is declared active or inactive with an explicit rationale — a non-activated lens is a documented decision, not a silent omission.

**Validated:** in a pre-registered experiment over twelve projects, every one of the 19 lenses found at least one defect no other lens found; mean overlap across lenses was 11% ([data](https://doi.org/10.5281/zenodo.21908908)). The same experiment found that the *criterion deciding when to apply* a conditional lens is the weak part, and three triggers were rewritten.

**Critical asymmetry:** multiple agents to attack, unified agent to respond, human operator to arbitrate trade-offs. The **coverage matrix** (modules × lenses) supports concentration analysis — a module drawing findings from most lenses is more likely conceptually flawed than locally deficient (redesign, not patches); a lens drawing findings across most modules points to a systemic cause. These readings are heuristics, not thresholds.

## Context Efficiency and Granularization

The operational constraint of current LLMs isn't generation capacity — it's the finite context window. The methodology maximizes:

```
E = I₀ / C
```

Where `E` = context efficiency, `I₀` = relevant information, `C` = total context consumed. In a monolithic system, `E` tends to zero as the system grows. In a granularized system with explicit interfaces, `E` stays high because each interaction provides only the interface signature (compact) and the current module code (relevant).

**The decoupled session cycle:**
- **Design Session** (Phases 0-4): context = domain + constraints → architecture + interfaces
- **Code Session** (Phase 5): context = architecture + module interface → 100% dedicated
- **Test Session** (Phase 6): context = interface + contract → no internal code needed
- **Validation Session:** CI/CD runs tests → AI only invoked for corrections

## The Knowledge Repository (specs/)

The `specs/` directory functions as a persistent external memory that accumulates knowledge across sessions and phases. It addresses both the AI's finite context window and the operator's finite working memory.

Three key properties:
- **Traceability:** every technical decision has a trail in specs/. The rule "never implement an algorithm without a bibliographic reference" prevents code generation based on statistical plausibility.
- **Inter-session persistence:** the operator returning after weeks finds accumulated context. The AI consults specs/ before asking questions.
- **Inter-version transferability:** if the project evolves to v2.0, Phase 0 starts from v1.0's specs/ as baseline. Knowledge is never lost between cycles.

## Anti-Patterns

| # | Anti-pattern | Description |
|---|---|---|
| AP1 | Validation theater | Asking the AI "is this design good?" and accepting the affirmative. Antidote: never ask for validation; ask for refutation. |
| AP2 | Complexity inflation | Adding components when critique reveals fragility. Each iteration must maintain or reduce complexity. |
| AP3 | Monolithic session | Design, code, and tests in a single conversation. Context saturates. One session per phase, one phase per module. |
| AP4 | Implicit assumption | The design works — as long as conditions nobody listed are true. |
| AP5 | VA-human absence | Trusting exclusively in automated tests. Semantic adequacy requires human judgment. |
| AP6 | Phase 0 bypass | Starting with architecture without understanding the problem. Cost: orders of magnitude relative to early discovery. |
| AP7 | Reference-free implementation | Implementing domain algorithms without a bibliographic reference — plausible code with invented parameters. |
| AP8 | Convergence perfectionism | Infinite cycles seeking a "perfect" design. The stopping criterion is the G₄ gate: < 15% structural change, zero criticals, importants resolved or deferred. |
| AP9 | Silent scope creep | Adding features during Phases 2-3 without operator approval. The AI may suggest; never decide. |
| AP10 | Verified-solution bypass | Generating plausible code for a problem that already has an established solution. Antidote: tier assessment per module. |
| AP11 | Implementation drift | Silent divergence between code and `specs/`. Antidote: after each module, ask "where does this implementation diverge from specs/?" — not "is this correct?". |
| AP12 | Scope presence blindness | Passing tests does not prove every module was built. Antidote: a scope inventory before leaving Phase 5. |

## Relation to Existing Methods

| Tradition / Method | Incorporated principle | Adaptation |
|---|---|---|
| Spiral Model (Boehm, 1986) | Iterative cycles with risk analysis | Risk evaluated is design fragility; AI is risk analysis partner |
| Design by Contract (Meyer, 1992) | Pre/post-conditions and invariants | Explicit assumptions and negative scope function as informal contracts |
| Falsificationism (Popper, 1959) | Knowledge advances by refutation | Adversarial critique seeks to refute the design, not validate it |
| Red Teaming (NSA/DARPA) | Dedicated team attacking the system | AI assumes red team role under adversarial prompt |
| Perspective-Based Reading (Basili et al., 1996) | Reviewers read one document from assigned perspectives | Lenses apply the same idea to a single generator rather than to distinct reviewers |
| ATAM (Kazman et al., 2000) | Scenario-based architectural trade-offs | Each critique cycle evaluates trade-offs and forces explicit decisions |
| KISS / YAGNI (XP, Beck 1999) | Simplicity as value | Each iteration must simplify, not complexify |
| TDD (Beck, 2003) | Tests drive design | Adversarial critique functions as "design test" before code |
| ADR (Nygard, 2011) | Decision documentation with context | Documented assumptions and limitations serve equivalent role |

## How Versus Runs Inside Cursor

```
Versus Cursor extension (VSIX)
 ├─ sidebar "Methodology State" + commands
 ├─ registers the MCP server through Cursor's extension API  → "extension-versus-cursor", enabled
 └─ on "Initialize Project" writes, all inside the project:
      .versus/                         state.json + the hook scripts + server.js
      .cursor/hooks.json               Versus entries, merged with your own hooks
      .cursor/rules/versus-state.mdc   always-applied state summary (backup channel)
      specs/                           the knowledge repository

Cursor's agent
 ├─ sessionStart        → state + instructions when a chat opens
 ├─ beforeSubmitPrompt  → current state injected into every prompt
 ├─ preToolUse          → phase-gate (Write/Delete/Shell), block-destructive, loop-detector
 ├─ postToolUse(+Failure) → test-outcome (witnessed test runs, S6 counter, declared checks)
 ├─ beforeMCPExecution  → mcp-approve (Versus tools run without a manual approval)
 ├─ stop                → stop-verify (type-check, lint, tests before "done")
 └─ MCP "versus-cursor" → 18 tools: state, decisions, criteria, transitions, guidance, ask_user
```

| Mechanism | What it does |
|---|---|
| **State injection** | Phase, iteration, pending criteria, warnings and recent decisions reach the model on every prompt (≤ 9.8k characters — Cursor drops larger hook context entirely). |
| **State rule** | `.cursor/rules/versus-state.mdc` (`alwaysApply`) is rewritten on every state change: a short summary that survives even if the per-prompt channel changes. |
| **Phase gate** | In Phases 0–4, creating, editing or deleting code — including through the shell (`cat > src/x`, `sed -i`, `cp`) — is denied, and the reason reaches the model. `specs/`, docs and config stay writable. |
| **`ask_user`** | Every user decision opens a **form** (MCP elicitation): the answer comes from the person, not from the model. Single choice, multiple choice and free text; "Other" always available. |
| **Witnessed tests** | A test run counts only when the hook sees it. Three failures in a row without a recorded diagnosis block the next run (S6). |
| **Stop verification** | In Phases 5+, finishing a turn runs type-check, lint and tests; a failure sends the agent back to work once, with the errors. |
| **Server health** | If the MCP server is not running, the model is told first thing (and stops methodology work), and you get a notification with a button to the MCP settings. |
| **Notices** | Things meant for you, not the model (session banner, unverified completion) appear as editor notifications. |

## LLM Compatibility

The IACDM methodology demands strict instruction following, reliable MCP tool calling, and sustained reasoning across long contexts. Not all models meet these requirements equally.

| Criterion | Why it matters |
|---|---|
| Instruction following | Each phase has detailed behavioral rules (~10–22k characters of guidance). Models that summarize or skip steps break the methodology |
| MCP tool reliability | The methodology relies on 18 tools being called consistently. Models that "narrate" tool calls instead of executing them are incompatible |
| Context window | Phases 0–2 accumulate significant context. Minimum 32k tokens, recommended 128k+ |
| Reasoning depth | Phases 0–4 (design) require architectural analysis, not code generation. Shallow reasoning produces shallow designs |

**Verified in Cursor** (hooks, gates, MCP tools, S6, stop verification — the mechanics, not design quality): `composer-2.5` and `grok-4.7-medium`, through the automated end-to-end suite and the IDE.

**LLM Switch Point at Phase 4.** The architecture is fully validated and persisted in `state.json` + `specs/`, so no context is lost when switching models: use the most capable model you have for Phases 0–4 (design) and a faster/cheaper one for Phases 5–7 if you wish. An architectural error found in Phase 5–6 costs far more than a stronger model in Phases 0–4.

## Requirements

- **Cursor** 3.x (verified on 3.32.4). Works locally and in WSL/remote windows.
- **Node.js** >= 18 — runs the hooks and the MCP server. Without it nothing works.

## Installation

### From Open VSX
[**jmoreira.versus-cursor** on Open VSX](https://open-vsx.org/extension/jmoreira/versus-cursor) — search for **"Versus Cursor"** in Cursor's Extensions view, or:
```bash
cursor --install-extension jmoreira.versus-cursor
```
(A new version can take a while to show up inside Cursor: Cursor's marketplace proxy scans it after Open VSX does.)

### From a VSIX
```bash
cursor --install-extension versus-cursor-<version>.vsix
```
(or Extensions view → `…` → *Install from VSIX…*)

### From Source
```bash
cd versus-cursor
npm install && npm run build
npx @vscode/vsce package --no-dependencies
cursor --install-extension versus-cursor-*.vsix
```

## Quick Start

1. Open your project folder in Cursor and accept **Trust** (Cursor runs project hooks only in trusted workspaces).
2. Command Palette (`Ctrl+Shift+P`) → **Versus Cursor: Initialize Project** → name and description.
3. Check **Settings → Customize → MCPs**: `extension-versus-cursor` should be connected (or run **Versus Cursor: Open MCP Settings**).
4. Open a **new chat** in Agent mode and say what you want to build. The agent loads the methodology and starts Phase 0.
5. Lost context (long chat, summary, model switch)? Type **`retomar Versus`**.

Populate `specs/` (domain, references, technical, examples) before or during Phase 0 — the agent reads from there.

### Commands

| Command | |
|---|---|
| Versus Cursor: Initialize Project | Creates the project (or refreshes the Versus files of an existing one) |
| Versus Cursor: Open MCP Settings | Opens Settings → Customize → MCPs |
| Versus Cursor: Write mcp.json for the CLI | Adds the server to `.cursor/mcp.json` for the `agent` CLI |
| Versus Cursor: Remove Versus Claude hooks | Removes Versus Claude's hooks from `.claude/settings*.json` (see below) |
| Versus Cursor: Refresh Sidebar | |

## Cursor CLI (`agent`)

The project hooks work in the CLI. The MCP server needs a project entry there:

1. Run **Versus Cursor: Write mcp.json for the CLI** once (it is remembered for the workspace).
2. `agent mcp enable versus-cursor` (the CLI asks for approval again whenever the server path changes).

In the IDE keep that project entry **off**: `extension-versus-cursor` already serves the project, and two servers would give the agent every tool twice.

## Known Limitations

- **The CLI in `-p` (print) mode does not fire `beforeSubmitPrompt` or `stop`**: there the state arrives at session start only, and stop verification does not run. `ask_user` forms are declined automatically (the agent is told not to decide for you).
- **`sessionStart` fires only when a chat is opened.** A chat already open when you initialize the project gets the state through the per-prompt injection and the rule, but not the session start.
- **No pre-compaction hook output reaches the model in Cursor.** After a summary/compaction, the per-prompt injection carries the state; `retomar Versus` reloads the rest.
- **The per-prompt injection uses a field Cursor does not document** (`additional_context` on `beforeSubmitPrompt`). It is measured to work on Cursor 3.32.4; the state rule is the fallback if a Cursor update changes it.
- **Projects that also have Versus for Claude:** Cursor imports Claude Code hooks by default (Settings → Agents → Third-Party Imports, global), so both sets would run. Versus Cursor detects this and offers to remove Versus Claude's entries.
- Cloud/background agents run only the repository's command hooks — no `sessionStart`, no MCP hooks — and the extension does not run there.

## Development

```bash
cd versus-cursor
npm install
npm run build        # tsc + esbuild bundles (out/bundle: hooks + MCP server)
npm test             # unit + contract tests (real Cursor payloads in src/test/fixtures/cursor)
npm run test:e2e     # end-to-end against the real Cursor agent (needs the CLI logged in; costs usage)
npm run test:e2e -- --model grok-4.7-medium
```

`PLANO.md` (implementation plan) and `spike/RESULTADOS.md` (what was measured in Cursor before and during the port) record why each mechanism is the way it is; `versus-cursor/CHANGELOG.md` has the details per step.

## Companion Extensions

- **[Versus for Claude](https://github.com/jasminemoreira/Versus-Claude)** — Claude Code.
- **[Versus for Qwen](https://github.com/jasminemoreira/Versus-Qwen)** — Qwen Code.
- **[Versus for Kimi](https://github.com/jasminemoreira/Versus-Kimi)** — Kimi Code.
- **[Versus for Local Qwen](https://github.com/jasminemoreira/Versus-LocalQwen)** — local models served by Ollama in VS Code Agent Mode.

All share the same `.versus/state.json` format. *(The GitHub Copilot build was discontinued in May 2026: without a hook API the gates became advisory.)*

## References

- Source methodology: **[Versus](https://github.com/jasminemoreira/Versus)** — the methodology's theory, history, and evolution.
- Academic paper: **[arxiv:2604.16399](https://arxiv.org/abs/2604.16399)** — formal description of IACDM.

## License

[MIT](LICENSE)

---

*Created by [Jasmine Moreira](https://github.com/jasminemoreira).*

> *"A converged design is not a finished design, but one that is certainly ready to evolve."*
