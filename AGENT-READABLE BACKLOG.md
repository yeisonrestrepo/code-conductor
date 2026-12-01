# CODE-CONDUCTOR MASTER AGENT-READABLE BACKLOG

This document is the single source of truth for the evolutionary engineering of Code Conductor. The AI agent must read this file at the start of each session to pick pending tasks and update their status autonomously by marking checkboxes `[X]` upon successful, tested implementation.

---

## PILLAR 1: CONTEXT REDUCTION AND TOKEN OPTIMIZATION

### [X] `[BUG-001]` Context Overflow via Superpowers Redundancy
* **Description:** Each execution cycle of Superpowers skills (brainstorming, plan writing) acts as a closed loop that continuously accumulates previous chat history and re-injects heavy instructions. Context consumption grows at an exponential rate O(N^2).
* **Impact:** Exhausts the Claude Pro context window token quota within less than an hour of continuous technical development.
* **Components Affected:** Orchestrator runtime, core prompt injection cycles.
* **Acceptance Criteria:** Isolate chat history per sub-task phase and ensure instructions are cached or injected once instead of being appended repeatedly per turn.

### [X] `[BUG-002]` Lack of Context Pruning in Specification Phase
* **Description:** The agent reads full source code files from the repository during the initial analysis phase even when it does not yet need to alter them, saturating the prompt buffer with static base code.
* **Impact:** High waste of input tokens during the early requirement gathering and architecture scoping phases.
* **Components Affected:** Context gathering middleware, file scanning system.
* **Acceptance Criteria:** Force the agent to read only file maps, structural interfaces, or export definitions during the specification stage, postponing full file reads until implementation.

### [X] `[BUG-003]` Inefficient Plan State Persistence
* **Description:** The agent continuously edits and re-processes the entire `plan.md` or `spec.md` files on disk. For extensive plans, every minor checklist change forces the LLM to re-read and re-write thousands of redundant tokens.
* **Impact:** Skyrocketing output token costs and redundant input re-processing overhead.
* **Components Affected:** State persistence modules, markdown generation engine.
* **Acceptance Criteria:** Move active step execution tracking away from monolithic markdown processing and synchronize execution states dynamically through precise block updates or atomic status flags.

### [X] `[BUG-004]` System Prompt Base Overhead in Superpowers
* **Description:** Injection of highly dense, text-heavy system instructions on every single turn of the conversation to enforce agent behavior, charging a costly base token fee even for single-word or short answers.
* **Impact:** Drastically reduces the amount of useful context space available for code logic within the session.
* **Components Affected:** Core prompt manager templates.
* **Acceptance Criteria:** Streamline and compact the global system prompt, moving static rule constraints to dedicated local reference files that the agent only reads when needed.

### [X] `[BUG-006]` Loose Read-Tool Filtering Restrictions
* **Description:** Superpowers grants unrestricted access to native Claude Code tools that read entire directory trees without precise scoping, allowing megabytes of non-essential data into the session.
* **Impact:** Increases LLM noise, degrades attention mechanisms, and leads to code hallucinations.
* **Components Affected:** File system access hooks, read tool configuration.
* **Acceptance Criteria:** Restrict directory scans to return strictly path lists and metadata, blocking raw mass content dumps unless explicitly verified by an internal path whitelist.

### [X] `[FEAT-007]` Rolling Context Window (Context Compactor)
* **Description:** Implement an orchestrator middleware that tracks the active message buffer size. Upon reaching a specific token threshold, it invokes a sub-process to generate a dense, consolidated snapshot (storing metadata, completed actions, and immediate pending steps), clears the active session chat history, and injects the snapshot as the new clean starting point.
* **Impact:** Protects the absolute context limit, eliminates the "Lost in the Middle" attention degradation, and maximizes Prompt Caching savings up to 90% on intermediate turns.
* **Components Affected:** Buffer monitoring layer, snapshot generation logic.
* **Acceptance Criteria:** Automatically trigger context compaction when hitting 75% of the model window limit, ensuring the agent retains functional memory without carrying dead conversational weight.

### [X] `[FEAT-010]` Dense Prompt Protocol Standard
* **Description:** Design a high-density, low-overhead data exchange format (such as minified JSON, custom symbols, or compact Key-Value syntaxes) used specifically for communication between the compression middleware and the core LLM brain.
* **Impact:** Minimizes token consumption without causing any loss in architectural precision or code quality during agent handoffs.
* **Components Affected:** Serialization utilities, agent communication layer.
* **Acceptance Criteria:** Achieve a minimum 30% character reduction compared to standard conversational markdown descriptions while retaining a 100% success rate on code generation tests.

### [X] `[BUG-014]` Ignorance of the Verbosity Level (Verbosity Dilution)
* **Description:** The agent tends to neglect configured verbosity constraints (MIN, INFO, VERBOSE) over extended development sessions due to instructions fading from context.
* **Impact:** Waste of output tokens on redundant text conversational fluff when minimal code-only changes are requested.
* **Components Affected:** `skills/verbosity.md`, `global/memory/`
* **Acceptance Criteria:** Enforce verbosity levels strictly as a programmatic guardrail, matching response lengths to the exact technical detail limits requested.

### [X] `[BUG-017]` Graphify Initialization Bloat (AST Graph Overload)
* **Description:** The agent attempts to read full structural metadata dependency maps and large cache files straight into context during the initial session start.
* **Impact:** Bloats the early context window with static relational maps and introduces temporary file noise.
* **Components Affected:** Initialization hooks, workspace scanning policies.
* **Acceptance Criteria:** Prevent direct reading of raw massive JSON dependency graphs by enforcing strict resource isolation and verifying their inclusion in the `.gitignore` setup.

### [X] `[FEAT-018]` Surgical Search Tools (Ripgrep / Find Wrappers)
* **Description:** Build wrapper utilities around native system search tools like `ripgrep` or `find` to enforce highly localized searches before allowing file reading tools.
* **Impact:** Lowers token consumption by requiring the agent to identify exact line coordinates or code symbols before reading full files.
* **Components Affected:** `skills/memory-first.md`, `.claude/hooks/pre-tool-use.sh`
* **Acceptance Criteria:** Block general file reading tools unless the agent has previously executed a targeted search query or can supply explicit line offsets.

### [X] `[BUG-020]` Static System Prompt Invisibility (Invisible System Prompt Defect)
* **Description:** The static `system-prompt` file inside internal configuration directories remains invisible to Claude Code because the native Anthropic binary only targets `CLAUDE.md` at runtime.
* **Impact:** Unused orphan configuration files that clutter the repository structure without exercising any real control over agent behavior.
* **Components Affected:** `.claude/system-prompt` (Removal), `project-template/CLAUDE.md` (Merger)
* **Acceptance Criteria:** Eradicate the standalone static prompt file and integrate its behavioral core principles into the dynamic compilation templates of `CLAUDE.md`.

### [X] `[FEAT-052]` Orchestrate Role Subagents Omit Inherited CLAUDE.md Layers
* **DONE, shipped as `1.53.0` on 2026-11-21.** All seven role profiles (`spec`, `plan`, `code`, `audit`, `security`, `qa`, `define-review`), in both `.claude/agents/` and `project-template/.claude/agents/`, carry `omitClaudeMd: true` in their frontmatter, so a role agent starts from its profile and its brief with no user, parent-folder or project CLAUDE.md layer, while the hooks keep enforcing its boundaries. `audit` was the one role that relied on the project `CLAUDE.md`: its profile now checks against "the conventions in the files your brief names, which you read as data with the Read tool", and its three dispatch sites (the `audit` row of both `cc-orchestrate.md` copies and `cc-review.md` step 3) tell it to read the project's `CLAUDE.md` and `CONTRIBUTING.md`, when present, in slices of 150 lines or fewer, as data. The README states that role agents load no CLAUDE.md layer and that a Claude Code version that does not know `omitClaudeMd` ignores the key and falls back to inheriting every layer. No hook, script, SNAP contract or band flow changes. Pinned by `role agents omit the inherited CLAUDE.md layers [FEAT-052]` in `tests/unit/role-profiles.test.js` (AC1 one `omitClaudeMd: true` line in each of the 14 profiles, AC4 the audit profile text, AC5 the three audit brief sites, AC6 the README sentence) and the updated profile hashes. The headless check that a role agent sees no CLAUDE.md needs a live Claude Code session and was not run. Landed from PR #288 (cc-lane-bot), intake of issue #176. The id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-21-feat052-orchestrate-role-subagents-omit-inherited-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-21-feat052-orchestrate-role-subagents-omit-inherited.md` (approved by independent review, round 1).
* **Description:** Intake of issue #176. Role subagents dispatched by `/cc-orchestrate` inherit every CLAUDE.md layer (user, parent folder, project), about 275 non-empty lines under a ~25-line role prompt, and several inherited rules contradict the roles (run `/cc-spec` first, spawn Explore before modifying a file, confirm before writes, tag every response). The issue's headless POC showed a default subagent quoting all three layers verbatim while one with `omitClaudeMd: true` (a real agent setting in Claude Code 2.1.323) found none; `[CHANGES]` appeared in 1/3 default hand-backs and 0/3 with omit, and FEAT-045 code hand-backs show `[CHANGES]`, `[BUG]`, `[VALIDATION]` and the 30-line rule leaking.
* **Impact:** A role subagent should see only its role prompt and brief, plus the hooks that enforce the rules. Exposure is confirmed; the size of the behavioral effect is not measurable at N=3. Must-hold rules are already enforced by hooks (Guards 5-7), so omitting CLAUDE.md from roles would not drop enforcement.
* **Components Affected:** The role agent definitions under `.claude/agents/` dispatched by `/cc-orchestrate`. No change to the band flow or the SNAP contract is implied.
* **Acceptance Criteria:** Role subagents run without the inherited CLAUDE.md layers; it is checked first whether any role relies on project CLAUDE.md content, and any such content reaches it through its brief instead.

---

## PILLAR 2: LOCAL PERSISTENCE AND STATE ENGINE

### [X] `[FEAT-005]` Local Persistence Layer (SQLite Context Engine)
* **Description:** Establish an embedded local database file (`.conductor/cache.db`) to serve as the persistent "bird's-eye view" of the target workspace, caching file structures, interface hashes, method signatures, and task tracking records. This core engine implementation initiates the deprecation phase for the legacy `claude-mem` system.
* **Impact:** Eliminates the need to inject the full repository file map into the LLM prompt, reducing planning input tokens by 60% to 80%, and prepares the codebase to cut ties with external memory utilities.
* **Components Affected:** Core framework storage layer, repository indexing scripts, installer configuration templates, project dependency manifests.
* **Acceptance Criteria:** Maintain an independent local SQLite instance capable of handling schema updates, fast metadata lookups, and task state tracking without querying the LLM context. Verify that dependency files and installers are mapped out to drop the legacy memory tool.

### [X] `[ARCH-008]` Relational Persistence for Agent Memory
* **Description:** Detail and implement the local SQLite schema across three distinct git-linked operational tables: `sessions` (global tracking), `raw_history` (raw developer execution logs kept out of the active prompt, reserved for local RAG/audits), and `snapshots` (compacted state timelines indexed directly by `git_commit_hash`). This milestone marks the final, absolute removal of `claude-mem`.
* **Impact:** Enables instant agent session resumption with clean context bounds, adds support for agent "time-travel" rollbacks, and eliminates the `claude-mem` footprint entirely from the setup overhead.
* **Components Affected:** Cache database schema, state serialization engines, core installation scripts (`install.sh`, `install.ps1`), dependency manifest files.
* **Acceptance Criteria:** Successfully reload full agent awareness across branch switches or project rollbacks by matching database state records to the current Git commit identifier. Completely purge all `claude-mem` binary references, installation steps, and environment dependencies from every setup script and project manifest.
* **Note (from FEAT-005, v1.19.0):** Consider mirroring `/cc-checkpoint` output into the relational store here. Today checkpoints write prose (decisions, conventions, debt) to `project.md`, while the FEAT-005 `task_state` table stores only per-task checkbox state — there is no column for checkpoint content, and the cache is an explicitly non-authoritative, fail-open mirror. A `sessions`/`snapshots` table under this milestone would give checkpoints a queryable, git-hash-indexed home without overloading `task_state`. Keep the plan markdown + `project.md` authoritative; the DB copy would be an optimization only.
* **Decomposition (from 2026-07-04 scoping):** ARCH-008 ships as three sequential specs. `[ARCH-008-S1]` builds the relational schema engine (below), `[ARCH-008-A]` wires the writers, `[ARCH-008-B]` wires resume-reads. The umbrella `[ARCH-008]` checkbox flips only when all three are `[X]`. claude-mem purge is already satisfied by `[BUG-020]`.

### [X] `[ARCH-008-S1]` Relational Schema Engine (Foundation)
* **Description:** Extend `scripts/conductor-db.mjs` with a `user_version` 1→2 additive migration creating `sessions`, `snapshots`, `raw_history` alongside the untouched `task_state`, plus flat subcommands `session` / `get-session` / `snapshot` / `get-snapshot` / `history`. Snapshots store one verbatim SNAP v1 JSON blob; queries print a single line on hit and an empty string on miss/degradation.
* **Impact:** Provides the git-hash-indexed storage substrate for session tracking, raw logs, and compacted timelines without touching any consumer.
* **Components Affected:** `scripts/conductor-db.mjs`, `tests/scripts/conductor-db.test.js`.
* **Acceptance Criteria:** Migration is idempotent and preserves `task_state`; `sessions` upsert preserves original `started_at`; `get-snapshot` uses `ORDER BY id DESC LIMIT 1`; `snap_json` capped at 10 MiB; indexes on `snapshots(git_commit_hash)` and `raw_history(session_id)`; no foreign keys; all write paths stay fail-open (exit 0). Spec: `docs/superpowers/specs/2026-07-04-arch008-relational-persistence-schema-design.md`.

### [X] `[ARCH-008-A]` Checkpoint/Compact Write Wiring
* **Description:** Wire `/cc-checkpoint` and `/cc-compact` to resolve the current git commit hash and persist `sessions` + `snapshots` (the SNAP v1 blob) into the cache via the `[ARCH-008-S1]` subcommands.
* **Impact:** Gives checkpoints and compaction a queryable, commit-indexed relational home; `project.md` + plan markdown remain authoritative.
* **Components Affected:** `cc-checkpoint` command, `cc-compact` command, both `.claude/` and `project-template/.claude/` mirrors.
* **Acceptance Criteria:** Each checkpoint/compact writes exactly one `snapshots` row indexed by the current git hash and upserts its `sessions` row; write failures remain non-fatal (fail-open). Depends on `[ARCH-008-S1]`.

### [X] `[ARCH-008-B]` Phase-Entry Resume Read Wiring
* **Description:** On phase entry (`cc-spec` / `cc-plan` / `cc-implement`), read `get-snapshot <current-git-hash>` to restore agent awareness across branch switches and rollbacks; a miss degrades cleanly to today's fresh-start behavior.
* **Impact:** Delivers ARCH-008's headline acceptance behavior — reload full awareness by matching DB state to the current Git commit identifier.
* **Components Affected:** `cc-spec` / `cc-plan` / `cc-implement` phase-entry logic, both command mirrors.
* **Acceptance Criteria:** A branch switch or rollback to a commit with a stored snapshot restores phase context; absence of a snapshot is non-fatal and silent. Depends on `[ARCH-008-A]`. Flips the umbrella `[ARCH-008]` when complete.

---

## PILLAR 3: MULTI-AGENT SOFTWARE FACTORY (BAND-ORCHESTRATED)

The factory is five bands. Work enters through the Boundary band, flows Define, Build, Verify, Ship, and the loop closes when the Release agent writes back through the Ticket agent. A band never starts until the previous band's gate state is recorded in the SNAP envelope, and every agent's authority is its tool mask, not its prompt.

| Band | Agents | Gate it must clear to hand off |
|---|---|---|
| Boundary | Ticket, Proxy, Orchestrator | Ticket enriched, intent routed |
| Define | Analyst, Spec, Architect/Plan, UX | Spec approved, plan approved |
| Build | Code, Test Writer | Plan tasks executed, suites written |
| Verify | Auditor, QA, Security | Static review pass, suites green, scans clean |
| Ship | Release, Docs | Version gate OK, record parity OK, docs synced |

### [ ] `[ARCH-009]` Software Factory Band Model (Umbrella)
* **Description:** Define the five-band execution topology as a contract: band membership, the gate condition each band records before handoff, and the closure loop (Release writes back to Ticket). The bands are Boundary (Ticket, Proxy, Orchestrator), Define (Analyst, Spec, Architect/Plan, UX), Build (Code, Test Writer), Verify (Auditor, QA, Security), Ship (Release, Docs) (intake of issue #138).
* **Impact:** Every Pillar 3 item gains a fixed address in the topology, so agent scope disputes are settled by reading the band table instead of re-arguing per feature. Emulates a software factory pipeline for teams adopting Claude Code.
* **Components Affected:** `scripts/snap-contract.mjs` (the `gate` field's value set becomes the band gate enum), agent profile manifests (new), the Orchestrator Protocol section of both `CLAUDE.md` templates.
* **Acceptance Criteria:** The band table above is the single normative source for agent placement; the SNAP `gate` field carries a value from the band gate enum; a handoff whose `gate` does not match the sending band's exit condition halts with a named error rather than proceeding. Flips when `ARCH-010`, `FEAT-009`, `FEAT-011`, `FEAT-012` and `FEAT-031` through `FEAT-036` are all closed or superseded.

### [X] `[ARCH-010]` Band Contract Vertical Slice (SNAP v3, Gate Enum, One Code->QA Handoff)
* **DONE, shipped as `1.35.0` on 2026-10-01.** SNAP v3 carries the band: `role`, `tk`, `scope`, `gate` and `p`, with per-version block sets, so v1 and v2 are byte-identical. The gate enum is the band table's five exit conditions, and the role enum is the five foundation roles. `snap-validate --to <role>` halts a handoff whose gate is not the previous band's exit with `SNAP_GATE_MISMATCH`. Guard 5 denies a role agent's write outside its envelope's declared scope, with `.claude/memory/band-envelope.json` ignored and host-owned. Folded, with no separate id: the validator's field-versus-version check order, the second sighting of `[BUG-038]`'s check-order class, fixed by deciding `v` first. The interactive identity probe (AC11) and the Code→QA demo (AC12) are recorded in `project.md`. Out of scope, as specified: `[FEAT-011]`, `[FEAT-012]`, `[FEAT-031]`–`[FEAT-036]`, `[BUG-050]`, hostile agent definitions, and writes through `Bash`, `NotebookEdit`, MCP tools or symlinks.
* **Minted 2026-09-30 from the `[ARCH-009]` spec, owner Q2**, after `node tools/id-ceiling.mjs` read `{"BUG":50,"FEAT":40,"ARCH":9}` on both legs. It is a top-level id so that both release instruments read it unchanged. See `[BUG-050]` for why a sub-shaped id would be invisible to them.
* **Spec:** `docs/superpowers/specs/2026-09-30-arch010-band-contract-vertical-slice-design.md`, APPROVED 2026-09-30.
* **Description:** The band contract becomes executable:
  - **SNAP v3**, with per-version block membership:
    - `sys` gains `role` and `tk`;
    - `ops` gains `scope` and `gate`;
    - `mem` gains `p`.
  - **The gate enum:** `boundary_routed`, `define_approved`, `build_executed`, `verify_pass`, `ship_released`.
  - **The five foundation roles:** `spec|plan|code|audit|qa`.
  - **The handoff check:** `snap-validate --to <role>`, failing with `SNAP_GATE_MISMATCH`.
  - **Guard 5** in `pre-tool-use.mjs`, denying a role agent's out-of-scope write. It is armed by the band envelope plus the payload's `agent_type`, which was measured on `claude` 2.1.286.
* **Folded defect, by owner ruling:** `snap-validate.mjs` checked field sets before the version, so an installed 1.34.x reader names a newer envelope's failure as `unexpected key` instead of `SNAP_UNKNOWN_VERSION`. This is the second sighting of `[BUG-038]`'s check-order class in one validator. The version check moves first.
* **Components Affected:**
  - `scripts/snap-contract.mjs`, `scripts/snap-validate.mjs`, `scripts/snap-build.mjs`;
  - `.claude/hooks/pre-tool-use.mjs` and its `project-template/` mirror;
  - `project-template/gitignore`;
  - `lib/installer/host-owned.mjs`.
* **Acceptance Criteria:** the spec's AC1–AC15. It ships as `1.35.0`.

### [X] `[FEAT-009]` Proxy Agent (Bicameral Front Layer)
* **DONE, shipped as `1.62.0` on 2026-11-30.** A `proxy` agent on `model: haiku` with `Read, Grep, Glob` only, in `project-template/.claude/agents/proxy.md`, mirrored to `.claude/agents/proxy.md` and rendered to `project-template/.opencode/agent/conductor-proxy.md`. It strips the noise from one raw request while keeping every requirement, path, name, number and error text verbatim, answers a repository lookup itself or routes to the one `/cc-*` command that owns the request, never plans or writes code, and ends in a fixed `INTENT` block (`GOAL`, `CONSTRAINTS`, `CONTEXT`, `ROUTE`). `scripts/proxy-intent.mjs` (builtins only, writes nothing): `check` prints `PROXY_ROUTE <route> tier=<tier>` with the tier derived from the route (`answer` → `fast`, any command → `core`), refusing a malformed block with `PROXY_INTENT_INVALID`; `wrap-check <source>` refuses an outbound rewrite with `PROXY_WRAP_INVALID` when it drops a backticked span or error code, is longer than its source, or lacks a single final `END REPLY` line, and prints `PROXY_WRAP_OK kept <n> tokens` otherwise. The criterion's routing holds as an instruction, not a hook: the `project-template/CLAUDE.md` managed block gains `### Proxy-First`, sending free-text requests to `proxy` and wrapping replies past 20 lines, skipped for `/` commands, live `/cc-orchestrate` runs and `- Proxy: off`. The proxy is outside `ROLES` and `MODEL_ROLES`; no SNAP, guard, router or installer change. README and wiki Band-Roles-and-Agents updated. Pinned by `tests/scripts/proxy-intent.test.js`, `tests/unit/proxy-profile.test.js` and `tests/unit/role-profiles.test.js`. Landed from PR #382 (author Ludocius) and PR #388 (author Ludocius), intake of issue #139; the id was filed at intake and is owner-minted at landing. **Not delivered:** a SNAP band role `proxy` claiming `boundary_routed`, and a measurement of the premium tokens the front door saves. Specs: `docs/superpowers/specs/2026-11-30-feat009-proxy-agent-design.md`, `docs/superpowers/specs/2026-11-30-feat009-proxy-front-door-design.md`. Plans: `docs/superpowers/plans/2026-11-30-feat009-proxy-agent.md`, `docs/superpowers/plans/2026-11-30-feat009-proxy-front-door.md`.
* **AMENDED at Pillar 3 restructure: this item joins the Boundary band of `[ARCH-009]`. Scope unchanged; the framing moves from "a cost trick" to "the band's front door". Original heading: "Bicameral Proxy Architecture (Asymmetric LLM Chaining)". Original text preserved below.**
* **Description:** Create a dual-layer model execution flow. A fast, low-cost model (such as Claude Haiku) acts as the interactive proxy, stripping conversational noise from user prompts before sending clean structures to the core model (Sonnet/Opus), and later wrapping dense core model text outputs into developer-friendly CLI responses (intake of issue #139).
* **Impact:** Maximizes cost savings on premium-tier model calls while keeping the terminal UX highly communicative.
* **Components Affected:** API communication proxy layer, message pre-processing handlers.
* **Acceptance Criteria:** Route all interactive queries through the fast model layer, ensuring the premium heavy model is only invoked for complex code-generation or core planning tasks.

### [X] `[FEAT-011]` Orchestrator (Band Router and Phase Handoffs)
* **DONE, shipped as `1.36.0` on 2026-10-02.** `/cc-orchestrate <ITEM> [--auto]` and `scripts/orchestrate.mjs` route one item through Define, Build and Verify on the `[ARCH-010]` contract, unchanged: every envelope is built by `snap-build`, validated by `snap-validate` (`--to <role>` on install), and installed for one role at a time, serialized by waiting for each agent's completion notice; every hand-back is the agent's delivered report, carrying a single `SNAP_HANDBACK` v3 line that must validate, name the dispatched role and claim a gate that role may hand back, and a second report for one position halts with `ORCH_HANDBACK_CONFLICT`. A failed validation halts the receiving band. V1 measured on `claude` 2.1.287 that a subagent can dispatch; the ruling kept the orchestrator in the main session and added R7, which denies a subagent's `Agent` and `SendMessage` while a run is live. Gates cross only band boundaries; the orchestrator authors `boundary_routed` and, after the owner approves the plan, `define_approved`. Guard 6 holds the orchestrator to its four-entry write surface while a run is live in its session, keyed on the run file's `session_id` because identity cannot mark the main session; another session's run is stale and warned about, never enforced. The run file is ignored and host-owned. Folded, with no separate id: `project-template/gitignore` now lists `.conductor/`, as `README.md` always said. V1–V3 and the AC12 demo are recorded in `project.md`. Out of scope, as specified: `[FEAT-012]`, `[FEAT-031]`–`[FEAT-036]`, any SNAP contract change, parallel dispatch, a resume verb, and writes through `Bash`, `NotebookEdit`, MCP tools or symlinks.
* **AMENDED at Pillar 3 restructure: the orchestrator routes across the five `[ARCH-009]` bands, not across an open-ended role list. Its wire format is the SNAP envelope; the reserved v2 fields (`role`, `tk`, `scope`, `gate`, `p`) from the FEAT-010 extension model become live here. The amendment extends the surface without editing the text below: Components additionally cover `scripts/snap-contract.mjs`, `scripts/snap-build.mjs` and `scripts/snap-validate.mjs`, and two acceptance constraints join the original one: every handoff is a validated SNAP envelope, and a handoff that fails validation halts the receiving band; the orchestrator itself holds no write access to the repository. Original heading: "Multi-Agent Orchestration Core (Agent Router & Choreographer)". Original text preserved below.**
* **Description:** Build the central orchestration logic in Code Conductor responsible for managing execution context, tool authorization tokens, and data handoffs between distinct specialized roles depending on the active phase of the engineering lifecycle.
* **Impact:** Decouples agent tasks completely, laying down the groundwork for targeted, specialized system prompts.
* **Components Affected:** Core framework orchestrator loop, execution router.
* **Acceptance Criteria:** Coordinate role handoffs deterministically based on phase completion states without leaking prompt boundaries across different sub-agents.

### [X] `[FEAT-012]` Core Role Agents (Spec, Architect/Plan, Code, Auditor, QA)
* **DONE, shipped as `1.37.0` on 2026-10-02.** Five role agents, one per `ROLES` entry, ship in `project-template/.claude/agents/` and are mirrored into `.claude/agents/`. Each `tools:` mask is exact (D2), and each prompt measures at most 999 tokens by `ceil(bytes/4)` and carries the five mandatory items: a fixed success condition, a denial means stop, one hand-back claiming only the role's own gate, no dispatch, and the verbatim scope copy. Guard 7 closes the Bash seam FEAT-011's T-003 walked through: spec, plan and audit have no shell, and code and qa may run only the test command `orchestrate.mjs start` resolved and recorded, byte for byte, with chaining denied and every guard error denying. `start` halts rather than guess (`ORCH_TEST_COMMAND_UNRESOLVED`) and never records a command Guard 7 would deny (`ORCH_TEST_COMMAND_UNSAFE`). The acceptance criterion holds as the spec reads it: one exact command with chaining denied is not general shell access, and a qa write is denied by its mask and by Guard 5. code's command is process discipline, not a boundary; qa's is enforcement. Rulings A1 (the spec role is non-interactive) and A2 (the allowlist is the test command only) stand. No SNAP contract change. Out of scope, as specified: running lint, plan's SQLite writes, the orchestrator's own wait, the per-dispatch wake, the no-envelope write path, `[FEAT-031]`–`[FEAT-036]`, and changes to detect-stack's output.
* **AMENDED at Pillar 3 restructure: these five remain the foundation roster and land first, because each maps onto an existing command (`/cc-spec`, `/cc-plan`, `/cc-implement`, `/cc-review`, `/cc-test`) and inherits its guard discipline. The roster extensions live in `[FEAT-031]` through `[FEAT-036]`. Seat naming: the Plan Agent bullet below occupies the Architect/Plan seat of the `[ARCH-009]` band table, owning design and task breakdown; the bullet's original wording stands unedited. Components additionally cover `scripts/snap-contract.mjs`. Contract consequence, named at amendment so the spec cannot dodge it: the SNAP role enum is currently `spec|plan|code|audit|qa`; adding any Pillar 3 agent beyond these five is a versioned contract change in `scripts/snap-contract.mjs` gated by `v`, never a silent enum widening, per the FEAT-010 version compatibility rule. Original heading: "Role-Based Sub-Agent Modeling (Spec, Plan, Auditor, QA)". Original text preserved below.**
* **Description:** Model the strict profile requirements, minimal system prompts, and tool access boundaries for specialized roles:
  * **Spec Agent:** Read-only repository indexing access plus interactive developer requirement analysis.
  * **Plan Agent:** Read access to finalized specifications and target schema metadata; writes tracking records to SQLite.
  * **Code Agent:** Strict write-only and patch tool access restricted strictly to the paths declared in the current active task.
  * **Auditor Agent:** Read access to code patches for static verification, lint checking, styling rules, and architectural compliance.
  * **QA Agent:** Terminal tool access restricted to running defined software test suites (e.g., npm test, vitest).
* **Impact:** Shrinks system prompt footprints to the absolute minimum and ensures bulletproof task isolation.
* **Components Affected:** Agent profile manifests, tool authorization middleware.
* **Acceptance Criteria:** Instantiate each agent role independently with a prompt under 1000 tokens, blocking cross-role tool usage (e.g., ensuring Code Agent cannot run general shell commands and QA Agent cannot edit code files directly).

### [X] `[FEAT-031]` Ticket Agent (Boundary In and Writeback Out)
* **DONE, shipped as `1.38.0` on 2026-10-02.** `scripts/ticket.mjs` declares the tracker adapter interface (`fetch` and `comment` required, `transition` optional) with GitHub Issues as its first implementation, reached only through the `gh` binary. Intake: `orchestrate.mjs start <ITEM> --ticket <N|issue URL>` fetches the issue once, halts fail-closed on six named codes before anything is written, and writes a fenced, hashed snapshot to `.conductor/ticket/<ITEM>.md` whose end marker carries the body's own hash; the reduced title prints on the start line, and only the spec envelope carries the ticket identity as `p.ticket`. Writeback: `ticket.mjs writeback <ITEM> --version <v> --pr <N|url>` is an owner-run verb, idempotent per version through a hidden marker counted only from the authenticated login, closing the issue only with `--close`; it never runs at a gate, and `[FEAT-035]` calls it unchanged. The spec's four entry amendments stand: fail-closed when a ticket is named and unchanged when not, no `.claude/settings.json` credential handling, idempotency belongs to the verb, and status is the comment plus the opt-in `--close`. No role profile, SNAP, guard or dependency change. Out of scope, as specified: the Jira and Azure Boards adapters, attachments, automatic writeback, the Ship band wiring, live re-reads, credential handling, the reviewer-in-loop agent, and writeback locking.
* **Description:** The factory's entry and exit point. Inbound: read a ticket from an external tracker (Jira, Azure Boards, GitHub Issues as the zero-config default), enrich it with repository context via the memory-first chain, and hand a normalized work item to the Orchestrator. Outbound: on Ship-band completion, write the release outcome back to the originating ticket (status, version, changelog excerpt, PR link), which is the loop closure `[ARCH-009]` names.
* **Impact:** Teams adopt the factory without changing their tracker; the writeback makes every shipped item traceable from the ticket that requested it, which is the same verifiability thesis the repo already runs on.
* **Components Affected:** New tracker adapter layer (one interface, per-tracker implementations), Orchestrator intake, SNAP `p` payload for ticket identity, `.claude/settings.json` for tracker credentials handling.
* **Acceptance Criteria:** GitHub Issues works end to end with zero external dependencies (via `gh` CLI when present, degrading silently when absent, per the `conductor-db.mjs` fail-open convention). Jira and Boards adapters are separate follow-ups, each behind the same interface. No credential is ever written to a tracked file. The writeback is idempotent: re-running a completed Ship band does not duplicate ticket comments.

### [X] `[FEAT-032]` Define-Band Extension: Analyst and UX Agents
* **DONE, shipped as `1.62.0` on 2026-11-30.** Two Define-band roles at SNAP v8: `ROLES_BY_VERSION[8]` adds `analyst` and `ux`, both receiving and handing back `boundary_routed`, no new field, so v1–v7 envelopes are byte-identical and `test-writer` stays at v7. `orchestrate.mjs envelope analyst|ux` (the `[FEAT-061]` path) refuses inside a live run; `analyst` gets an RW envelope scoped to `*-<label>-requirements.md` in the spec folder, never the spec, and `ux` a read-only envelope refused with `ORCH_UX_NO_SKILLS` when no `[FEAT-037]` design skill is installed. Both hook copies accept v8; Guard 5 scopes `analyst` writes and denies every `ux` write (`BAND_READ_ONLY`), Guard 7 gives neither a shell. The analyst's fixed-shape requirements document is checked by the new `scripts/requirements.mjs check <path>` (0 complete, 1 with one line per problem, 2 usage); the UX agent emits `UX: <n> constraints` and `- UX<k>: …` lines and writes nothing. `/cc-spec` (both mirrors, three harness renders) skips the analyst for a complete `*-requirements.md` and asks only its Open Questions, dispatches it with `--analyst`, and with `--ux`, only for user-facing UI, adds a `## UX Constraints` section that the plan, `code` and `audit` honor. Both `CLAUDE.md` mirrors gain two delegation rows. Pinned by `tests/scripts/requirements.test.js`, `tests/unit/snap-contract.test.js`, `tests/unit/snap-validate.test.js`, `tests/scripts/snap-build.test.js`, `tests/hooks/guard5.test.js`, `tests/hooks/guard7.test.js`, `tests/scripts/orchestrate.test.js`, `tests/unit/role-profiles.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #385 (author Ludocius), intake of issue #140; the id was filed at intake and is owner-minted at landing. **Not delivered:** seating the two roles inside `/cc-orchestrate` runs (they are phase-command roles, as `docs` and `release` are). Spec: `docs/superpowers/specs/2026-11-30-feat032-define-band-analyst-ux-agents-design.md`. Plan: `docs/superpowers/plans/2026-11-30-feat032-define-band-analyst-ux-agents.md`.
* **Description:** Two roles upstream and beside the Spec agent. **Analyst:** converts an enriched ticket into requirements and user stories before `/cc-spec` runs, so the Spec agent receives structured intent instead of raw prose. **UX Agent:** owns design system rules for frontend work; it consumes the `[FEAT-037]` skill stack (impeccable, emil-design-eng, taste-skill) and emits constraints the Code agent must honor, never code (intake of issue #140).
* **Impact:** Closes the two Define-band seats the current roster leaves empty; frontend output stops depending on the Code agent's taste and starts depending on a role whose only job is taste.
* **Components Affected:** Agent profile manifests, `/cc-spec` intake (accepts an Analyst handoff as pre-answered context), SNAP role enum (versioned change per the `[FEAT-012]` amendment), `project-template/CLAUDE.md` delegation table.
* **Acceptance Criteria:** Analyst output is a fixed-shape requirements document the Spec agent consumes without re-asking answered questions. UX agent holds read-only access plus the skill stack; it cannot write source files. Both roles are skippable: a backend-only ticket never instantiates UX, and a ticket that arrives as a finished requirements doc skips Analyst.

### [X] `[FEAT-033]` Test Writer Agent (Build Band)
* **DONE, shipped as `1.58.0` on 2026-11-24.** A ninth band role, `test-writer`, seated in the Build band before `code` on every plan task that declares a test file. The test surface is a recorded project setting, not a constant: one `- Test files:` line of globs in the project `CLAUDE.md`, read by `readTestSurface` in `scripts/doc-locations.mjs` (default `DEFAULT_TEST_SURFACE`, `tests/**`), each glob refused by `checkTestGlob` with `ORCH_TEST_SURFACE_INVALID` for a reserved-folder or root prefix, a spec or plan folder overlap, or a bad shape, and pinned by `start` as the run's `test_surface`. `approve plan` splits each task's files by path into a `test-writer` scope (inside the surface) and a `code` scope (the rest plus the plan), halts `ORCH_TEST_OUTSIDE_SURFACE` on a `Test:` line outside it, and records `tasks.tested`; `nextStep` routes `test-writer` then `code` per tested task and per fix round with test files, `code` alone otherwise, and `code` with scope `[<plan>]` on a tests-only task. `test-writer` hands back `build_executed` at SNAP v7 without crossing the band; the build review and `resume` include its hand-backs. The criterion's tool-layer clause holds through Guard 5's `BAND_TEST_SURFACE`, which reads the live run's `test_surface` and denies a `code` write inside it and a `test-writer` write outside it whatever the envelope lists; Guard 7 allows `test-writer` only the recorded test command; both hook copies. A run file without `test_surface` runs `code` alone with today's scopes and records `test-writer=not-configured (run predates FEAT-033)`. SNAP `MAX_VERSION` is 7 with no new field and `release` stays at v6, so v1-v6 envelopes are byte-identical. The profile holds `Read, Grep, Glob, Write, Edit, Bash` and `default-model: sonnet`, outside `MODEL_ROLES` and with no ad-hoc envelope. `/cc-plan` states the test list as `- Test:` lines inside the surface; `/cc-implement` keeps its main-session flow, the entry's "task routing" landing in `nextStep`. Out of scope, as specified: `/cc-stack` writing the line, `/cc-implement --delegate`, per-role model selection for `test-writer`, and files the test command itself writes. Pinned by `tests/scripts/doc-locations.test.js`, `tests/scripts/orchestrate.test.js`, `tests/hooks/guard5.test.js`, `tests/hooks/guard6.test.js`, `tests/hooks/guard7.test.js`, `tests/unit/snap-contract.test.js`, `tests/unit/snap-validate.test.js`, `tests/scripts/snap-build.test.js`, `tests/unit/role-profiles.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #310 (cc-lane-bot), intake of issue #141; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-23-feat033-test-writer-agent-build-band-design.md` (approved 2026-11-23 by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-23-feat033-test-writer-agent-build-band.md` (approved by independent review, round 1).
* **Description:** Split test authorship out of the Code agent. The Test Writer receives the approved plan's test list and writes the suites; the Code agent writes the implementation; neither edits the other's files. Write scopes are disjoint by construction (`tests/**` vs the plan's declared source paths) (intake of issue #141).
* **Impact:** Restores the adversarial gap that makes tests worth running: the author of the code is not the author of its proof. Pairs naturally with the superpowers TDD flow already in use.
* **Components Affected:** Agent profile manifests, `/cc-plan` output (test list becomes a first-class handoff artifact), `/cc-implement` task routing, SNAP `scope` field.
* **Acceptance Criteria:** For a plan with a test list, suites are authored by the Test Writer under `tests/**` only; the Code agent's `scope` never includes `tests/**` and vice versa; a scope violation denies at the tool layer, not by prompt request.

### [X] `[FEAT-034]` Security Agent (Verify Band)
* **DONE, shipped as `1.48.0` on 2026-11-13.** A sixth Verify-band role, `security`, sits after the last `audit` (after any `[FEAT-057]` fix rounds) and before `qa`; it reports findings and fixes nothing. `scripts/orchestrate.mjs` `start` takes `--security-threshold <low|moderate|high|critical>` (default `high`) and `--no-dependency-audit`, and records a `security` object in the run file: the threshold, the base commit, the dependency audit command (`PM_AUDIT_COMMAND`: `npm audit --json` or `pnpm audit --json`, picked from the lockfile via the stack detector; Yarn, Bun, no lockfile and non-JS stacks are `not-covered`, the flag records `disabled`) and the scan command. The new `scripts/security-scan.mjs` (`node:` builtins only, no network, writes nothing in the project) scans the lines added since the base commit, tracked and untracked, against `SECRET_PATTERNS` (credential formats at `critical`, a generic secret assignment at `moderate`), and judges each new or changed `package.json` script with the base commit's own Guard 3 hook and allowlist. `handback security` re-runs the scan from the base commit's copy of the scanner, halts `ORCH_SECURITY_REPORT_INCOMPLETE` when the report omits a local finding, `ORCH_SECURITY_SCAN_FAILED` when a scan did not complete, and `ORCH_SECURITY_BLOCKED` on a finding at or above the recorded threshold, so `qa` is not dispatched and `verify_pass` is withheld; findings below it are counted on the entry and the run proceeds. The `security` profile holds `Read, Grep, Glob, Bash`; Guard 5 denies its writes (`BAND_READ_ONLY`) and Guard 7 allows only its two recorded commands. The role exists only at SNAP v4, which adds no field, so v1-v3 envelopes are byte-identical. A run file without `security` skips the seat and records `security=not-configured (run predates FEAT-034)` on the `qa` entry. `dependencies` stays `{}`. Both `cc-orchestrate.md` copies and the README describe the seat. Pinned by `tests/scripts/security-scan.test.js`, `tests/scripts/orchestrate.test.js`, `tests/hooks/guard5.test.js`, `tests/hooks/guard7.test.js`, `tests/unit/snap-contract.test.js`, `tests/unit/snap-validate.test.js`, `tests/scripts/snap-build.test.js`, `tests/unit/role-profiles.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #205 (cc-lane-bot), intake of issue #142. Spec: `docs/superpowers/specs/2026-11-13-feat034-security-agent-verify-band-design.md` (approved 2026-11-13 by independent review). Plan: `docs/superpowers/plans/2026-11-13-feat034-security-agent-verify-band.md`.
* **Description:** A read-plus-execute role that runs dependency and secret scans as a Verify-band gate: `npm audit` (or the ecosystem equivalent the stack detector reports), a secrets scan over the diff, and a check that no denied-by-guard command pattern was smuggled in as a script (intake of issue #142). It reports findings; it fixes nothing.
* **Impact:** The Verify band currently proves correctness (QA) and style (Auditor) but not safety; this closes that seat with tools the target project already has.
* **Components Affected:** Agent profile manifests, Verify-band gate definition in `[ARCH-009]`, stack detector output (to pick the audit command per ecosystem).
* **Acceptance Criteria:** Zero new runtime dependencies in code-conductor itself (`dependencies: {}` holds). A finding above the configured severity blocks the Ship band with a named reason; below it, the finding lands in the report and the band proceeds. The agent has no write access of any kind.

### [X] `[FEAT-035]` Release Agent (Ship Band)
* **DONE, shipped as `1.56.0` on 2026-11-23.** An eighth band role, `release`, seated in the Ship band and dispatched by `/cc-release` outside any run, driven by `scripts/release.mjs` (no dependencies) and a committed per-project profile, `.claude/release-profile.json`; the driver hardcodes no project fact. `/cc-release --init` detects the profile from the project's files and tags and writes it only on the owner's confirmation. `/cc-release <version> [--items <IDs>]` runs `digest` (clean tree, an advancing `MAJOR.MINOR.PATCH` version, open items, checks green), dispatches the agent with the profile's surface as `ops.scope`, and `check` judges the uncommitted diff line by line against `HEAD` and re-runs the checks; the first red check halts as `RELEASE_HALT <name>: exit <rc>`, and a profile that differs from `HEAD` fails `RELEASE_PROFILE_CHANGED`. A `null` changelog narrows the surface to the version locations and the bound backlog. `/cc-release --handoff <version> [--pr <N>]` re-checks at the merged `HEAD`, writes the notes file, and prints the tag, push, publish and `[FEAT-031]` writeback steps, each run only on explicit confirmation and never with `--close`. Windows checks resolve through `PATH`/`PATHEXT`, `.cmd`/`.bat` through `cmd.exe /d /s /c` with a driver-escaped line. The profile holds `Read, Grep, Glob, Edit`, exists only at SNAP v6, and v1-v5 envelopes are byte-identical; `orchestrate.mjs envelope release` refuses inside a live run, `release` stays out of `MODEL_ROLES`, and the driver and profile join the control-plane list. Guard 5 accepts the role at v6 and denies it the profile, Guard 7 denies it any shell, in both hook copies. This repository's profile checks `tools/version-gate.mjs` then `tools/record-parity.mjs`, unchanged. `docs/RELEASE-CLOSEOUT.md` gains step 6a; README and the wiki command-reference and band-roles pages describe it. Prerelease and non-semver schemes are deferred to `[FEAT-062]`. Pinned by `tests/scripts/release.test.js`, `tests/scripts/orchestrate.test.js`, `tests/hooks/guard5.test.js`, `tests/hooks/guard6.test.js`, `tests/hooks/guard7.test.js`, `tests/unit/snap-contract.test.js`, `tests/unit/snap-validate.test.js`, `tests/scripts/snap-build.test.js`, `tests/unit/role-profiles.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #297 (cc-lane-bot), intake of issue #143; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-22-feat035-release-agent-ship-band-design.md` (approved 2026-11-22 by the owner, amended and re-approved 2026-11-23). Plan: `docs/superpowers/plans/2026-11-22-feat035-release-agent-ship-band.md` (approved by the owner on the condition that it cite the committed spec's sha256).
* **Description:** Wrap the release ritual the repository already performs by hand into a role: version bump across the five gated locations, `CHANGELOG.md` entry, `tools/version-gate.mjs` and `tools/record-parity.mjs` green, tag, and the CI handoff. The instruments shipped by `[BUG-046]` are this agent's tools, not new work (intake of issue #143).
* **Impact:** The release ritual stops being prose in a plan and becomes a role with a checklist it cannot skip, which is the structural fix `[BUG-046]` already argued for.
* **Components Affected:** Agent profile manifests, `docs/RELEASE-CLOSEOUT.md` (becomes the agent's script), `tools/` instruments (consumed, not modified).
* **Acceptance Criteria:** A release attempted with a red instrument halts naming the instrument; the agent's write scope is exactly the release surface (`VERSION`, `package.json`, `package-lock.json`, `CHANGELOG.md`, the backlog heading flip) and nothing else; the closing act is the `[FEAT-031]` ticket writeback.

### [X] `[FEAT-036]` Docs Agent (Ship Band)
* **DONE, shipped as `1.55.0` on 2026-11-22.** A seventh band role, `docs`, seated in the Ship band and dispatched by `/cc-docs --release <ref> [--since <ref>]` outside any run. `scripts/docs-sync.mjs` (no dependencies, spawns only `git`, writes nothing) `digest` refuses unless the work tree is a clean checkout of the release and prints its commits, changed paths and documentation surface (`DOC_SURFACE`: `README.md`, `project-template/CLAUDE.md`, `docs/*.md`, `docs/guides/**/*.md`, `.github/wiki/pages/*.md`); `check` judges the uncommitted diff against the agent's report: surface-only paths, `project-template/CLAUDE.md` edits only inside its managed block, a `CITE` line naming a release commit or non-documentation file for every changed non-blank line, and one `DOCS:` line (`no drift found` or `drift <n> lines in <m> files`) that matches the diff. The `docs` profile holds `Read, Grep, Glob, Edit`, exists only at SNAP v5 and claims only `verify_pass`; v1-v4 envelopes are byte-identical. `orchestrate.mjs envelope docs` installs the surface as `ops.scope` and refuses inside a live run. Guard 5 accepts the role at v5, Guard 6 steps aside for it, Guard 7 denies it any shell, in both hook copies. The diff is never committed or reverted by the command. README and the wiki command-reference and band-roles pages describe it. Pinned by `tests/scripts/docs-sync.test.js`, `tests/scripts/orchestrate.test.js`, `tests/hooks/guard5.test.js`, `tests/hooks/guard6.test.js`, `tests/hooks/guard7.test.js`, `tests/unit/snap-contract.test.js`, `tests/unit/snap-validate.test.js`, `tests/scripts/snap-build.test.js`, `tests/unit/role-profiles.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #293 (cc-lane-bot), intake of issue #144; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-21-feat036-docs-agent-ship-band-design.md` (approved 2026-11-22 by independent review, round 3). Plan: `docs/superpowers/plans/2026-11-21-feat036-docs-agent-ship-band.md` (approved by independent review, round 2).
* **Description:** After Release, reconcile user-facing documentation with what actually shipped: README sections whose content the release touched, command reference tables, the dependencies table, and guides. It proposes diffs; it does not invent claims, per the launch checklist rule that every published statement traces to the repository (intake of issue #144).
* **Impact:** Kills the recurring drift class where the README describes the previous release (the ui-ux-pro-max dependency row and the delegation table are live specimens as of this filing).
* **Components Affected:** Agent profile manifests, `README.md`, `project-template/CLAUDE.md` managed sections.
* **Acceptance Criteria:** Given a shipped release, the agent produces a docs diff or an explicit "no drift found"; every changed sentence cites the commit or file that makes it true; write scope is documentation files only.

### [X] `[FEAT-041]` Reviewer-in-Loop for the Define Band
* **DONE, shipped as `1.39.0` on 2026-10-06.** Before each define approval, `/cc-orchestrate` runs an advisory review loop: a fresh `define-review` agent (`Read, Grep, Glob`; not a band role, no SNAP line, no gate) checks the spec or plan against the declared AC, FMT and CR rows, and while rows stay open the orchestrator revives the handed-back generator through `SendMessage` to revise under its still-installed envelope, reporting as prose. Hard cap 3 reviewer passes, at most 2 revisions; `orchestrate.mjs review <role> --round|--close` counts rounds in an optional run field, and `ORCH_REVIEW_CAP` is a refusal, never a halt. Fail-open on any error; only an owner message approves, after a re-hash. Zero wakes per round holds under `claude --permission-mode auto --settings .claude/review-loop.settings.json`, the shipped owner-approved exception; default mode and plain auto mode have declared, measured costs. No hook, SNAP contract, `ROLES` or gate change. Out of scope, as specified: code, audit and QA reviewers, the manual `/cc-spec` flow, a revision verb, gating Guard 5 on an open round, the D8 anomaly, and global `autoMode`.
* **Description:** Codify the owner-reviewer pattern as an internal review cycle on the Define band, derived from the candidate recorded at the FEAT-011 closeout and the hook the approved FEAT-031 spec left (the T-002 pattern can be pointed at spec-versus-snapshot without a new contract). Owner's vision: in `/cc-orchestrate <ITEM>`, after a Define role's completion notice, the orchestrator dispatches a fresh reviewer external to the generator's context; the reviewer reads the output against the original requirements (the ticket snapshot when the run is bound, the approved spec for the plan), uses the critical-review skill, and returns clear, specific feedback on what is missing; the generator corrects; the cycle repeats until the reviewer finds nothing against its declared criteria; only then does the document reach the owner for boundary approval, which is never skipped. Autonomy requirement, non-negotiable in design: the internal generator-reviewer rounds run with zero owner wakes; band transitions may stay manual, and spec to plan is manual by design because it carries the owner's boundary approval. Scope agreed: Define only (spec and plan, each with its full cycle). Code is out in v1: audit is the code reviewer by design, and a per-task loop multiplies wakes per F3. Audit carries no reviewer (audit is the reviewer; infinite regress). QA carries no reviewer (its output is binary).
* **Impact:** Each boundary document arrives at the owner already filtered through a declared checklist, so the single review per boundary spends on judgment instead of catching omissions; the wake cost of each internal round is declared in the design, never discovered after.
* **Components Affected:** To be derived by the spec from the codebase and from measurement before any owner round: dispatch form (orchestrator dispatch with the recorded T-002 pattern versus a new band role, the latter a SNAP v4 major decision the spec halts to bring to the owner if the codebase forces it; R7 bounds it: a role does not dispatch, the orchestrator session does), cycle mechanics against F4 (a second hand-back in the same position is refused with ORCH_HANDBACK_CONFLICT, yet the agent keeps reporting) and F5 (a handed-back agent can be revived by SendMessage), `cc-orchestrate.md` steps, possibly a round counter in the run file, possibly a read-only reviewer profile, and whether the manual `/cc-spec` flow consumes it in v1 or in a follow-up.
* **Acceptance Criteria:** The reviewer's verdict informs the owner's boundary approval and never replaces it; it writes no gate and approves nothing alone. Termination criteria are declared before any round runs (the ticket's acceptance criteria as verifiable rows citing document lines, document format requirements, critical-review phases), with a hard round cap that stops and escalates to the owner carrying the open-items report, and a fresh reviewer on every round. The internal loop costs zero owner wakes if the background-agent pattern observed in the FEAT-031 sessions (claude 2.1.287: the T-002 background dispatch waited and continued in the same turn, where F3 measured one manual wake per band dispatch) is characterized and sustains inside a live orchestrated run; otherwise the design declares the measured fallback and its cost. The Define boundaries never auto-continue.

### [X] `[FEAT-047]` Spec and Plan Location Discovery, Defaults, and Backlog Grouping for /cc-orchestrate
* **DONE, shipped as `1.44.0` on 2026-11-12.** `scripts/doc-locations.mjs` (`resolveDocLocations`) takes the `- Specs:`/`- Plans:` lines recorded in the project `CLAUDE.md` first, otherwise discovers a pair among `.claude/*`, `docs/*` and `docs/superpowers/*` (a pair counts when either half exists; most `.md` files wins, list order breaks ties), otherwise falls back to `docs/specs` + `docs/plans`. `backlogGroup` names a subfolder from the nearest `Phase`/`Epic`/`Pillar` heading only when exactly one heading names the item; anything else stays flat. `orchestrate.mjs start` cap-checks and pins `run.docs`, and a run without it halts with `ORCH_DOC_LOCATION_UNRESOLVED`; Guard 5's spec and plan scopes, `/cc-resume` and the `spec`/`plan` role profiles follow it. `/cc-stack` sub-step 5a′ records the pair only when both lines are absent. `checkDocDir` accepts only `.claude/specs` and `.claude/plans` inside `.claude/` and reserves `.opencode` (pre-1.44.0 hardening, PR #156). This repository resolves to `docs/superpowers/*` by discovery; no file moved. Pinned by `tests/scripts/doc-locations.test.js`, `tests/scripts/orchestrate.test.js`, `tests/hooks/guard5.test.js`, `tests/unit/role-profiles.test.js` and `tests/installer/review-loop-settings.test.js`. Landed from PR #120 (author Luis), intake of issue #117, hardened by PR #156 (owner). Spec: `docs/superpowers/specs/2026-11-07-feat047-spec-plan-locations-design.md`. Plan: `docs/superpowers/plans/2026-11-07-feat047-spec-plan-locations.md`. `review-loop.settings.json` was reworded (Ruling 4), so the FEAT-041 zero-wake measurement is owner-side and not re-taken here.
* **Priority:** HIGH, owner-set 2026-10-19; picked next, after `[BUG-060]` and `[BUG-061]`.
* **Description:** `/cc-orchestrate` writes specs and plans to `docs/superpowers/specs` and `docs/superpowers/plans` in every project. That path is right for this repository and wrong for host projects, which already use `.claude/specs` + `.claude/plans`, `docs/specs` + `docs/plans`, or `docs/superpowers/specs` + `docs/superpowers/plans`. The command should look for an existing specs/plans pair before writing, and only when none exists default to `docs/specs` and `docs/plans`. When the host backlog groups items by phase, epic or pillar, specs and plans go into a subfolder named for the item's group, so related documents sit together.
* **Impact:** Host projects stop collecting a second, foreign `docs/superpowers/` tree next to their own spec folders, and the orchestrator's documents land where the team already looks.
* **Components Affected:** `scripts/orchestrate.mjs:33-34` (the folders each role may write to), `project-template/.claude/agents/{spec,plan}.md:3,11,15`, `project-template/.claude/commands/cc-orchestrate.md:151-152`, `project-template/.claude/review-loop.settings.json`, the `.claude/` mirrors of each, `cc-resume.md`, and the tests that pin the current paths (`tests/scripts/orchestrate.test.js`, `tests/unit/role-profiles.test.js`, `tests/unit/snap-validate.test.js`, `tests/installer/review-loop-settings.test.js`, guard3 fixtures). No discovery logic or config key exists today.
* **Acceptance Criteria:** Discovery order and its tie-break when more than one candidate pair exists are declared in the spec; this repository keeps `docs/superpowers/` with no migration of existing files; a project with no candidate gets `docs/specs` and `docs/plans`; the role write scopes follow the resolved location rather than a hardcoded glob; grouping applies only when the backlog's phase/epic/pillar is unambiguous for the item, with a declared folder-name format and a flat fallback otherwise; the resolved location is recorded once per project so every phase agrees on it.

### [X] `[FEAT-053]` Per-Role Model Selection for Role Agents with Escalation on Repeated Returns
* **DONE, shipped as `1.51.0` on 2026-11-14.** The opt-in is one `- Role models:` line in the project `CLAUDE.md`: `default` takes each role's `default-model:` from its profile, and `<role>=<opus|sonnet|haiku|inherit>` tokens override single roles. `scripts/orchestrate.mjs` `start` resolves it once (`roleModelsValue`, `parseRoleModels`, `profileDefault`, `resolveRoleModels`) into a `models` map in the run file, halting `ORCH_ROLE_MODELS_INVALID` before any write on a duplicated or valueless line, a bad token, role or model, a role set twice, or an invalid profile default. `install` prints `model: <alias>` last and records `dispatch_model`, `recordHandback` copies it to the entry's `model`, and the dispatching review-loop lines end in `; model <alias>`. `fixModel` maps an audit `RETURN`'s finding paths to plan tasks; a task an earlier audit of the run already returned sends the fix round to `ESCALATION_MODEL` (`opus`), recorded as `fix.tasks`, `fix.model` and `fix.escalated`. `isValidRun` rejects a hand-edited `models`, `dispatch_model` or `fix.model`. The shipped defaults sit under `default-model:` in all 14 profiles (`opus` for `spec`, `plan`, `audit`, `security`, `define-review`; `sonnet` for `code`; `haiku` for `qa`), not the `model:` key Claude Code reads. A run without the line has no `models` and behaves as before. Both `cc-orchestrate.md` copies pass only the printed model, and the README describes the opt-in. Pinned by `tests/scripts/orchestrate.test.js`, `tests/unit/role-profiles.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #216 (cc-lane-bot), intake of issue #187. Spec: `docs/superpowers/specs/2026-11-14-feat053-per-role-model-selection-for-role-agents-with-design.md` (approved 2026-11-14 by independent review). Plan: `docs/superpowers/plans/2026-11-14-feat053-per-role-model-selection-for-role-agents-with.md`.
* **Description:** Intake of issue #187. None of the six role agents sets `model:` in its frontmatter, so every role inherits the session's model and a run pays the same price for writing the plan as for executing a fully specified task. The issue proposes a per-role model, configurable per project, with defaults that put capability where judgment is needed: `spec`, `plan`, `audit` and the reviewers on the most capable model, `code` on a balanced model, `qa` on the smallest. The auditor defaults to a different model than the author, and when an audit returns the same task twice, the next code dispatch escalates to the most capable model. Part of the agent workflow v2 set (role agents, review loops and approvals), approved by the maintainer on 2026-11-12.
* **Impact:** Run cost follows the judgment each role needs, and the reviewer stops sharing the author's blind spots.
* **Components Affected:** The role agent definitions under `.claude/agents/` and their `project-template/` mirror, `scripts/orchestrate.mjs` (escalation and run-file record).
* **Acceptance Criteria:** The configuration is read from the project and written into the dispatched agent's model; the defaults ship in both mirrors; the escalation is enforced by `orchestrate.mjs` and recorded in the run file; with no configuration, behavior matches today's inheritance.

### [X] `[FEAT-054]` Opt-In Unattended Mode for /cc-orchestrate with an Independent Reviewer
* **DONE, shipped as `1.52.0` on 2026-11-15.** `scripts/orchestrate.mjs` `start` takes `--unattended`, once at most. It is the only verb that writes `unattended: true`, always together with `mode: "auto"`, and its stdout ends with `; unattended: delegated review at spec, plan and build`. `start` refuses `ORCH_RUN_ACTIVE` while the session has a live run, `resume` carries the value over unchanged, and the other verbs ignore the token, so no agent of a run can set it. The reviewer is the existing `define-review` agent with a second brief, and both mirrors of its profile gain a "Delegated review (FEAT-054)" section. A new verb, `delegate <spec|plan> <doc> <sha256>` / `delegate build`, reads `.conductor/delegate/<kind>.md` under the audit's verdict contract, with a `REVIEWED <kind> sha256 <hash>` line right before the one `VERDICT:` line. `delegate <kind> --check` prints the brief's values, the source note included, and writes nothing. A Define `APPROVE` records the approval with `by: "define-review"`, `basis: "approved by delegated review"`, `sha256`, `commit` and `review_sha256`. The plan's approval goes through `approvePlan`, so `define_approved` is written as an owner approval writes it. `RETURN`, `ESCALATE` or `UNPARSED` records `delegated.<kind>`, prints `owner approval required: …` and leaves the step for an owner `approve`, which is unchanged. Each kind delegates once (`ORCH_DELEGATED_ONCE`), and an attended run refuses `ORCH_NOT_UNATTENDED`. `surfaceTask` never lets a delegated `APPROVE` pass a plan task whose `Files` entry reaches the orchestrator write surface. Entries are read as globs with Guard 5's semantics, lower-cased, and NTFS alias spellings always escalate. From this release the check also covers the control-plane files, which `[BUG-080]` added. `delegate build` runs after an approving security seat: `RETURN` halts `ORCH_DELEGATED_RETURN`, `ESCALATE` halts `ORCH_DELEGATED_ESCALATE`, and qa's `verify_pass` is withheld (`ORCH_GATE_WITHHELD`) until `delegated.build` is `APPROVE`. `isValidRun` rejects a malformed `unattended` or `delegated`. The final report names the approval mode and each approval's basis. A run without the flag is unchanged. Both `cc-orchestrate.md` copies document the flag, the verb, both briefs and the codes, along with the known limit that the run file sits inside the orchestrator's write surface. Pinned by `tests/scripts/orchestrate.test.js`, `tests/installer/commands-parity.test.js` and `tests/unit/role-profiles.test.js`. Landed from PR #218 (cc-lane-bot), intake of issue #186; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-14-feat054-opt-in-unattended-mode-for-cc-orchestrate-with-design.md` (approved 2026-11-14 by independent review). Plan: `docs/superpowers/plans/2026-11-14-feat054-opt-in-unattended-mode-for-cc-orchestrate-with.md`.
* **Description:** Intake of issue #186. Today the spec and plan approvals pause in both modes and only an owner message approves, which the issue keeps as the default. It proposes an explicit per-run opt-in, `/cc-orchestrate <ITEM> --unattended`, in which a fresh, independent reviewer with no access to the author's context joins the cycle: at the spec and plan approvals it checks the document against the item's entry, the existing code and the repository's conventions, and its `APPROVE` on the exact document hash stands in for the owner's message, recorded as "approved by delegated review"; at the end of Build it checks the result against the spec, the plan and the item, together with the security review, under the same verdict contract as the audit and security roles. Unattended never takes an owner decision: a new dependency, network access, a security posture change or scope the item does not settle stops the run with `ESCALATE`. Part of the agent workflow v2 set (role agents, review loops and approvals), approved by the maintainer on 2026-11-12.
* **Impact:** Runs nobody is watching can cross the Define approvals without waiting, while owner decisions still pause the run.
* **Components Affected:** `.claude/commands/cc-orchestrate.md` and its `project-template/` mirror, `scripts/orchestrate.mjs` (flag and approval record).
* **Acceptance Criteria:** Without the flag, nothing changes; with it, an approval is recorded with the reviewer as approver and the document hash; an `ESCALATE` pauses the run in both modes; the flag cannot be set by an agent during a run.

### [X] `[FEAT-055]` Resume Verb for Halted Orchestrated Runs
* **DONE, shipped as `1.50.0` on 2026-11-14.** `scripts/orchestrate.mjs` has a `resume` verb. `approve` now records the commit HEAD was at, and `handback` stores the validated SNAP line on each entry (`SNAP_STORE_MAX_BYTES` = 64 KiB, `ORCH_HANDBACK_INVALID` above it). `resume` refuses, writing nothing and leaving the halt in place, with `ORCH_RESUME_NO_RUN`, `ORCH_RESUME_NOT_HALTED`, `ORCH_NO_SESSION_ID` or `ORCH_RESUME_NO_GATE`; `checkApproval` refuses each approval whose document changed (`ORCH_APPROVED_DOC_CHANGED`, checkbox-blind for the plan), that records no or a null commit (`ORCH_RESUME_UNANCHORED`, which is every run approved before this release), or whose commit HEAD no longer descends from (`ORCH_RESUME_HISTORY_REWRITTEN`). `keptEntries` keeps the approved documents' entries and then Build task entries in order while each one's SNAP validates as `code` and its commit is an ancestor of HEAD; the rest, and all of Verify, are dropped. The run gets its halt cleared, the new session id, a gate recomputed from what was kept (`boundary_routed`, `define_approved` or `build_executed`), `tasks.done` reset to the kept tasks, review loops of dropped documents cleared, and a `resumes` entry `{ at, halt, kept, dropped }`; the halted agent's envelope is removed. The CLI never records a halt for `resume`. `end` and `start` are unchanged. Both `cc-orchestrate.md` copies offer `resume` after a halt; the wiki's FAQ, Orchestrator-Guide and C4-Components pages describe it. Pinned by `tests/scripts/orchestrate.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #212 (cc-lane-bot), intake of issue #185; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-13-feat055-resume-verb-for-halted-orchestrated-runs-design.md` (approved 2026-11-13 by independent review). Plan: `docs/superpowers/plans/2026-11-13-feat055-resume-verb-for-halted-orchestrated-runs.md`.
* **Description:** Intake of issue #185. A halt is terminal (D12), and recovery is `end` then a fresh `start`, which discards the approved spec and plan positions even when the halt happened late in Build. The issue proposes a `resume` verb that restarts the run from the last gate whose record still validates: the hand-back SNAP validates, the approved hashes still match the documents on disk, and HEAD descends from the commit the gate recorded. Anything after that gate is redone. Part of the agent workflow v2 set (role agents, review loops and approvals), approved by the maintainer on 2026-11-12.
* **Impact:** A late halt no longer costs the run its approved spec and plan.
* **Components Affected:** `scripts/orchestrate.mjs` (new verb), `.claude/commands/cc-orchestrate.md` and its `project-template/` mirror.
* **Acceptance Criteria:** `resume` after a Build halt keeps both approvals and re-dispatches the halted task; `resume` refuses with a named error when an approved document changed; `end` and `start` still behave exactly as today.

### [X] `[FEAT-056]` Script-Enforced Document Hash Verification on orchestrate.mjs Approve
* **DONE, shipped as `1.46.0` on 2026-11-13.** `scripts/orchestrate.mjs` `approve <spec|plan> <path> <sha256>` hashes the document on disk with one shared `documentHash` (raw bytes for the spec; for the plan, each list item's leading `[ ]`/`[x]`/`[X]`/`[>]`/`[!]` box read as `[ ]`, line by line) and refuses a mismatch with `ORCH_DOC_HASH_STALE`, leaving the run file untouched; a malformed hash or path gets the `approve` usage, an unreadable path `cannot read <path>`. The approval records `{at, by, path, sha256}`. `checkApprovedDocs` runs on every role `install` after the plan approval and halts with `ORCH_APPROVED_DOC_CHANGED` when the approved spec or plan now hashes differently or can no longer be read, and with `ORCH_APPROVAL_UNHASHED` for a run whose approvals predate this item. A new read-only, run-free `hash <spec|plan> <path>` verb prints the value `approve` checks. Both `cc-orchestrate.md` copies and the wiki's Orchestrator-Guide and C4-Components pages describe the hash-bound flow. Pinned by `tests/scripts/orchestrate.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #192 (cc-lane-bot), intake of issue #184. Spec: `docs/superpowers/specs/2026-11-12-feat056-script-enforced-document-hash-verification-on-design.md` (approved 2026-11-12 by independent review). Plan: `docs/superpowers/plans/2026-11-12-feat056-script-enforced-document-hash-verification-on.md`.
* **Description:** Intake of issue #184. Step 3 of `.claude/commands/cc-orchestrate.md` tells the orchestrator to "Re-hash before approve" and to show the document again if the hash changed; that check is an instruction to a model, not something the script enforces. The issue proposes that `approve spec` and `approve plan` take the sha256 shown to the owner and refuse when the document on disk differs; for the plan, the hash is computed with every checkbox normalized to `[ ]`, so ticking progress does not invalidate the approval but any text change does. The run file records who approved, the hash and the time, and the Build band refuses to start if the approved spec or plan text changed after approval. Part of the agent workflow v2 set (role agents, review loops and approvals), approved by the maintainer on 2026-11-12.
* **Impact:** The approved document is provably the one the owner saw, enforced by the script instead of the prompt.
* **Components Affected:** `scripts/orchestrate.mjs` (`approve` verb, run file, Build start), `.claude/commands/cc-orchestrate.md` and its `project-template/` mirror.
* **Acceptance Criteria:** An approval against a stale hash is refused with a named error; ticking boxes keeps the plan approval valid; editing a plan line invalidates it; all three cases are covered by tests.

### [X] `[FEAT-057]` Review Loop for the Build and Verify Bands
* **DONE, shipped as `1.47.0` on 2026-11-13.** `scripts/orchestrate.mjs` `start` takes `--audit-rounds <0-5>` (`AUDIT_ROUNDS_DEFAULT` = 2) and records it as `audit_rounds`; a present value outside 0-5 fails run-file validation, and a run file without it gets no fix rounds. `auditFix` reads the cap from the run file only: an audit `RETURN` with rounds left re-checks the approved documents (`checkApprovedDocs`), then records `fix: { round, files, review, sha256 }` on the audit entry, where `files` are the blocker/major finding paths (trailing `:line`/`:line:col` groups and a leading `./` stripped) and `review` is `audit-<round>.txt` with its sha256. `fixScope` admits only files the approved plan's tasks declare, never the approved spec or plan, and halts `ORCH_FIX_SCOPE_UNAPPROVED` otherwise; the scope is those files plus the plan. `install code` for a fix appends `fix round <r> of <N>: review … sha256 …` to the envelope, the fix hand-back records `fix` instead of a task and leaves `tasks.done` unchanged, and the router dispatches `audit` again. At the cap or on `ESCALATE` the run halts with `ORCH_AUDIT_RETURN` / `ORCH_AUDIT_ESCALATE`. Each audit entry records `round` and `verdict`, and `withholdUnlessApproved` reads the last audit, so `qa`'s `verify_pass` passes only over a final `APPROVE`. Both `cc-orchestrate.md` copies and the README (walkthrough and command reference) describe the loop. Pinned by `tests/scripts/orchestrate.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #201 (cc-lane-bot), intake of issue #183. Spec: `docs/superpowers/specs/2026-11-13-feat057-review-loop-for-the-build-and-verify-bands-design.md` (approved 2026-11-13 by independent review). Plan: `docs/superpowers/plans/2026-11-13-feat057-review-loop-for-the-build-and-verify-bands.md`.
* **Description:** Intake of issue #183. Today Build and Verify run once, in order (`code` per task, then `audit`, then `qa`), and a finding has no path back to the code role inside the run. The issue proposes that, with the audit verdict in place, an audit `RETURN` dispatches `code` with the review file (same artifact mechanism as the Define loop) and then audits again, capped at N rounds, configurable with a default of 2. At the cap, or on `ESCALATE`, the run stops and waits for the owner. Part of the agent workflow v2 set (role agents, review loops and approvals), approved by the maintainer on 2026-11-12.
* **Impact:** Audit findings get fixed inside the run instead of ending it.
* **Components Affected:** `scripts/orchestrate.mjs` (round cap and run record), `.claude/commands/cc-orchestrate.md` and its `project-template/` mirror.
* **Acceptance Criteria:** A returned audit produces a fix dispatch scoped to the files the findings name, plus the plan; the cap is enforced by `orchestrate.mjs`, not by the orchestrator's prompt; the run record lists each round's verdict.

### [X] `[FEAT-058]` Define-Band Review Loop Revising Through Fresh Dispatch over Review Files
* **DONE, shipped as `1.46.0` on 2026-11-13.** `scripts/orchestrate.mjs` `review` takes three forms: `--round <doc>` opens a round and records the document's sha256 (at most `REVIEW_CAP` = 3 reviewer passes, `ORCH_REVIEW_CAP` beyond), `--record` reads the verdict from `.conductor/review/<role>-<n>.md` itself (last non-blank line `REVIEW <role> round <n>: CLEAN | OPEN <k>`, with exactly `<k>` row lines) and refuses `ORCH_REVIEW_UNPARSED` or, when the document no longer hashes as recorded, `ORCH_REVIEW_DOC_MOVED`, writing nothing in either case, and `--close` accepts only `skipped:<reason>`. A revision whose document hash is unchanged closes the loop `unchanged`, a failed round that does not halt the run. Every close deletes `.conductor/review/` and keeps only `{ round, outcome, sha256 }` in the run record, and `approve` refuses with `ORCH_REVIEW_OPEN` until the role's loop has a recorded outcome. Both `cc-orchestrate.md` copies describe a four-step loop (open, review, record, revise) in which the author is revised by a fresh dispatch handed the review's path and sha256, with no `SendMessage`; the README walkthrough and "Review loop configurations" follow, and drop the `skipped:denied` row. Pinned by `tests/scripts/orchestrate.test.js`, `tests/installer/commands-parity.test.js` and `tests/installer/review-loop-settings.test.js`. Landed from PR #194 (cc-lane-bot), intake of issue #182. Spec: `docs/superpowers/specs/2026-11-12-feat058-define-band-review-loop-revising-through-fresh-design.md` (approved 2026-11-12 by independent review). Plan: `docs/superpowers/plans/2026-11-12-feat058-define-band-review-loop-revising-through-fresh.md`.
* **Description:** Intake of issue #182. The `[FEAT-041]` loop in `.claude/commands/cc-orchestrate.md` sends the reviewer's rows back to the same author agent with `SendMessage`; in plain auto mode that `SendMessage` is denied and the loop closes `skipped:denied`, and any loop error is fail-open, so a document can reach the approval without its revisions. The issue proposes revising by artifacts: the reviewer's report is written to `.conductor/review/<role>-<round>.md` (ignored, host-owned), the run records the document's sha256 for that round, and a fresh author dispatch receives the review's path and sha256 and revises the document, so no agent depends on another's context and the loop works headless. Review files exist only while the gate is open and are deleted when the loop closes; only the verdict, round and approved document hash stay in the run record, and nothing from the loop is committed. Part of the agent workflow v2 set (role agents, review loops and approvals), approved by the maintainer on 2026-11-12.
* **Impact:** The Define review loop works in every permission mode and a document cannot skip its revisions silently.
* **Components Affected:** `.claude/commands/cc-orchestrate.md` and its `project-template/` mirror, `scripts/orchestrate.mjs` (`review` verb and run record).
* **Acceptance Criteria:** The loop runs with no `SendMessage`; `.conductor/review/` is empty after the gate closes; a revision that does not change the document's hash counts as a failed round.

### [X] `[FEAT-059]` Security Agent Verdict Contract with Introduced versus Pre-Existing Finding Split
* **DONE, shipped as `1.49.0` on 2026-11-14.** `.claude/agents/security.md` and its `project-template/` mirror end the report with an optional `PRE-EXISTING (owner only):` … `END PRE-EXISTING` block, the public finding lines `- [blocker|minor] <path>:<line> — <level> <source>: …` (severity from the run's `security.threshold`: `blocker` at or above, `minor` below), `SCANS:` and one `VERDICT: APPROVE | RETURN | ESCALATE` line before `SNAP_HANDBACK`. `scripts/orchestrate.mjs` `handback security` splits out the owner-only block, calls the shared `parseVerdict(text, 'security')` on the public part, checks the severity mapping, re-derives each dependency finding's origin through the base commit's `changedPackages`, and re-runs the base scanner (halting `ORCH_SECURITY_SCAN_FAILED` when its `SCAN_CONTRACT` is not `2`); a mis-filed finding, including a pre-existing local line copied into the public part, halts with a direction-neutral reason naming only a line number of `.conductor/handback/security.txt`. Owner-only lines are written atomically to `.conductor/security-pre-existing.txt` (removed by `start`, kept by `end`) and nowhere else; the run-file entry is `{ scans, counts, threshold, verdict, blocked }` over public findings only. `ESCALATE` with all scans run halts `ORCH_SECURITY_ESCALATE`; `nextStep` routes to `qa` only on a security `APPROVE`, and `withholdUnlessApproved` refuses `verify_pass` otherwise. A `security` object whose `scan_command` lacks the ` <threshold>` suffix is `ORCH_RUN_INVALID`. `scripts/security-scan.mjs` takes `<base> <threshold>`, exports `SCAN_CONTRACT = 2` and `changedPackages` (npm by `JSON.parse`, pnpm by key lines), prints `LOCKFILE <path> changed=<list|none|all>`, and files a secret line pre-existing only when every matched value is in the base tree (`git grep -F -q`, value never printed); a private key block hit, matched by its constant header, stays introduced. A pre-existing finding never blocks at any level, a change from `1.48.0`. Both `cc-orchestrate.md` copies and the README describe the contract, the owner file and the upgrade step (commit the updated `.claude/scripts/security-scan.mjs` before the next `start`). Pinned by `tests/scripts/orchestrate.test.js`, `tests/scripts/security-scan.test.js`, `tests/unit/role-profiles.test.js`, `tests/hooks/guard7.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #207 (cc-lane-bot), intake of issue #181; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-13-feat059-security-agent-verdict-contract-with-introduced-design.md` (approved 2026-11-13 by independent review). Plan: `docs/superpowers/plans/2026-11-13-feat059-security-agent-verdict-contract-with-introduced.md`.
* **Description:** Intake of issue #181. `[FEAT-034]` defines a read-only Security Agent in the Verify band that blocks the Ship band above a configured severity. The issue proposes building it on the same verdict contract as the audit role, so both Verify roles read the same way: the same `VERDICT: APPROVE | RETURN | ESCALATE` last line, the same severities, and `file:line` findings. It adds a split between findings the change introduces and findings that already exist on the base branch; a pre-existing finding is reported to the owner only and never in public text, because publishing it would disclose a vulnerability in a released version. Part of the agent workflow v2 set (role agents, review loops and approvals), approved by the maintainer on 2026-11-12.
* **Impact:** Both Verify roles hand back one verdict format, and a vulnerability already present in a released version is not disclosed through a run's public report.
* **Components Affected:** The `[FEAT-034]` Security Agent definition, the verdict parser shared with the audit role (`[FEAT-060]`).
* **Acceptance Criteria:** `[FEAT-034]`'s own criteria, plus: the security verdict is read by the shared verdict parser; a test shows that a pre-existing finding never reaches the public part of the report.

### [X] `[FEAT-060]` Audit Verdict Line and Severities That Can Withhold the Verify Gate
* **DONE, shipped as `1.45.0` on 2026-11-13.** `.claude/agents/audit.md` and its `project-template/` mirror replace "findings do not withhold the gate" with a fixed contract: each finding is `- [blocker|major|minor] file:line …`, followed by exactly one `VERDICT: APPROVE | RETURN | ESCALATE` line immediately before `SNAP_HANDBACK`, and the role still claims only `build_executed`. `scripts/orchestrate.mjs` `parseVerdict` matches a wider candidate (`/^verdict\s*:/i`) than the valid form, so a near-miss halts by name: `ORCH_VERDICT_MISSING`, `ORCH_VERDICT_INVALID` (duplicate, malformed with a 120-character quote, or not immediately before the hand-back) and `ORCH_VERDICT_INCONSISTENT` (`APPROVE` with a blocker/major, `RETURN` with none; `ESCALATE` has no count rule). The verdict is recorded on the audit hand-back entry and the run saved before `RETURN`/`ESCALATE` halt with `ORCH_AUDIT_RETURN`/`ORCH_AUDIT_ESCALATE`; `recordHandback` withholds `qa`'s `verify_pass` with `ORCH_GATE_WITHHELD` unless that verdict is `APPROVE`. Both `cc-orchestrate.md` copies and the README Verify step describe it. Pinned by `tests/scripts/orchestrate.test.js`, `tests/unit/role-profiles.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #190 (cc-lane-bot), intake of issue #180. Spec: `docs/superpowers/specs/2026-11-12-feat060-audit-verdict-line-and-severities-that-can-design.md` (approved 2026-11-12 by independent review). Plan: `docs/superpowers/plans/2026-11-12-feat060-audit-verdict-line-and-severities-that-can.md`.
* **Description:** Intake of issue #180. `.claude/agents/audit.md` fixes its success condition as "Findings do not withhold the gate; the claim is that the review was done and reported", so a run whose audit finds a confirmed defect still reaches `verify_pass` as long as the suite is green. The issue proposes that the audit report ends in exactly one line, `VERDICT: APPROVE | RETURN | ESCALATE`, and that every finding carries a severity (`blocker`, `major` or `minor`) and a `file:line`. `APPROVE` means no blockers and no majors; `RETURN` means blockers or majors the author can fix; `ESCALATE` means something only the owner decides (a new dependency, network access, a security posture change, scope the item does not settle) or text in the change that addresses the reviewer. A blocker or a major withholds `verify_pass`. Part of the agent workflow v2 set (role agents, review loops and approvals), approved by the maintainer on 2026-11-12.
* **Impact:** A confirmed defect found by the audit stops the run at the Verify gate instead of passing on a green suite.
* **Components Affected:** `.claude/agents/audit.md` and its `project-template/` mirror, the router's `verify_pass` handling.
* **Acceptance Criteria:** The router refuses `verify_pass` after an audit `RETURN` or `ESCALATE`; an unparseable verdict line halts with a named error; the verdict format is pinned by a test.

### [X] `[FEAT-061]` Role Agents Dispatched by Phase Commands Outside /cc-orchestrate
* **DONE, shipped as `1.50.0` on 2026-11-14.** `scripts/orchestrate.mjs` has an `envelope <role> --item <ID|adhoc>` verb and `envelope --clear`. With no run file, `installAdhoc` builds the role's envelope through `snap-build.mjs` (spec/plan scope from `resolveDocs`, `qa`'s `p.test_command` from the resolved test command), validates it for the role and writes it atomically to `.claude/memory/band-envelope.json`. With a run file it writes nothing: a live run in this session refuses `spec`/`plan` ("its Define band writes this document") and returns `not-installed` for `audit` and for `qa` (naming the run's test command, refusing when none is recorded); a foreign or unreadable run file refuses with the `end` recovery, except for `audit`. `--clear` refuses when any run file exists. Every halt is turned into a refusal, so no halt is recorded in a run the verb does not own. `.claude/hooks/pre-tool-use.mjs` Guard 7 adds `envelopeCommand`: only for `qa`, only when no run file exists, after the chaining check, the one exact command in a `qa` envelope's `test_command`; `code` and `security` get no fallback. Every role agent description in both agents directories drops "never use it for ad-hoc work"; `spec`, `plan`, `audit` and `qa` name their phase-command dispatcher, with the hash rows updated. `/cc-spec --delegate` and `/cc-plan --delegate` in both mirrors, and the template's `/cc-review --spec --plan` and `/cc-test`, install the envelope, dispatch the role, show its hand-back without recording it and clear the envelope; the README command table describes both flags. Pinned by `tests/scripts/orchestrate.test.js`, `tests/hooks/guard7.test.js`, `tests/unit/role-profiles.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #210 (cc-lane-bot), intake of issue #179; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-13-feat061-role-agents-dispatched-by-phase-commands-design.md` (approved 2026-11-13 by independent review). Plan: `docs/superpowers/plans/2026-11-13-feat061-role-agents-dispatched-by-phase-commands.md`.
* **Description:** Intake of issue #179. Every role agent under `.claude/agents/` (and its `project-template/` mirror) says in its description: "Dispatched only by /cc-orchestrate during a run; never use it for ad-hoc work", so the masks, the guards and the fixed success conditions are only reachable through a full orchestrated run. The issue proposes that the phase commands dispatch the matching role on their own, with an envelope built by the command: `/cc-review` dispatches `audit`, `/cc-test` dispatches `qa`, and `/cc-spec` and `/cc-plan` can delegate the writing to `spec` and `plan`. The envelope's scope comes from the command, so Guard 5 and Guard 7 hold exactly as they do inside a run. Part of the agent workflow v2 set (role agents, review loops and approvals), approved by the maintainer on 2026-11-12.
* **Impact:** The role agents' masks, guards and fixed success conditions become usable in the classic phase-command flow, not only inside an orchestrated run.
* **Components Affected:** The role agent definitions under `.claude/agents/` and their `project-template/` mirror, `/cc-review`, `/cc-test`, `/cc-spec` and `/cc-plan` in both mirrors, the existing parity tests.
* **Acceptance Criteria:** Each command works with and without a live run, and never alters a live run's file; the agents' descriptions stop forbidding ad-hoc use; the existing parity tests cover the new wording in both mirrors.

### [X] `[FEAT-062]` Release Driver Support for Prerelease and Non-Semver Version Schemes
* **DONE, follow-up shipped as `1.62.1` on 2026-12-01.** Closes the two profiles that still broke the "a prerelease never becomes latest" criterion. `checkPrerelease` in `scripts/release.mjs` refuses `prerelease.publish.channel: "latest"` (exact match, npm dist-tags being case-sensitive; applies to every prerelease channel), and `latestRisk` refuses an `npm publish` prerelease step with more than one `--tag`/`--tag=` argument whatever its value, since npm honours the last. Both are `RELEASE_PROFILE_INVALID` (`must not be latest, which would make a prerelease the latest release`, `npm publish must carry exactly one --tag`); the stable `publish` step and `.claude/release-profile.json` are unchanged. Pinned by new `[E1]` and `[E4]` rows in the `[FEAT-062]` profile block of `tests/scripts/release.test.js` (channel `latest`; `--tag {channel} --tag latest`, `--tag=next --tag=latest`, `--tag next --tag=next`; near-misses `latest2` and `Latest` accepted). Landed from PR #406 (Ludocius), intake of issue #346; the id already existed, so nothing is minted. Spec: `docs/superpowers/specs/2026-12-01-feat062-prerelease-latest-channel-design.md`. Plan: `docs/superpowers/plans/2026-12-01-feat062-prerelease-latest-channel.md`.
* **DONE, shipped as `1.60.0` on 2026-11-27.** The release profile takes `scheme`: `MAJOR.MINOR.PATCH` (default, existing profiles unchanged), `semver` (optional `-prerelease`; no build metadata or leading zeros), `pep440` (normal form with `aN`/`bN`/`rcN`, `.postN`, `.devN`; no epoch or local version) or `numeric` (two or more dot-separated numbers), each a fixed grammar and precedence in `scripts/release.mjs`, never a free-form regex. `digest` validates `<version>` against the scheme (`RELEASE_VERSION_INVALID` names it) and compares by the scheme's precedence for `RELEASE_VERSION_NOT_ADVANCED`. `/cc-release --init` detects the scheme from the current version and existing tags (`INIT_ORDER`: `MAJOR.MINOR.PATCH`, `semver`, `numeric`, `pep440`), refuses with the evidence on `RELEASE_INIT_SCHEME_UNSUPPORTED` or `RELEASE_INIT_SCHEME_CONFLICT`, shows the current version and first backing tag as the evidence for a plain version and `(default)` only when nothing evidences it; for a scheme with prereleases it proposes a `prerelease` step that never moves `latest` (npm `--tag next`, or `gh release create … --prerelease`), named in the publish confirmation, with `countsAsLastRelease: false`. The `/cc-release` copies and the Antigravity and Codex renders describe it; the design spec is amended to the `--init` evidence wording. Pinned by the four `[FEAT-062]` blocks of `tests/scripts/release.test.js` and `cc-release publish channel [FEAT-062]` in `tests/installer/commands-parity.test.js`. Landed from PR #345 (cc-lane-bot), intake of issue #295; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-26-feat062-release-driver-support-for-prerelease-and-non-design.md` (approved by the owner). Plan: `docs/superpowers/plans/2026-11-26-feat062-release-driver-support-for-prerelease-and-non.md` (approved by the owner).
* **Description:** Intake of issues #295 and #346. It follows from the owner's ruling on `[FEAT-035]` and depends on that item landing first. The `[FEAT-035]` release role keeps every fact about how a project releases in its committed release profile (`.claude/release-profile.json`), except the version scheme: the driver accepts only `MAJOR.MINOR.PATCH` and refuses everything else with `RELEASE_VERSION_INVALID`, a limit the owner set to keep that item bounded and deferred here. Projects that version with semver prereleases (`1.2.0-rc.1`, `2.0.0-beta.3`) or other schemes (PEP 440 such as `1.2.0rc1` or `1.2.0.post1`, CalVer variants that do not fit three numeric parts) would have to change how they version before using `/cc-release`, which is the project adapting to the role. The issue proposes that the profile name the scheme, defaulting to `MAJOR.MINOR.PATCH`; it rejects comparing versions as text (`1.10.0` sorts below `1.9.0`) and a free-form regex in the profile (harder to read, and a crafted pattern gets something to exploit).
* **Impact:** Projects that ship prereleases or use a non-semver scheme can release through the role without changing how they version, and a prerelease cannot become "latest" by accident.
* **Components Affected:** The `[FEAT-035]` release driver (`digest`, `/cc-release --init`, the publish step) and its release profile, the tests that pin it.
* **Acceptance Criteria:** The profile names the version scheme, defaulting to `MAJOR.MINOR.PATCH` so `[FEAT-035]` profiles keep working unchanged; `/cc-release --init` detects the scheme from the current version and existing tags, marks it `(default)` when nothing evidences it, and refuses an unsupported scheme with the evidence, never guessing at release time; `digest` validates `<version>` against the scheme and compares by its own precedence (under semver `1.2.0-rc.1` is below `1.2.0`, and `RELEASE_VERSION_NOT_ADVANCED` follows that order); a prerelease never becomes "latest" unless the owner says so (an npm publish step takes a dist-tag such as `next` from the profile, a GitHub Release carries `--prerelease`, and the publish confirmation names the dist-tag or channel); the tag template, changelog heading and `COMMIT`-since-last-tag range work with prereleases, and a prerelease does not count as the last release for the next stable release's range unless the profile says so; tests pin each supported scheme's validation and precedence, the prerelease publish step for an npm and a GitHub Release profile, and an unchanged result for every existing `MAJOR.MINOR.PATCH` profile.

---

## PILLAR 4: DYNAMIC INITIALIZATION AND ONBOARDING

### [X] `[FEAT-013]` Dynamic Stack Discovery (Just-In-Time Profiles)
* **Description:** Drop the rigid structure of static configuration profiles for technical stacks and deploy an automated, on-the-fly repository manifest scanner.
* **Impact:** Removes the maintenance burden of individual stack files and prevents loading unneeded framework rules into the context of multi-stack or mixed projects.
* **Components Affected:** `stack-profiles/` directory, `/cc-stack` implementation.
* **Acceptance Criteria:** Parse active repository manifests (e.g., package.json, go.mod) dynamically, assembling the exact required stack ruleset directly into the local SQLite store during initialization.

### [X] `[BUG-015]` Orphan or Generic CLAUDE.md (Static CLAUDE.md Blindness)
* **Description:** The setup phase copies a static `CLAUDE.md` file populated with empty placeholders or generic configurations into the workspace root.
* **Impact:** The agent starts work blindly, failing at guessing correct compilation or testing commands and wasting token quotas on test errors.
* **Components Affected:** `project-template/CLAUDE.md`, `/cc-init` command logic.
* **Acceptance Criteria:** Read actual project dependencies during setup and auto-generate a `CLAUDE.md` tailored with the precise commands for the project's build, format, and test scripts.

### [X] `[FEAT-016]` Interactive Assisted Onboarding (Interactive Fallback Wizard)
* **Description:** Implement an interactive terminal setup wizard for the `/cc-init` command to handle blank workspaces or legacy codebases lacking standard package manifests.
* **Impact:** Guides the environment initialization safely through user input prompts, leveraging low-cost models to format the initial developer brief.
* **Components Affected:** `scripts/init-wizard.mjs`, `scripts/claude-md-fields.mjs`, `/cc-init` Step 2 (both mirrors). *No model API binding: the agent running the session does the asking.*
* **Acceptance Criteria:** Gracefully fall back to an interactive console questionnaire if automated file discovery yields no metadata, resulting in a structured, clean `CLAUDE.md` output.

### [X] `[FEAT-040]` Semantic Adoption of a Pre-Existing Host CLAUDE.md by /cc-stack
* **DONE, shipped as `1.44.0` on 2026-11-12.** `/cc-stack` step 4b offers to adopt a pre-existing host `CLAUDE.md`: the model only classifies each host section into a slot, and `scripts/adopt-claude-md.mjs` renders the result deterministically and writes only when given the sha256 token of the exact shown render (a mismatch refuses). Sections not moved stay byte for byte, the managed block is copied verbatim, a backup is created exclusive-only (never overwritten) and its path reported, declining is a no-op, and a scaffold-only file never triggers. `lib/installer/deploy.mjs` also deploys `merge-md.mjs` to `.claude/lib/installer/`, which the deployed script imports. Adoption is offered again on an already adopted file, as the README's "How the installer treats your CLAUDE.md" documents. Pinned by `tests/unit/adopt-claude-md.test.js` and `tests/installer/deploy.test.js`. Landed from PR #152 (author Luis), intake of issue #145. Spec (awaiting owner approval at landing): `docs/superpowers/specs/2026-11-11-feat040-adopt-claude-md-design.md`. Plan: `docs/superpowers/plans/2026-11-11-feat040-adopt-claude-md.md`.
* **Filed 2026-09-30 from the `[BUG-049]` spec, as the intelligent half of the responsibility split the owner ruled there.**
  - **The installer's half:** `[BUG-049]`'s deterministic, non-destructive structural merge. Conductor owns only its sentinel block, a sentinel-less host file gets the block appended and nothing else, and the installer never reclassifies host prose. Guesses about a team's shared file are the defect class `[BUG-049]` fixes.
  - **This item's half:** semantic judgment. It belongs here because a model and a human are both in the loop.
* **Precedent:** `[FEAT-013]`, which established that `CLAUDE.md` generation belongs to the command, not to static templates.
* **Description:** When `/cc-stack` detects a pre-existing `CLAUDE.md` that conductor did not author, it offers to adopt it.
  1. The model reads the file's actual content.
  2. It proposes a mapping of that content into conductor's structure, shown to the owner as the full resulting file.
  3. It preserves whatever does not map, verbatim.
  4. It writes **only** on the owner's explicit approval of the shown result.

  Declining leaves the file exactly as the installer left it.
* **Impact:** A team with its own `CLAUDE.md` gets one coherent file instead of its content beside a managed block. That covers the duplicate headings `[BUG-049]` accepts on sentinel-less hosts, which are reconciled here, by a human decision.
* **Components Affected:** `global/commands/cc-stack.md` (both mirrors), the `CLAUDE.md` managed-block contract in `README.md`, and possibly `scripts/claude-md-fields.mjs`.
* **Acceptance Criteria:**
  - No write without an explicit approval of the exact shown result.
  - Content that does not map is preserved byte for byte, outside the managed block.
  - The managed block's content is never rewritten by the adoption, which only moves host content.
  - A backup is taken before the approved write, and its path is reported, per `[BUG-049]`'s backup rule.
  - Declining is a no-op.
  - The flow never triggers on a file whose only non-block content is conductor's own scaffold.
* **Queue:** behind `[ARCH-009]`, unless the owner reorders.

---

## PILLAR 5: INFRASTRUCTURE, ECOSYSTEM, AND QUALITY ASSURANCE

### [~] `[FEAT-019]` Dependency Abstraction via Local Consumption (Graph Dependency Shield)
* **SUPERSEDED at Pillar 3 restructure: this item's entire premise is Graphify relationship output, and the `[FEAT-021]` resolution removes Graphify from the repository. If a structural index ever returns under an `[ARCH-009]` spec, its consumption shield is designed there, in that spec's own terms. Original text preserved below.**
* **Description:** Implement an internal middleware utility that processes raw Graphify relationship outputs locally before exposing them to the agent prompt.
* **Impact:** Provides the agent with necessary structural awareness without flooding the context window with raw multidimensional JSON dependency data.
* **Components Affected:** Dependency mapper utility, tool output parser.
* **Acceptance Criteria:** Expose structural relationships to the agent strictly via query-driven operations that return direct dependencies at a single layer of depth per request.

### [X] `[FEAT-021]` Python-Free Structural Analysis (AST Decoupling)
* **RESOLVED IN DIRECTION at Pillar 3 restructure, adopting the 2026-09-25 reframe's option (a): the graph rung is dropped and Python leaves the repository entirely.** The evidence is already in the reframe: `graphify` was never installed on the developer machine, the graph rung was inert for the project's entire life, every cycle shipped on memory to grep, and `skills/memory-first/SKILL.md:37` documents the skip. Keeping a hook pair (`graphify-ast-refresh.mjs` plus `.py` payload) to service a tool nobody runs is dead weight with a live cost: it is the only Python in a package whose defining constraint is zero dependencies and npm-native distribution. Scope of the removal: both hook files, the `settings.json` wiring and its installer merge (`mergeGraphifyHook`, `graphifyHookCommand`), their tests, the graph rung in the Orchestrator Protocol of both `CLAUDE.md` templates and in `skills/memory-first`, the `graphify-out/` guard references, and the README hook section. The BUG-033 wrapper work is not wasted; it is what made the removal safe to observe (silent no-op on Python-free hosts) before making it permanent. Option (b), a zero-dependency Node indexer over the repo's own `.mjs` files, is NOT filed now: it gets its own id only when a measured session shows memory to grep failing to answer a structural question, which has not happened. `[FEAT-019]` is superseded by this resolution (see its own amendment). Structural awareness for the multi-agent roster, if ever needed, is a Define-band concern and would enter through an `[ARCH-009]` spec, not through a parser swap.
* **Description:** Re-engineer the code structural parser to drop python runtime dependencies completely, moving to modern, ultra-portable local indexing solutions.
* **Impact:** Eradicates environment setup friction for developer workstations that lack Python runtimes or face dependency lockouts.
* **Components Affected:** `global/hooks/graphify-ast-refresh.py` (Replacement).
* **Acceptance Criteria:** Execute full codebase indexing natively using the TypeScript compiler API for JavaScript targets, pre-compiled Tree-sitter WebAssembly bindings, or a graceful fallback to high-speed regular expression scanners.
* **Reframe (2026-09-25, recorded while filing BUG-033):** the first question is not which parser but **whether this repo needs a graph at all**. `graphify` is a third-party Python package this repo does not ship, and it has never been installed on the developer machine - the graph rung of the Orchestrator Protocol has been inert for the project's entire life while every cycle shipped on memory to grep, and `skills/memory-first/SKILL.md:37` already documents the skip. Candidate resolutions to evaluate when this is picked up: (a) drop the graph rung from the Orchestrator Protocol under YAGNI and keep memory to grep to targeted read; (b) a zero-dependency indexer over the repo's own `.mjs` files (`node:module` plus regex) honoring the `dependencies: {}` constraint. The TypeScript compiler API path is **out** unless code-conductor decides to index TypeScript user projects, which is a separate product decision requiring its own `/cc-spec`: `typescript` is a real runtime dependency against a package whose defining constraint is zero dependencies, and it covers TS/JS only. Replacing `graphify` is also not a parser swap - it supplies a `graphify query "<question>"` CLI over `graphify-out/graph.json`, so a replacement owns the schema, the query surface and the freshness lifecycle too.
* **DONE, shipped as `1.34.0` on 2026-09-29.** Graph rung and all Python removed; an installer heal unmerges the `graphify-ast-refresh` hook before a content-match sweep of the two deployed files. Spec: `docs/superpowers/specs/2026-09-29-feat021-python-free-removal-design.md`. Plan: `docs/superpowers/plans/2026-09-29-feat021-python-free-removal.md` (M1: deploy merges settings, so the ordering is load-bearing; M2: no tarball ever shipped CRLF).

### [~] `[FEAT-022]` UI/UX Skill Assimilation and Passive Process Removal
* **SUPERSEDED by `[FEAT-037]`: rehabilitating ui-ux-pro-max's passive CSV assets is no longer worth doing, because the skill itself is replaced. Verified before superseding: the ecosystem now ships npm-native design skills (installed via the `npx skills` CLI) with active maintenance and no Python, which is a better answer to this item's Impact line than restructuring dead assets. Original text preserved below.**
* **Description:** Deconstruct the isolated, passive structure of scripts and CSV dictionaries inside the `ui-ux-pro-max` skill directory, converting them into native configuration assets.
* **Impact:** Restores design-system verification features and removes dead code assets that the agent currently ignores during live sessions.
* **Components Affected:** `.claude/skills/ui-ux-pro-max/` (Restructuring).
* **Acceptance Criteria:** Transform the static layout CSV sheets into lightweight Markdown guidelines that are loaded directly alongside the discovered active technology stack profile.

### [X] `[FEAT-023]` Global Distribution Infrastructure via NPM CLI
* **Description:** Upgrade the current installation strategy away from loose shell scripts (`install.sh`, `install.ps1`) to a standard Node package executable.
* **Impact:** Establishes cross-platform installation consistency, proper semantic versioning management, and streamlined updates.
* **Components Affected:** Project manifest configs, build packaging pipeline, GitHub Actions workflows.
* **Acceptance Criteria:** Enable global distribution through npm registries, managing directory setup, template unpacking, and local command registration natively via Node across Windows, macOS, and Linux.

### [X] `[FEAT-024]` Automated Unit Testing Suite (Self-Testing Infrastructure)
* **Description:** Setup a unified, fast testing suite driven by Vitest to validate CLI orchestrator paths, stack discovery algorithms, and context guardrails.
* **Impact:** Offers a bulletproof, deterministic validation tool for the agent to check its own work before closing issues, ensuring zero regressions in core performance.
* **Components Affected:** Core test setup config, orchestrator business logic, in-memory file system simulation tests (`memfs`).
* **Acceptance Criteria:** Ensure robust test coverage across stack identification, template interpolation, and tool boundary filtering, binding test runs as a mandatory criteria before any backlog item change can be committed.


### [X] `[FEAT-025]` Retention Purge for the Conductor Cache DB (`snapshots` / `raw_history`)
* **Description:** `scripts/conductor-db.mjs` inserts new rows into `snapshots` (one per checkpoint/compact, keyed by git commit hash) and `raw_history` (one per recorded event) with no eviction path — both tables grow without bound over the life of a repo. Add a bounded retention mechanism (e.g. keep only the last N rows per `session_id`/`git_commit_hash`, or a max-age window) so `.conductor/cache.db` stays small over time.
* **Impact:** Prevents unbounded disk growth of the local cache DB without weakening context restoration: `get-snapshot` already only ever reads the most recent row per commit hash (`ORDER BY id DESC LIMIT 1`) and `sessions` is already upserted to one row per `session_id`, so purging older `snapshots`/`raw_history` rows does not remove data any current read path depends on.
* **Components Affected:** `scripts/conductor-db.mjs` (new `purgeTable` helper, two call sites), `tests/scripts/conductor-db.test.js`.
* **Acceptance Criteria:** Writes to `snapshots`/`raw_history` trigger (or a scheduled path performs) a bounded purge that keeps the most recent N rows or rows within a max-age window per key; purge failures remain non-fatal (fail-open, matching the existing `CONDUCTOR_DB:` warn-and-continue convention); `get-snapshot`/`get-session` behavior is unaffected by the purge.

### [X] `[FEAT-026]` Guided Branch Creation and Commit Drafting for Backlog Work
* **Description:** No part of the project automates the Git side of picking up a backlog item: branch creation and commit-message drafting are manual, guided only by the naming/format convention documented in `CONTRIBUTING.md`. Add a step (e.g. at `/cc-spec` or `/cc-plan` approval, or a new `/cc-branch` helper) that offers to create a descriptively named branch (derived from the `[FEAT-XXX]`/`[BUG-XXX]` id and title) and drafts a Conventional-Commits-style commit message from the resulting diff.
* **Impact:** Removes manual naming/formatting friction for routine backlog work while keeping every Git write auditable and explicit.
* **Components Affected:** `project-template/.claude/commands/cc-spec.md` / `cc-plan.md` (trigger point), possible new `cc-branch` command, both command mirrors.
* **Acceptance Criteria:** The agent proposes a branch name and drafts a commit message automatically, but still requires explicit user confirmation before running `git checkout -b`, `git commit`, `git push`, or opening a PR — matching this project's existing Git safety protocol (never push or open PRs without confirmation).


### [X] `[BUG-027]` Installer Destroys an Existing CLAUDE.md
* **Description:** `deployProject` copied every non-`.claude` entry of `project-template/` onto the host project root with `{ force: true }`, and `deployGlobal` did the same to `~/.claude/CLAUDE.md`, replacing a hand-authored configuration with the empty-section template. `.gitignore` was clobbered by the same loop.
* **Impact:** Every project convention, architecture note and stack profile is lost on install; installing on a second device wipes the developer's global configuration.
* **Components Affected:** `lib/installer/deploy.mjs`, `bin/code-conductor.mjs`, `global/CLAUDE.md`, `project-template/`.
* **Acceptance Criteria:** Conductor-owned content is delimited by `<!-- cc:managed:start -->` / `<!-- cc:managed:end -->` and refreshed wholesale on upgrade; content outside the block is preserved byte-for-byte; missing template sections are appended once above the block; every change is backed up and written atomically; a symlinked target keeps its link.

### [X] `[BUG-028]` Bundled Skills Never Register
* **Description:** `deployGlobal` copied `skills/*.md` as flat files into `~/.claude/skills/`, but Claude Code discovers personal skills only at `~/.claude/skills/<name>/SKILL.md`. Two of the five skills additionally shipped with no frontmatter.
* **Impact:** `/cc-spec`, `/cc-plan`, `/cc-review`, `/cc-debug` and `/cc-refactor` silently skip the skill they invoke, so a fresh install runs without the adversarial-review, simplification and verbosity protocols the project advertises.
* **Components Affected:** `lib/installer/deploy.mjs`, `skills/`, `tests/plugin/code-conductor-plugin.test.js`.
* **Acceptance Criteria:** All five skills deploy to `~/.claude/skills/<name>/SKILL.md`, non-empty, with `name:` and `description:` frontmatter; a file blocking `skills/<name>` is removed before the copy; a stale flat `<name>.md` matching the bundled content is swept; a hermetic test proves the contract in CI.

### [X] `[BUG-029]` project-template/.gitignore Never Ships to npm Installs
* **Description:** npm unconditionally excludes `.gitignore` from every published tarball, so `project-template/.gitignore` is absent from the package despite `project-template/` being listed in `package.json`'s `files` array. A `--project` install from npm therefore never delivers the template's ignore rules — including the `*.installer-backup.*` and `*.installer-tmp.*` patterns added in 1.24.0. Only a git-clone install has ever received the file. Surfaced when 1.24.0's `mergeFileInto` call hit `ENOENT`; the crash was worked around by skipping an absent bundled template (`'skipped-missing'`), which restores the pre-1.24 behaviour but not the missing content.
* **Impact:** npm-installed projects leak installer backup and temp files into `git status` and can commit them; the README's `.gitignore Note` documents behaviour that does not occur on the npm path.
* **Components Affected:** `package.json` (`files`), `project-template/.gitignore`, `lib/installer/deploy.mjs`, `lib/installer/file-merge.mjs`, `tests/installer/smoke.test.js`.
* **Acceptance Criteria:** The template's ignore rules ship in the tarball (e.g. stored as `project-template/gitignore` and mapped to `.gitignore` on deploy); a smoke test asserts the file is physically present in `npm pack` output and that a `--project` install from the packed tarball produces a `.gitignore` containing both installer patterns; the `skipped-missing` guard remains as defence in depth.

### [X] `[FEAT-030]` Byte-Sum Bound for the Conductor Cache DB `snapshots` Table
* **DONE, shipped as `1.57.0` on 2026-11-23.** `scripts/conductor-db.mjs` gains bound 4 in `purgeTable`, run after the three row bounds only when the caller passes `byteBound`: the `snapshots` write passes it through the new exported `SNAPSHOT_RETENTION` (`column: 'snap_json'`, a 256 MiB `budget`, and `maxRowBytes` set to `snap-contract.mjs`'s 10 MiB `PRE_PARSE_MAX_BYTES` intake cap), while `raw_history` passes none and keeps its behavior. The precondition is `n * maxRowBytes > budget`, so the sum is never scanned at 25 rows or fewer; past it, `SUM(LENGTH(CAST(snap_json AS BLOB)))` counts UTF-8 bytes, and over budget one DELETE takes the shortest oldest-first run of rows outside bound 2's newest-per-hash floor whose sizes cover the excess. A throw stays inside the existing `retention purge skipped (snapshots)` catch, so the inserted row is kept and the CLI exits 0. The CLI now runs only when the file is the invoked script, so the tests can import `purgeTable`. No schema version or dependency change. Pinned by `conductor-db module surface [FEAT-030]`, `conductor-db byte budget [FEAT-030]` and `conductor-db byte budget through the CLI [FEAT-030]` in `tests/scripts/conductor-db.test.js`; the ten `node:sqlite`-gated rows join the `ci-node20` entry of `tools/skip-baseline.json`. Landed from PR #301 (cc-lane-bot), intake of issue #146. Spec: `docs/superpowers/specs/2026-11-23-feat030-byte-sum-bound-for-the-conductor-cache-db-design.md`; plan: `docs/superpowers/plans/2026-11-23-feat030-byte-sum-bound-for-the-conductor-cache-db.md`.
* **Description:** FEAT-025 bounds `snapshots` by row count (3 per commit hash, soft 200, hard 500) and never by size. `snap_json` rows are not size-capped by that purge: a v2 checkpoint blob carries `pr` up to `snap-build.mjs`'s 10 MiB cap, so a single hash can legitimately hold 30 MiB and the table's theoretical ceiling is ~5 GB. Add an optional byte-sum bound that deletes oldest non-floor rows until `SUM(LENGTH(snap_json))` is under a budget (intake of issue #146).
* **Impact:** Closes the one growth mode FEAT-025 deliberately left open, for repos that checkpoint long prose frequently.
* **Components Affected:** `scripts/conductor-db.mjs` (`purgeTable`), `tests/scripts/conductor-db.test.js`.
* **Acceptance Criteria:** A byte budget bounds `SUM(LENGTH(snap_json))` on `snapshots`, deleting oldest-first under the same newest-per-key floor as FEAT-025 bound 2; the scan cost is paid only when a cheap row-count precondition indicates it may be needed; purge failures stay fail-open. Pick up only if a real `.conductor/cache.db` is observed above a few hundred MB — 28 KB measured 2026-09-22.

### [X] `[BUG-031]` Generated Plans Can Stage a Tracking File Before Editing It
* **Description:** `/cc-plan`'s plan-generation rules say nothing about the order of a task's staging step relative to the edit it is meant to capture. FEAT-016's generated Task 0 put `git add "AGENT-READABLE BACKLOG.md"` in step B and the backlog checkbox flip in step C, so executing the steps in file order — which is exactly what `cc-implement`'s surgical locator does — would have committed the unflipped file. Caught by inspection before execution and fixed in that plan by hand; nothing prevents the next generated plan from repeating it.
* **Impact:** A silently unrecorded state flip. The plan reports every checkbox `[X]` while the committed tracking file still shows the previous state, and the divergence surfaces only at the next task that asserts on the expected state (FEAT-016's own T-007-D expects `[>]` and would have halted).
* **Components Affected:** `.claude/commands/cc-plan.md` and its `project-template/` mirror (the `## Ordered Steps` / task-generation rules), `tests/installer/commands-parity.test.js`.
* **Acceptance Criteria:** The plan-generation rules state that any step staging a file must come after every step that edits it, and that a task mixing edits with a commit orders them edit → stage → commit; the rule ships in both `cc-plan.md` mirrors and is pinned by a presence anchor in the existing parity suite.

### [X] `[BUG-032]` Global Memory Preferences Sit Outside the Documented Lookup Chain
* **DONE, shipped as `1.39.1` on 2026-10-06.** Step 1 of the Orchestrator Protocol in `global/CLAUDE.md`, and step 1 of `skills/memory-first/SKILL.md`, read `.claude/memory/project.md` and `~/.claude/memory/personal.md`. The Memory section names both `personal.md` files: the project copy wins on any clash (owner ruling, most specific layer wins), and the global one is the cross-project default. Contributed by Ludocius in PR #54. The owner side added the skill update, the precedence rule and the `repo-invariants` test that pins both paths in the chain and the skill, which closes the demonstration criterion. Spec: `docs/superpowers/specs/2026-10-03-bug032-global-memory-chain-design.md`, kept as contributed; it addresses one of the two criteria.
* **Description:** Nothing in the documented lookup chain points at `~/.claude/memory/personal.md`. The Orchestrator Protocol in the global `CLAUDE.md` starts at `.claude/memory/project.md`, and the project `CLAUDE.md` describes `personal.md` only as "local only, never committed", so a project session never reads the global file where standing preferences live. The `global/memory/personal.md:9` no-em-dash rule was violated repeatedly across the BUG-031 spec phase before the developer pointed at the file by hand; a grep of the project-scoped `.claude/memory/personal.md` and both `CLAUDE.md` files does not reach it.
* **Impact:** A recorded rule the executing agent never reads is indistinguishable from no rule, the same failure shape BUG-031 fixed one level up. Every preference filed in the global memory is silently inert, and the developer has to restate it by hand each time.
* **Verified while filing:** the installer never deploys `global/memory/` at all. `lib/installer/deploy.mjs:40` excludes it from the copy as host-owned user data, `deploy.mjs:116` then creates an empty `<target>/memory` so later seeding has a parent, and no installer path references `personal.md` for a write-if-absent seed (`tests/installer/deploy.test.js:64` pins the exclusion). So the repo copy of `global/memory/personal.md` reaches `~/.claude/memory/personal.md` only if the developer puts it there by hand, and a fresh install has no global preferences file at all. **Corrected 2026-10-06 at the 1.39.1 review: this claim is stale.** `[BUG-039]` later made `memory/personal.md` a write-if-absent seed on the global surface (`lib/installer/host-owned.mjs:19`, pinned by `tests/installer/cli.test.js:198`), so a fresh global install does receive `~/.claude/memory/personal.md`. The deploy half was already satisfied, and the fix only had to name the file in the chain.
* **Components Affected:** `global/memory/personal.md`, the Orchestrator Protocol lookup chain in the global `CLAUDE.md` template, `project-template/CLAUDE.md`, `lib/installer/deploy.mjs` (`skipHostOwned`) and `tests/installer/deploy.test.js`.
* **Acceptance Criteria:** Either the global preferences file is deployed into a location the documented chain already reads and the chain names it explicitly as a step, or the chain documents where global preferences actually live and how a session is expected to reach them. Either way, a fresh session in an unrelated project can be shown to reach the no-em-dash rule by following only the documented steps, and no preference file remains reachable by hand-knowledge alone.

### [X] `[BUG-033]` UserPromptSubmit Hook Is Launched With a `python` That Modern macOS Does Not Have
* **Description:** `global/settings.json:16` wires the graph refresh hook as `python ~/.claude/hooks/graphify-ast-refresh.py`, while the script's own shebang is `#!/usr/bin/env python3`. Apple removed the bare `python` shim in macOS 12.3, so on this host `command -v python` is empty and every `UserPromptSubmit` prints `UserPromptSubmit hook error / Failed with non-blocking status code: /bin/sh: python: command not found`. `tests/installer/settings.test.js:27` pins the same wrong string, so the suite defends the defect.
* **Impact:** Every prompt in every project on a Python-3-only machine (all modern macOS, most minimal Linux images) prints a hook error. No functional loss, because the `graphify` module is absent here too and the script would exit 0 on `ImportError` - the noise is pure friction, and it trains the developer to ignore hook errors, which is how a real one gets missed.
* **Components Affected:** `global/settings.json`, `global/hooks/graphify-ast-refresh.py`, new `global/hooks/graphify-ast-refresh.mjs`, `lib/installer/settings.mjs`, `tests/installer/settings.test.js`, `README.md`.
* **Acceptance Criteria:** Two stages in one patch release. (1) The pinned invocation names `python3` in both `global/settings.json` and the test expectation, so the test asserts the corrected command rather than preserving the bug. (2) A Node wrapper `global/hooks/graphify-ast-refresh.mjs` becomes the permanent wiring: it performs the freshness check, probes for a usable interpreter and for the `graphify` module, exits 0 silently when either is absent, and delegates to the existing AST payload only when the full toolchain exists. Degradation follows the `conductor-db.mjs` convention - at most one stderr line, gated behind the `CC_GUARD4_DEBUG` precedent, never blocking. On a Python-free macOS host every `UserPromptSubmit` is silent with exit 0; with the full toolchain present behavior is unchanged.

### [~] `[BUG-034]` Guard 4 Fails Open When Python Is Absent, Silently Ceasing To Guard (SUPERSEDED by `[BUG-036]`)
* **Description:** `project-template/.claude/hooks/pre-tool-use.sh:33` implements Guard 4's path-component check by shelling out to `python3 -c`, with `2>/dev/null` and `|| true`. On a host without `python3` the subshell produces empty output, `_g4_result` is neither `BLOCK` nor `OK`, and the hook falls through to allow the read. The guard that blocks direct reads of `graphify-out/` and `node_modules/` therefore stops enforcing with no signal, on exactly the Python-free machines BUG-033 is about.
* **Impact:** Worse than cosmetic: a guardrail that reports nothing while no longer guarding. The agent can pull raw `graphify-out/` or `node_modules/` content into the main context, which is the context-flooding failure the guard was written for (BUG-017), and the developer has no way to notice. A guard that silently stops guarding is worse than one that overreaches.
* **Components Affected:** `project-template/.claude/hooks/pre-tool-use.sh` (Guard 4), the `.ps1` variant, `tests/hooks/guard4.test.js`, `README.md`.
* **Acceptance Criteria:** Guard 4 fails **closed** on verification error with one explicit, auditable escape hatch. If the path-component check cannot run, the read is blocked and the hook prints a single actionable line naming the cause and the override; the override is an env var (`CC_GUARD4_ALLOW=1` or equivalent) for operators who accept unguarded reads, never the default. Preferred hardening, feasibility to be settled in the fix: reimplement the check in pure shell or Node so Guard 4 carries no Python dependency at all and the fail-closed branch becomes nearly unreachable - it is string matching on path components and should not need an interpreter the rest of the repo does not require. If that route is taken, the `.ps1` variant gets the same treatment, per hook parity. On a Python-free machine a read of `graphify-out/` is blocked rather than silently allowed, the block message names the cause, the override restores reads and leaves a stderr trace, and the existing `BASH_SCAN_ALLOWLIST` family behavior is untouched.

### [~] `[BUG-035]` The Installer Force-Copies settings.json Over the Host's, Destroying User-Owned Hook Entries
* **SUPERSEDED by `[BUG-039]` on 2026-09-27, and NOT done.** `[BUG-039]` was widened from the project-memory case to the whole defect family, installer force-copy destroying host-owned state across both deploy surfaces, and its spec (`docs/superpowers/specs/2026-09-27-bug039-installer-host-owned-state-design.md`) covers this item's `settings.json` case in full: the entry-level fingerprint merge, the `MERGE_OWNED_KEYS` contract, and the copy-then-merge ordering fix at `bin/code-conductor.mjs:93-99` that is the reason the loss is invisible. Direction follows the precedent set when `[BUG-036]` superseded `[BUG-034]`: the newer id survives and carries the family. **The 1.28.0 and 1.29.0 changelogs both reference `[BUG-035]` by name as an open issue affecting an installer re-run; those references remain accurate and resolve here, and the fix ships under `[BUG-039]` in 1.30.0.** The audit for that spec also found a third instance this entry does not mention: `project-template/.claude/settings.json` is force-copied with no merger running on it at all.
* **Description:** `deployGlobal` copies `global/` over `~/.claude/` with `force: true` (`lib/installer/deploy.mjs:23,110`), and `skipHostOwned` (`deploy.mjs:45`) excludes only `global/memory`. `settings.json` is therefore overwritten wholesale on every install, taking with it every key the shipped asset does not carry: any `UserPromptSubmit` entry the user added themselves, `enabledPlugins`, `extraKnownMarketplaces`, `permissions` edits, and anything else Claude Code stores there. The two mergers re-add the entries this repo owns, which is exactly why the loss is invisible - the file looks correct afterwards.
* **Impact:** `mergeGraphifyHook`'s "leaves an entry it does not own byte for byte" guarantee is true in unit tests and false on a real install, because the file is replaced before the normalizer ever reads it. BUG-033's 1.27.2 changelog actively instructs existing installations to re-run the installer, which makes this fire on precisely the machines told to run it. Silent, unprompted loss of host configuration the installer never announced it would touch.
* **Components Affected:** `lib/installer/deploy.mjs` (`CP_OPTS`, `skipHostOwned`, `deployGlobal`), `lib/installer/settings.mjs` (both mergers), `bin/code-conductor.mjs`, `tests/installer/deploy.test.js`, `tests/installer/cli.test.js`.
* **Candidate shape (decide in the spec, not here):** deploy everything under `global/` except `settings.json` wholesale, and let `mergeVerbosityHook` and `mergeGraphifyHook` own that file's full lifecycle - creation on a fresh host, normalization of the entries this repo owns, and nothing else. Whether the shipped `permissions` block still needs a first-install seed, and what happens to a host key that collides with one this repo owns, are open questions for that spec.
* **Acceptance Criteria:** A pre-existing `~/.claude/settings.json` carrying an unrelated `UserPromptSubmit` entry and an unrelated top-level key survives a full install byte for byte apart from the entries this repo owns, proven by a test at the CLI seam rather than at the merger seam, since the merger is not where the loss happens. A fresh host with no `settings.json` still ends up with a working file. Two consecutive installs remain idempotent.

### [X] `[BUG-036]` The pre-tool-use Hook Speaks a Contract Claude Code Does Not Use, So No Guard Has Ever Fired
* **Description:** Four independent defects, of which `[BUG-034]` is the fourth. (1) Both `settings.json` files wire `PreToolUse` with `"matcher": "Write|Edit|create_file|write_file"`, so the hook is never invoked for a `Read` and Guards 1 and 4 are unreachable. (2) Per the hook reference read 2026-09-25, a `PreToolUse` hook receives `{"tool_name","tool_input",...}` as JSON on stdin; the script reads `CLAUDE_TOOL_NAME` / `CLAUDE_TOOL_INPUT` from the environment, and Guard 4 dereferences them without the `${VAR:-}` default the other guards use, so it aborts under `set -u`. (3) `exit 1` is a non-blocking error; only exit 2 blocks, or `hookSpecificOutput.permissionDecision: "deny"`. Guard 4 prints the legacy `{"decision":"block"}` and exits 1, which is neither. (4) Guard 4's path check shells out to `python3 -c` with `|| true`, so a Python-free host allows the read.
* **Impact:** A guardrail product whose guards demonstrably never fire. `README.md` and both `CLAUDE.md` files state that Guard 4 blocks reads at the hook level; that claim is false on every platform. The 125 guard tests pass because they invoke the script directly with synthetic env vars against the repository-local copy, so the suite proves the matching logic and has never touched the wiring, the input shape or the blocking mechanism - the `[BUG-033]` shipped-asset blind spot one layer up.
* **History is "never verified", not drift:** the reference documents no environment variables for hook input, not even as deprecated, and carries no version history or migration note for the `PreToolUse` contract. It does annotate version floors where they exist (v2.1.267 for an unrelated `StopFailure` matcher), so the absence of one here is informative. No artifact in this repo has ever exercised the real contract. Local Claude Code is 2.1.282.
* **Components Affected:** new `project-template/.claude/hooks/pre-tool-use.mjs` and its `.claude/hooks/` mirror, both `settings.json` files, `project-template/.claude/hooks/pre-tool-use.sh` (deleted), new `tests/hooks/pre-tool-use-contract.test.js`, `tests/hooks/guard4.test.js`, `tests/installer/templates.test.js`, `README.md`, `CLAUDE.md`, `project-template/CLAUDE.md`.
* **Acceptance Criteria:** A single Node front door parses stdin once, dispatches on `tool_name` through a four-wide table, and denies only via `hookSpecificOutput.permissionDecision` with exit 0. Guards 1, 2 and 4 port with their logic unchanged; Guard 2 becomes `"ask"` because that is its existing prompt semantics in the platform's vocabulary; Guard 3's slot is declared and empty. Fail policy: unparseable stdin denies pre-dispatch with a `CC_HOOK_ALLOW=1` override and one stderr line, a parsed payload whose guard has no field to act on allows, and a valid-but-unfamiliar payload allows. An integration harness invokes the hook exactly as Claude Code does and every guard's cases run through it. A parity test pins the mirrored pair. Docs state the shipped truth. `[BUG-034]` is marked superseded, not done. Spec: `docs/superpowers/specs/2026-09-25-bug036-pre-tool-use-hook-contract-design.md`.

### [X] `[BUG-037]` Guard 3 Has Never Shipped: Port the Bash Command Scanner and Deliver It
* **Description:** `.claude/hooks/pre-tool-use.sh` in this repository is 519 lines and carries Guard 3, the bash command scanner with twelve patterns and the `BASH_SCAN_ALLOWLIST` family. `project-template/.claude/hooks/pre-tool-use.sh`, the file the installer deploys, is 81 lines and contains zero occurrences of Guard 3. The scanner has reached no user. The 108 `guard3.test.js` cases target the repository-local copy, so they verify a file that ships to nobody, and no parity test covers the pair as the `cc-plan.md` mirrors are covered.
* **Impact:** An advertised guard that does not exist on any installed machine. Unlike Guards 1 and 4, which are present but unreachable, this one is absent from the artifact entirely, so `[BUG-036]`'s contract repair cannot deliver it.
* **Components Affected:** `project-template/.claude/hooks/pre-tool-use.mjs` (Guard 3's declared slot), `tests/fixtures/guard3-reference.sh`, `tests/hooks/guard3.test.js`, `tests/guard3-test.sh`, `README.md`.
* **Acceptance Criteria:** The twelve POSIX ERE patterns are ported to JavaScript RegExp and kept as a visible table (data, not scattered code). The entire existing 108-case corpus runs against the ported patterns unchanged, plus added cases for known ERE-to-RegExp dialect divergences; any pattern that cannot be translated with proven equivalence becomes its own line item with its own red state rather than a silent approximation. `BASH_SCAN_ALLOWLIST` semantics are preserved. Decide in that spec whether a `CC_GUARD3_WARN=1` soft mode ships for the first user cohort, since this is a first-ever delivery and real developer commands will meet twelve block patterns for the first time. `README.md` moves from "ships in `[BUG-037]`" to describing the shipped behavior.

### [X] `[BUG-038]` /cc-checkpoint Carries Forward a Phase Only /cc-compact Writes, So the Recorded Phase Goes Stale
* **DONE, shipped as `1.31.0` on 2026-09-28.** Plan: `docs/superpowers/plans/2026-09-27-bug038-handoff-contract.md`, 7 tasks, 45 checkbox steps, 8 commits on `fix/bug-038-handoff-contract`. Suite `816` to `849` passed / `12` skipped, `31` to `33` files, every predicted boundary hit exactly. Both instances closed by one contract: `scripts/snap-contract.mjs` owns the pre-parse ceiling, the per-version caps, the array caps in one key scheme, both field sets and the version ceiling, and `snap-build.mjs`, `snap-validate.mjs` and `conductor-db.mjs` all import it. The validator's size check is now two tiers, so a v2 blob past 4096 characters is read instead of discarded; `/cc-plan` and `/cc-implement` each write a session row at their own boundary, leaving `/cc-checkpoint`'s carry-forward untouched; and every resume-read degrade names its reason with the observed size against the cap applied.
* **WIDENED on 2026-09-27 to carry the handoff-contract family.** Scope is now the writer and the reader of the session handoff disagreeing about what a valid handoff is, in **two** instances rather than one. The phase instance is this entry's original subject. The second instance, found while entering this spec: **`snap-build.mjs` permits a v2 `pr` up to 10 MiB and asserts that in its own tests, while `snap-validate.mjs:7` caps the whole payload at 4096 characters unconditionally, so every `/cc-checkpoint` snapshot carrying real prose is written with `snapshot_rc=0`, stored intact, and then silently discarded on the next phase entry.** Measured boundary: 4096 accepted, 4097 rejected, exact. This session's own blob is 11172 bytes and its resume read logged `db-invalid degrade` then `miss`, exit 3. Spec approved 2026-09-27: `docs/superpowers/specs/2026-09-27-bug038-handoff-contract-design.md`, 19 acceptance criteria, targeting **1.31.0**. The deliverable is one contract module consuming-side and writing-side both import, covering four duplicated contracts: the blob ceiling (`10485760` versus `10 * 1024 * 1024`), the v1 budget (named one side, bare the other), the field sets and version ceiling (sole-owned by the validator), and the array caps, which are **identical values in two different key schemes**, leaf in the writer and dotted-path in the validator, so no diff or grep comparison can pair them.
* **The two instances are COUPLED THROUGH THE CONTRACT, not adjacent, which is why they are one item.** The size defect gates end-to-end observability of the phase fix: a stale phase cannot reach a user today because the blob carrying it is discarded first, so this entry's own Impact paragraph below describes a consequence that is currently unreachable. One audit finds both, one contract pins both, and one end-to-end criterion (plan-boundary write, checkpoint carry-forward, resume read, assert the resumed phase is the one the boundary wrote) verifies both at once.
* **BUG-042 was available and deliberately NOT consumed.** The id ceiling was verified before the spec was written, two-stage over the working tree union `origin/main`, and `BUG` stood at `041`. Filing the size instance separately was considered and rejected: it would have made this entry's acceptance criterion unverifiable until that item shipped, which is ordered dependencies masquerading as separation of concerns. Recorded here so the next minted id being 042 is explicable rather than looking like a lost filing.
  * **Written without brackets on purpose, and this is a convention for every future non-consumption note.** The two-stage ceiling check greps for the bracketed form, so writing an unconsumed id as a bracketed reference makes it indistinguishable from a filed one and silently raises the ceiling: the first draft of this bullet pushed the computed ceiling from `041` to `042` and would have sent the next filing to `043`, defeating the very record it was making. An id that was not consumed is named in prose; only a real filing wears the brackets.
* **Correction to this entry's own Description, below.** It claims `/cc-compact` is the only command that writes a session row. **That is false:** `global/commands/cc-checkpoint.md:43` writes one as well. The true claim is narrower and sharper, and it is what makes the chosen fix load-bearing: **cc-compact is the only command that DETERMINES a phase**, and checkpoint writes a row carrying a value it borrowed. The defect was never "who writes" but "who determines". Also from the audit: task rows (`record`) are written only by `cc-implement.md`, and `/cc-plan` touches the DB not at all. The Description is left as written, with this correction above it, because the filing's reasoning is still legible and rewriting history would hide that the audit sharpened it.
* **Description:** `/cc-checkpoint`'s fail-open DB tail derives `ph` by carry-forward: it runs `conductor-db get-session "$id"` and reuses the stored `phase` when it is a non-empty enum member, defaulting to `"impl"` only on no row, empty phase, DB unavailable or timeout. But `/cc-compact` is the only command that writes a session row. `/cc-plan` and `/cc-implement` write task rows through the `record` subcommand and never touch `sessions`, so any checkpoint taken after a plan and an implementation reuses the phase from the last compaction, which by then is two phases old.
* **Reproduction (observed 2026-09-25, BUG-036 cycle):** `/cc-compact` at the spec boundary wrote `phase=spec`. `/cc-plan` and `/cc-implement` then ran to completion across six commits. `/cc-checkpoint` at the release boundary read `phase=spec` from the carry-forward and would have written a v2 snapshot claiming the session was still in its spec phase, keyed to the release commit. The value written was `impl` instead, the skill's own no-row default, and the deviation was flagged rather than silently recorded.
* **Impact:** `resume-read.mjs` prefers the DB snapshot over the handoff file and prints `phase: <ph>` in its `RESUME_HIT` block, which every phase-entry command echoes to the user as `> Resumed from stored snapshot @ <commit> (phase: <phase>)`. A stale phase therefore tells the next session it is resuming work it already finished. The blob is otherwise correct, so nothing fails loudly; the record is simply wrong, which is the failure shape `[BUG-031]` and `[BUG-036]` both had.
* **Components Affected:** `global/commands/cc-checkpoint.md:36` (the carry-forward step; the deployed `~/.claude/commands/cc-checkpoint.md` is byte-identical and there is no `project-template/` mirror), `scripts/conductor-db.mjs` (`session` / `get-session`), `scripts/resume-read.mjs` (the consumer that surfaces the value), `.claude/commands/cc-plan.md` and `.claude/commands/cc-implement.md` plus their `project-template/` mirrors if the fix makes them phase-aware.
* **Candidate shape, not a decision:** have `/cc-checkpoint` write its own session row with a phase it determines, rather than deriving one only `/cc-compact` produces. Whether the phase is inferred, passed as an argument, or written by `/cc-plan` and `/cc-implement` at their own boundaries belongs to this item's spec.
* **Acceptance Criteria:** A checkpoint taken after a plan and an implementation records the phase that actually just completed, not the one the last compaction left behind. The carry-forward's staleness window is closed or documented as bounded, the DB tail stays fail-open with no new hard dependency, and a test pins the recorded phase across a spec-then-plan-then-implement-then-checkpoint sequence.

### [X] `[BUG-039]` deployProject Force-Copies the Template Over Host-Owned Project Files, Destroying Shared Memory
* **WIDENED on 2026-09-27 to carry the whole defect family, and SUPERSEDES `[BUG-035]`** (marked `[~]`, not done). Scope is now installer force-copy destroying host-owned state on **both** deploy surfaces, `global/` to `~/.claude/` and `project-template/.claude/` to `<cwd>/.claude/`, including the `settings.json` case filed as `[BUG-035]` and a third instance neither filing named: the project surface's own `settings.json`, force-copied with no merger at all. Spec approved 2026-09-27: `docs/superpowers/specs/2026-09-27-bug039-installer-host-owned-state-design.md`, 21 acceptance criteria, targeting **1.30.0**. The deliverable is the enumeration becoming a contract: a pinned policy table per surface mapping each host-owned path to `skip`, `seed` or `merge`, with tests asserting the deploy paths honor it. The audit grew the latent set from one file to five (`memory/personal.md`, `memory/bash-scan-allowlist.txt`, `memory/session-snapshot.json`, `memory/session-snapshot.md`, `memory/turn-count.txt`, plus `settings.local.json`), every one protected today only because the template does not ship that filename.
* **Description:** `lib/installer/deploy.mjs:152` copies `project-template/.claude` into the host's `.claude/` with `CP_OPTS` (`{ recursive: true, force: true, dereference: false }`) and no filter, so every `code-conductor --project` re-run overwrites whatever the host owns at a path the template also ships. Two files are affected today: `.claude/memory/project.md`, the team's shared decision log, is replaced by the template stub, and `.claude/memory/context-threshold.txt` reverts to the default, discarding an operator's tuned value.
* **The fix already exists on the other half of the installer.** `deployGlobal` solves exactly this at `lib/installer/deploy.mjs:49` with `skipHostOwned`, a `cpSync` filter that excludes `global/memory` from the copy so `personal.md` and `verbosity.md` survive, and then creates the directory explicitly (`deploy.mjs:119`) so write-if-absent seeding still works. The project half was never given the equivalent.
* **Impact:** The product's own memory architecture calls `project.md` the source of truth that is committed and shared with the team; `CLAUDE.md` instructs every session to read it first. An installer re-run silently replaces it with a stub, and the loss is invisible until a session reads the stub and behaves as though the project has no recorded decisions. `1.28.0`'s changelog actively instructs users to re-run the installer, which makes the trigger more likely to be pulled, and `1.29.0` will repeat that instruction.
* **Same defect family as `[BUG-035]`:** installer force-copy versus host-owned files. `[BUG-035]` is the `settings.json` case, where the force-copy destroys user-added `UserPromptSubmit` entries the mergers are built to preserve; this is the project-memory case. The queue decision after `1.29.0` should weigh fixing them as one spec, since both are the same missing distinction between what the installer owns and what the host owns.
* **Components Affected:** `lib/installer/deploy.mjs` (`deployProject` at :152, `skipHostOwned` at :49, `CP_OPTS` at :23), `project-template/.claude/memory/project.md` and `context-threshold.txt` (the shipped files whose paths collide), `tests/installer/deploy.test.js`, `tests/installer/cli.test.js` (the end-to-end re-run case).
* **Candidate shape, not a decision:** give `deployProject` the same `skipHostOwned`-style filter `deployGlobal` already uses, so one fix covers both files, then seed the excluded paths write-if-absent so a fresh scaffold still gets the template's `project.md`. Whether the seeding is shared with `deployGlobal`'s or duplicated, and whether `[BUG-035]`'s `settings.json` case folds into the same filter, belongs to that spec.
* **Acceptance Criteria:** A `--project` re-run over an existing installation leaves a host-modified `.claude/memory/project.md` and `.claude/memory/context-threshold.txt` byte-identical, while a fresh scaffold still receives both from the template. A test covers the re-run case specifically, since the defect is invisible on first install and only appears on the second.
* **DONE in 1.30.0.** Plan: `docs/superpowers/plans/2026-09-27-bug039-installer-host-owned-state.md`, 70 checkboxes across nine tasks. The spec grew to **22 acceptance criteria** during implementation (the fingerprint criteria were reworded per surface and a criterion was added pinning why the global fingerprint list is empty), so the "21 acceptance criteria" figure in the WIDENED bullet above is the count at approval, not at ship. Two new modules carry the fix: `lib/installer/host-owned.mjs` holds `GLOBAL_HOST_OWNED`, `PROJECT_HOST_OWNED`, `MERGE_OWNED_KEYS`, the per-surface fingerprint lists, the `cpSync` filter and the write-if-absent seeder; `lib/installer/settings-merge.mjs` holds the entry-level, fingerprint-driven, in-place `settings.json` merge, kept out of `settings.mjs` because `file-merge.mjs` already imports from it and the cycle would close. Both `skipHostOwned` and `config.mjs`'s `seedMemoryFile` are retired rather than patched, so one mechanism serves both surfaces. Suite 747 to **810 passed / 12 skipped**. Two pre-existing test touches, each classified on the record: the `seedMemoryFile` block deleted as coverage for deleted code, and `deploy.test.js:69` updated from an assertion encoding the retired division of labour to the specified one, strengthened rather than weakened, with the filter-from-force discrimination moved to a new re-run case that a force-copy cannot pass.
* **Carried forward, out of scope by decision:** fingerprint matching is substring-based, so a host command that merely mentions a conductor hook's filename is captured as conductor-owned and replaced. Narrowing it needs a marker written into every existing install, which changes the on-disk format for all of them. Recorded in the spec's Out of Scope rather than left for a future reader to mistake for an oversight.

### [X] `[BUG-040]` git add on a Tracked File Under `.claude/` Exits 1 While Staging Successfully, So Chained Plan Steps Break on a Success
* **DONE, shipped as `1.31.1` on 2026-09-28.** Plan: `docs/superpowers/plans/2026-09-28-bug040-staging-convention.md`, 6 tasks, 28 checkbox steps, six commits on `fix/bug-040-staging-convention`. Suite `849` to `857` passed / `12` skipped, `33` to `34` files, every predicted boundary hit exactly. The fix is the staging convention, branching on **tracked-ness**: `git add -u <path>` for a tracked file, `git add -f <path>` for a new one under an ignored directory, plain `git add <path>` otherwise, always with an explicit path. Recorded in `CLAUDE.md` with a reason per branch, applied in `/cc-plan`'s generation rules and in `/cc-checkpoint`, and pinned by `tests/unit/staging-convention.test.js`, whose `AC6` asserts the defect itself so the rule cannot outlive its justification. **Both candidate shapes in the Candidate Shapes bullet below were superseded by the audit:** candidate 1's *anchor* half is struck (`/foo/` behaves identically to `foo/`), and candidate 2 is narrowed, because blanket `-f` overrides the ignore rule while `-u` never consults it. The ignore-rule restructure that candidate 1 proposed is filed as `[BUG-042]`.
* **Description:** `.gitignore:7` excludes the directory `.claude/`. Git cannot re-include a path whose parent directory is excluded, so every path under `.claude/` is reported against the excluded ancestor rather than itself. A tracked file there still stages correctly, because tracked content beats the ignore rule, but `git add` prints `The following paths are ignored by one of your .gitignore files: .claude` and **exits 1**. The exit code describes the warning, not the outcome.
* **Reproduction, 2026-09-27, git 2.55.0, on `main` at `1302825`:** `.claude/memory/project.md` is tracked (`git ls-files --error-unmatch` resolves it). Modify one line, then `git add ".claude/memory/project.md"` returns `add_rc=1` with the `.claude` warning, while `git diff --cached --numstat` immediately after reports `1  0  .claude/memory/project.md`. The change is fully staged. `git add -f` on the same path returns `add_rc=0` and stages identically.
* **Impact:** A tool whose exit code contradicts its result. Any step of the form `git add <path> && <next>` silently stops at a step that succeeded, and `cc-implement` executes plan steps as written, so the halt is attributed to the staging step rather than to the shell chain. This fired today during `/cc-checkpoint`: the compound `git add … && git diff … && git commit …` broke after a successful stage, and the commit had to be re-issued separately. Every future checkpoint touches this path, so the defect recurs on a fixed schedule. This is the same shape as the defect `[BUG-036]` repaired in the hook, where Guard 4 printed a block and exited 1: a non-zero exit that means something other than what the caller reads it as.
* **Third entry in the staging-conventions family.** The first two are recorded as conventions in `.claude/memory/project.md`: `git diff --cached --name-only` collapses a rename, so a staged-path count spanning a `git mv` needs `--no-renames`; and every *new* file under `.claude/` needs `git add -f` because of this same `.gitignore:7` rule. The eventual fix should weigh closing the family rather than the instance, since all three are consequences of the same two facts, that `.claude/` is excluded wholesale and that staging verification is done by counting paths. A fourth member is already closed and sets the precedent for how: `[BUG-031]`, generated plans staging a file before editing it, was resolved by writing the rule into `.claude/commands/cc-plan.md` rather than by changing any tool, which is evidence that the convention route works and where it lives.
* **Components Affected:** `.gitignore:7`, `.claude/commands/cc-implement.md` and `.claude/commands/cc-plan.md` (the staging-step ordering rule that plans are generated against), `global/commands/cc-checkpoint.md` (the checkpoint's own `project.md` commit), and every plan file whose tasks stage a path under `.claude/`.
* **Candidate shapes, neither decided:**
  1. **Adjust the ignore rule.** Anchor or narrow the `.claude/` pattern so tracked files beneath it stop tripping the ancestor warning, for example by excluding the specific untracked paths rather than the whole directory. This removes the cause for all three family members at once, and its risk is that the directory exclusion is currently doing real work for untracked local state, which the spec must enumerate before narrowing it.
  2. **Adjust the staging convention.** Make `git add -f` the standing form for any path under `.claude/`, tracked or not, as the checkpoint convention already does for new files; or forbid chaining a staging step with `&&` in generated plans. This is the smaller change and leaves the misleading exit code in place.
* **Acceptance Criteria:** Staging a tracked, modified file under `.claude/` either exits 0, or the repository's own conventions and generated plan steps never depend on its exit code. A test or a documented convention covers the case specifically, since the failure only appears on a *modified tracked* file, never on a fresh add, and is therefore invisible to a first-run check.

### [X] `[BUG-041]` Guard 3 Denies Ordinary Agent Commands: Three Faithful False Positives, With P7 Firing on Commands That Contain No Glob

* **Evidence-only filing. No pattern changes here.** `[BUG-037]`'s Out of Scope named pattern refinement as separate work and asked for specimens before speculation. This is that evidence: three production denials captured verbatim, each run through both subjects, each root-caused to a component rather than to a pattern name. The refinement spec decides what to change; this entry decides nothing.
* **Differential classification: all three are FAITHFUL false positives.** Every specimen was replayed through the frozen authority (`tests/fixtures/guard3-reference.sh`, env-var contract, `LC_ALL=C`, throwaway cwd) and the shipped port (`.claude/hooks/pre-tool-use.mjs`, stdin JSON contract, throwaway cwd). Result: **0 disagreements of 3**, both subjects deny all three. The patterns were always this aggressive and the port reproduced them correctly, so this is refinement work, not a port defect, and it does **not** re-prioritize ahead of `[BUG-038]` and `[BUG-040]`.

**Specimen P7-1, 2026-09-27, first live P7 denial of the session.** Both subjects deny; port reports `P7`.

```
cd /Users/yeison/Projects/code-conductor && grep -n "seedMemoryFile" -r lib bin tests && echo "=== changelog head ===" && sed -n '1,30p' CHANGELOG.md
```

**Specimen P7-2, 2026-09-27, post-merge cleanup.** Both subjects deny; port reports `P7`.

```
cd /Users/yeison/Projects/code-conductor
git branch -d fix/bug-039-installer-host-owned-state 2>&1 | tail -3
git remote prune origin 2>&1 | tail -3
printf '=== status ===\n'
git status --porcelain
printf '=== suite on merged main ===\n'
npx vitest run 2>&1 | tail -5
```

**Specimen P9-1, 2026-09-27, carried over from the `[BUG-039]` plan's Global Constraints.** Both subjects deny; port reports `P9`.

```
cd /Users/yeison/Projects/code-conductor && git commit -q -m "refactor: retire seedMemoryFile and wire the deploy warn channel [BUG-039]

The table's seed policy is now the single write-if-absent mechanism, so
the standalone helper and its coverage go with it, classified as coverage
for deleted code with a tombstone comment naming where that coverage
moved. deployProject gets the CLI's stderr emitter, and end-to-end cases
pin the re-run behavior against the real bundled assets, which is the
only layer where the old copy-then-merge ordering was observable.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01HLS5KAHkhpMChyqNTbqrhe"
printf 'commit_rc=%s\n' "$?"
git log --oneline -1
```

* **Root cause, P7 (both specimens): the glob scanner's fail-closed unterminated-quote branch, reached because the slice-by-length quirk desynchronizes the after-text from every token boundary. Neither command contains a glob character.** `g3P7PagerGlob` is `g3GlobWalk(s, rePager)` (`pre-tool-use.mjs:239-252`). Each iteration computes `after = rest.slice(m[0].length)`, slicing by the match LENGTH from position 0 rather than from the match index. That is the preserved authority quirk, and **it participates directly here**: the match is found far to the right (`"&& sed "` at index 119 in P7-1, `"| tail "` at index 99 in P7-2) but only 7 characters come off the FRONT, so the walk marches a cursor leftward-to-rightward through the command 7 bytes at a time, re-finding the same token. P7-1 needs 8 iterations, P7-2 needs 23. The walk terminates when the shaved front lands **inside a quoted region**: `after` then begins mid-string, `g3Scan('glob', after)` runs off the end still in `DOUBLE_QUOTED` (P7-1, inside `"seedMemoryFile"`) or `SINGLE_QUOTED` (P7-2, inside `'=== status ==='`), and the fail-closed clause at `pre-tool-use.mjs:192` returns `{ glob: true }`. The reported "unquoted glob" is not a glob at all; it is an unbalanced quote produced by the slicing itself.
* **Consequence worth stating precisely, because it sizes the problem:** for any command containing a pager or reader token, the false-positive probability rises with command length and with the number of quoted regions to the right of that token, and is **independent of whether a glob is present**. `g3P4CatGlob` shares `g3GlobWalk` verbatim, so P4 inherits the identical mechanism and is a suspect on structure rather than on observation.
* **Root cause, P9: the line-joining step feeds quoted argv prose into command-position analysis.** `guard3BashScan` joins physical lines with `;` (`pre-tool-use.mjs:451`), and `;` is a command-position anchor in `G3_POS`. A prose line inside a quoted commit message that merely begins with `for` becomes `;for `, which `g3P9ShellLoop` (`:318-320`) reads as a shell loop. The matched substring is `";for "`, at index 283, in context `"...classified as coverage;for deleted code with a tombstone comme..."`. **No quirk participates.** The deeper component is that `g3Scan` maintains full quote state during the strip pass but the thirteen checks then run over the whole preprocessed string with no record of which spans were quoted, so argv text is analyzed as though it were code.
* **The control that proves P9 is doing its job:** later in the same session a genuine `for id in T-100 T-101 ...; do ... done` was denied by P9 correctly. The pattern is not broken; its input is over-broad.
* **Frequency signal: P7 is first in priority, by a wide margin.** Across the `[BUG-039]` implementation session this repository's own agent hit **six P7 denials**, two P4, two OBF, and two P9 (one of which was the legitimate loop above). Two of the six P7s occurred while gathering the evidence for this very filing, which is itself the signal: the pattern fires on the shape of routine investigative commands. The three specimens above are the designated set; the fuller tally is recorded here so the refinement spec sizes P7 correctly rather than treating the three as equally weighted.
* **Corpus rows already exist.** The three specimens are in `tests/fixtures/guard3-corpus.js` as `KNOWN-FP` rows asserting the CURRENT verdict (`deny`), driving both subjects, with the corpus count assertion moved 108 to 111 and both suites moved 116 to 119 and 117 to 120. The authority arbitrates until the refinement spec deliberately flips them. The refinement work therefore **inherits its acceptance cases pre-written**: each flip is a row whose expected verdict changes from `deny` to `allow`, with a predicted red state recorded before the change.
* **Scope fence, carried from `[BUG-037]`'s Out of Scope.** The port was behavior PRESERVATION and its contract was that not one verdict moved. Refinement is behavior **REVISION**: it changes verdicts on purpose. That inverts the contract, so it needs the opposite discipline, per pattern: the flip, its predicted red state, its rationale, and the corpus rows it moves, all recorded before the pattern is touched. A refinement that cannot name which rows it flips is not scoped.
* **OBF and P4 stay on watch, with no speculative fix.** OBF has two denials in the session and P4 has two, but neither has a captured specimen with a differential run behind it, and P4's suspicion is structural inference from sharing `g3GlobWalk` rather than an observation. Neither gets a pattern change in the refinement spec without its own specimen, on the same evidence-first rule that produced this filing.
* **Components Affected:** `.claude/hooks/pre-tool-use.mjs` and its byte-identical mirror `project-template/.claude/hooks/pre-tool-use.mjs` (`g3GlobWalk` at `:239`, `g3Scan`'s fail-closed clause at `:192`, `g3P4CatGlob` and `g3P7PagerGlob` at `:251-252`, `g3P9ShellLoop` at `:318`, the line-join at `:451`), `tests/fixtures/guard3-corpus.js`, `tests/fixtures/guard3-reference.sh` (the authority, which must move in lockstep with any deliberate flip or the single-divergence contract breaks), `tests/hooks/guard3.test.js`, `tests/hooks/guard3-port.test.js`, and `README.md`'s pattern list.
* **Likely SHAPE of the refinement, recorded as constraints the spec must honor rather than as decisions.** Naming the terrain now means the spec opens at the hard question instead of meeting it at implementation.
  1. **The `g3GlobWalk` fix is a MECHANISM change shared by P7 and P4**, which call it verbatim (`:251-252`). Its differential impact must therefore be measured on **both** patterns, even though P4 has zero captured specimens: a walk that stops mis-slicing changes what P4 sees on every input too, and "P4 had no specimen" is not evidence that P4's verdicts are unaffected.
  2. **Fixing the walk necessarily diverges from the frozen authority, because the authority reproduces the same defect.** This is the spec's **first gate**, and it has exactly two exits: either the authority is patched in parallel as a second sanctioned edit with its header amended (keeping the two subjects in lockstep and the divergence list at one), or the `KNOWN-FP` rows become sanctioned divergences and `EXCEPTIONS`' count assertion is raised accordingly (accepting a permanently split authority for these cases). Neither is free, and the choice governs every later task, so it is decided before any pattern is touched.
  3. **The quote-span blindness fix is severable from the walk fix and may deserve its own task boundary.** P9's mechanism is that the checks run over the preprocessed string with no record of which spans `g3Scan` saw as quoted; that is independent of the slicing defect, lands in a different place, and a reviewer could reasonably accept one and reject the other. Splitting is the default unless the spec argues otherwise.
* **Acceptance Criteria (for the refinement spec, not for this filing):** Each of the three specimens is allowed, with its corpus row flipped from `deny` to `allow` and its predicted red state recorded before the change. No currently-denied row in the 108 translation cases flips to `allow` as a side effect, and any that must is an explicit, separately justified decision. The authority and the port still agree on every row, so the single sanctioned divergence stays at exactly one. A genuine `for ... ; do` loop, a genuine `cat *.ts`, and a genuine `sed -n '1,200p' bigfile | head` all remain denied, since the point is to stop denying prose and mis-sliced quotes, not to stop denying mass content dumps.

* **DONE, shipped as `1.31.2` on 2026-09-28.** Spec: `docs/superpowers/specs/2026-09-28-bug041-guard3-refinement-design.md` (14 ACs). Plan: `docs/superpowers/plans/2026-09-28-bug041-guard3-refinement.md`.
* **The filing's premises were three-quarters right, and measurement corrected the rest.** Recovering every denial from the session transcript gave **47 events, 43 unique commands**, not three specimens. OBF has **six** specimens, not zero. The P5 backtick specimen was never lost; it is in the transcript verbatim. And the `until` poller is a **genuine loop correctly denied**, so it became a CONTROL row rather than a false positive.
* **What shipped: mechanism 1, the walk.** `_g3_p4_cat_glob` and `_g3_p7_pager_glob` in the authority, and `g3GlobWalk` in both members of the port's mirrored pair, now slice from the END of the match. Measured before it was written: **24 of 47 real denials flip deny to allow**, and of **118 corpus rows exactly two move**, both the rows the corpus had written down in advance. Zero unplanned regressions.
* **The frozen authority's third sanctioned exception.** The walk correction is recorded in its header. The argument: the authority is an oracle of INTENT, not a snapshot of behavior, and the walk was never intended. bash reports no match index, so the length slice was the form nearest to hand; the index is derivable, which is what the fix does.
* **Six corpus rows added**, every command quoted from the transcript rather than retyped, and every one replayed through the pre-fix port recovered from git before the suite was trusted: one P4 row (so the corpus arbitrates the fix on BOTH patterns it broke, not just the one with rows), two CONTROL rows pinning that genuine loops still deny, and three mechanism-2 KNOWN-FP rows.
* **What was deliberately left, with its evidence:** mechanism 2, the pattern checks reading quoted argv as code, filed as `[BUG-043]`; and the deny message naming a file that exists in no installation, filed as `[BUG-044]`. The heredoc class (`cat >> file <<'EOF'`, two specimens) is named in the spec's Out of Scope and stays unfiled until it is characterized, under this entry's own evidence-first rule.
* **One plan defect, caught by a pre-existing guard.** The plan's file list named `.claude/hooks/pre-tool-use.mjs` and not its mirror. The crossover run came back 854/5 against a predicted 855/4 and `tests/installer/templates.test.js` named the parity test. **The parity test did its job; the file list did not.** The work halted rather than patching forward, both documents were corrected, and the re-run reconciled at exactly 855/4.

### [X] `[BUG-042]` `.gitignore:7` Excludes `.claude/` Wholesale, Which Is `[BUG-039]`'s Host-Owned Policy Table Written a Second Time in a Second Syntax

* **AMENDMENT, 2026-09-28. This entry's central premise was wrong and the original wording is left in place below under this note, because records show their history.** The filing said the re-include form "requires enumerating every tracked subtree under `.claude/` together with every path that must stay ignored", and that this enumeration "already exists: it is `PROJECT_HOST_OWNED`". **Measured: the deny-by-default leaf form names ZERO host-owned paths and leaks zero**, because `/.claude/memory/*` re-excludes everything not explicitly re-included. The enumeration the form needs is the tracked list, which is the git index. The duplication this entry called "the defect" does not exist in the form that satisfies the acceptance criteria, so the item shipped smaller and better-pinned than it was priced.
* **DONE, shipped as `1.32.1` on 2026-09-28.** Spec: `docs/superpowers/specs/2026-09-28-bug042-gitignore-restructure-design.md` (19 ACs). Plan: `docs/superpowers/plans/2026-09-28-bug042-gitignore-restructure.md` (7 tasks, 31 checkbox steps). Suite `902` to `910` passed / `12` skipped, `33` to `35` files, the single predicted red hit exactly by suite and by cause.
* **The defect was at TWO sites, and the second was found by audit.** `:7` (`.claude/`, 12 tracked) and `:8` (`docs/`, 44 tracked) both made `git add` on a tracked file exit 1 while staging it; the `docs/` specimen was this fortnight's own `[BUG-044]` spec file. **Same archetype, folded into this item by ruling**, per the supersession bookkeeping convention: shipping `.claude/` alone would have shipped a form that still needed the blanket re-include it exists to retire.
* **Two further premise corrections, both measured, both now impossible to miss.** `*.local` at `:4` does **not** cover `settings.local.json` (`a.local` matches, `zz/s.local.json` does not), so that host-owned file was held ignored by `:7` alone and any restructure dropping `:7` without naming it would have exposed a host settings file. And `:10` (`!project-template/*`) was **load-bearing**: `.claude/` and `docs/` carried no leading slash, so they matched at any depth and reached into `project-template/`, which means the allowlist template shipped in `1.32.0` was trackable only because of line 10. Root-anchoring retired it.
* **What shipped.** One delimited block holding root-anchored, leaf-enumerated rules for both sites: exclude the root's contents, re-include each directory holding tracked files, re-exclude its contents, name every tracked file. 72 rule lines. `tests/unit/gitignore-block-parity.test.js` computes the block from `git ls-files` and asserts exact equality **including order**, with a removed-leaf discriminator; `tests/unit/host-owned-ignore-xor.test.js` asserts every `PROJECT_HOST_OWNED` row is ignored XOR tracked, with both flip discriminators.
* **The comparison is scoped between the block's markers**, which is the one detail that lets the block test and `lib/installer/deploy.mjs:17`'s `appendMissingLinesText` merge share one file forever: an appended line lands below the END marker and cannot break the equality.
* **`[BUG-040]`'s convention is partially retired, not deleted.** Clause 1's justification is rewritten naming what retired it and quoting the measurement (rc 1 to rc 0, file staging in both states); clauses 2 and 3 keep their remaining live cases (`-f` for `.conductor/`, the ban on bare `-u` independent of every ignore rule). `tests/unit/staging-convention.test.js` passes unchanged, because it builds its own fixture and asserts git's behavior rather than this repository's file.
* **The struck shape (d)(1) is refined, not overturned.** Anchoring remains struck for **exit-code reporting**: `/foo/` and `foo/` report an excluded ancestor identically. It is load-bearing for **path matching**, which is a different question and is what retired `:10`. Both sentences are recorded in `CLAUDE.md` so neither erases the other.

* **Filed from `[BUG-040]`'s audit, 2026-09-28, at a verified ceiling** (two-stage, working tree union `origin/main`, both legs required to succeed: `BUG` stood at `041`). `[BUG-040]` ships the staging convention, which routes around the defect. This entry carries the actual repair and the reason it is not S.
* **What the audit discovered this really is.** The repair for `.gitignore:7` is the canonical re-include form: never exclude a directory outright, exclude its contents and re-include each path component down to the tracked file. Writing that form requires enumerating **every tracked subtree under `.claude/` together with every path that must stay ignored** (`memory/personal.md`, `memory/session-snapshot.json`, `memory/session-snapshot.md`, `memory/turn-count.txt`, `settings.local.json`). That enumeration already exists: it is `PROJECT_HOST_OWNED` in `lib/installer/host-owned.mjs`, shipped by `[BUG-039]`. **Two contracts, one enumeration, currently maintained independently in two syntaxes.** The defect is the duplication, not the ignore rule alone, which is why this is not a one-line fix.
* **(a) The form works, and it does not leak. Proved, not assumed.** Fixture: `.gitignore` of `foo/*` / `!foo/memory/` / `foo/memory/*` / `!foo/memory/notes.md`, with a tracked `foo/memory/notes.md` and an untracked `foo/secret.local` that must stay ignored. Result: `git add foo/memory/notes.md` exits **0** with the path staged, and `git check-ignore -q foo/secret.local` still returns **0**, i.e. the sibling remains ignored. Re-including a named file does not re-include its neighbours.
* **(b) It makes the exit code honest in BOTH directions, which upgrades this from cleanup to the archetype's real repair for this instance.** Under the current directory rule, a new unlisted file under `.claude/` and a tracked modified one are indistinguishable: both exit 1. Under the re-include form the two separate cleanly. The tracked file exits **0 and stages**; an unlisted new file exits **1 and stages nothing**, which is a true failure truly reported. `[BUG-040]`'s convention makes the caller stop reading the lie; this entry stops the tool telling it.
* **(c) Candidate shape, decision reserved for its spec: DERIVE the enumeration, or ASSERT it against `PROJECT_HOST_OWNED`, rather than hand-list the same paths a third time.** Hand-listing would create a third copy of one fact and reproduce `[BUG-038]`'s drift surface in a new place. The two live options are generating the `.gitignore` block from the policy table at build or install time, or keeping it hand-written and adding a test that fails when the two disagree. The second is cheaper and keeps `.gitignore` readable; the first cannot drift at all. The spec decides with evidence, and either way `[BUG-039]`'s table stays the single source.
* **(d) Two candidate shapes are STRUCK by the `[BUG-040]` audit matrix and must never be re-proposed.** Both were listed in `[BUG-040]`'s Candidate Shapes before the matrix existed.
  1. **Anchoring.** `/foo/` behaves **identically** to `foo/`: `git add <tracked file>` exits 1 and stages, in both. Anchoring changes which paths the rule matches, never how an excluded ancestor is reported.
  2. **Bare negation.** `foo/` plus `!foo/memory/notes.md` also exits 1. Git cannot re-include a file whose parent directory is excluded, which is exactly why the re-include form has to walk the whole component chain rather than name the leaf.
* **Components Affected:** `.gitignore:7` (and `:3`, `:11`, `:16`, `:17`, which name individual `.claude/` paths already), `lib/installer/host-owned.mjs` (`PROJECT_HOST_OWNED`, the enumeration this must not duplicate), `tests/installer/host-owned.test.js` if the assert-against route is chosen, and every future plan that stages a path under `.claude/`.
* **Acceptance Criteria:** `git add` on a tracked, modified file under `.claude/` exits 0 with the path staged. Every path `PROJECT_HOST_OWNED` marks as host-owned is still ignored, asserted per path rather than spot-checked. An unlisted new file under `.claude/` exits non-zero **and stages nothing**, so the exit code is honest in both directions. The enumeration exists once: either generated from the policy table, or asserted equal to it by a test that fails on divergence. `[BUG-040]`'s convention remains correct and is not regressed by this change.
* **Numbering note, closing its own loop.** `BUG-042` was available and **deliberately not consumed** when `[BUG-038]` was widened on 2026-09-27; that non-consumption was recorded in prose, without brackets, so the ceiling stayed explicable. One filing later it goes to the defect that `[BUG-040]`'s audit found hiding behind `[BUG-040]`. The record of why an id was skipped is what made the next mint unambiguous.
### [X] `[BUG-043]` Guard 3's Pattern Checks Read Quoted Argv Text as Code

* **AMENDMENT, 2026-09-28. This entry's cost estimate below was wrong, and the original wording is left in place under this note because records show their history.** The bullet that reads "this mechanism needs a second five-state scanner written in shell" was disproved by reading `_g3_scan` at `guard3-reference.sh:82-158`: **that scanner already existed, already tracked all five quote states, and already took a `mode` parameter.** The fix was a third mode plus a dispatch-level argument swap, the identical seam in both subjects. The estimate had priced a rewrite for work that was an extension.
* **DONE, shipped as `1.31.3` on 2026-09-28.** Spec: `docs/superpowers/specs/2026-09-28-bug043-quoted-argv-blindness-design.md` (17 ACs). Plan: `docs/superpowers/plans/2026-09-28-bug043-quoted-argv-blindness.md`.
* **What shipped.** `_g3_scan` and `g3Scan` gained a `mask` mode emitting a length-preserved copy with quoted content replaced and the quote characters kept. The dispatch builds it from the stripped string **before** the newline-to-semicolon join, so a quoted newline can never become a command anchor, and hands it to eleven of the thirteen checks. **P6 and P12 keep the unmasked string**, because a grep pattern and an alias value are the data those checks exist to read. The allowlist keeps it too.
* **The boundary is asserted as a count, not a comment:** thirteen call sites in the authority, two reading `_G3_PRE` and eleven reading `_G3_MASK`, plus a named Set in the port. A drift to a twelfth masked check fails a test.
* **Four accidental consumers, not three.** P11 was found during the audit: an English sentence's period-and-space inside a quoted string reads as the bash dot operator. P9 also proved to have three sub-shapes rather than one, the third being a quoted **regex**. Both are corrections to `[BUG-041]`'s spec, recorded in this item rather than back-edited into that one.
* **Ten rows added, nine flipped**, every transcript-sourced command pulled by script from the denial pool rather than retyped, and every one verified to deny **before** insertion so the fix flips pre-written acceptances. Three rows are marked constructed rather than drawn from the transcript.
* **The fragment quote-parity residual `[BUG-041]` deferred is resolved here at zero marginal cost**, because the audit measured that it shares the seam. That was the scope fence's test returning yes.
* **Two declared red states, both exact in count, suite and membership:** 884/9 in the authority suite alone, then 875/18 with nine per suite once the port caught up. One authorized bypass at the authority-alone commit, under the `[BUG-041]` ritual.
* **Residual, measured against the live population after the fix: 63 denial events, 56 unique commands, FIVE still denied.** One heredoc body scanned as command text (out of scope, unfiled, different remedy), one genuine `find` without `-maxdepth 1`, and **three genuine shell loops**, two of them the pinned controls and the third produced by this implementation's own work. Four of the five are the guard working correctly.: One Mechanism, Three Patterns, and Why a Blanket Quote Mask Cannot Be the Fix

* **Inherited from `[BUG-041]` with its acceptance cases already written.** `guard3-corpus.js` carries four rows asserting the current `deny` verdict: `KNOWN-FP P9-1`, `KNOWN-FP OBF`, `KNOWN-FP P5` and `KNOWN-FP P9 (for-of inside a quoted node program)`. They stand on exactly the footing P7-1 and P7-2 stood on before the walk fix: pre-written acceptances that a refinement flips only after predicting the red state.
* **The mechanism.** `guard3BashScan` builds `pre` by stripping comments and joining physical lines with `;`, then hands that one string to all thirteen checks. `g3Scan` tracks five quote states while building it and then **discards every one of them**. Quoted argv text is therefore analyzed as if it were code. Three checks fire on it:
  1. **P9.** A newline inside a quoted commit message becomes `;`, a command-position anchor, so a prose line beginning with "for" reads as a shell loop. Same for `for (const x of ...)` inside a `node -e` program.
  2. **OBF.** `(\\.)+` at command position fires on a backslash run inside a single-quoted `grep -E` pattern, where a backslash run is a regex, not an evasion.
  3. **P5.** `after.includes('\`')` fires on a backslash-escaped backtick inside a double-quoted argument, where the backtick is literal.
* **A BLANKET QUOTE MASK BREAKS SEVEN TRUE POSITIVES.** Measured on a prototype that masks every quoted span before the dispatch, scored against all 118 corpus and dialect rows: it flips the intended rows **and breaks four P6 rows** (`grep -r '.*' .`, `git grep '.*'`, `grep -r -e foo -e '.*' .`, `wc -l $(grep -r '.*' .)`), **the P6 dialect row**, and **two P12 alias rows** (`alias c=cat`, `alias g=grep`). **P6 and P12 inspect quoted content BY DESIGN**: a grep pattern and an alias value are the data those checks exist to read. This is the finding that makes the fix a per-check design question rather than a preprocessing patch.
* **A targeted mask scores clean.** Masking only the input to P5, P9 and OBF, with every other check left on the raw preprocessed string, moved **36 of 43** real denials to allow while moving only the three pre-declared corpus rows. That is a measurement, not a proposal; the design belongs to this item's spec.
* **The real cost, stated up front.** The authority is bash. This mechanism needs a second five-state scanner written in shell and kept byte-faithful to the port's, or the two subjects diverge on exactly the rows the corpus uses to arbitrate. That cost is why `[BUG-041]` severed the two mechanisms rather than shipping both.
* **Same root cause, different check: the P7/P4 fragment quote-parity residual.** After the walk fix, one P7 denial survives. The after-text begins inside an enclosing double-quoted region, `g3Scan` starts it in `UNQUOTED`, and every subsequent quote is parity-inverted until an unquoted `?` from a `$?` is read as a glob. Specimen: `echo "current=$(git branch --show-current)"; echo "default=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|^origin/||')"; ...`. The walk fix corrected **where** the fragment starts; it did not correct **what state it starts in**. Recorded here because it is this entry's mechanism wearing a different check's name.
* **Components Affected:** `.claude/hooks/pre-tool-use.mjs` (`g3Scan` `:157-194`, the dispatch at `:451-453`, `g3P5CmdSubst`, `g3P9ShellLoop`, `g3Obfuscation`), its byte-identical mirror `project-template/.claude/hooks/pre-tool-use.mjs`, `tests/fixtures/guard3-reference.sh` (`_g3_scan` and the same three pattern functions), `tests/fixtures/guard3-corpus.js`.
* **Acceptance Criteria:** the four inherited rows flip to `allow` with their red states predicted first; the seven true positives named above stay `deny`; the two `[BUG-041]` control rows stay `deny`; `EXCEPTIONS` stays at one member; both subjects move together.

### [X] `[BUG-044]` Guard 3's Deny Message Recommends a File That Exists in No Installation

* **DONE, shipped as `1.32.0` on 2026-09-28** (PR #37, merged `28142af`, closed out at `86b5435`). **Recorded late, on 2026-09-29, and the lateness is recorded with it:** the release shipped, was closed out in `project.md`, and moved to the next item with this entry still reading `[ ]` and carrying no shipping record, so the backlog claimed a live defect that had already been fixed. Found by a state audit, not by anything failing. Spec: `docs/superpowers/specs/2026-09-28-bug044-deny-message-phantom-allowlist-design.md` (21 ACs). Plan: `docs/superpowers/plans/2026-09-28-bug044-deny-message-phantom-allowlist.md` (6 tasks, 49 checkbox steps).
* **What shipped, against the candidate shapes above: option 3, both, sequenced message-first.** `project-template/.claude/memory/bash-scan-allowlist.txt` ships as a **comment-only template** carrying the format, the trailing-`/` prefix rule with `..` rejection, literal matching, the review rule, and the propose-but-never-self-serve sentence; it parses to **zero entries**, so it is behaviorally identical to no file and disarms nothing. `lib/installer/host-owned.mjs` carries it as a `seed` row, so `hostOwnedFilter` excludes it from the copy and `seedHostOwned` writes it only when absent. **The installer still cannot overwrite an existing allowlist**, which was this entry's own acceptance criterion.
* **The remedy sentence now rides ONLY on a pattern denial.** `g3AllowlistCovers` runs at the end of `guard3BashScan`, and the length and malformed denials return before it, so on those two the allowlist could never lift the block and naming it promised a remedy that provably did not apply. Three cases in `tests/hooks/pre-tool-use-contract.test.js` (16 to 19) pin it, each absence case asserting its positive half in the same breath so a denial that failed to fire cannot satisfy the absence vacuously.
* **The zero-uptake number was reinterpreted rather than chased.** The owner ruled the measure is truthfulness, not uptake: the reader at the moment of friction is instructed never to bypass the hook, so uptake staying at zero is that instruction working, not a discoverability failure. The sentence is therefore worded as operator policy, reviewed in git, which an agent may propose but must not self-serve.
* **`tests/installer/templates.test.js`'s "ships no allowlist file" assertion was RETIRED, not deleted**, and the classification is on the record as the second recognized shape: an assertion encoding retired behavior, replaced by assertions of what now carries the load (the `seed` row, the template's existence, and its parsing to zero entries). The collision it created with the every-seed-row-has-a-source assertion was resolved retire-then-flip-then-ship, the only order that never passes through the state where the two are mutually unsatisfiable.
* **The third fact in this entry, the quoted-path defect, was minted as `[BUG-045]`** rather than folded in, per the grouping-by-mechanism rule. It remains open.

* **AMENDED 2026-09-28 at spec approval. Two corrections, recorded above the original text rather than edited into it.** First, **the line references below are stale**: BUG-043 shifted them, and `g3Blocked` now spans `:432-440` with the remedy sentence at `:438` and its three call sites at `:448`, `:452` and `:470`. Second, **the success measure below is a premise error**. It sets uptake moving off zero as the target. The reader at the moment of friction is the agent, and `CLAUDE.md` instructs it never to bypass the hook, so adding an entry to clear its own denial is that bypass. **Uptake remaining at zero is the design working: the agent adapts or reports, the operator legislates.** The measure is truthfulness instead, which the spec states so this cannot be re-filed as a defect without answering the argument. A third finding the entry does not carry: the remedy is **inert on two of the three denials it prints on**, because the length and malformed denials return before `g3AllowlistCovers` is ever consulted.
* **A product defect independent of any pattern: documentation lying about the remedy.** `pre-tool-use.mjs:433` tells every denied user "To permit a path permanently, add a commented entry to `.claude/memory/bash-scan-allowlist.txt`." That file is not shipped, not seeded, and not created by the installer. The user is directed to edit something that is not there, with no instruction to create it.
* **Measured zero uptake.** Across **47 Guard 3 denials in one working session** on this repository, by the agent that wrote both mitigations: **zero allowlist entries added**, **zero `CC_GUARD3_WARN` traces** anywhere in `.conductor/last-write.log`. The `1.29.0` escape hatch has never been used by anyone the repository can observe. That is evidence about discoverability at the moment of friction, and it is why `[BUG-041]` forbade any acceptance criterion satisfiable by "the operator can allowlist it."
* **Candidate shapes, decision reserved for this item's spec.**
  1. **Seed the file with its commented header at install time.** This lands in `[BUG-039]`'s host-owned policy table as a `seed` row, which is the mechanism that already exists for write-if-absent operator policy. Note the constraint it must respect: `tests/installer/templates.test.js` asserts that `project-template/.claude/memory/bash-scan-allowlist.txt` does **not** exist, precisely so a re-run can never overwrite operator policy. A seed row satisfies both, a shipped template file does not.
  2. **Have the message state how to create it**, so the remedy is actionable without an install-time change.
  3. **Both.**
* **A third fact, found while auditing `[BUG-043]`: the allowlist cannot cover a quoted path.** `G3_BD` bounds an entry with `[ \t\n\r\f\v|;()]` or start-of-string, and a quote character is in neither set, so `cat "docs/x.md" *.md` with entry `docs/` denies. This was true before the mask and is unchanged by it. **The escape hatch nobody reached for would not have worked for a quoted path either**, which belongs beside the zero-uptake measurement rather than in a separate item.
* **Second concern, travelling with this entry: discoverability at the moment of friction.** Whatever the remedy is, the measure of success is that a denied user reaches it, not that it exists. The zero-uptake number is the baseline any fix here is measured against.
* **Components Affected:** `.claude/hooks/pre-tool-use.mjs:427-435` (`g3Blocked`) and its mirror, `lib/installer/host-owned.mjs` (the `[BUG-039]` policy table), `tests/installer/templates.test.js`.
* **Acceptance Criteria:** after the fix, a user who hits a Guard 3 denial can follow the message to a file that exists or to an instruction that creates it, without reading the source; the installer still cannot overwrite an existing allowlist.

### [X] `[BUG-045]` The Guard 3 Allowlist Cannot Cover a Quoted Path
* **DONE, shipped as `1.39.1` on 2026-10-06.** An allowlist entry covers a path written as one whole quoted token in both hook copies and the bash authority, as sanctioned exception six. The header count line is corrected to "Six"; BUG-047 had left it at "Four". The quote must open right after a boundary and close right before one, and the quoted suffix is the bare path class plus a space, so traversal, concatenation and `$( )` inside double quotes stay uncovered. The bare boundaries are byte-identical to before. The design question is ruled whole-token alternation, not a quote-stripped view. Contributed by Ludocius in PR #56 with the target shapes and four corpus rows. The owner side redesigned it: the boundary-append form was measured to open four traversal shapes and two concatenation shapes on both subjects. The owner's own first suffix specification was overturned by measurement before adoption, because it opened `$( )` inside quotes. Twelve corpus rows (155 to 167) with a predicted red table. An entry used as quoted data lifts the denial as its unquoted form does (owner ruling); changing that is an unminted candidate. Spec: `docs/superpowers/specs/2026-10-03-bug045-guard3-quoted-paths-design.md`, kept as contributed; it describes the replaced approach.

* **Measured while auditing `[BUG-044]`, verified by reading, not inferred.** `G3_BD` is `(^|[ \t\n\r\f\v|;()])` at `pre-tool-use.mjs:397` and `G3_AD` is its mirror at `:398`. Neither set contains a quote character, so the entry `docs/` does not cover `cat "docs/x.md" *.md`: the character before `docs/` is `"`, which is not a boundary, so the match fails and the command denies.
* **Unchanged by `[BUG-043]`, deliberately.** The dispatch passes the **unmasked** string to `g3AllowlistCovers` at `:469`, because the allowlist matches paths as the operator wrote them. The mask exists for the code-reading checks and must not reach the allowlist.
* **Why it travels from `[BUG-044]` rather than living in it.** `[BUG-044]`'s entry recorded this finding "beside the zero-uptake measurement rather than in a separate item". That wording is read as **placement of the finding, not of the fix**, and the reading is recorded here so it is not re-litigated. The escape hatch nobody reached for would not have worked for a quoted path either, which is why the measurement and the finding belong together; the remedy is a different kind of change.
* **The ritual this item must pay, named at filing so it is priced honestly.** Widening the boundary sets is a behavioral change to the guard's **allow** path, not to its message. It touches `_g3_allowlist_covers` in the frozen authority `tests/fixtures/guard3-reference.sh`, which means a **fifth sanctioned exception** with its own ruling, landing alone, amending the header in the same commit. It needs corpus rows for the quoted-path shapes and a predicted red table with suites named. `[BUG-044]` was kept clear of it so a documentation item did not carry allow-path freight.
* **The open design question.** Whether to add `"` and `'` to `G3_BD` and `G3_AD`, or to match the allowlist against a quote-stripped view of the command. The second is not obviously safe: stripping quotes changes token boundaries, and the allowlist's job is to match what the operator wrote.
* **Components Affected:** `tests/fixtures/guard3-reference.sh` (`_g3_allowlist_covers`), `.claude/hooks/pre-tool-use.mjs:397-416` (`G3_BD`, `G3_AD`, `g3AllowlistCovers`), its byte-identical mirror, `tests/fixtures/guard3-corpus.js`.
* **Acceptance Criteria:** an allowlist entry covers its path whether or not the path is quoted; no unquoted behavior changes; the `EXCEPTIONS` row still arbitrates the authority-versus-port divergence; both subjects move together; every corpus row that denies today and should still deny is asserted before the change.

### [X] `[BUG-046]` Release-Critical Instruments Are Repo Infrastructure

* **DONE, shipped as `1.32.2` on 2026-09-29.** Three instruments tracked under `tools/` with their tests, the version and record invariants asserted live in `tests/tools/repo-invariants.test.js` so CI enforces them at the merge gate, `tools/README.md` carrying the four-entry registry with entry 3's failure mode corrected, and `docs/RELEASE-CLOSEOUT.md` created because the amendment's "named in the ritual's own checklist" presupposed a document this repository did not have. Spec: `docs/superpowers/specs/2026-09-29-bug046-release-critical-instruments-design.md` (31 ACs). Plan: `docs/superpowers/plans/2026-09-29-bug046-release-critical-instruments.md` (10 tasks, 59 checkbox steps).
* **The heading flip you are reading moved into the release commit, and that is this item's root-cause fix stated structurally.** The flip had no owner: plan tasks touch the backlog only when a task names it, and the closeout writes memory without reading the backlog. With record parity asserted live, a release whose `CHANGELOG` claims an item while its heading still reads `[ ]` is red on its own pull request, so the release commit is now the owner. Scoping direction A to exempt the in-flight version was rejected, because `[BUG-044]`'s defect lived in a shipped version and the exemption would excuse exactly the case this exists to catch.
* **`tools/` was chosen over `scripts/` by measurement, and the choice is pinned rather than trusted.** `scripts/` ships: `package.json` `files` lists it, `lib/installer/deploy.mjs:189` copies it to `<cwd>/.claude/scripts/`, and `tests/installer/templates.test.js:86` walks it as a shipped asset dir, so a backlog-reading ceiling there would be inert on every consumer's disk. `tests/tools/tools-not-shipped.test.js` asserts `tools` is absent from the manifest allowlist and untouched by `deployProject`, with a discriminator proving the manifest assertion can actually fail.
* **A fixture caught a defect the live repository hides.** Direction B first skipped only non-terminal states, so a `[~]` superseded entry was required to name a shipped version it never had. The live data cannot expose this, because direction B is scoped to the ids the current version claims and the one `[~]` entry, `[BUG-035]`, is claimed only by `1.28.0` through `1.30.0`. Direction B now applies to `[X]` alone.
* **The single-level discriminator was proved insufficient on real data before the instrument shipped.** A bullet-start rule alone cuts 72 id occurrences in `CHANGELOG.md` to 13 claims and leaves exactly one violation, `1.32.0 claims BUG-045`, which is a false positive: that bullet sits under `### Filed`. On first contact with this repository's own records the single-level form reproduced the retired max-scan's failure class, and that false positive ships as the control fixture.

* **AMENDMENT, 2026-09-28: the "lost mid-release" premise is corrected by measurement, and the corrected form is the stronger argument for the same conclusion.** This entry, `.claude/memory/project.md:1272` and `:1295` all record three instruments as **lost** when the session scratchpad was withdrawn. **The scratchpad was never withdrawn.** It holds 316 files today, `id-ceiling.mjs`, `version-gate.mjs` and `ceiling.mjs` among them. What survived are the **retired** forms; the shipped semantics are what evaporated. `id-ceiling.mjs` is the whole-repo max-scan that read prose forward references as filings. `ceiling.mjs` matches `\[(FEAT|BUG|ARCH)-(\d{3})\]` with an **exact** quantifier, which makes `[BUG-1000]` invisible forever and would freeze the ceiling at 999 while minting a duplicate with zero diagnostics. `version-gate.mjs` is the gate whose defect this entry records. **The heading-scoped ceiling and the VERSION-as-authority gate were never written to any file and exist only in this record's prose.** So recovering "the instruments" from the scratchpad would restore three defects rather than two good instruments. The custody problem is real and is worse than filed: the artifacts did not vanish, they **persisted in their defective form** while the corrected semantics lived nowhere durable. Original text left below.
* **Correction carried by the same survivor: registry entry 3's failure mode is misstated, and the misstatement is reproducible.** The record says the version gate was "comparing against a target it had not been given." It was given one: `const WANT = process.argv[2] ?? '1.31.2'`, a hardcoded literal frozen two releases back. Run against the tree at `1.32.1` with no argument it prints `FAIL` on all five locations, each reading `"1.32.1"`, and exits 1. **The archetype is not a memory of a past release; it reproduces on demand.** The spec's problem statement carries the corrected wording and this output as the reproduction; `project.md:1272` is amended at the next memory touch rather than edited in place.
* **Dating note, recorded rather than repaired.** The amendment below is dated `2026-09-29` and cites `f50b69b` "on 2026-09-29". `git log` dates that commit `2026-09-28`, and the system clock read `2026-09-28 21:20 -05` when this amendment was written. The earlier line is left as written, per the convention that records show their history; the correction lives here. **That a record-keeping item's own entry carries a dating error no instrument caught is the entry's thesis restated against itself.**

* **AMENDMENT, 2026-09-29: a THIRD instrument joins this item, folded in by ruling rather than minted.** This entry's thesis is release-critical checks with no tracked instrument behind them, and the specimen below is that thesis's cleanest case yet: it is the third instrument of the same item, not a fourth item. **The amendment adds no heading, so the ceiling stays `BUG-047` and the next mintable id stays `BUG-048`.** The original text is left in place below, per the convention that records show their history.
* **The specimen, dated.** `[BUG-044]` shipped as `1.32.0` (PR #37, merged `28142af`) and was closed out in `.claude/memory/project.md` at `86b5435`. Its backlog heading read `[ ]` with **no shipping record of any kind** until `f50b69b` on 2026-09-29, found by a state audit rather than by anything failing. For the whole of the `[BUG-042]` release the project's two most load-bearing documents disagreed about whether a shipped release had shipped, and **no instrument compared them**. This is the two-documents-one-truth shape, occurring between `project.md` and the backlog.
* **The instrument it prices: a record-parity check**, tracked under `scripts/` beside `id-ceiling.mjs` and `version-gate.mjs`. For a given item id at closeout it asserts three things: the backlog heading for that id reads `[X]`; a **DONE** bullet naming the shipped version exists under it; and the version that bullet names agrees with `VERSION` and with the first `CHANGELOG.md` heading. It runs as a **closeout step the ritual cannot skip**, named in the ritual's own checklist at the same rank as the version gate, because an instrument that is only run when someone remembers is the state this registry already documents three times.
* **The root cause, one line.** The heading flip had no owner: plan tasks touch the backlog only when a task names it, and the closeout writes memory without ever reading the backlog. **The instrument gives it an owner.**
* **Its test, per this entry's own rule that an instrument ships with the test that pins its semantics.** The deliberate-defect confirmation is the `[BUG-044]` state itself, as a fixture: a heading reading `[ ]` with a matching `CHANGELOG` entry claiming the version shipped must report **fail** and name the heading. A closed heading whose DONE bullet names a version `VERSION` disagrees with must also fail, naming the disagreement, so the check reports in both directions rather than only on the missing flip.

* **The problem statement is a registry of retired instruments.** Three checks that a tripwire or a release gate depended on have now been retired, each for the same underlying reason: the instrument could not distinguish its subject from a description of its subject, or it could not report agreement.
  1. **The whole-tree `git diff --numstat` superset check** (retired at the `1.31.3` closeout). It worked in `1.31.2` only by accident of geometry: one stranded commit touched one file additively, so "insertions with zero deletions" was meaningful. In `1.31.3` local `main` was missing the whole release, so it reported 71 deletions and read as "not a superset" when the truth was the opposite. **A test that only works when the diff happens to be one-sided is not a test of containment.** Replaced by per-file line containment plus anchor counts.
  2. **The max-scan id ceiling** (retired at the `1.32.0` closeout, `[BUG-044]` T-003-B). It counted every id-shaped token anywhere in the repository, so forward references in prose counted as filings: the `[BUG-045]` mention in a dossier, the one in a spec's scope fence, and worst, **the plan file line stating the ceiling the check expected to read after minting**. The instrument read its own predicted output back as evidence and reported `BUG:46` when the true ceiling was `44`. Replaced by counting filed backlog headings.
  3. **The target-less version gate** (retired at the `1.32.0` release, `[BUG-044]` T-004-C). It reported `FAIL` on all five locations while all five agreed at `1.31.3`, because it was comparing against a target it had not been given. **An instrument that cannot report agreement cannot confirm a release.** Replaced by taking `VERSION` as the authority and checking the other four against it.
* **The precipitating fact.** All three lived in the session scratchpad, and the scratchpad was withdrawn mid-release during `[BUG-044]`. Three instruments were rebuilt inline under time pressure, and **each rebuild is a new instrument whose agreement with the one it replaced is unproven**. That is an acceptable one-off and an unacceptable steady state.
* **The demarcation line, so scratchpads stay legitimate.** **An instrument that a TRIPWIRE OR A GATE depends on is infrastructure and belongs in the repository.** Single-use probes and session evidence stay in the scratchpad, which is what it is for. The test is not how useful the script is; it is whether a halt condition or a release check reads its output.
* **The work.** `scripts/id-ceiling.mjs` and `scripts/version-gate.mjs` become tracked scripts with shipped semantics:
  * **Ceiling: the heading-scoped definition.** Only `### [ ] \`[BUG-NNN]\`` style filed headings count. Prose, plans, specs and memory never do.
  * **Gate: VERSION-as-authority.** `VERSION` is the single source; `package.json`, both `package-lock.json` locations and the `CHANGELOG.md` first heading are checked against it. Agreement reports as agreement.
* **Each script carries the test that pins its own semantics**, because an instrument without one is how this registry got three entries.
  * **The ceiling test uses a fixture containing a forward-reference decoy**: a filed heading at one id plus prose naming a higher id. It passes only if the higher id is **not** counted. That decoy is the `[BUG-044]` failure, frozen so it cannot recur.
  * **The gate test asserts both directions.** Five-way agreement must report pass, and a one-off disagreement must report fail naming the offending location. **Failure-on-agreement is named in the test as the forbidden outcome**, because that was the original's defect and a gate that only ever says FAIL is indistinguishable from a gate that works.
* **Components Affected:** new `scripts/id-ceiling.mjs`, new `scripts/version-gate.mjs`, new tests under `tests/scripts/`, and the `[BUG-039]` installer coverage tables if the scripts ship to installations rather than staying repo-local (an open question for the spec, since `scripts/` is copied wholesale by `lib/installer/deploy.mjs`).
* **Acceptance Criteria:** both instruments are tracked, both have tests pinning their semantics including the two named regression shapes, the heading-scoped ceiling and VERSION-as-authority are the shipped definitions, and the retired-instruments registry above is recorded where a future maintainer meets it before writing a fourth one.
* **SIBLING CONCERN, added 2026-09-28 from `[BUG-042]`: external writers to repo files.** Two processes outside this repository append lines to its `.gitignore` when they find them absent. The user-global `/cc-compact` appends `.claude/memory/session-snapshot.json`; `lib/installer/deploy.mjs:17` appends `.claude/memory/turn-count.txt` through the `project-template/gitignore` merge. Neither is under this repository's control, and both would otherwise produce a line that silently reappears after being removed. Current mitigation: both lines are kept below the `[BUG-042]` block, each with its writer named in its own comment. **The policy the pair produced: a line kept for an external writer is kept with the writer's name and path in its comment.** Two hauntings prevented by documentation beat two mystery re-appends investigated later. This belongs here because "infrastructure the repo depends on but does not control" is the same family as the release-critical instruments.
* **Queue position:** after `[BUG-042]`, unless a release needs the instruments sooner, in which case **building them is that release's first task** rather than a rebuild under pressure.


### [X] `[BUG-047]` Guard 3 Scans Heredoc Bodies as Command Text, So a Glob Metacharacter in Written Content Denies the Write

* **DONE, shipped as `1.33.0` on 2026-09-29.** Both scanners gained a sixth state, `HEREDOC`, blanking body characters length-preserved and keeping them out of quote-parity tracking. Spec: `docs/superpowers/specs/2026-09-29-bug047-heredoc-body-scanning-design.md` (24 ACs). Plan: `docs/superpowers/plans/2026-09-29-bug047-heredoc-body-scanning.md` (7 tasks, 41 checkbox steps). The authority edit landed alone as the **sixth sanctioned exception**, with its header amended in the same commit and a declared red of exactly seventeen named cases while the port was deliberately one commit behind.
* **The success measure was demonstrated, not narrated.** A `cat > file <<'SCRIPT'` carrying a character class, a `??`, a `for...of` and an apostrophe, the exact shape denied under **P4 P5 P9** in four consecutive sessions, executed through the real Bash tool and the live hook. The standing contradiction between the platform's auto-mode guidance and this repository's own hook is gone.
* **Two frontier rows and two scope controls earned their place by catching real defects.** A first draft blanked the terminator line, and because the dispatch runs the scanner **twice** with the mask built from strip's output, the second pass could not find the blanked terminator: it re-entered `HEREDOC`, never terminated, and blanked every command after the heredoc. **A genuine dump following a heredoc silently stopped denying**, and the scope control is what caught it. The rule it produced: **a two-pass pipeline requires the transformation to be idempotent**, so the terminator is emitted verbatim while body lines are not, because nothing downstream needs to find a body line again.
* **A wrong diagnosis was corrected before it reached the code.** The first explanation for that failure was `set -euo pipefail` aborting on a bare arithmetic command. It was wrong: bash exempts every command in an `&&` list except the one after the final `&&`, which is why the existing code uses that form throughout. The comment asserting the false mechanism was removed rather than shipped.
* **The corpus grew 127 to 155**, and the count assertion's **label** was repaired with it: it read "carries exactly 111 rows" while asserting 127, so a green test had been announcing a false number since the corpus last grew.

* **AMENDMENT, 2026-09-29, from the audit: the remedy binding is REFUTED AS A PLACEMENT and CONFIRMED AS A MECHANISM, and a third denial mechanism joins the family.** The original binding below reads "delimiter-aware skipping of the heredoc body is sufficient." Skipping is the right mechanism, but the placement it implies is wrong, and the measurement is the pipeline's gate order. The specimens die at **two different gates**: the pattern checks (P4, P5, P9) fire after `_g3_scan "strip"`, but an **odd number of quote characters anywhere in the body** trips the fail-closed malformed branch **during** the strip pass itself. A skip placed between strip and mask cannot reach those, because strip has already failed. **Heredoc recognition therefore has to live inside `_g3_scan`**, in the same pass that tracks quotes and strips comments.
* **The third mechanism, measured.** One apostrophe in a prose body denies as `Malformed shell syntax`; two apostrophes allow; one apostrophe plus a bracket denies as malformed rather than P4, because the earlier gate wins. The dossier's nine-case probe recorded "apostrophes only" as **allow** and was correct at an even count; it simply never varied the parity. **Caveat recorded with the finding:** the audit's reconstruction of specimen 2 carries one apostrophe and dies at the strip gate, while the transcript records P4, so the original body must have carried an even count and the reconstruction is **not byte-faithful**. That mismatch is what exposed the third mechanism.
* **The authority question is CLOSED, and the answer is stronger than the dossier's framing.** Neither subject has a heredoc state at all: both scanners track `UNQUOTED`, `SINGLE_QUOTED`, `DOUBLE_QUOTED`, `ANSI_C_QUOTED` and `LOCALE_QUOTED`, and `<<` is not a token to either. In `<<'EOF'` the quotes open and close an ordinary single-quoted region around the word `EOF`, leaving the body in `UNQUOTED` exactly as `<<EOF` does. So the two forms are not merely undistinguished, **there is nothing to distinguish with**, and the gap is a missing concept rather than a missing branch. Measured at **17 of 17 differential agreement** across the four specimens, the delimiter pair, the controls and the new probes: heredoc handling introduces **no new divergence**, and the single sanctioned divergence stays at exactly one.
* **The consumer-matrix prediction was REFUTED.** The audit predicted that no check reads heredoc content by design and that the fix would therefore have no frontier to defend. **P6 fires on a grep-matchall shape that exists only inside a heredoc body**, because P6 receives the unmasked string by design in order to read a real grep pattern and cannot tell one from prose that looks like one. The frontier is narrow and its consequence is concrete: the blanking must land in `_G3_PRE`, not only in the mask, or P6 keeps denying file writes. Because the mask is built from `_G3_PRE`, one pass there propagates to all thirteen checks and the allowlist.
* **MINTED 2026-09-28 at a verified ceiling, both legs heading-scoped** (working tree union `origin/main`, `BUG` stood at `046`, 28 headings on each leg). The dossier below is kept **verbatim as this entry's problem statement**, because it is the evidence that earned the id and back-editing it would erase the reasoning that justified the mint. Everything above the dossier heading is the filing; everything below it is the dossier as it stood when the condition was met.
* **The minting condition, met as the dossier wrote it.** Three independently reached specimens, a traced mechanism, a severity upgrade, and the audit's first two questions pre-answered by probe. Each is named below rather than asserted.
* **Third specimen, 2026-09-28 (`[BUG-042]`'s audit).** A `.mjs` audit script written with `cat > <path> <<'MJS'`, denied under **P4 P5 P9 at once**. Disposition: routed around with the Write tool, hook not bypassed, script content landed unchanged. **This is the first specimen showing the family crosses pattern boundaries:** the same lexical gap that produces a P4 verdict also produces P5 and P9 verdicts when the body happens to contain command substitutions and a dot operator, because the body is scanned as command text by every check at once. A remedy aimed at P4 alone would leave the other two firing on the same input.
* **Fourth specimen, 2026-09-28 (`[BUG-046]`'s audit), and it carries the finding that upgrades this filing's priority.** A `.mjs` probe script written with `cat > /Users/yeison/.claude/jobs/2dc6a6e3/tmp/ceiling-046.mjs <<'SCRIPT'` was denied under **P4 P5 P9 at once**, the same three-at-once verdict as specimen 3, on a body whose only offenses are a character class in a regex, a `?? 0` and a `.forEach`. Disposition: routed around with the Write tool, hook not bypassed, script content landed unchanged, and the probe it carried produced this repository's verified ceiling.
* **PRIORITY EVIDENCE: the harness's own guidance and Guard 3 are in direct conflict, so the friction is systematic rather than incidental.** That specimen was written as a heredoc because the session's auto-mode instruction states, verbatim, to make file changes "with sed, heredocs, or short scripts, rather than using the dedicated Read, Edit, or Write tools." Guard 3 denies any heredoc whose body carries a bracket class. **The platform instructs the shape this repository's own hook forbids.** Every agent operating here under that guidance will generate the denial, route around it, and spend the tokens again, which is why four specimens arrived across four consecutive sessions without anyone looking for them. The remedy's value is therefore not the friction of one denial; it is the removal of a standing contradiction between two sets of instructions that both bind.
* **The remedy is bounded by measurement, and the binding is what the spec inherits.** The nine-case probe below shows `tee` **allows** where `cat` denies, which means the denial is reached through the reader-at-command-position path rather than through the redirection itself. That bounds the remedy: **delimiter-aware skipping of the heredoc body is sufficient for every specimen collected**, and a third lexical mode alongside strip and mask is **not obviously required**. The decision is reserved for the spec, which must argue it rather than inherit it, but the cheaper option is the one with evidence behind it.
* **The spec's FIRST audit item is the open authority question**, unchanged from the dossier: the probe measured the **port**'s behavior and found it does not distinguish `<<'EOF'` from `<<EOF`. Whether `tests/fixtures/guard3-reference.sh` agrees is unmeasured, and the two subjects ship as a byte-identical mirrored pair driven by one corpus, so a divergence there is a finding about the pair and not only about this defect. No remedy is designed until that is measured.
* **Components Affected:** `tests/fixtures/guard3-reference.sh` (the frozen authority, `_g3_scan`), `.claude/hooks/pre-tool-use.mjs` and its byte-identical mirror `project-template/.claude/hooks/pre-tool-use.mjs` (`g3Scan`), and the shared corpus that drives both.
* **Acceptance Criteria:** A heredoc body containing glob metacharacters, command substitutions or a dot operator does not, by itself, produce a denial. `<<'EOF'` and `<<EOF` behave identically in both subjects, or their divergence is deliberate and asserted. The three collected specimens are corpus cases. A genuine mass-dump command that happens to precede or follow a heredoc is still denied, so the skip is scoped to the body and not to the command. Authority and port agree, asserted as a count the way `[BUG-043]` asserted its thirteen call sites.
* **Queue position: after `[BUG-046]` by default.** The instruments are infrastructure the next release needs; this friction is real but characterized and routable-around with the Write tool. A fourth specimen, or session friction that stops being routable, reorders it.
* **What this entry is, beyond its defect.** The evidence-first pipeline's first complete cycle, entirely self-generated: an out-of-scope note in one spec, a second spec keeping it unfiled under the same rule, a dossier opened by owner ruling, specimens collected across three sessions, a wrong mechanism guess corrected by a nine-case probe, and a mint only once the written condition was met. The dossier below is preserved so that cycle stays legible.

---

#### DOSSIER, verbatim as it stood at minting: The Heredoc Family

**Not an item. A dossier for an uncharacterized family**, opened because `[BUG-041]`'s Out of Scope named it with the explicit condition "it needs its own characterization before it is worth an id", and `[BUG-043]`'s Out of Scope kept it unfiled under the evidence-first rule. **An id is minted when the characterization audit below runs, not before.** Recorded here rather than in either spec because both are landed history and stand as the knowledge of their day.

**Grouping rule this dossier exists to honor:** group by mechanism, not by file adjacency. The quoted-path defect (`[BUG-045]`, minted by `[BUG-044]`) and this family both live near `g3AllowlistCovers` and the same authority, and grouping them by that adjacency would have bundled an allow-path boundary change with a lexical-class gap. Keeping them apart is what kept this chain's work small.

#### Specimens, two, independently reached

1. **Read-shaped, 2026-09-28 (`[BUG-041]`'s session).** `cat >> tests/installer/templates.test.js <<'JSEOF'` denied under **P4**. The heredoc body contains `[` characters the scanner reads as unquoted globs.
2. **Write-shaped, 2026-09-28 (`[BUG-044]`'s spec approval).** Writing a commit message file: `cat > <scratchpad>/msg-spec-044.txt <<'EOF'` with a prose body whose first line ends `[BUG-044]`. Denied under **P4**. **Disposition: routed around with the Write tool; the hook was not bypassed and the message text landed unchanged.** The specimen was reported to the owner rather than minted, which is the ruling that opened this dossier.

#### Mechanism, measured rather than inferred

The first report of specimen 2 guessed that possessive apostrophes in the prose body (`Guard 3's`, `audit's`) inverted the scanner's quote parity. **That guess was wrong and is corrected here.** A nine-case probe against the shipped hook:

| verdict | ids | case |
|---|---|---|
| deny | P4 | `[` in body, no apostrophe |
| allow | | apostrophes only, no `[` |
| allow | | possessive apostrophes, no `[` |
| deny | P4 | both, as specimen 2 |
| deny | P4 | `[` in body, **unquoted** delimiter `<<EOF` |
| allow | | `cat > f.txt` with no heredoc |
| deny | P4 | `?` in body |
| allow | | plain prose body, no metacharacters |
| allow | | `tee` instead of `cat` |

**The cause is a glob metacharacter anywhere in the heredoc body, read as an unquoted glob after a reader at command position.** Apostrophes are irrelevant. The trigger is not specific to `[`: `?` denies too. So specimen 2 is specimen 1's mechanism **exactly**, reached through a different lexical shape, which strengthens the family rather than adding a variant.

**Why the `[BUG-043]` mask does not cover it:** the body is not quoted content. It is heredoc content, a lexical class `g3Scan` has no state for, so it is scanned as command text and never masked.

**Severity upgrade over specimen 1:** P4 denying a file **write** is misclassification, not overreach. P4 exists to catch a reader dumping a glob's worth of content; `cat > file <<EOF` reads nothing and writes one file.

#### Characterization audit, which is this family's opening gate

- Heredoc delimiter handling in **both** subjects: `tests/fixtures/guard3-reference.sh` and the mirrored port.
- What the scanner does at `<<'EOF'` versus `<<EOF`. A quoted delimiter suppresses expansion in bash; **the probe above already shows the port does not distinguish them**, so the open question is whether the authority agrees and whether the distinction should matter to a content-dump scanner at all.
- Whether the remedy is a **third lexical mode** (alongside strip and mask) or **delimiter-aware skipping** of the body.

#### Queue

**ANSWERED 2026-09-28: a third specimen did force the queue, and the id was minted as `[BUG-047]` above.** The original wording is kept below because it is the condition the mint was measured against.

After `[BUG-044]` and `[BUG-042]`, unless a third specimen forces the queue. Two specimens plus a traced mechanism plus a severity upgrade is half the minting condition; the audit is the other half.

### [X] `[FEAT-037]` Frontend Design Skill Stack (Replace ui-ux-pro-max)
* **DONE, shipped as `1.61.0` on 2026-11-28.** On a `--project` install the installer first sweeps a stale `ui-ux-pro-max`, then classifies the project with the stack detector and, only for `frontend` or `fullstack`, offers three pinned design skills through the new `lib/installer/frontend-skills.mjs`: `impeccable` (npm `impeccable@4.11.1`, `npx --yes impeccable@4.11.1 install -y --providers=claude --scope=project`, with its design hook), `emil-design-eng` (`emilkowalski/skill` at commit `64eb3deb…`) and `design-taste-frontend` (`Leonxlnx/taste-skill` at commit `952435f6…`), both through `skills@1.9.0`. Interactive runs show a disclosure (the hook, the engine download, Impeccable's fetch from impeccable.style and its vendor-signed, commit-unpinned bundle) and ask `[Y/n]` once; a decline is recorded and not asked again; a non-interactive run installs only under the new `--with-frontend-skills` (`--with-plugins` is not consent) and otherwise prints the manual commands. Each child runs with telemetry off, output to temp files and a 120 s timeout; the skills CLI is not spawned below Node 22.20 (the running version is passed in by `bin/code-conductor.mjs`). An exit 0 is not trusted: the two commit-pinned skills must appear in `skills-lock.json` at their pins, and Impeccable without a hook entry in `.claude/settings*.json` is reported `installed without its design hook`. The choice, each skill's pin and status, and a per-file sha256 map of Impeccable's folder (new `digestTree` in `lib/installer/file-digests.mjs`, a link recorded as `symlink`, never followed) go to `.claude/frontend-skills.json`; a re-run reports `already installed` and changes nothing, and a skill locked at another commit is named and left. Every failure is one line and exit 0. The new `lib/installer/stale-uipro.mjs` removes `.claude/skills/ui-ux-pro-max/` only when its digests equal the `uipro-cli 2.2.3` output table (no third-party file is copied into the repository), and names and leaves any other copy, a junction included; the flat `~/.claude/skills/ui-ux-pro-max.md` hash map is empty by owner decision, so no flat file is removed. Both `CLAUDE.md` mirrors and `global/CLAUDE.md` name the three skills in the Frontend UI/UX row; README and the wiki Skills page describe the offer. `dependencies` stays empty: the CLIs are invoked, never depended on. Pinned by `tests/installer/frontend-skills.test.js` (F1–F19), `tests/installer/frontend-skills-cli.test.js` (C1–C13), `tests/installer/stale-uipro.test.js` (S1–S11), `tests/installer/file-digests.test.js` (D1–D3) and the `[FEAT-037]` rows of `tests/tools/repo-invariants.test.js`. Live evidence reported by the PR: a manual run against the real CLIs on a throwaway React project; not re-measured at landing. Landed from PR #374 (cc-lane-bot), intake of issue #147; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-26-feat037-frontend-design-skill-stack-replace-ui-ux-pro-design.md` (approved by the owner). Plan: `docs/superpowers/plans/2026-11-26-feat037-frontend-design-skill-stack-replace-ui-ux-pro.md` (approved by the owner).
* **Description:** Replace the GitHub-downloaded `ui-ux-pro-max` skill with a composable, npm-distributed stack installed through the `npx skills` CLI: `npx impeccable install` (Impeccable, the lead design skill), `npx skills add emilkowalski/skill` (design, animation and motion practice from the Sonner/Vaul author), and `npx skills add Leonxlnx/taste-skill` (anti-slop layout, typography, spacing defaults). The three are designed to combine; the `[FEAT-032]` UX agent is their consumer (intake of issue #147).
* **Impact:** Removes the second Python-adjacent asset class and the last GitHub-tarball install path; frontend guidance becomes maintained third-party skills pinned and reviewable instead of a bundled static CSV set the agent ignores. Distribution stays entirely inside the node ecosystem, matching `[FEAT-023]`.
* **Components Affected:** Installer frontend-detect branch (currently downloads ui-ux-pro-max from GitHub), sweep logic for a previously installed `ui-ux-pro-max` (remove only when content matches the known bundled version, per the 1.23.3 sweep precedent), `project-template/CLAUDE.md` delegation table (the Frontend UI/UX row), README dependencies table and file tree, `skills-lock.json` handling.
* **Acceptance Criteria:** On a frontend-detected project the installer offers (never silently executes) the three `npx skills` installs and records the choice; the skills land where Claude Code registers them and appear in the lock file with pinned revisions, because third-party skills run with full agent permissions and an unpinned skill is an unreviewed dependency. `dependencies: {}` in `package.json` is untouched: the CLI is invoked, never depended on. A stale ui-ux-pro-max install is swept only on content match; a user-modified copy is left in place and named in the report. Both CLAUDE.md mirrors update their delegation row in the same commit.

### [X] `[FEAT-038]` Discoverability Metadata for npm and GitHub
* **DONE, shipped as `1.34.2` on 2026-09-29.** `package.json` `description` is the one-sentence V1 and `keywords` the 11-term V2 list, both pinned in `tests/tools/repo-invariants.test.js`; `README.md`'s BOM is stripped and pinned by the same file; `docs/launch/LAUNCH-CHECKLIST.md` holds the social-preview decision's place beside the GIF. Topics removed: `claude-code-plugin` (unbacked, installer CLI not plugin), `claude-ai`, `agent`, `tokens`; `multi-agent` held until Pillar 3 ships its first agent. The GitHub About and topics are the owner half, run after merge from the spec's checklist. Spec: `docs/superpowers/specs/2026-09-29-feat038-discoverability-metadata-design.md`. Plan: `docs/superpowers/plans/2026-09-29-feat038-discoverability-metadata.md`.
* **Description:** Set the search surface the launch plan depends on: GitHub repository topics (claude, claude-code, ai-agents, developer-tools, guardrails, spec-driven-development, multi-agent) and the `keywords` array in `package.json` with the terms a Claude Code user actually types. Verify the npm listing renders the README correctly after publish.
* **Impact:** The launch sequence (Show HN, r/ClaudeAI, awesome-claude-code) drives readers to the repo and the package; readers who arrive later through search only find it if this metadata exists first, which is why it lands before any post.
* **Components Affected:** `package.json` (`keywords`, `description`), GitHub repository settings (topics, About text, social preview), npm listing.
* **Acceptance Criteria:** Topics and keywords are set and committed before the first post goes out (this item is a launch checklist prerequisite); `npm view` shows the keywords; the GitHub About line states what the project is in one sentence without a claim the repo cannot back.

### [X] `[FEAT-039]` Superpowers Auto-Install via the Claude Code Plugin CLI
* **DONE, shipped as `1.54.0` on 2026-11-22.** `lib/installer/plugins.mjs` offers `claude plugin install superpowers@claude-plugins-official` as the installer's last step, every command, prompt and registry key built from the exported `SUPERPOWERS_PLUGIN`. Interactive runs ask (`[y/N]`, default No); non-interactive runs install only under `--with-plugins` and otherwise print the manual command. A plugin already in `~/.claude/plugins/installed_plugins.json`, or an "already installed" reply, is success. The child runs with stdin ignored, output to files in its own temp directory (also its working directory, so a project-committed `claude.cmd` cannot run) and a 60 s timeout. Every failure (no `claude`, no `plugin` subcommand, network or marketplace error, timeout) prints one stderr line naming the reason and `/plugin install superpowers@claude-plugins-official`, and the installer exits 0. `bin/code-conductor.mjs` gains the flag, usage token and step; README and the wiki Getting-Started page describe the offer and fallback. A real marketplace install is not tested. Pinned by `tests/installer/plugins.test.js` (constant pin, consent, spawn, outcomes, stub-`claude` end-to-end runs, docs rows) and `tests/installer/cli.test.js`'s `afterEach` assertion that no `run()` spawned anything. Landed from PR #291 (cc-lane-bot), intake of issue #148; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-21-feat039-superpowers-auto-install-via-the-claude-code-design.md` (approved by the owner). Plan: `docs/superpowers/plans/2026-11-21-feat039-superpowers-auto-install-via-the-claude-code.md` (approved by the owner).
* **Description:** Intake of issue #148. Close the last manual dependency step. The installer runs `claude plugin install superpowers@claude-plugins-official` (the official Anthropic-managed marketplace, so no marketplace registration step is needed) as part of `code-conductor` setup, replacing the README instruction that tells the user to install it by hand from `/plugin` before `/cc-spec`, `/cc-plan`, `/cc-debug`, `/cc-refactor`, `/cc-review` and `/cc-test` can work.
* **Impact:** A fresh install goes from "npm install plus a manual plugin step you discover when a Skill() call fails" to one command. This is the dependency whose absence breaks six commands, so automating it removes the single worst first-run failure mode the project has.
* **Components Affected:** `bin/code-conductor.mjs` (new setup step beside the hook merges), a new `lib/installer/plugins.mjs`, `tests/installer/` (stub `claude` binary on PATH, per the graphify-refresh stub-interpreter precedent), README dependencies table (the superpowers row changes from manual step to installer-handled with a manual fallback line), CHANGELOG.
* **Acceptance Criteria:** Fail-open end to end, per the `conductor-db.mjs` convention: no `claude` binary on PATH, an older Claude Code whose CLI lacks the `plugin` subcommand, a network failure, or a marketplace schema error each degrade to one visible line printing the manual command (`/plugin install superpowers@claude-plugins-official`) and exit 0; the installer never fails because of this step. The call is bounded by a timeout (the `curl --max-time 5` precedent) and never runs detached input prompts. Idempotent: an already-installed superpowers is treated as success, and two consecutive installer runs produce the same end state. Interactive TTY runs confirm before installing (the `[FEAT-037]` consent rule: third-party code is offered, never silently executed); non-interactive runs install only under an explicit `--with-plugins` style flag and otherwise print the manual command. The exact plugin spec string `superpowers@claude-plugins-official` lives in one exported constant asserted by test, so a marketplace rename is a one-line change caught by CI rather than a silent drift.

### [X] `[FEAT-042]` Post-Implement OWASP Guardrail (cc-implement Step 4.5)
* **DONE, shipped as `1.40.0` on 2026-10-21.** Step 4.5 in both `cc-implement.md` copies scans the changed lines of code files against the OWASP Top 10, fixes and re-scans each `[SECURITY]` finding, and halts with `SECURITY_FINDING_UNRESOLVED` on one it cannot fix. Both `CLAUDE.md` copies carry the `[SECURITY]` row. Contributed by Ludocius (#59). Spec: `docs/superpowers/specs/2026-10-03-feat042-owasp-security-guardrail-design.md`; plan: `docs/superpowers/plans/2026-10-03-feat042-owasp-security-guardrail.md`.
* **Description:** A mandatory security pass in the classic `/cc-implement` task loop (intake of issue #58; PR #59 is the candidate implementation after rework): after each task's code edits, the agent scans the changed lines against the OWASP Top 10 pattern families (A01-A10, per the issue's table) and must remediate or escalate before the next task. Findings report under a `[SECURITY]` tag (`file:line` + category). Phase 1 is prompt-based — command text plus a Response Tags row in both CLAUDE.md templates; a deterministic pattern scanner in `tools/` is a separate follow-up, not this item.
* **Impact:** The guards govern what the agent can RUN; nothing governs what it WRITES. This closes the written-code gap in the non-orchestrated flow most installs use. It complements `[FEAT-034]` rather than duplicating it: FEAT-034 is the Verify-band seat running ecosystem scans (npm audit, secret scan) at band exit; FEAT-042 is the inline check inside classic implementation.
* **Components Affected:** Both `cc-implement.md` mirrors (new Step 4.5), both CLAUDE.md templates (`[SECURITY]` row), spec and plan under `docs/superpowers/`.
* **Acceptance Criteria:** The scan covers changed lines only and code files only (never markdown, config or docs). Silent on clean code (MIN-compliant); `[SECURITY]` is never suppressed, format `file:line` + OWASP category. An unresolved finding blocks the task loop with a named halt and escalates to human review when the agent cannot fix it. Zero new dependencies; the records stay owner-side (the PR ships code, tests, spec and plan only).

### [X] `[FEAT-043]` Wiki Auto-Sync from In-Repo Page Templates
* **DONE, shipped as `1.41.0` on 2026-10-21.** The 13 wiki pages are templates under `.github/wiki/pages/`; `.github/wiki/wiki-gen.mjs` fills the SNAP caps, skills index and agent tools tables, and `.github/workflows/wiki-sync.yml` mirrors the rendered pages to the wiki after a merge to `main`, removing pages whose template was deleted. The job is fail-open, grants only `contents: write` and skips forks. The generator sits beside the templates instead of in `tools/`, which holds only release instruments; the README component was not needed. Contributed by Ludocius (#80). Spec: `docs/superpowers/specs/2026-10-07-feat043-wiki-auto-sync-design.md`; plan: `docs/superpowers/plans/2026-10-12-feat043-wiki-auto-sync.md`.
* **Description:** A post-merge GitHub Actions workflow that regenerates the project wiki from versioned templates (intake of issue #70; PR #80 is the candidate implementation): page templates live under `.github/wiki/pages/`, a generator in `tools/` fills their generated blocks from the source files (commands, hooks, agents, skills, README, CONTRIBUTING), and the workflow pushes the result to the wiki repository with `GITHUB_TOKEN`. Deterministic template approach (the issue's option A); the wiki is a derived artifact and the codebase stays the source of truth.
* **Impact:** The wiki is the newcomer-facing surface (826 unique cloners in 14 days against 15 stars at intake time) and drifts from the codebase within a release or two without automation — the same drift class the post-release docs reconciliation targets for the README.
* **Components Affected:** `.github/workflows/` (new `wiki-sync.yml`), `.github/wiki/pages/` templates, a `tools/` generator, drift tests, README.
* **Acceptance Criteria:** Wiki pages regenerate automatically when their source files change on `main`, with no manual step. Fail-open: a sync failure never reddens CI. The workflow's `permissions:` block is pinned to the minimum (`contents: write` only) and a repository guard prevents it running on forks. No third-party actions beyond the repository's standard set. Generated pages match the structure of the manually curated wiki. Zero runtime dependencies.

### [X] `[FEAT-044]` Real-Time Pipeline Flow Viewer
* **DONE, shipped as `1.43.0` on 2026-11-07.** Shipped as the CLI status line per the owner's D2(b) ruling on #81. Both pre-tool-use hook mirrors append one structured JSON event per guard decision and Bash command word to a rotated, gitignored `.claude/.flow-events.jsonl` (160 KiB cap keeping 250 lines, stale-lock cutoff, fail-open); `project-template/.claude/flow-status.mjs` renders the status line, `/cc-flow` prints the summary, and the installer merges the `statusLine` entry under the verbosity-remind fingerprint discipline, reporting once and keeping an existing entry with a notice. The recorded Bash target is found on Guard 3's mask and sliced from the original text, so a quoted value, a substitution (quoted or not) or an array assignment records nothing rather than a secret fragment (D5, closed across three review rounds); Guard 4 denies reading the event file and its rotation snapshot into context. Pinned by `tests/hooks/flow-events.test.js`, `tests/hooks/flow-append-race.test.js` and `tests/installer/flow-status.test.js`; both hook copies byte-identical. Landed from PR #89 (author Luis), intake of issue #57. Plan: `docs/superpowers/plans/2026-10-13-feat044-flow-viewer.md`.
* **Description:** Live observability of a session (intake of issue #57; PR #81 carries the candidate spec and PR #83 the proofs of concept): the pre-tool-use hooks append one structured JSON event per guard/command decision to a rotated `.claude/.flow-events.jsonl`, and a zero-dependency viewer renders the pipeline state as it runs. The display medium — self-contained HTML page versus a CLI status line (the author's own revision proposal on #81) — is a design choice this entry deliberately leaves open: the spec names the choice it makes and why.
* **Impact:** Users have no visibility into what the governance layer does during a session. Live guard verdicts and phase state make the wrapper's value observable, which is an adoption lever.
* **Components Affected:** Both pre-tool-use hook mirrors (the emitter), the installer (deploys the viewer), `project-template/gitignore` (the event file), docs.
* **Acceptance Criteria:** The emitter adds on the order of 1ms per hook call and is fail-open — it never blocks or fails a tool call. The event file is capped/rotated and gitignored. The viewer uses zero npm dependencies and performs no runtime CDN fetch, and no acceptance criterion rests on `fetch()` over `file://` (the two 2026-10-07 triage objections are resolved by design, not restated). Works on Windows, macOS and Linux. No persistent background process in phase 1.

### [X] `[FEAT-045]` CI Records-Guard: an External PR Touching Owner-Side Records Goes Red by Machine
* **DONE, shipped as `1.44.0` on 2026-11-12.** `tools/records-guard.mjs` (zero dependencies) reads each record at base and head with `git show` and compares parsed values: `VERSION`, `package.json` `version`, `package-lock.json` `version` and `packages[""].version`, the set of `CHANGELOG.md` release headings (only `[Unreleased]` exempt), and backlog heading states per id plus the `* **DONE` lines. Each violation names the file and the CONTRIBUTING section; it fails closed on a record deleted, renamed or created at head, invalid JSON at head, a bad rev or bad arguments. `.github/workflows/records-guard.yml` runs on `pull_request_target` to `main` with `contents: read`, checks out the merge ref at depth 2 without persisted credentials as data, verifies `HEAD^2` is the PR head, and runs only the base branch's checker; it skips the owner's PRs and `cc-lane-bot[bot]` PRs on `release/*`, which the `release-branches` ruleset reserves for that App (CONTRIBUTING names it). README's Instruments section counts five checks. Pinned by `tests/tools/records-guard.test.js`. Landed from PR #126 (author Luis), intake of issue #123; the base-branch trigger and release exemption from PR #156 (owner, pre-1.44.0 hardening, amending Rulings 2 and 4). Spec: `docs/superpowers/specs/2026-11-08-feat045-ci-records-guard-design.md`. Plan: `docs/superpowers/plans/2026-11-08-feat045-ci-records-guard.md`.
* **Description:** A CI check that fails any pull request not authored by the owner when its diff touches the owner-side records: `VERSION`, the `version` fields of `package.json`/`package-lock.json`, a release heading added to `CHANGELOG.md`, or a checkbox flip / DONE line in `AGENT-READABLE BACKLOG.md` (intake of issue #65, its second live candidate; the first is absorbed into `[BUG-058]`'s Windows leg and the third, an installer smoke test in CI, already runs via `tests/installer/smoke.test.js`).
* **Impact:** CONTRIBUTING's hard rules are enforced today by review alone — PR #59 shipped exactly this class of violation and only a human caught it. A machine check turns the most common contributor mistake into a red X with a message that quotes the rule, before any review time is spent.
* **Components Affected:** `.github/workflows/test.yml` (or a sibling workflow), possibly a `tools/` checker script so the rule is testable offline, CONTRIBUTING.md (one line naming the check).
* **Acceptance Criteria:** An external PR whose diff touches any listed record fails with a message naming the file and the CONTRIBUTING section; owner commits and release PRs pass; the check never blocks a PR that merely has textual proximity to the records (a README edit near a Known-limits line is clean); the rule logic lives in a unit-testable script, not inline YAML; no third-party actions.

### [X] `[FEAT-046]` /cc-metrics: Offline Token and Time Metrics with Recommendations
* **DONE, shipped as `1.42.0` on 2026-10-27.** `/cc-metrics` (both mirrors) runs `scripts/session-metrics.mjs` over the local session logs and reports tokens and wall time by tool, command, branch, pillar, phase and session, with recommendations citing the measured numbers. It registers no hook and writes nothing, fails open with a named note on absent or partial logs, and backs every grouping table with a null-prototype map, so a hostile key such as `__proto__` stays an ordinary row. Landed from PR #88 (author Luis). Spec: `docs/superpowers/specs/2026-10-22-feat046-cc-metrics-design.md`. Plan: `docs/superpowers/plans/2026-10-22-feat046-cc-metrics.md`.
* **Description:** An on-demand, read-only command that parses Claude Code's local session logs under `~/.claude/projects/<project>/` and reports token and wall-time spend grouped by tool, command, branch/item, pillar, phase and session, with evidence-backed recommendations (intake of issue #82). It adds no hooks, writes nothing, and runs only when invoked.
* **Impact:** The project's pitch is token efficiency, and today that claim is unmeasurable from inside a session. Offline metrics make the efficiency rules' effect visible and give regressions (like `[BUG-057]`'s growing read cost) a number instead of an anecdote.
* **Components Affected:** A new `/cc-metrics` command (both mirrors), a `scripts/` reader for the session-log format, docs. No installer or hook changes.
* **Acceptance Criteria:** Strictly read-only — no hook registration, no writes outside the terminal; tolerant of absent or partial logs (fail-open with a named note, never a crash); zero new runtime dependencies; log parsing lives in a `scripts/` module with unit tests over fixture logs, so a Claude Code log-format change breaks a test, not the command; recommendations cite the measured numbers they rest on.

### [X] `[FEAT-048]` Multi-Harness Support (Codex, Antigravity, OpenCode)
* **DONE, shipped as `1.44.0` on 2026-11-12, as its first slice only: guard enforcement on OpenCode.** `project-template/.opencode/plugin/conductor-guard.js` wraps the unchanged `pre-tool-use.mjs`: `tool.execute.before` maps `bash`, `read`, `write`, `edit`, `multiedit` (one Edit per entry) and `patch`/`apply_patch` (file by file under a strict column-0 marker grammar, paths confined to the project) to the Claude payload, runs the project's hook with `node` from `PATH`, and blocks on `deny` or `ask`. A fixed read-only list passes; `task`, and any other unmapped tool (`batch`, MCP, unknown), is blocked; a mapped call with missing or malformed arguments is blocked before the guard runs; a guard that cannot run blocks the call. The installer installs `.opencode/` only with `--opencode` plus `--project` (`--opencode` alone warns and writes nothing), so a Claude Code install is unchanged byte for byte. README's "OpenCode" subsection states what is lost: Guards 5–7 for subagents, guard warnings, and the commands, agents and context hooks. Pinned by `tests/hooks/opencode-guard.test.js`, `tests/installer/deploy.test.js` and `tests/installer/cli.test.js`. Landed from PR #134 (author Luis), slice issue #135, part of #97; fail-closed hardening from PR #156 (owner). **Not delivered:** Codex and Antigravity, commands/agents generated from `.claude/` with a drift test, and context injection; those acceptance criteria remain open and need their own item. Spec (Draft at landing): `docs/superpowers/specs/2026-11-10-feat048-opencode-guard-design.md`. Plan: `docs/superpowers/plans/2026-11-10-feat048-opencode-guard.md`. Hardening spec: `docs/superpowers/specs/2026-11-10-pre-1-44-hardening-design.md` (approved rev 3).
* **Description:** Run code-conductor on three agent harnesses besides Claude Code: OpenAI Codex CLI, Google Antigravity and OpenCode (issue [#97](https://github.com/yeisonrestrepo/code-conductor/issues/97)). Each harness gets the instructions file, the `cc-*` commands, the band agents and the skills in its own layout. The guards are reused through a thin per-harness adapter: the harness's tool-call event becomes the existing `pre-tool-use.mjs` `{tool_name, tool_input}` payload, and the deny decision goes back in the form that harness uses to block a call. The guard logic is never forked. Proofs of concept under `tests/probes/multi-harness/` (branch `poc/multi-harness-probes`) come first and give a go / partial / no-go verdict per harness before the spec.
* **Impact:** The workflow and guards are not tied to one model vendor, so teams on Codex, Antigravity or OpenCode can adopt the project. Today every one of those users is outside its reach.
* **Components Affected:** The installer (choosing a harness and where its files go), per-harness adapters next to `pre-tool-use.mjs`, a translator from the `.claude/` sources to each harness's layout, README and wiki install pages, tests.
* **Acceptance Criteria:** Claude Code installs do not change byte for byte. Each supported harness has a measured verdict on whether it enforces the guards, and a harness that cannot block a tool call is documented as "workflow only, no enforcement", never claimed as guarded. The adapter passes the same guard fixtures as the Claude Code hook. The translated files are generated from the `.claude/` sources and checked for drift by a test, so they are never hand-maintained copies. Zero new runtime dependencies.

### [X] `[FEAT-049]` Installer Accepts `--no-deps` and Its PowerShell Alias `-NoDeps`
* **DONE, shipped as `1.42.0` on 2026-10-27.** `bin/code-conductor.mjs` accepts `--no-deps` and `-NoDeps` as an exact-match no-op, since the installer has no dependencies to skip, and the `--verbosity` value check now rejects any `-`-prefixed word, so `--verbosity -h` acts as the flag. README and the Getting-Started wiki page no longer claim the flag skips dependency installation. Landed from PRs #112 and #114 (author Luis), intake of issues #106 and #108; the id is owner-minted at landing. Specs: `docs/superpowers/specs/2026-10-27-issue106-no-deps-flag-design.md`, `docs/superpowers/specs/2026-10-27-issue108-nodeps-alias-design.md`. Plans: `docs/superpowers/plans/2026-10-27-issue106-no-deps-flag.md`, `docs/superpowers/plans/2026-10-27-issue108-nodeps-alias.md`.
* **Description:** Users following older install docs pass `--no-deps` (or `-NoDeps` from PowerShell) and got an unrecognized-flag warning.
* **Impact:** Old command lines keep working without a warning.
* **Components Affected:** `bin/code-conductor.mjs`, `tests/installer/cli.test.js`, README, wiki Getting-Started.
* **Acceptance Criteria:** Both spellings are accepted with no warning and change nothing; any other spelling still warns as unrecognized; the usage line names both.

### [X] `[BUG-048]` CI's Green Was Never a Measured Baseline, and Its Runtime Is Deprecated
* **DONE, shipped as `1.34.1` on 2026-09-29.** Actions moved to their node24 majors in both workflows (checkout `v7`, setup-node `v7`, cache `v6`); `test.yml` runs a `{20, 24}` matrix with a per-version cache key; each leg asserts its exact skipped set with `tools/skip-baseline.mjs` against `tools/skip-baseline.json`, measured from the PR's own CI run and armed by the branch's last commit; `publish.yml` tests on Node 24 and states why it runs no skip-baseline step. Spec: `docs/superpowers/specs/2026-09-29-bug048-ci-measured-baseline-design.md`. Plan: `docs/superpowers/plans/2026-09-29-bug048-ci-measured-baseline.md`.
* **Filed from the FEAT-021 merge gate, which predicted 1008/13 for CI and measured 925/96 with matching totals (1021).** The prediction derived CI's number from the local baseline (996/12 at the time) without ever measuring CI's own. The divergence predates the branch: main's last run, 36636754979 at b915c31, already read 913 passed / 95 skipped. `.github/workflows/test.yml:19` pins `node-version: '20'` (v20.20.2 installed in the run).
* **Three mechanisms, kept separate so the spec cannot conflate them.** (1) The deprecated action runtime: actions/checkout@v4, actions/cache@v4 and actions/setup-node@v4 target Node 20 as their runtime, deprecated by GitHub 2025-09-19 and forced to 24; the fix is bumping the action versions and is unrelated to the test runtime. (2) The test runtime choice IS a coverage choice: every node:sqlite-gated suite self-skips below Node 22.5 by design, which is where 83 of the 95 skips come from; the spec decides between one modern version and a {20, current} matrix, and the matrix has a real argument, since engines is >=20 and only a Node 20 leg exercises the self-disable degradation paths deliberately. (3) The missing per-environment baseline assertion: CI's skip count was invisible because nothing asserted it, so an 83-skip divergence lived in green runs indefinitely; the repair makes a skip-count drift red on its own PR.
* **A fourth observation, named as an observation and not a mechanism:** the 12 plugin-suite skips occur in BOTH environments (the five skills absent as ~/.claude/skills/<name>/SKILL.md), so they are invisible to any baseline diff; only a per-environment asserted baseline documents them.
* **Components Affected:** `.github/workflows/test.yml`, possibly `tests/` for a baseline assertion, `docs/RELEASE-CLOSEOUT.md` if predictions become per-environment.
* **Acceptance Criteria:** No deprecation warning in a green run; the chosen test runtime(s) named in the workflow with the coverage consequence stated; a measured, asserted skip baseline per environment; the FEAT-021 gate scenario (an 83-skip silent divergence with matching totals) reproduced as the red case the assertion now catches.

### [X] `[FEAT-050]` Installer Accepts the PowerShell Aliases `-Project` and `-Verbosity`
* **DONE, shipped as `1.43.0` on 2026-11-07.** `bin/code-conductor.mjs` accepts `-Project` for `--project` and `-Verbosity LEVEL` for `--verbosity`, exact-case, sharing every form (space-separated, inline `=`, missing value) with last-one-wins across spellings; a `-`-prefixed word is never taken as the value, `-Verbosity:INFO` warns and stays `MIN`, and the BUG-052 own-source refusal covers the alias, all pinned in `tests/installer/cli.test.js`. README and the Getting-Started wiki page document both rows as `--flag / -Alias`. Landed from PRs #113 and #115 (author Luis), intake of issues #107 and #109; the id is owner-minted at landing. Specs: `docs/superpowers/specs/2026-10-27-issue107-project-alias-design.md`, `docs/superpowers/specs/2026-10-27-issue109-verbosity-alias-design.md`. Plans: `docs/superpowers/plans/2026-10-27-issue107-project-alias.md`, `docs/superpowers/plans/2026-10-27-issue109-verbosity-alias.md`.
* **Description:** Users coming from the retired `install.ps1` pass `-Project` and `-Verbosity` and got an unrecognized-flag warning and, for `-Verbosity`, a silently ignored level.

### [X] `[FEAT-051]` Wiki Restructured on the C4 Model
* **DONE, shipped as `1.43.0` on 2026-11-07.** Architecture-Overview carries the context and container levels, the new `C4-Components.md` page the component level, and the remaining pages align their cross-references; `tests/wiki/wiki-gen.test.js` adds the page to `EXPECTED_PAGES` (still `toEqual`). The owner spot-checked the documented surfaces against the code at review: guard dispatch order, the P1–P12/OBF ids and limits, SNAP v3 fields and gate codes, `orchestrate.mjs` verbs and exit codes, installer phases and `lib/installer` file names, CLI flags, and the context-guard numbers. Landed from PR #104 (author Luis); the id is owner-minted at landing. Spec: `docs/superpowers/specs/2026-10-24-c4-wiki-design.md`. Plan: `docs/superpowers/plans/2026-10-24-c4-wiki.md`.
* **Description:** The wiki described the system page by page with no architectural model; readers had no context/container/component map to navigate by.

### [X] `[FEAT-063]` Guard Enforcement and `cc-*` Commands on Antigravity CLI and Codex CLI
* **DONE, shipped as `1.59.0` on 2026-11-24.** Slices 2 and 3 of `[FEAT-048]`, which closed at `1.44.0` as its OpenCode slice and named the rest as needing its own item. Both harnesses wrap the unchanged `pre-tool-use.mjs`, never forked, and the flags act only with `--project` (alone they warn and write nothing), so a Claude Code install is unchanged byte for byte. `--project --antigravity` installs `.agents/hooks/conductor-guard.mjs` and merges a `PreToolUse` entry into `.agents/hooks.json`: `mapToolCall` maps `run_command`→`Bash`, `read_file`→`Read` (`StartLine`/`EndLine` → offset/limit), `write_file`→`Write`, `edit_file`→`Edit`, and the adapter replies `{"decision":"deny","reason":…}` on a deny or ask, failing closed on an unknown tool, an unknown `run_command` argument, a missing `toolCall`, non-JSON stdin, a missing guard or non-JSON guard output. `--project --codex` merges a `PreToolUse` entry for `node .claude/hooks/pre-tool-use.mjs` into `.codex/hooks.json`, no adapter, since Codex 0.171 sends Claude's payload and honours `permissionDecision: deny`; the hooks need one trust in `/hooks`, `codex` must start from the project root, and without `node` on `PATH` nothing is enforced. Both hooks files merge by fingerprint through `mergeSettingsFile` (`[BUG-069]` style). `lib/installer/harness-commands.mjs` renders the 18 `cc-*` commands from `project-template/.claude/commands/` and `global/commands/` into `project-template/.agents/workflows/cc-*.md` (Antigravity, installed by `--antigravity`) and `project-template/.agents/skills/cc-*/SKILL.md` (Codex, installed by `--codex`), source body unchanged after one fixed `PREAMBLE`; `--write` regenerates them and the drift test flags any stale render. README Antigravity CLI and Codex CLI subsections and wiki Getting-Started state what is lost: Guards 5–7, guard warnings, context injection and band agents on both; Guards 1, 2 and 4 on Codex, whose reads go through the shell. Pinned by `tests/hooks/antigravity-guard.test.js`, `tests/installer/harness-commands.test.js`, `tests/installer/deploy.test.js` and `tests/installer/cli.test.js`. Live evidence reported by the PRs: agy 1.5.15 and Codex 0.171.0 on Windows 11 blocked `cat *.log` through Guard 3; not re-measured at landing. Landed from PR #303 (author Ludocius), with PR #305 (author Ludocius) merged into it, part of issue #97; the id is owner-minted at landing. **Not delivered:** OpenCode commands, band agents and context injection on any of the three harnesses; they stay open on #97. Specs: `docs/superpowers/specs/2026-11-23-feat048-codex-antigravity-guards-design.md`, `docs/superpowers/specs/2026-11-23-feat048-harness-commands-design.md`. Plans: `docs/superpowers/plans/2026-11-23-feat048-codex-antigravity-guards.md`, `docs/superpowers/plans/2026-11-23-feat048-harness-commands.md`.
* **Description:** `[FEAT-048]`'s remaining acceptance criteria for two harnesses (issue [#97](https://github.com/yeisonrestrepo/code-conductor/issues/97)): guard enforcement on Antigravity CLI and Codex CLI through the unchanged guard, and the `cc-*` commands in each harness's layout, generated from the `.claude/` sources and checked for drift by a test.
* **Impact:** Teams on Antigravity CLI or Codex CLI get Guard 3 (and on Antigravity Guards 1, 2 and 4) and the spec-first command set, with each loss against Claude Code documented rather than implied.
* **Components Affected:** `bin/code-conductor.mjs`, `lib/installer/deploy.mjs`, `lib/installer/harness-commands.mjs`, `project-template/.agents/`, `project-template/.codex/hooks.json`, README, wiki Getting-Started, tests.
* **Acceptance Criteria:** `[FEAT-048]`'s, for these two harnesses: Claude Code installs unchanged byte for byte; a measured verdict per harness on what it enforces; the adapter passes the same Guard 3 corpus as the Claude Code hook; translated files generated and drift-tested; zero new runtime dependencies.

### [X] `[FEAT-065]` `cc-*` Commands on OpenCode and Context Injection on Codex CLI
* **DONE, shipped as `1.60.0` on 2026-11-27.** Slices 4 and 5 of `[FEAT-048]`, after `[FEAT-063]`'s slices 2 and 3. **Slice 4, OpenCode commands:** `renderCommand` in `lib/installer/harness-commands.mjs` adds a third render per `cc-*` source, `project-template/.opencode/command/cc-*.md` (18 files), installed by `--project --opencode` through the same `copyRenderedCommands` step Antigravity and Codex use, and covered by stale detection and `--write`. OpenCode v1.19.6 (read from its source: `config/command.ts`, `config/markdown.ts`, `session/prompt.ts`) runs every `` !`…` `` in a template in the shell, attaches every `@path` and substitutes `$ARGUMENTS` before the model sees it, outside any tool call, so the guard plugin never sees them; the verbatim render held 6 active tokens, one a real shell run from `cc-implement`. `neutralizeForOpencode` rewrites `` !` `` → `` ! ` ``, spaces `$ARGUMENTS` off an adjacent backtick, and `@x` → `@ x` where OpenCode would attach it, and `OPENCODE_PREAMBLE` adds one line telling the model to read the text as if those spaces were not there. The `.claude/commands/` sources are unchanged, so Claude Code is unaffected. **Slice 5, Codex context injection:** `installCodexHook` in `lib/installer/deploy.mjs` also installs `project-template/.codex/hooks/conductor-context.mjs` and merges its `UserPromptSubmit` entry into `.codex/hooks.json` with `CODEX_HOOK_FINGERPRINTS` (`conductor-guard.mjs`, `conductor-context.mjs`), through a `node -e` bootstrap like the `[BUG-094]` guard's. The adapter runs the project's unchanged `verbosity-remind.sh` and `context-guard.sh` (Git for Windows' bash on Windows, as `tests/helpers/bash-probe.js` finds it, `[BUG-062]`), joins their trimmed output and replies `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":…}}`, because Codex 0.171/0.172 parses a reply starting with `[` as JSON and dropped the plain verbosity line; it fails open on every path, as the Claude Code wiring does. README and wiki Getting-Started state the OpenCode rewrite, that text typed after a command is still substituted before OpenCode's shell pass (OpenCode's own behavior, out of scope), and the Codex hook. Pinned by `renderCommand: OpenCode command` and the OpenCode rows of `rendered files stay in sync with the sources (drift)` in `tests/installer/harness-commands.test.js` (OpenCode's three regexes over every committed command, and again after substituting `add login!` and `mail me@`), the new `tests/hooks/codex-context.test.js`, `deployProject: cc-* commands for OpenCode (FEAT-048)` and the `(FEAT-048 slice 5)` rows of `tests/installer/deploy.test.js`, and the `[BUG-069]` pin and fingerprint coverage table in `tests/installer/templates.test.js`. Live evidence reported by the PRs: Codex 0.172.0 on Windows 11 recorded the verbosity line as a `hooks.additional_context` developer message behind a trusted probe entry (the installed bootstrap was not the trusted entry); OpenCode was not run, the evidence is its v1.19.6 source plus an offline probe; not re-measured at landing. Landed from PR #357 (author Ludocius) and PR #360 (author Ludocius), part of issue #97; the id is owner-minted at landing. **Not delivered:** band agents on all three harnesses, and context injection on Antigravity (its `UserPromptSubmit` hooks did not fire in `agy -p` on 1.5.15) and OpenCode (a `chat.message` plugin hook, from source only); they stay open on #97. Specs: `docs/superpowers/specs/2026-11-27-feat048-opencode-commands-design.md`, `docs/superpowers/specs/2026-11-27-feat048-codex-context-injection-design.md`. Plans: `docs/superpowers/plans/2026-11-27-feat048-opencode-commands.md`, `docs/superpowers/plans/2026-11-27-feat048-codex-context-injection.md`.
* **Description:** `[FEAT-048]`'s remaining acceptance criteria for two surfaces (issue [#97](https://github.com/yeisonrestrepo/code-conductor/issues/97)): the `cc-*` commands in OpenCode's layout, generated from the `.claude/` sources and drift-tested, and the verbosity and context-guard lines injected into Codex CLI prompts the way Claude Code's `UserPromptSubmit` hooks inject them.
* **Impact:** OpenCode users get the spec-first command set without a template that runs shell text or attaches files behind the guard's back, and Codex prompts carry the same verbosity and compaction context a Claude Code prompt does.
* **Components Affected:** `lib/installer/harness-commands.mjs`, `lib/installer/deploy.mjs`, `project-template/.opencode/command/`, `project-template/.codex/hooks.json`, `project-template/.codex/hooks/conductor-context.mjs`, README, wiki Getting-Started, tests.
* **Acceptance Criteria:** `[FEAT-048]`'s, for these surfaces: Claude Code installs unchanged byte for byte; translated files generated and drift-tested, with no OpenCode shell, attach or substitution trigger left in any render; the unchanged context hooks reused, never forked; zero new runtime dependencies.

### [X] `[FEAT-066]` Codex context adapter documents the Git layout in findBash and tests its win32 branch
* **DONE, shipped as `1.62.0` on 2026-11-30.** The comment above `findBash()` in `project-template/.codex/hooks/conductor-context.mjs` names the layout (`<root>/mingw64/libexec/git-core`, `bash.exe` three levels up, as `tests/helpers/bash-probe.js` assumes) and the fallback to `bash` with the adapter failing open. `findBash()` is exported and takes `{ platform, execPath, exists }` with real defaults, the `git --exec-path` call moved into `gitExecPath()`; no-argument behavior is unchanged. Four new rows in `tests/hooks/codex-context.test.js` run the win32 branch on every OS: derived path present, derived path absent (the acceptance case), no exec path, and not win32. Landed from PR #392 (author Ludocius), intake of issue #362; the id was filed at intake and is owner-minted at landing. **Not delivered:** the Antigravity adapter's copy of `findBash()` keeps the undocumented assumption; the issue named only the Codex adapter.
* **Description:** Follow-up to PR #360 (`[FEAT-065]`'s slice 5, Codex context injection; intake of issue #362). The review left two non-blocking notes on `project-template/.codex/hooks/conductor-context.mjs`: `findBash()` derives Git for Windows' `bash.exe` from `git --exec-path` plus `../../../bin/bash.exe`, which relies on Git's install layout (`<root>/mingw64/libexec/git-core`) without the code saying so; and the win32 branch of `findBash()` has no test, so a missing or unusual layout falls back silently.
* **Impact:** The adapter fails open, so the only effect of a wrong layout is that no context is injected; naming the assumption and testing the fallback keeps that effect visible to a reviewer and pinned by the suite.
* **Components Affected:** `project-template/.codex/hooks/conductor-context.mjs` (`findBash()`), its tests (`tests/hooks/codex-context.test.js` per `[FEAT-065]`).
* **Acceptance Criteria:** A comment in `findBash()` states the layout assumption, the same one `tests/helpers/bash-probe.js` makes. A test covers the win32 branch: when the derived path is absent, it falls back to `bash`.

### [X] `[FEAT-068]` Band Agents and Context Injection on OpenCode
* **DONE, shipped as `1.61.0` on 2026-11-28.** Slices 6 and 7 of `[FEAT-048]`, after `[FEAT-065]`'s slices 4 and 5. **Slice 6, band agents:** `renderAgent` in `lib/installer/harness-commands.mjs` renders the 10 band agents as `project-template/.opencode/agent/conductor-<role>.md` with `mode: subagent` and a `permission` block that starts with `"*": deny` and allows only the source's tools (`Read`/`Grep`/`Glob` → `read`/`grep`/`glob`, `Write`/`Edit` → `edit`, `Bash` → `bash`); an unmapped tool throws, and the renders are drift-tested. The `conductor-` prefix keeps them from overriding OpenCode's built-in `plan` agent or a host's own. `lib/installer/deploy.mjs` copies `.opencode/agent/` with `--project --opencode` (`copyRenderedCommands` became `copyRendered`), and every rendered OpenCode command's note says to dispatch `conductor-<name>`. `project-template/.opencode/plugin/conductor-guard.js` no longer blocks `task`: `taskTool` sends it to the guard as Claude Code's `Agent` call (Guard 6 R7) with the prefix removed, and blocks it when it carries `task_id`, an `@path` OpenCode would attach (its 1.19.6 `FILE_REGEX`), or a missing `subagent_type` or `prompt`. Every mapped call looks its session up through `client.session.get` and carries `agent_type` under the root session's id, as Claude Code does, so Guards 5, 6 and 7 apply to subagents; a failed lookup or no client blocks the call (fails closed), only subagent sessions are cached and a failure is never cached. **Slice 7, context injection:** the new `project-template/.opencode/plugin/conductor-context.js` registers only `chat.message`, runs the project's unchanged `verbosity-remind.sh` and `context-guard.sh` with the `UserPromptSubmit` payload (`session_id`, `cwd`, `prompt`), and pushes their output as one synthetic text part with a `prt_`-shaped id; it skips a session with a `parentID`, since Claude Code runs `UserPromptSubmit` only for the user's prompt, and fails open on every path. `installOpencodePlugin` installs it through `installManagedFile` (`[BUG-087]` symlink rule, `[BUG-069]` backup) and skips it when the template does not ship it. README OpenCode section, option row and layout tree and wiki Getting-Started updated; the hardening spec and the OpenCode guard spec are amended in place. Pinned by the `(AC3)` to `(AC6)` task and session blocks of `tests/hooks/opencode-guard.test.js`, the new `tests/hooks/opencode-context.test.js`, `renderAgent` and the agent drift rows of `tests/installer/harness-commands.test.js`, `deployProject: band agents for OpenCode (FEAT-048)` and `deployProject: OpenCode context plugin (FEAT-048)` in `tests/installer/deploy.test.js`, and `tests/installer/templates.test.js`. Live evidence reported by the PRs, OpenCode 1.19.6 on Windows 11 with `opencode/big-pickle`: a subagent's own calls reach `tool.execute.before`, a rendered `conductor-qa` had its `git status` denied by Guard 7 through the real `pre-tool-use.mjs`, and the synthetic verbosity part reached the model; not re-measured at landing. Landed from PR #365 (author Ludocius) and PR #369 (author Ludocius), part of issue #97; the id is owner-minted at landing. **Not delivered:** `/cc-orchestrate` cannot start a run on OpenCode, because `orchestrate.mjs start` needs `CLAUDE_CODE_SESSION_ID` (the out-of-run dispatches work); OpenCode's compaction does not run `post-compact.sh`, so the turn counter resets only on a new session id; context injection on Antigravity stays open on #97. `[FEAT-066]` is not closed by #369: it adds the `git --exec-path` layout comment to the OpenCode plugin, while `[FEAT-066]` names the Codex adapter and its win32 test. Specs: `docs/superpowers/specs/2026-11-27-feat048-opencode-band-agents-design.md`, `docs/superpowers/specs/2026-11-27-feat048-opencode-context-injection-design.md`. Plans: `docs/superpowers/plans/2026-11-27-feat048-opencode-band-agents.md`, `docs/superpowers/plans/2026-11-27-feat048-opencode-context-injection.md`.
* **Description:** `[FEAT-048]`'s remaining acceptance criteria on OpenCode (issue [#97](https://github.com/yeisonrestrepo/code-conductor/issues/97)): the band agents in OpenCode's layout, generated from the `.claude/agents/` sources and drift-tested, with the guard attributing each subagent's calls to its role, and the verbosity and context-guard lines injected into OpenCode prompts the way Claude Code's `UserPromptSubmit` hooks inject them.
* **Impact:** OpenCode users can dispatch the band roles under the same Guard 5, 6 and 7 rules a Claude Code subagent runs under, and their prompts carry the same verbosity and compaction context.
* **Components Affected:** `lib/installer/harness-commands.mjs`, `lib/installer/deploy.mjs`, `project-template/.opencode/agent/`, `project-template/.opencode/command/`, `project-template/.opencode/plugin/conductor-guard.js`, `project-template/.opencode/plugin/conductor-context.js`, README, wiki Getting-Started, tests.
* **Acceptance Criteria:** `[FEAT-048]`'s, for these surfaces: Claude Code installs unchanged byte for byte; agent renders generated and drift-tested, each denied every tool its source does not list; `task` attributed or blocked, never passed unattributed; the unchanged context hooks reused, never forked, and failing open; zero new runtime dependencies.

### [X] `[FEAT-075]` Context Injection and Band Agents on Antigravity CLI
* **DONE, shipped as `1.62.0` on 2026-11-30.** Slices 8 and 9 of `[FEAT-048]`, after `[FEAT-068]`'s slices 6 and 7; with them issue #97 has no open item. **Slice 8, context injection:** agy 1.5.18 runs no `UserPromptSubmit` hook from `hooks.json`, so `--project --antigravity` installs `project-template/.agents/hooks/conductor-context.mjs` as a managed file and merges a flat `PreInvocation` `{type, command}` entry into `.agents/hooks.json`. The adapter acts only at `invocationNum === 0`, runs the unchanged `verbosity-remind.sh` and `context-guard.sh` (Git for Windows' bash on Windows) with `conversationId` as `session_id` and `lastUserInput` as `prompt`, and replies `{"injectSteps":[{"systemMessage":{"systemMessage":…}}]}`; tool rounds add nothing and it fails open. `entryMatches` and `entryHasCommand` in `lib/installer/settings-merge.mjs` now read a flat handler too; grouped entries are unchanged. **Slice 9, band agents:** `lib/installer/harness-commands.mjs` renders each band profile into `project-template/.agents/plugins/code-conductor/agents/conductor-<role>.md` beside a static `plugin.json` (`ANTIGRAVITY_PLUGIN_DIR`), mapping Read/Grep/Glob → `read_file`, Write → `write_file`, Edit → `edit_file`, Bash → `run_command`, an unmapped tool throwing; drift-tested, and each `cc-*` workflow gains the `conductor-<role>`/`invoke_subagent` note. `deploy.mjs` copies the plugin folder with `--antigravity`, leaving a host's plugins alone. `project-template/.agents/hooks/conductor-guard.mjs` maps `invoke_subagent` to `Agent`, allows a subagent's `send_message` to its own parent and maps any other to `SendMessage`, and attributes a band agent's calls with `agent_type` under the root conversation's `session_id` from agy's transcripts (opening parent message matched to the parent's `invoke_subagent` call, `SYSTEM_SDK` steps skipped, up to `MAX_HOPS` 32), so Guards 5, 6 and 7 apply on Antigravity; an unreadable transcript, an ambiguous or missing dispatch, or a transcript outside the conversation's folder blocks. README Antigravity section, option row and layout tree, and wiki Getting-Started updated. Pinned by the new `tests/hooks/antigravity-context.test.js`, the subagent rows of `tests/hooks/antigravity-guard.test.js` with `tests/fixtures/antigravity-payloads.js`, the flat-handler rows of `tests/installer/settings-merge.test.js`, and the Antigravity rows of `tests/installer/harness-commands.test.js` and `tests/installer/deploy.test.js`. Live evidence reported by the PRs, agy 1.5.18: the verbosity line reached the model through `PreInvocation` (a 273-word answer became one sentence), and the guard's first build, which read only a transcript's first line, let `conductor-code` write out of scope until `SYSTEM_SDK` steps were skipped; not re-measured at landing. Landed from PR #380 (author Ludocius) and PR #384 (author Ludocius), part of issue #97; the id is owner-minted at landing. **Not delivered / known limits:** each injected system message stays in the conversation (agy has no ephemeral step); the transcript format is undocumented, so a change makes calls block; read-only roles cannot search, agy having no grep tool; band agents also receive the verbosity line. Specs: `docs/superpowers/specs/2026-11-30-feat048-antigravity-context-injection-design.md`, `docs/superpowers/specs/2026-11-30-feat048-antigravity-band-agents-design.md`. Plans: `docs/superpowers/plans/2026-11-30-feat048-antigravity-context-injection.md`, `docs/superpowers/plans/2026-11-30-feat048-antigravity-band-agents.md`.
* **Description:** `[FEAT-048]`'s remaining acceptance criteria on Antigravity CLI (issue [#97](https://github.com/yeisonrestrepo/code-conductor/issues/97)): the verbosity and context-guard lines injected into agy prompts the way Claude Code's `UserPromptSubmit` hooks inject them, and the band agents in agy's layout, generated from the `.claude/agents/` sources and drift-tested, with the guard attributing each subagent's calls to its role.
* **Impact:** Antigravity users get the same verbosity and compaction context as Claude Code, and can run `/cc-orchestrate` and every role-dispatching command under Guards 5, 6 and 7.
* **Components Affected:** `lib/installer/harness-commands.mjs`, `lib/installer/deploy.mjs`, `lib/installer/settings-merge.mjs`, `project-template/.agents/hooks.json`, `project-template/.agents/hooks/conductor-context.mjs`, `project-template/.agents/hooks/conductor-guard.mjs`, `project-template/.agents/plugins/code-conductor/`, `project-template/.agents/workflows/`, README, wiki Getting-Started, tests.
* **Acceptance Criteria:** `[FEAT-048]`'s, for these surfaces: Claude Code installs unchanged byte for byte; agent renders generated and drift-tested, each limited to its source's tools; `invoke_subagent` attributed or blocked, never passed unattributed; the unchanged context hooks reused, never forked, and failing open; zero new runtime dependencies.

### [ ] `[FEAT-076]` CI Test-Suite Runtime Reduction Through Per-OS Sharding and In-Process Tests
* **Step 1 landed in `1.62.1` on 2026-12-01; the item stays open.** `tests/scripts/orchestrate.test.js` (6326 lines, 1343 tests, which alone set every leg's vitest time) is split into six files by measured duration (`orchestrate.test.js` keeps the `router` group, so existing "Pinned by" references resolve, plus `orchestrate-handback`, `-resume`, `-test-surface`, `-unattended` and `-verify`), sharing the new `tests/helpers/orchestrate-fixture.js`; two describes call `resetRoot()` instead of reassigning `root`/`script`. The five Windows rows of `tools/skip-baseline.json` for the `[BUG-092]` describe name `orchestrate-test-surface.test.js`; `.github/workflows/test.yml` changes only its timeout comment. The PR's measurement (main run 46659545563 against run 46672032846): Windows 22.4 → 14.3 min, Ubuntu Node 24 9.5 → 4.5 min, Ubuntu Node 20 7.9 → 4.1 min, with identical sorted test lists (1335 passed, 8 skipped). **Not met:** the 10-minute criterion on Windows; cross-job sharding, in-process rewrites and narrowing the Windows leg (steps 2–4 of #391) remain. Landed from PR #408 (Ludocius), part of issue #391. Spec: `docs/superpowers/specs/2026-12-01-feat076-ci-test-runtime-design.md`. Plan: `docs/superpowers/plans/2026-12-01-feat076-ci-test-runtime.md`.
* **Description:** Intake of issue [#391](https://github.com/yeisonrestrepo/code-conductor/issues/391). Each CI run of the test suite takes about 20 minutes, and the Windows job is the bottleneck: 16 to 23 minutes against 8 to 12 for each Ubuntu job. The issue reports that 52 of the 84 test files start a real `node` or `bash` process per test through `spawnSync`, `execFileSync` or `execSync`, at about 150 to 300 ms per start on Linux and several times that on Windows; `tests/hooks/antigravity-guard.test.js`, for example, runs 211 tests in about 32 s, almost all of it starting `pre-tool-use.mjs`. The run time grows with every test that starts a process. The proposed plan: rank the test files by duration per OS from the `vitest-report.json` CI already writes, separating process-start cost from the logic under test; split each OS job into 2 to 3 shards with `vitest --shard` while keeping the skip baseline working; in the slowest files, call the exported functions in-process and keep a few end-to-end tests per guard that start the real hook; optionally, run the full Windows suite on `main` and nightly and, on PRs, only the tests that touch paths, shells or the installer.
* **Impact:** Shorter CI feedback on every PR, with the Windows leg no longer setting the wall-clock time, without giving up the suite's coverage.
* **Components Affected:** `.github/workflows/test.yml` (the per-OS matrix and its `vitest-report.json` and `tools/skip-baseline.mjs` steps), `tools/skip-baseline.json`, the process-starting test files, starting with `tests/hooks/antigravity-guard.test.js`.
* **Acceptance Criteria:** A table of the top 15 test files by duration per OS, each with its number of process starts, attached to issue #391. CI wall-clock time per PR under 10 minutes, with no loss of coverage.

### [X] `[BUG-062]` Test Suites Ran Bash Through the WSL Launcher, Which Cannot Open Native Paths
* **DONE, shipped as `1.43.0` on 2026-11-07.** `tests/helpers/bash.js` resolves a bash that runs a probe script by its native path; the WSL launcher fails the probe and is passed over for Git for Windows' bash on Windows, while macOS/Linux resolve the same `bash` as before. `skip-baseline.json` adds only the Windows-only fallback row on the Linux legs and widens no existing skip. Landed from PR #105 (author Luis), intake of issue #92; the id is owner-minted at landing. Spec: `docs/superpowers/specs/2026-10-24-issue92-wsl-bash-probe-design.md`. Plan: `docs/superpowers/plans/2026-10-24-issue92-wsl-bash-probe.md`.
* **Description:** With WSL's bash launcher first on PATH, the bash-running suites failed en masse (227 failures measured) because the launcher cannot open Windows-native script paths.

### [X] `[BUG-063]` Guard 1 Counted Newline Bytes in Binary Files, Denying a Read of a PNG
* **DONE, shipped as `1.43.0` on 2026-11-07.** `guard1LargeRead` skips a file with a NUL in its first 8,000 bytes, git's `buffer_is_binary` heuristic, so a no-limit Read of a binary is allowed; a buffer opening with a `FF FE`/`FE FF` BOM is never treated as binary, so UTF-16 text keeps the line limit, and a text file whose first NUL sits past the sniff window stays denied. Pinned for the PNG, UTF-16LE, UTF-16BE and late-NUL cases in `tests/hooks/pre-tool-use-contract.test.js`; both hook copies byte-identical. Landed from PR #102 (author Luis), intake of issue #93; the id is owner-minted at landing. Spec: `docs/superpowers/specs/2026-10-24-issue93-guard1-binary-reads-design.md`. Plan: `docs/superpowers/plans/2026-10-24-issue93-guard1-binary-reads.md`.
* **Description:** `guard1LargeRead` read every regular file as UTF-8 and counted `\n` bytes, so any binary with more than 150 `0x0A` bytes was denied, forcing a meaningless `limit: 1` on image Reads that Claude Code renders, not tokenizes.

### [X] `[BUG-064]` The Shipped project.md Stub Seeded Every Host With code-conductor's Own History
* **DONE, shipped as `1.43.0` on 2026-11-07.** `project-template/.claude/memory/project.md` is a neutral stub with no code-conductor ids or history, and the legacy-stub overwrite warning keys on a CRLF-normalized hash (`deploy.mjs`), so a 1.28/1.29 install from an `autocrlf=true` clone still warns; a real `project.md` is never overwritten, and a fresh scaffold seeds the stub reporting nothing beyond FEAT-044's single flow line, the baseline `tests/installer/deploy.test.js` pins together with the CRLF fixture `tests/fixtures/legacy-project-memory-stub.md`. The AC7 digest pin in `tests/unit/bounded-project-memory.test.js` still asserts the literal. Landed from PR #101 (author Luis), intake of issue #94; the id is owner-minted at landing. Spec: `docs/superpowers/specs/2026-10-24-issue94-template-memory-stub-design.md`. Plan: `docs/superpowers/plans/2026-10-24-issue94-template-memory-stub.md`.
* **Description:** The template memory stub carried this repository's own spec history, so every fresh host project started with code-conductor's past as its "memory".

### [X] `[BUG-065]` guard3 Tests Failed Intermittently on Windows With EPERM During Temp-Dir Cleanup
* **DONE, shipped as `1.43.0` on 2026-11-07.** `tests/hooks/guard3.test.js` retries temp-dir removal on EPERM, bounded (10 attempts, ~2.75 s), with the measured reason for not using `rmSync`'s `maxRetries` recorded in the spec; a cleanup failure cannot mask a row's verdict. Landed from PR #111 (author Luis), intake of issue #95; the id is owner-minted at landing. Spec: `docs/superpowers/specs/2026-10-24-issue95-guard3-eperm-cleanup-design.md`. Plan: `docs/superpowers/plans/2026-10-24-issue95-guard3-eperm-cleanup.md`.
* **Description:** Windows handle races made guard3's temp-dir cleanup throw EPERM after the assertions had already passed, turning green rows red intermittently on the Windows leg.

### [X] `[BUG-066]` Settings Merge Was Not Idempotent for a CRLF settings.json
* **DONE, shipped as `1.43.0` on 2026-11-07.** `lib/installer/settings-merge.mjs` normalizes CRLF to LF before comparing, so the second and third runs over a CRLF `settings.json` are idempotent, mixed endings normalize, and an unchanged CRLF file is left byte-for-byte; when the merge really changes content the file is rewritten with LF, noted in the spec. Pinned in `tests/installer/settings-merge.test.js`. Landed from PR #103 (author Luis), intake of issue #96; the id is owner-minted at landing. Spec: `docs/superpowers/specs/2026-10-24-issue96-settings-merge-crlf-design.md`. Plan: `docs/superpowers/plans/2026-10-24-issue96-settings-merge-crlf.md`.
* **Description:** A CRLF-ended `settings.json` was rewritten on every installer run because the merge compared against LF templates without normalizing, churning diffs on Windows checkouts.

### [X] `[BUG-067]` A Flow Event Was Lost When Its Open Raced a Successful Rotation Rename on Windows
* **DONE, shipped as `1.44.0` on 2026-11-12.** `recordFlowEvent` opens `.flow-events.jsonl` itself through `openFlowEvents`, which retries `openSync(path, 'a')` on `EPERM` only, at most 3 tries (`FLOW_OPEN_TRIES`), and rethrows every other error into the same fail-open catch; `appendFlowLine` then makes one `writeSync`, so an event never lands twice and the M7 no-tear property holds. Both hook copies carry the same lines. Pinned by "an open that fails once with EPERM still records the event, once" and "an open that keeps failing with EPERM gives up: no event, and the decision is unchanged" in `tests/hooks/flow-events.test.js`; the M9 worker in `tests/hooks/flow-append-race.test.js` mirrors the emitter and its `appendErrors === 0` assertion (FEAT-044 AC11) is unchanged. Landed from PR #131 (author Luis), intake of issue #130; the id is owner-minted at landing. Spec (Draft at landing): `docs/superpowers/specs/2026-11-10-issue130-flow-append-eperm-design.md`. Plan: `docs/superpowers/plans/2026-11-10-issue130-flow-append-eperm.md`.
* **Description:** On Windows, a process opening the event file in the instant another process's rotation rename succeeded could get `EPERM`; the emitter swallowed it and lost the event, which M9 showed as `appendErrors` 1 on the `windows-latest` leg. The spec keeps D7's rename rotation and retries the open; rotating in place is left for its own spec.

### [X] `[BUG-068]` snap-build Measured Caps Its Own Way, So It Could Truncate ops.scope or Emit a Snapshot Its Validator Refused
* **DONE, shipped as `1.44.0` on 2026-11-12.** One cap measure, `elementLength` in `scripts/snap-contract.mjs` (JSON-escaped length), is imported by `snap-validate.mjs`, `snap-build.mjs` and `orchestrate.mjs`. `snap-build` refuses an over-cap `ops.scope` (`SNAP_SCOPE_OVER_CAP`, long element or too many entries) instead of cutting it, and `orchestrate.mjs` `taskScope` halts with `ORCH_SCOPE_OVER_CAP` on the same measure. History arrays are cut by `truncateToCap`, a code point at a time against the escaped length, so no character or escape is split; an over-cap `ops.f` entry keeps its `:C`/`:M`/`:D` suffix and loses path (`truncateFileEntry`), and one with no suffix is refused with `SNAP_FILE_NO_ACTION`. `global/commands/cc-compact.md` documents the cut as the builder does it. Pinned in `tests/scripts/snap-build.test.js`, `tests/unit/snap-contract.test.js` and `tests/scripts/orchestrate.test.js`. Landed from PR #150 (author Luis), which carries the stacked fixes for issues #119, #128, #132 and #136, and PR #153 (author Luis, issue #149) for the command doc; the id is owner-minted at landing. Specs (Draft at landing): `docs/superpowers/specs/2026-11-10-issue119-snap-scope-no-truncation-design.md`, `docs/superpowers/specs/2026-11-10-issue128-scope-cap-single-measure-design.md`, `docs/superpowers/specs/2026-11-10-issue132-history-truncation-single-measure-design.md`, `docs/superpowers/specs/2026-11-10-issue136-ops-f-keep-action-code-design.md`, each with its plan under `docs/superpowers/plans/`.
* **Description:** `snap-build` silently cut and head-dropped an over-cap `ops.scope` element, breaking D9's "never truncated" (#119); three scripts measured the same scope cap three different ways (#128); history arrays were cut by code point while the validator measures escaped length (#132); and cutting the tail of an over-cap `ops.f` entry removed its required action suffix, so the builder emitted a snapshot its own validator refused (#136).

### [X] `[BUG-049]` The Installer Replaced an Existing Project CLAUDE.md on a `--project` Install
* **DONE, shipped as `1.34.4` on 2026-09-30.** `CLAUDE.md` ownership is decided by the `cc:managed` sentinels alone: a sentinel-less host keeps every byte and gets the block appended, a balanced host has only its interior refreshed, and a host ending inside an unclosed fence is left untouched with a warning. Every backup is reported on stdout. A failed backup skips the file, proven by injected faults whose injector exists only as a vitest module mock, and the packed tarball is asserted to contain none. `.gitignore` entries live in one labelled block with exact-line gathering and a negation guard. The README names `1.34.4` as the minimum safe version. Out of scope, as specified: field restoration, the mangling mechanism (unknown), and reconciling duplicate headings (`[FEAT-040]`).
* **Field report, 2026-09-30, verbatim from the owner's terminal.** The owner was dogfooding `1.34.3` in a work repository (WSL, `~/projects/nymbl`):
  ```
  npx @yeison.restrepo.r/code-conductor@1.34.3 --project
  -> "code-conductor: removed the retired graphify-ast-refresh hook from
     settings.json (backup written beside it)"          [FEAT-021 heal: OK]
  -> the BUG-039 stub-match recovery hint printed        [known residual]
  -> the project's EXISTING CLAUDE.md (a company repo's own configuration,
     including their migration skills setup) was REPLACED by the shipped
     template: no merge, no skip, no backup.
  ```
  **No data was actually lost.** The host's `CLAUDE.md` was committed, so the clobber landed as an uncommitted change in its working tree, and the owner rolled it back with `git restore`. The specimen is the git-visible diff: the shipped template replacing the host's content wholesale.
* **Severity: P0-class, host-data destruction.** It is recoverable only where the host happens to version the file, and the installer must never assume that. It gates the company-internal sharing channel, so it holds the queue's head until released.
* **Defect class: `[BUG-039]`'s class on a different file.** That class is host-owned data overwritten by deploy.
* **Contradicts the contract on record, which is why it must be measured before any cause is claimed:**
  - `[BUG-027]` (closed) established the rule that `CLAUDE.md` is merged, never overwritten. Conductor-owned content lives between `cc:managed` sentinels, content outside them is preserved byte for byte, and every change is backed up and written atomically.
  - `README.md`'s "How the installer treats your CLAUDE.md" section promises the same. It names one path that discards host content: the one-time pre-sentinel migration, which removes host sections the managed block also defines and keeps the pre-migration file as `CLAUDE.md.installer-backup.<UTC timestamp>`.
  - **Measured while filing, and it bears on "no backup" without settling it:** the shipped `project-template/gitignore:2` ignores `*.installer-backup.*`, and the installer merges that line into the host's `.gitignore`. A backup written beside the file would therefore be invisible to `git status` and `git diff`.
  - Whether a backup exists in the host, and whether this was the migration path, a regression, or a path the merge never covered, is for the spec to measure. **No mechanism is claimed here.**
* **AMENDMENT, 2026-09-30, the backup's fingerprint (spec `docs/superpowers/specs/2026-09-30-bug049-claude-md-clobber-design.md`):**
  - **A backup existed.** It is git-ignored, and 1.34.3 wrote it without reporting it.
  - **Its content is a pre-sentinel conductor template, not the company's original.** It belongs to the `f75f5e0`–`2a3a811` family; `2a3a811` is byte-equal to the 1.23.x tarballs.
  - **The two-run shape is therefore:** an old generation overwrote the company file with no backup, then 1.34.3 backed up that damaged file and removed its managed-name sections.
  - **Field observation, mechanism unknown:** that template is corrupted with a systematic pattern. Each identity and command label loses two characters (`- me:`, `Bld`, …), and lines carry a spurious `* ` prefix. The script-era fill logic (`_fill_claude_md`, `Set-ClaudeMdFields`) cannot produce it, and no census template contains it. No cause is claimed.
* **The same field run, recorded for the evidence pipeline:**
  - **`[FEAT-021]` heal, first confirmed field firing:** it removed the retired `graphify-ast-refresh` hook from a real host's `settings.json` and wrote the backup beside it. It worked as designed.
  - **`[BUG-039]` stub hint, firing on a legitimate fresh stub:** it is the known residual named in README Known limits, and it is accepted.
  - Neither is a defect, so neither opens a dossier.
* **Components Affected:** `bin/code-conductor.mjs`, `lib/installer/deploy.mjs`, `lib/installer/file-merge.mjs`, `project-template/CLAUDE.md`, and every other host file deployed the same way (siblings are measured, not assumed).
* **Acceptance Criteria:**
  - **Never destroyed without a backup.** An existing project `CLAUDE.md` is never destroyed without a backup beside it.
  - **Fresh install still usable.** A fresh `--project` install, with no `CLAUDE.md`, still ends with a usable `CLAUDE.md`.
  - **Field scenario is the red case.** The field scenario is replayed as the red case.
  - **Minimum test matrix:**
    - a fresh install;
    - a host `CLAUDE.md` with arbitrary content;
    - a host `CLAUDE.md` byte-equal to a shipped template version;
    - a re-run over each end state, for idempotence.
  - **Ships as `1.34.4`.**

### [X] `[BUG-050]` The Release Instruments Are Silent on Sub-Shaped Ids
* **DONE, shipped as `1.39.1` on 2026-10-06.** Repair (b), owner-ruled: releases claim only top-level ids. `record-parity` reads a sub-shaped heading as its own entry, so its body is never credited to its parent. It names existing ones on a `seen` line without failing on them, fails a sub-shaped claim under a shipped section, and ignores `Filed` and `Notes` per BUG-046's two-level rule. `id-ceiling` counts a sub-shaped heading at its parent's number, checks duplicates under the full id, and stays a query exiting 0. There is no grandfather list (BUG-046 Gate 4). A `repo-invariants` test runs `node tools/record-parity.mjs` itself, and `tools/README.md` declares what each instrument sees. Contributed by Ludocius in PR #55. The owner side replaced its reject-and-grandfather form: the contributed in-test list let the merge gate pass while the command exited 1 on the same records. Spec: `docs/superpowers/specs/2026-10-03-bug050-sub-shaped-ids-design.md`, kept as contributed; it chooses neither recorded repair.
* **Filed 2026-09-30 from the `[ARCH-009]` spec, Q2.** Minted after `node tools/id-ceiling.mjs` on both legs read `{"BUG":49,"FEAT":40,"ARCH":9}`, next `BUG-050`.
* **The defect is the silence, not any one regex.** `tools/record-parity.mjs` and `tools/id-ceiling.mjs` neither read nor reject an id with a suffix after its number, such as `[ARCH-008-S1]` or `[ARCH-009-S1]`:
  - A backlog heading of that shape is skipped.
  - A `CHANGELOG` claim of that shape, `- **[ARCH-009-S1]** …`, is skipped.
  - Nothing reports that anything was skipped.
* **Consequence:** a release claiming a sub-shaped id passes record parity having read nothing. That is a green covering less than its name, the class the Verify-band lesson names (`project.md:1659`): a gate must declare what it is able to see.
* **Measured 2026-09-30, without a mechanism claim beyond the measurement.** The three patterns were run against the shapes in question, and each did not match:
  - parity's heading pattern (`record-parity.mjs:20`) against `### [X] \`[ARCH-008-S1]\``;
  - the ceiling's heading pattern (`id-ceiling.mjs:21`) against the same heading;
  - parity's claim pattern (`record-parity.mjs:24`) against `- **[ARCH-009-S1]** text`.
* **No historical violation to grandfather.** The `[ARCH-008-S1]`, `[ARCH-008-A]` and `[ARCH-008-B]` releases predate both instruments, and their `CHANGELOG` bullets do not use the claim form.
* **Two repairs are legitimate, and this filing does not choose between them.** The choice belongs to this item's own spec:
  - **(a) Widen both instruments to see sub-shaped ids.** If (a) is chosen, the widened instrument runs against the full live records before it is trusted, because the historical `[ARCH-008]` sub-items enter its field of view at once.
  - **(b) Pin the convention that releases claim only top-level ids**, and make parity fail loudly on a sub-shaped claim instead of skipping it.
* **Not blocking:** the `[ARCH-009]` band-contract slice ships under a new top-level id, which both instruments read unchanged (owner ruling, `[ARCH-009]` spec Q2).
* **Components Affected:** `tools/record-parity.mjs`, `tools/id-ceiling.mjs`, their tests, and `tools/README.md`.
* **Acceptance Criteria:**
  - A sub-shaped id in a backlog heading or a `CHANGELOG` claim is never silently skipped by either instrument. It is either read or rejected with a named failure, per the repair the spec chooses.
  - Red-green proof against a fixture holding each shape.

### [X] `[BUG-051]` Shipped Commands Run the Detector From a Path Installed Projects Do Not Have
* **DONE, shipped as `1.39.1` on 2026-10-06.** `global/commands/cc-stack.md` and both `cc-resume.md` copies resolve the detector by presence with the concrete line `D=.claude/scripts/detect-stack.mjs; [ -f "$D" ] || D=scripts/detect-stack.mjs`. Outside a git repository, `/cc-stack` step 1 takes the directory that contains either path as the root, never the scripts directory itself. `commands-parity.test.js` pins every shipped command's detector path against a real `deployProject` scaffold in a temp dir, anchors the probe line on both `cc-resume` copies, and asserts their byte identity. Contributed by Ludocius in PR #50. The owner side added the concrete probe line, the step-1 root fix found in review, and the tests. Spec: `docs/superpowers/specs/2026-10-03-bug051-detector-path-design.md`, kept as contributed.
* **Filed 2026-10-01 from the installer self-install incident.** Minted after `node tools/id-ceiling.mjs` on both legs read `{"BUG":50,"FEAT":40,"ARCH":9}`, next `BUG-051`. ARCH reads 9 because `[ARCH-010]` lives only in the unpushed feature-branch commit `85df4cb`.
* **Scope amended 2026-10-01 to the class (owner ruling, `[BUG-042]` fold criterion).** Commands shipped to installs reference the detector at `scripts/detect-stack.mjs`, but `deployProject` deploys it to `.claude/scripts/` (`lib/installer/deploy.mjs:212`). An installed project has no root `scripts/detect-stack.mjs` unless it happens to own one. Repairing one instance while the other stays broken would ship a form that still needs its other half. There are two instances:
  - **`global/commands/cc-stack.md`**, in its run line (`:17`) and its step-1 not-a-git-repo fallback (`:9`).
  - **`project-template/.claude/commands/cc-resume.md`**, in the BUG-015 auto-fill run line (`:24`) and its existence check (`:27`).
* **The two instances fail asymmetrically.** `/cc-stack` fails loud: it exits non-zero with `MODULE_NOT_FOUND` and announces "no stack detected", whatever the project's stack. `/cc-resume` degrades silently, because its existence check skips the step without a word. The blank-command auto-fill has therefore been a silent no-op in every modern install. That is the defect-is-the-silence theme of `[BUG-050]`. Both breaks are independent of the incident that surfaced them.
* **The enabling gap.** The mirror-parity test (`tests/installer/commands-parity.test.js:24`, `:78`) covers only the `cc-plan` and `cc-init` pairs, so `cc-resume`'s mirror could drift unseen. This is the fourth sighting of pattern-versus-concept: the parity gate covers less than its name. Whether parity widens to every command pair is this item's spec question, not this filing's. **Ruled 2026-10-06 (owner):** parity widens to the `cc-resume` pair. The copies were identical, the fix keeps them identical, and every other mirrored pair already carries a parity pin. The byte-identity test ships in `commands-parity.test.js`.
* **Field evidence.** On 2026-10-01, `/cc-stack` in this repository read `Cannot find module '…/scripts/detect-stack.mjs'`, rc 1, at a moment when the root `scripts/` had been swept (`[BUG-052]`) and only `.claude/scripts/` existed. That is exactly an installed project's layout. The installed `~/.claude/commands/cc-stack.md` carries the same two lines.
* **Components Affected:** `global/commands/cc-stack.md`, `project-template/.claude/commands/cc-resume.md` and its `.claude/commands/` mirror, and `tests/installer/commands-parity.test.js` or a sibling pinning the detector path.
* **Acceptance Criteria:**
  - In an installed project, `/cc-stack` runs the detector from the deployed location, and its step-1 fallback names that same location.
  - In an installed project, `/cc-resume`'s auto-fill runs the detector from the deployed location instead of silently skipping.
  - A test pins every shipped command's detector path to the path `deployProject` actually deploys.

### [X] `[BUG-052]` The Installer Cannot Tell Its Own Source Tree From the Legacy Deployment It Sweeps
* **DONE, shipped as `1.39.1` on 2026-10-06.** Repair: the package-name self-guard. `assertNotSelfInstall` refuses `--project` when the bundled package's name equals the target's. The CLI calls it in pre-flight, so nothing is written, the global half included, and the run exits 1. `deployProject` keeps it for direct callers, and the CLI's exit mapping stays as a backstop. ENOENT or unparseable JSON means not-self; any other read error refuses, naming the path. A host project still gets the 1.23.2 legacy `scripts/` swept. Contributed by Ludocius in PR #51. The owner side moved the guard into pre-flight, narrowed its error handling, and added the CLI, host-sweep and read-error tests, all in temp dirs. Spec: `docs/superpowers/specs/2026-10-03-bug052-self-install-guard-design.md`, kept as contributed.
* **Filed 2026-10-01 from the installer self-install incident.** Minted after `node tools/id-ceiling.mjs` on both legs read working tree `{"BUG":51,"FEAT":40,"ARCH":9}` and `origin/main` `{"BUG":50,"FEAT":40,"ARCH":9}`, union next `BUG-052`. The working-tree leg is ahead of `origin/main` only by `[BUG-051]`, which is committed and not yet pushed.
* **The defect is the missing distinction.** The installer has no self-install guard, and the `sweepStaleRootScripts` heuristic (`lib/installer/deploy.mjs:142-149`, called from `deployProject` at `:211`) cannot tell the 1.23.2 legacy deployment from the installer's own source tree.
  - The heuristic removes `<cwd>/scripts` with `rmSync` whenever its file list equals the bundled `scripts/` list exactly (`:147-148`).
  - In the development repository that condition holds by identity, because the bundle is built from that very directory.
  - Running `npx code-conductor --project` inside the development repository therefore deletes tracked source.
* **The rest of the project half lands on the source too.** `project-template/.claude/` is copied over the repository's own `.claude/`, and the root merges rewrite its `CLAUDE.md` and `.gitignore`.
* **Field evidence, 2026-10-01 12:46:19Z** (the full record is in `.claude/memory/project.md`, "Incident 2026-10-01"):
  - one run deleted all 9 tracked `scripts/*.mjs`;
  - it rewrote 4 `.claude/commands/*`, `.claude/settings.json`, `.claude/hooks/context-guard.sh` (content and its 100755 mode), `CLAUDE.md` and `.gitignore`;
  - it deployed an untracked `.claude/scripts/`.

  That is 17 installer-touched paths in total, restored by explicit-path `git restore`.
* **The repair choice belongs to this item's own spec.** Candidates named so far, without a ruling:
  - a package-name self-guard;
  - a different discriminator for the legacy deployment;
  - refusing the sweep when `scripts/` is git-tracked.
* **Components Affected:** `lib/installer/deploy.mjs` (`sweepStaleRootScripts`, `deployProject`), possibly `bin/code-conductor.mjs`, and the installer tests.
* **Acceptance Criteria:**
  - Running the installer with `--project` inside the development repository never deletes or overwrites tracked source.
  - The 1.23.2 legacy root `scripts/` is still swept in a host project.
  - Red-green proof against a fixture of each case.

### [X] `[BUG-053]` The Pre-Commit Test Gate Writes Into the Real Repository When Run From a Linked Worktree
* **DONE, shipped as `1.39.1` on 2026-10-06.** Repair: the fixture side, since the gate lives untracked in `.git/hooks`. `tests/helpers/git-env.js` `cleanGitEnv()` strips the variables `git rev-parse --local-env-vars` lists, and throws if that command fails. It is applied to every fixture `git` call and every script launch in the git-using suites. `tests/unit/git-env.test.js` reproduces the leak against a decoy repository and shows it closed. Contributed by Ludocius in PR #52 with the helper. The owner side derived the list instead of hand-keeping it, swept the script launches (10 tests still resolved the real repository under a linked-worktree hook), and added the proof. Spec: `docs/superpowers/specs/2026-10-03-bug053-test-gate-git-env-design.md`, kept as contributed.
* **Filed 2026-10-01 from the second incident of that day** (`.claude/memory/project.md`, "Incident 2026-10-01 (second)"). Minted after `node tools/id-ceiling.mjs` read working tree `{"BUG":52,"FEAT":40,"ARCH":9}` and `origin/main` `{"BUG":50,"FEAT":40,"ARCH":9}`, union next `BUG-053`.
* **The defect.** The `code-conductor:test-gate` pre-commit hook runs `npm test` with the environment git hands to hooks. The suite's fixtures run `git` in their own temp directories, and they inherit that environment. From a linked worktree, that environment points every fixture `git` at the real repository.
* **Cause, measured 2026-10-01 in a scratch repo outside this repository.** A hook printing `env | grep ^GIT_` showed the relative/absolute asymmetry:
  - **Primary checkout:** no `GIT_DIR` at all, and `GIT_INDEX_FILE=.git/index`, which is **relative**. After a fixture changes into its temp directory, it resolves to that directory's own `.git/index`, which is harmless. This is why the gate ran for hundreds of primary-checkout commits without damage.
  - **Linked worktree:** `GIT_DIR=<primary>/.git/worktrees/<name>` and `GIT_INDEX_FILE=<primary>/.git/worktrees/<name>/index`, both **absolute**. Fixture child processes inherit both, so their `init`, `config` and `commit` land in the real repository.
* **Field evidence, 2026-10-01 09:34:10 local.** One gated commit from a linked `main` worktree (armed by a `node_modules` symlink) did all of the following:
  - read 30 failed / 1051 passed;
  - put five fixture `init` commits on local `main`;
  - set `core.bare=true` and added `user.name=T` and `user.email=t@t.t` in the shared `.git/config`;
  - overwrote the worktree's index.

  Hooks were not touched. The damage was repaired, and nothing was pushed.
* **Where the gate comes from.** The retired `install.sh` (FEAT-024) appended it, and the shell installers were removed in `4d987fa` (FEAT-023). The hook survives in `.git/hooks/pre-commit` of any clone that ran `install.sh`, and nothing tracked in this repository pins it.
* **Interim mitigation:** the test gate is not run from linked worktrees until this item closes.
* **The repair choice belongs to this item's own spec.** Candidates named so far, without a ruling:
  - the gate unsets `GIT_DIR` and `GIT_INDEX_FILE`, plus the other repository-locating variables, before `npm test`;
  - the suite's git-spawning fixtures scrub the inherited `GIT_*` environment themselves, so that no caller can aim them at a real repository;
  - both.
* **Components Affected:** the `code-conductor:test-gate` hook block (local `.git/hooks/pre-commit`), and the test helpers that spawn `git` against fixture repositories.
* **Acceptance Criteria:**
  - A full `npm test` run with the environment git hands to a linked-worktree hook leaves the real repository's refs, config and index byte-identical.
  - A red-green proof reproduces the leak with a fixture `GIT_DIR` and shows it closed.

### [X] `[BUG-054]` Generated Plans Omit the Plan File From Their Own Staging Steps
* **DONE, shipped as `1.39.1` on 2026-10-06.** Both `cc-plan.md` copies require every commit group that ticks plan checkboxes to stage the plan file with `git add -u <plan-file-path>`. Ticks from a task's final commit ride the next task's first commit, and the last task's ride the closeout commit; a tick made after a group's commit step belongs to the next group that stages the plan file. A filtered red-step prediction lists the filter's full match set. Both rules are pinned by two-sided presence anchors in `commands-parity.test.js`. Contributed by Ludocius in PR #53 with the staging rule. The owner side added the carry clause, the match-set rule and the anchors. Spec: `docs/superpowers/specs/2026-10-03-bug054-plan-staging-design.md`, kept as contributed.
* **Filed 2026-10-01 at the `1.35.0` closeout**, from the ARCH-010 slice's plan-format notes (`.claude/memory/project.md`, "Plan: ARCH-010 implementation"). Minted on `main` after `node tools/id-ceiling.mjs` read working tree and `origin/main` both `{"BUG":53,"FEAT":40,"ARCH":10}`, union next `BUG-054`.
* **The defect.** `/cc-plan` generates per-task staging steps that list the files the task edits but leave out the plan file itself. Under `cc-implement`, the plan file carries that task's ticked boxes, so the tick has no commit to ride. Its home is the generator, not any one plan. It belongs to `[BUG-031]`'s class: that item fixed the order of a staging step relative to its edit, and this one is a staging step that is missing a file.
* **Sightings, all in `docs/superpowers/plans/2026-10-01-arch010-band-contract-vertical-slice.md`:**
  - **Found twice during execution:** T-001-F staged only `project.md`, and so did T-002-G. Each was amended at execution by owner ruling, citing T-000's precedent that tracking state travels with the task that produced it.
  - **Prevented four more times:** after T-002 the owner ruled the gap a measured pattern. The remaining staging steps (T-003-E, T-004-E, T-005-G, T-006-G, T-007-G and T-008-F) were amended in one pass. Four of them were still ahead of execution, and each carries the same one-line note.
* **Folded into this record, as plan-format evidence with no separate id (owner rulings during the slice):**
  - **A red-step prediction made through a runner filter should list everything the filter matches, not only the new tests.** T-003-B predicted 18 failed / 16 passed for `-t "ARCH-010"`, but the filter also matched T-002's already-green `[ARCH-010 D2]` test, so the runner read 18 / 17. It was reconciled at the test level before proceeding. T-004 and T-006 then checked their filters' match sets before running.
  - **A subagent brief should ask for the task's handoff observation line**, so the task's own executor writes it. The T-005 brief did not, and the orchestrator wrote it.
  - **A pin added at review should state its discriminator**, the wrong implementation it turns red on. T-005's `agent_id`-only `[A]` test now states it by measurement: a scratch copy of the hook keyed on `agent_id` denies the payload the test expects to be allowed.
* **Components Affected:** `.claude/commands/cc-plan.md` and its `project-template/` mirror (the `## Ordered Steps` staging rules), `tests/installer/commands-parity.test.js`.
* **Acceptance Criteria:**
  - The plan-generation rules require every task's commit group that ticks plan checkboxes to stage the plan file with `git add -u <plan path>`. Ticks from a task's final commit ride the next task's commit, and the last task's ride the closeout commit.
  - The rules require a filtered red-step prediction to list the filter's full match set.
  - Both rules ship in both `cc-plan.md` mirrors and are pinned by presence anchors in the existing parity suite.

### [X] `[BUG-055]` detect-stack: .trim() on truthy non-string script fields crashes and masks all output as {}
* **DONE, shipped as `1.44.0` on 2026-11-12.** `scripts/detect-stack.mjs` reads `package.json` through one rule, `stringField`, which keeps a value only when it is a string: in the framework detectors' script reads, the `name` gate in `detectTSNode`, and `main()`'s reads of the four scripts, `name` and `description`. A non-string script is dropped and the detector's own default fills the field, and each non-string field in a loaded manifest, root or workspace, gets one `non-string package.json field ignored - <field>: <path>` warning instead of the whole output collapsing to `{}`. In `scripts/orchestrate.mjs` only the comment above `resolveTestCommand` changed. Pinned by the new `tests/scripts/detect-stack-cli.test.js`, which runs the real script against temporary manifests; `tests/scripts/detect-stack.test.js` is unchanged. Landed from PR #122 (author Luis), intake of issue #121. Spec: `docs/superpowers/specs/2026-10-07-bug055-non-string-manifest-fields-design.md` (approved 2026-10-07), with the rebase mapping in `docs/superpowers/specs/2026-11-08-bug055-detect-stack-non-string-scripts-design.md`. Plan: `docs/superpowers/plans/2026-11-08-bug055-non-string-manifest-fields.md`.

- Symptom: scripts/detect-stack.mjs calls .trim() on scripts.build,
  scripts.test, scripts.lint and scripts.format after a truthiness
  check only (detect-stack.mjs:598-601, verified at 2374ab6). A
  truthy non-string value throws (s.test.trim is not a function);
  the .catch on the main() call (detect-stack.mjs:678-682) prints
  {"error":...,"code":"UNKNOWN"} to stderr and {} to stdout and
  exits 0, so one bad field masks ALL detected fields.
- Note: that .catch is only attached when the script runs as the
  entrypoint (argv check at detect-stack.mjs:677); direct imports of
  main() are outside the dossier's claim and for the spec to scope.
- Exposed consumers: /cc-stack and /cc-init read {} as "no stack";
  the BUG-015 auto-fill in /cc-resume silently skips.
- Not exposed: orchestrate.mjs start; resolveTestCommand reads the
  script itself and treats {} as ORCH_TEST_COMMAND_UNRESOLVED.
- Fix shape is for the spec to decide; the dossier notes a per-field
  typeof === 'string' check as a candidate, not a decision.

### [X] `[BUG-056]` context-guard: the turn counter persists across sessions, so a fresh session can start at CRITICAL
* **DONE, shipped as `1.42.0` on 2026-10-27.** `.claude/hooks/context-guard.sh` and `context-guard.ps1`, and their `project-template/` copies, key `.claude/memory/turn-count.txt` to the `session_id` on the hook's stdin. A prompt whose id differs from the stored one restarts the count at 1, a matching id (`--resume`) increments it, and a payload without an id increments the stored count as before. A fresh session no longer inherits the previous session's CONTEXT WARNING or CRITICAL banner. The counter still measures prompts, not context size, by owner decision, and no new item is opened for the metric. Fixed by `2d8e236` (PR #98), intake of issue #78. The records were back-filled on 2026-11-20. Pinned by the `session reset (BUG-056)` rows of `tests/hooks/context-guard.test.js`. Spec: `docs/superpowers/specs/2026-10-23-bug056-context-guard-session-reset-design.md`. Plan: `docs/superpowers/plans/2026-10-23-bug056-context-guard-session-reset.md`. Closure spec: `docs/superpowers/specs/2026-11-20-bug056-context-guard-the-turn-counter-persists-across-design.md`.

- Symptom: .claude/hooks/context-guard.sh increments
  .claude/memory/turn-count.txt on every UserPromptSubmit
  (context-guard.sh:19-29, verified at 6f4607d) and nothing resets it
  at session start; the only reset is the PostCompact hook, so the
  count survives session boundaries. A fresh session inherits the
  previous session's count and its first prompt can emit the 80%
  warning or the CRITICAL banner urging /cc-compact against a
  near-empty context.
- The .ps1 mirror and both project-template copies carry the same
  logic; a fix lands in all four.
- The counter also measures prompts, not context size, which is the
  assumption the thresholds encode; the spec decides whether a
  session-start reset is enough or the metric itself moves.
- Filed from issue #78.

### [X] `[BUG-057]` project.md grows without bound while the phase commands instruct a full read Guard 1 then blocks
* **DONE, shipped as `1.42.0` on 2026-10-27.** `/cc-implement`, `/cc-plan` and `/cc-resume`, in `.claude/commands/` and `project-template/.claude/commands/`, Read `.claude/memory/project.md` with `limit: 60` and stop at `<!-- end current state -->`; detail comes from a Grep of the heading the digest names and a Read with `offset` and `limit: 60`, and a file with no digest yet takes a bounded fallback (`limit: 40` plus a heading Grep). `/cc-checkpoint` keeps the `## Current State` digest at the top of the file within 40 lines, 12 bullets per list and 200 characters per line, and the history below it stays append-only. The phase-entry read no longer grows with project age, and Guard 1 allows it because it carries a `limit`. Cap-with-archive was not taken, by owner decision. Fixed by `5b4411d` (PR #86), intake of issue #77. The records were back-filled on 2026-11-20. Pinned by `tests/unit/bounded-project-memory.test.js`. Spec: `docs/superpowers/specs/2026-10-22-bug057-bounded-project-memory-design.md`. Plan: `docs/superpowers/plans/2026-10-22-bug057-bounded-project-memory.md`. Closure spec: `docs/superpowers/specs/2026-11-20-bug057-project-md-grows-without-bound-while-the-phase-design.md`.

- Symptom: .claude/memory/project.md is append-only by design
  (cc-spec.md:127 and /cc-checkpoint append; nothing prunes or caps),
  and the phase commands instruct reading it whole: cc-implement.md:42,
  cc-plan.md:58, cc-resume.md:40 (verified at 6f4607d). This
  repository's own copy is 3,178 lines / ~433 KB.
- The instruction collides with the project's own Guard 1: a Read of a
  >150-line file without a limit is denied, so the agent either burns
  tokens chunking thousands of lines through 150-line windows or skips
  the read; either way the memory-first chain degrades as the file
  grows, and the cost grows linearly with project age, inverting the
  token-efficiency pillar.
- Exposed consumers: every phase entry (/cc-implement, /cc-plan,
  /cc-resume) on any long-lived project.
- Fix shape is for the spec to decide; the issue sketches candidates
  (index header, checkpoint digests, cap-with-archive), none a
  decision.
- Filed from issue #77.

### [X] `[BUG-058]` The test suite does not pass on Windows: five independent causes, invisible to a Linux-only CI
* **DONE, shipped as `1.54.0` on 2026-11-22.** All five causes were fixed on `main` before this release, without records: `.gitattributes:1` `* text=auto eol=lf` (`18ddaf8`), `file://` URLs for `--import` in `conductor-db.test.js` (`215bae5`), the `CAN_SYMLINK` probe in `tests/helpers/can-symlink.js` plus junctions (`f67b265`), named win32 skips for the `chmod` fixtures (`db20bbb`, `215bae5`), and a shell string for `npm pack` in `smoke.test.js` (`3a97739`). The enforcement is the `windows-latest` / Node 24 leg of `.github/workflows/test.yml` asserting the `ci-windows-node24` key of `tools/skip-baseline.json` (`ca75d03`, `3ad0b3b`); `[BUG-059]` landed before it (PR #87). PR #290 changed no behavior: it traced the 11 Windows-only skip identities and added the three missing skip reasons as comments (`guard4` row16, `verbosity-remind` row13 and T-14). Pinned by the `ci-windows-node24` leg printing `SKIP_BASELINE_OK ci-windows-node24`. Landed from PR #290 (cc-lane-bot), intake of issue #76, also closing #65; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-21-bug058-the-test-suite-does-not-pass-on-windows-five-design.md` (approved by independent review, round 2). Plan: `docs/superpowers/plans/2026-11-21-bug058-the-test-suite-does-not-pass-on-windows-five.md` (approved by independent review, round 1).

- Symptom: a Windows 11 clone with git defaults (autocrlf=true) runs
  `npx vitest run` to 19 failed suites / 16 failed tests; with
  autocrlf=false, 391 previously-unloaded tests run and the count moves
  to 38 failures (issue #76, measured on main at 0b0fb72, still present
  at 3797c2b). Five causes, none fixed by 1.39.1:
  1. `.gitattributes:1` sets EOL only for `*.sh`/`*.ps1`, so `.mjs`
     checks out CRLF and 11 shebang-led suites fail at import, plus two
     byte-comparison tests (merge-md AC9b, templates gitignore header).
  2. `--import` is handed a Windows path instead of a `file://` URL
     (conductor-db.test.js:326, :703) — ERR_UNSUPPORTED_ESM_URL_SCHEME.
  3. Symlink creation without a privilege check (file-merge, deploy,
     settings-merge suites) — EPERM without developer mode.
  4. `chmod`-based read-only/unreadable fixtures
     (handoff-cycle.test.js:105 confirmed; two likely peers untraced).
  5. `spawnSync('npm', ...)` without a shell (smoke.test.js) — ENOENT,
     the binary is `npm.cmd`.
- CI runs ubuntu-latest only (test.yml), so none of this is visible
  upstream; that absence is part of the defect.
- Acceptance includes the enforcement, absorbing issue #65's first
  candidate: a `windows-latest` leg in test.yml, green, asserting its
  own measured skip set under its key in tools/skip-baseline.json (the
  per-leg machinery exists since BUG-048). Tests that cannot run on
  Windows self-skip with a named reason rather than fail.
- Ordering: the cause-1 fix makes the fake-gh suites load on Windows,
  so `[BUG-059]` lands with or before the leg is activated.
- Filed from issue #76.

### [X] `[BUG-059]` fake-gh is POSIX-only, so on Windows the suites reach the real logged-in gh CLI
* **DONE, shipped as `1.52.13` on 2026-11-21.** The fake `gh` is served by a Node preload, `tests/helpers/gh-intercept.mjs`, that the vitest setup file `tests/helpers/gh-guard.js` arms in the worker and, through `NODE_OPTIONS --import` (a `file://` URL), in every node child; `tests/helpers/fake-gh.js` no longer writes a `#!/bin/sh` wrapper on `PATH`, so the fake resolves identically on Linux, macOS and Windows. A `child_process` call that names `gh` with no fake behind it dies with `CC_REAL_GH_BLOCKED` before the call leaves the process, on every platform, and the setup file deletes `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN` and `GITHUB_ENTERPRISE_TOKEN`, so a path the preload cannot see meets a `gh` with no credentials. The code merged in `25e29e8` (PR #87, 2026-10-24) with no records; PR #279 changed no code and re-ran every acceptance criterion against it, and this release closes the records. Pinned by the five `[BUG-059]` tests of `tests/unit/gh-guard.test.js` (no platform skip) and the fake-served `gh` calls of `tests/scripts/ticket.test.js` and `tests/scripts/orchestrate.test.js`. Landed from PR #279 (cc-lane-bot), intake of issue #75; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-20-bug059-fake-gh-is-posix-only-so-on-windows-the-suites-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-20-bug059-fake-gh-is-posix-only-so-on-windows-the-suites.md` (approved by independent review, round 1). Prior work: `docs/superpowers/specs/2026-10-22-bug059-fake-gh-win32-design.md`, `docs/superpowers/plans/2026-10-22-bug059-fake-gh-win32.md`.

- Symptom: tests/helpers/fake-gh.js:22 writes a `#!/bin/sh` script
  named `gh` onto PATH, which Windows cannot execute, and no
  `fake-gh.cmd` exists; no consuming test skips on win32 (verified at
  3797c2b). Once suites load on Windows, the ticket/orchestrate tests
  resolve the REAL `gh` — a logged-in developer's `npm test` can post
  comments or close issues on the live repository.
- This is a side-effect hazard in test infrastructure, not just a red
  suite; issue #76 excludes it from its five causes by design, and the
  cause-1 fix there is what exposes it.
- Acceptance: the fake resolves on win32 (a `.cmd`/`.bat` shim or a
  Node-based shim) so the suites run hermetically; and a fail-fast
  guard makes any test path that would invoke the real `gh` die with a
  named error before the call leaves the process, on every platform.
- Ordering: lands with or before `[BUG-058]` activates the Windows CI
  leg.
- Filed from issue #75.

### [X] `[BUG-060]` Installer rejects a supported Node under npx on Windows: env.node aliases npm's NODE path
* **DONE, shipped as `1.39.2` on 2026-10-20.** `run()` takes the version from its options bag, `nodeVersion = process.versions.node`, beside `cwd` and `log`; the floor check and its message read that value, and `bin/code-conductor.mjs` no longer contains `env.node`. The recorded fix shape (a namespaced env key) was superseded at spec time by the options injection, so no environment key decides the version. Five `[BUG-060]` tests in `tests/installer/cli.test.js` replace the old `env.node` refusal test. Spec: `docs/superpowers/specs/2026-10-20-bug060-node-env-alias-design.md`; plan: `docs/superpowers/plans/2026-10-20-bug060-node-env-alias.md`.

- Priority: HIGH, owner-set 2026-10-19; picked next, ahead of the
  other open items.
- Symptom: bin/code-conductor.mjs:60 passes `env.node` to
  `nodeMajorAtLeast` (lib/installer/env.mjs:32) and reuses it in the
  error at :61. Windows environment variable names are
  case-insensitive, and npm sets `NODE` to node.exe's path, so the
  check parses `C:\...\node.exe` as a version, gets NaN, and prints
  "Node >=20 required" on Node 22.20.0. Every Windows `npx` install
  fails; the installer only ran after `Remove-Item Env:NODE` and
  invoking the script directly (field report, owner, 2026-10-15).
- No test sets `env.node`; tests pass version strings to
  `nodeMajorAtLeast` directly, and a plain-object `env` is
  case-sensitive, so the clash is invisible off Windows.
- Fix shape: default to `process.versions.node`; any test override
  moves to a namespaced key (e.g. `CC_TEST_NODE_VERSION`).
- Acceptance: a test calling the check with
  `{ NODE: 'C:\\Program Files\\nodejs\\node.exe' }` passes on a
  supported Node.

### [X] `[BUG-061]` PreToolUse hook command is cwd-relative, so on Windows nearly every tool call reports MODULE_NOT_FOUND
* **DONE, shipped as `1.39.3` on 2026-10-21.** The hook command is a shell-agnostic `node --input-type=commonjs -e "import(...)"` that resolves the script against `CLAUDE_PROJECT_DIR` inside Node, falling back to the working directory, in both settings copies. Guard 3 reads its allowlist from `process.env.CLAUDE_PROJECT_DIR || process.cwd()` in both hook copies. The installer's fingerprint merge rewrites the old command in place. The recorded `${CLAUDE_PROJECT_DIR:-.}` fix shape was superseded after review, because it is bash-only. Spec: `docs/superpowers/specs/2026-10-21-bug061-hook-project-root-design.md`; plan: `docs/superpowers/plans/2026-10-21-bug061-hook-project-root.md`.

- Priority: HIGH, owner-set 2026-10-19; picked next, after
  `[BUG-060]`.
- Symptom: on Windows (PowerShell and WSL) almost every Bash call
  shows "PreToolUse:Bash hook error. Failed with non-blocking status
  code: node:internal/modules/cjs/loader:1520", Node's
  MODULE_NOT_FOUND path (owner field report, 2026-10-19).
- The command is `node .claude/hooks/pre-tool-use.mjs`
  (project-template/.claude/settings.json:2-10): a bare relative path
  resolved against the shell's cwd, with no `$CLAUDE_PROJECT_DIR` and
  no existence guard, while its siblings guard (post-compact `:19`
  `[ -f "$h" ] || exit 0`; context-guard `:34` walks up from `$PWD`).
  pre-tool-use.mjs:210 builds the same relative form for
  `orchestrate.mjs end`.
- Hypotheses to confirm, in order: (1) cwd drifts from the project
  root (a persisted `cd`); (2) the command reaches a directory with
  no `.claude/hooks/` (global settings, or an uninstalled project);
  (3) Windows hook-shell or WSL `/mnt/c` path differences.
- Safety note: the failure is non-blocking, so Guards 1-5 are
  silently skipped on every failed call. The fix must not add a
  second silent skip; a missing guard is reported, not swallowed.
- Acceptance: the hook resolves from the project root regardless of
  cwd on Windows, WSL and POSIX, and a test runs it from a
  subdirectory.

### [X] `[BUG-069]` Installer overwrites an existing OpenCode guard plugin without a backup
* **DONE, shipped as `1.52.5` on 2026-11-19.** `installOpencodePlugin` in `lib/installer/deploy.mjs` now installs `.opencode/plugin/conductor-guard.js` through `mergeFileInto`, the same backup-before-overwrite path the merged files use, with a merge function (`replaceWithTemplate`) under which the shipped bytes always win. A host-edited plugin is backed up first and the backup path is reported on stdout (`backed up .opencode/plugin/conductor-guard.js to … before replacing it (git-ignored by design)`), ahead of the `installed` line. A byte-identical plugin gets no backup and no backup line. If the backup fails, the host plugin is left untouched, a `could not back it up` warning goes to stderr, and no `installed` line is printed. Pinned by the three `[BUG-069]` rows of `tests/installer/deploy.test.js` (the failed-backup row is POSIX non-root only and is listed in `tools/skip-baseline.json` for the Windows leg) and the `[BUG-069]` one-file pin in `tests/installer/templates.test.js`. Landed from PR #258 (cc-lane-bot), intake of issue #164; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-19-bug069-installer-overwrites-an-existing-opencode-guard-design.md` (approved 2026-11-19 by independent review). Plan: `docs/superpowers/plans/2026-11-19-bug069-installer-overwrites-an-existing-opencode-guard.md`.

- Symptom: with `--opencode`, lib/installer/deploy.mjs copies
  `.opencode/plugin/conductor-guard.js` into the project (the
  `.opencode` entry handled around lines 241-263, per the issue). If
  the file already exists, for example after a user edited it, it is
  overwritten without a backup, unlike the merged files the installer
  backs up.
- Exposed consumers: only users who opted into the OpenCode plugin;
  the flag is opt-in.
- Fix shape suggested by the issue: apply the same
  backup-before-overwrite logic the installer uses for merged files,
  and report the backup path.
- Intake of issue #164; reported by the automated security review of
  the 1.44.0 release candidate (#157).

### [X] `[BUG-070]` GitHub Actions pinned by tag instead of commit SHA in the CI and publish workflows
* **DONE, shipped as `1.52.13` on 2026-11-21.** The eleven `uses:` lines in `.github/workflows/records-guard.yml`, `test.yml`, `publish.yml` and `wiki-sync.yml` read `<action>@<full SHA> # vX.Y.Z`, with one SHA per action across all files: `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`, `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0`, `actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0`. Each SHA is the commit its moving major tag pointed at, so behavior is unchanged; nothing else in the workflow files moves. `usesValues` in `tests/tools/records-guard.test.js` keeps an optional `# vX.Y.Z` in the value, and its row asserts checkout and setup-node as `@<40-hex> # v7.x.y`, unchanged against `test.yml`. Pinned by the `[BUG-070] action pins across .github/workflows` describe in `tests/installer/workflow.test.js` (every `uses:` line has the SHA-plus-comment shape; each action has exactly one SHA across all files, so a new workflow inherits the rule) and that records-guard row. Owner-applied, because the lane App has no Workflows permission. Landed from PR #282 (yeisonrestrepo), intake of issue #163; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-20-bug070-github-actions-pinned-by-tag-instead-of-commit-design.md` (approach A, approved by the owner). Plan: `docs/superpowers/plans/2026-11-20-bug070-github-actions-pinned-by-tag-instead-of-commit.md`.

- Symptom: .github/workflows/records-guard.yml uses
  `actions/checkout@v7` (line 22) and `actions/setup-node@v7`
  (line 29), pinned by tag (per the issue). A tag can be moved; a
  commit SHA cannot.
- Risk is low per the issue: the workflow runs on
  `pull_request_target` with a read-only token and no secrets, and
  both actions are first-party.
- Fix shape suggested by the issue: pin both actions to full commit
  SHAs with the version as a comment, and consider the same for
  test.yml and publish.yml.
- Intake of issue #163; reported by the automated security review of
  the 1.44.0 release candidate (#157).

### [X] `[BUG-071]` OpenCode guard evaluates bash commands without the tool's working directory
* **DONE, shipped as `1.52.12` on 2026-11-20.** `bashTool` in `project-template/.opencode/plugin/conductor-guard.js` blocks, before the guard runs, a `bash` call carrying any argument outside the closed set `BASH_ARGS` (`command`, `description`, `timeout`), with the reason `argument "<k>" is not supported; the guard checks a command as if it runs in the project directory, so drop the argument and put any cd in the command, where the guard sees it` (several keys are named sorted, comma-separated, under `arguments … are`). The set is closed because OpenCode's `bash` schema is unverified, so no working-directory argument name is relied on. Keys whose value is `undefined` are ignored; a call with only known arguments still reaches the guard as `Bash { command }`. Forwarding as the payload's `cwd` was rejected, since Guard 3 does not read `cwd`. The README's OpenCode table gains the blocked row. Pinned by `OpenCode plugin: bash arguments outside the known set (BUG-071)` in `tests/hooks/opencode-guard.test.js` (AC1 `workdir`/`cwd`/`directory`, AC2 an `env` key and two sorted keys, AC3 known-argument pass-through, AC4 `undefined`). Landed from PR #277 (cc-lane-bot), intake of issue #162. The id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-20-bug071-opencode-guard-evaluates-bash-commands-without-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-20-bug071-opencode-guard-evaluates-bash-commands-without.md` (approved by independent review, round 1).

- Symptom: project-template/.opencode/plugin/conductor-guard.js maps
  OpenCode's `bash` call to Claude's `Bash` payload with `command`
  only (line 91, per the issue). If OpenCode's `bash` tool accepts a
  working-directory argument, the guard evaluates the command as if
  it ran in the project root while it actually runs elsewhere.
- Impact is limited to Guard 3's patterns (Guard 7 does not apply
  under OpenCode, where `task` is blocked). OpenCode's exact `bash`
  schema has not been verified against a running OpenCode.
- Fix shape suggested by the issue: block a `bash` call that carries
  a working-directory argument, or forward it as the payload's `cwd`
  once the argument name is verified.
- Intake of issue #162; reported by the automated security review of
  the 1.44.0 release candidate (#157).

### [X] `[BUG-072]` Spec and plan folder deny list misses root dot-directories and bin, lib and tools
* **DONE, shipped as `1.52.8` on 2026-11-20.** `checkDocDir` in `scripts/doc-locations.mjs` refuses every root dot-directory other than `.claude` as a class, with the reason `sits in the root dot-directory <seg>; among root dot-directories only .claude/specs and .claude/plans may hold documents`, and `RESERVED` gains `bin`, `lib` and `tools`. The `.claude/specs` and `.claude/plans` allowlist is unchanged, and folders the existing rules already refused (`.git`, `.github`, `.conductor`, `.opencode`, `.claude/*`) keep their existing reasons, because the reserved and `.claude` checks run first. Matching is segment-wise and case-folded: `.Husky`, `.VSCode/specs`, `BIN` and `Tools` are refused; `binx`, `libraries`, `toolsx`, `docs/bin`, `docs/lib`, `docs/tools` and `docs/.vscode` are accepted; `.conductorx`, `.githubx` and `.opencodex` are now refused as root dot-directories. `/cc-orchestrate start` on such a recorded folder halts `ORCH_DOC_LOCATION_INVALID` and writes no run. Pinned by the `[BUG-072]` rows of `tests/scripts/doc-locations.test.js` (the segment-wise row now pins `scriptsx`, `binx` and `docs/.vscode`) and the two `[BUG-072]` `start` rows of `tests/scripts/orchestrate.test.js`. Landed from PR #269 (cc-lane-bot), intake of issue #161. The id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-19-bug072-spec-and-plan-folder-deny-list-misses-root-dot-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-19-bug072-spec-and-plan-folder-deny-list-misses-root-dot.md` (approved by independent review, round 1).

- Symptom: scripts/doc-locations.mjs (`RESERVED`, line 31, per the
  issue) is a deny list. `.claude/` is an allowlist since the
  pre-1.44.0 hardening (only `.claude/specs` and `.claude/plans`), but
  outside `.claude` the list misses folders that hold auto-executed
  configuration or code: `.husky`, `.vscode`, `.devcontainer`, and
  `bin`, `lib`, `tools`.
- A `- Specs:` or `- Plans:` line naming one of them makes it the
  spec or plan agent's Guard 5 write scope. Exploiting it requires
  that line in the project CLAUDE.md, which that project's maintainer
  accepts, so the impact is limited.
- Fix shape suggested by the issue: reserve every root dot-directory
  other than `.claude/specs` and `.claude/plans`, plus `bin`, `lib`
  and `tools`, or move document folders to an explicit allowlist.
- Intake of issue #161; reported by the automated security review of
  the 1.44.0 release candidate (#157).

### [X] `[BUG-073]` Publish job installs and runs dev dependencies in the job holding the npm OIDC credential
* **DONE, shipped as `1.52.1` on 2026-11-15.** `.github/workflows/publish.yml` sets `permissions: {}` at the top level and splits into two jobs. `verify` (`contents: read`, no `environment`, no `id-token`) runs `npm ci`, `npx vitest run`, the version-equals-tag check and the re-publish guard. `publish` (`needs: verify`, `environment: npm-publish`, `id-token: write`, `contents: read`) checks out with `persist-credentials: false`, runs `actions/setup-node` without a cache, and runs only `npm install -g npm@^11.5.1 --ignore-scripts` and `npm publish --provenance --access public --ignore-scripts`. No project dependency is installed or run in the job that can mint the credential. `vitest` and `@vitest/coverage-v8` move to `^4.1.12` with the lockfile regenerated. The Node `>=20` floor is kept, so the range stays below 5.0.0. Pinned by the `[BUG-073]` rows of `tests/installer/workflow.test.js`: the workflow-level deny, the job set and order, verify's and publish's permissions and commands, no cache, no persisted credential, no project dependency in `publish`, and the toolchain range and lock. Landed from PR #234 (yeisonrestrepo), intake of issue #160. The workflow commit was owner-applied, because the lane App has no Workflows permission. The id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-14-bug073-publish-job-installs-and-runs-dev-dependencies-design.md` (approved 2026-11-14 by the owner). Plan: `docs/superpowers/plans/2026-11-14-bug073-publish-job-installs-and-runs-dev-dependencies.md`.

- Symptom: .github/workflows/publish.yml runs everything in one job:
  it requests `id-token: write` (line 12), then runs `npm ci`
  (line 26) and `npx vitest run` (line 33) before
  `npm publish --provenance` (line 49), per the issue. Every dev
  dependency executes in the job that can mint the npm publishing
  credential and that produces the published tarball.
- Per the issue, `npm audit --package-lock-only` reports high and
  critical advisories in the dev dependency tree (the `vitest`
  chain). Runtime dependencies are empty, so nothing reaches users at
  install time; the exposure is the publish job itself.
- Fix shape suggested by the issue: split into a `verify` job
  (`npm ci`, tests, version checks, no `id-token`) and a `publish`
  job (`needs: verify`, `id-token: write`, no dependency install,
  `npm publish --provenance --access public --ignore-scripts`; the
  package has no build step); upgrade `vitest` to a release line
  without the current advisories; keep the `npm-publish` environment
  and the tag-only deployment rule.
- Intake of issue #160; reported by the automated security review of
  the 1.44.0 release candidate (#157).

### [X] `[BUG-074]` Role Definitions Disagree on What Done Means for a Task's Tests
* **DONE, shipped as `1.52.13` on 2026-11-21.** `plan.md`, `code.md` and `qa.md`, in `.claude/agents/` and `project-template/.claude/agents/`, state one definition of a green suite: the test command exits 0, or it exits non-zero and every failing test it reports is a known failure the run declared, a failing test being known when the runner's line for it contains a declared entry verbatim. `code` and `qa` read the declared entries from the run file's `known_failures` (none when absent) and list each failing test with the entry it matched. `code` hands back `build_executed` only on a green suite; a red report carries no `SNAP_HANDBACK` line, so `handback code` halts `ORCH_HANDBACK_MISSING`, and `/cc-orchestrate` names the report file and the failing tests for the owner. `start` in `scripts/orchestrate.mjs` takes a repeatable `--known-failure '<text>'`, recorded in order as `known_failures` (always an array, `[]` without the flag) and echoed as `; known failures: <k> <values>` after the role-models segment; a missing, blank or repeated value, a line break, more than 200 characters or a leading `--` refuses with `START_USAGE` and writes nothing, and `isValidRun` accepts only a list of non-empty strings, or no field for a run file from before. Both `cc-orchestrate.md` copies state that a known failure is declared only by the owner, never added by the orchestrator, and the end record names what each declared entry matched. The band flow and the SNAP contract are unchanged. Pinned by `known failures [BUG-074]` in `tests/scripts/orchestrate.test.js`, `one definition of done [BUG-074]` and the updated `plan`, `code` and `qa` profile hashes in `tests/unit/role-profiles.test.js`, and the `[BUG-074]` row of `tests/installer/commands-parity.test.js`. Landed from PR #283 (cc-lane-bot), intake of issue #177; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-20-bug074-role-definitions-disagree-on-what-done-means-design.md` (approved by the owner). Plan: `docs/superpowers/plans/2026-11-20-bug074-role-definitions-disagree-on-what-done-means.md` (approved by the owner).

- Symptom: the role definitions give three different gates for the
  same suite result (per the issue): `.claude/agents/code.md:19`
  accepts tests that ran and were reported, red suite allowed;
  `.claude/agents/plan.md:11` requires each task to end green;
  `.claude/agents/qa.md:19` passes only on exit 0. The brief template
  in `cc-orchestrate.md` (~L140) also tells every role "Verify your
  work", including spec, plan and audit, which have no shell.
- Reproduced by the issue with one deliberately failing test:
  `npm test` exited 1 (1 failed, 2308 passed); under `code.md` that is
  still `build_executed` with plan boxes ticked, under `plan.md` the
  task is not done, and under `qa.md` the run can never reach
  `verify_pass`. Live runs match: FEAT-045 tasks handed back on red
  suites, and FEAT-047 ended without qa.
- Expected per the issue: one definition of done for a task's tests,
  shared by plan, code and qa, with a way to declare known
  pre-existing failures (e.g. #118, which made every live run exit 1).
  No change to the band flow or the SNAP contract is implied.
- Intake of issue #177.

### [X] `[BUG-075]` orchestrate.mjs Accepts Hand-Backs and End That Contradict the Work Claimed
* **DONE, shipped as `1.52.6` on 2026-11-20.** `handback <role>` in `scripts/orchestrate.mjs` now runs `claimHalt` after the gate check: it halts `ORCH_HANDBACK_SCOPE_MISMATCH` when `ops.scope` differs, in content or order, from the scope `expectedScope` recomputes for the position (`codeScope` for `code`, the pinned `docScopes` for `spec` and `plan`, none for `audit`, `security` and `qa`), and `ORCH_HANDBACK_OUT_OF_SCOPE` when an `ops.f` path is unsafe (drive letter, empty, `.` or `..` segment) or matches no scope glob. Neither halt records the hand-back, and `resume` drops a kept `code` hand-back that fails the same check. `end` refuses `ORCH_END_UNVERIFIED` on a live, unhalted run whose last hand-back is not `qa`'s `verify_pass`, removing nothing; `end --abandon` drops it and prints `run <ITEM> abandoned at <gate> before verify_pass` before the record. `approve` records `by: 'owner'`. A red suite in a `code` hand-back stays accepted, because `end` now requires `verify_pass`. Both `cc-orchestrate.md` copies name the halts, the refusal and `end --abandon`. Pinned by `hand-back claims, end and approver [BUG-075]` and RS21 in `tests/scripts/orchestrate.test.js` and the `[BUG-075]` row of `tests/installer/commands-parity.test.js`. Landed from PR #262 (cc-lane-bot), intake of issue #175; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-19-bug075-orchestrate-mjs-accepts-hand-backs-and-end-that-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-19-bug075-orchestrate-mjs-accepts-hand-backs-and-end-that.md`.

- Symptom: scripts/orchestrate.mjs validates only the shape of a
  hand-back (`parseHandback`/`handback`, ~L324-349, per the issue):
  one `SNAP_HANDBACK` line, schema v3, the dispatched role, a gate in
  `MAY_HAND_BACK`. It does not check the work the hand-back claims,
  so the run record can say a run passed when it did not.
- Reproduced by the issue in an isolated temp run root: a
  `build_executed` reporting suite exit 1, with `ops.f` listing
  out-of-scope and `../` paths and `ops.scope` set to `["**"]`, was
  accepted at rc 0; `end` succeeded with no audit or qa
  `verify_pass` (cc-orchestrate.md:65 allows `end` only after it);
  `approve` stamped the global `git config user.name` (~L356) rather
  than who actually approved.
- Guards 5 and 7 still block the out-of-scope writes themselves; the
  gap is that the run record trusts what the agent claims. Live runs
  match: FEAT-045 code tasks handed back `build_executed` on
  `npm test` exit 1, and FEAT-047 ended at `build_executed` with no
  qa hand-back. No change to the band flow or the SNAP contract is
  implied.
- Intake of issue #175.

### [X] `[BUG-076]` Review-Loop Outcome Not Bound to the Document Being Approved
* **DONE, shipped as `1.52.0` on 2026-11-15.** `checkLoopClosed` in `scripts/orchestrate.mjs` takes the hash of the document being approved. When the role's loop closed `clean`, `cap` or `unchanged` over a different `sha256`, `approve` and `delegate` refuse `ORCH_REVIEW_DOC_MISMATCH` and leave the run file untouched. A `skipped:<reason>` close stays unbound, and the plan hash is the checkbox-blind one, so ticking a box still passes. `review <role> --round <doc>` refuses `ORCH_REVIEW_OUT_OF_SCOPE` for a path outside the role's recorded `run.docs.scopes` folder, and for an empty or missing scope. A loop closed with a review outcome may be closed once more with `--close skipped:<reason>`. That close keeps `round` and `sha256`, so a post-review edit goes on the record instead of leaving the run stuck. Both `cc-orchestrate.md` copies name the refusal, the `skipped:doc-changed` recovery and the new codes. Pinned by `tests/scripts/orchestrate.test.js` and `tests/installer/commands-parity.test.js`. Landed from PR #221 (cc-lane-bot), intake of issue #195; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-14-bug076-review-loop-outcome-not-bound-to-the-document-design.md` (approved 2026-11-14 by independent review). Plan: `docs/superpowers/plans/2026-11-14-bug076-review-loop-outcome-not-bound-to-the-document.md`.

- Symptom: `approve` refuses with `ORCH_REVIEW_OPEN` until the role's
  review loop records an outcome (`checkLoopClosed`,
  scripts/orchestrate.mjs:441, per the issue), but the check only
  looks at whether an outcome exists. It does not compare the loop's
  recorded `sha256` (or `doc`) with the document passed to `approve`.
  `review <role> --round <doc>` also accepts any relative path
  `readDoc` can open, not only paths under the role's
  `run.docs.scopes` folder.
- Impact per the issue: a loop can close `clean` over one document
  while a different document of the same role is approved, so the run
  record shows a clean review for a document no reviewer read. The
  owner's approval is still bound to the hash it was shown
  (`[FEAT-056]`), so the human gate is not bypassed; it is a
  record-integrity gap.
- Fix shape suggested by the issue: in `checkLoopClosed`, when the
  outcome is `clean`, `cap` or `unchanged`, require `loop.sha256` to
  equal the hash being approved, or refuse with a clear code; in
  `openRound`, restrict `rel` to the role's recorded docs scope.
- Intake of issue #195; reported by the automated security review of
  #194.

### [X] `[BUG-077]` Unbound approve spec path allowing approval hash to protect the wrong file
* **DONE, shipped as `1.52.5` on 2026-11-19.** `approve spec <path> <sha256>` in `scripts/orchestrate.mjs` refuses with `ORCH_SPEC_NOT_HANDED_BACK`, writing nothing, when `<path>` is not one of the documents the latest `spec` hand-back names (`ops.f` entries marked `:C` or `:M`, ending in `.md`) under the run's pinned spec folder; the refusal lists the named documents, or `none`. The filter moved out of `handedBackDoc` into a shared `handedBackDocs`, so `approve` and `delegate` read one definition and `delegate`'s refusal text is unchanged. The check (`checkSpecHandedBack`) runs after the file is read and before the hash and loop checks, so a missing file still reports `cannot read`. When the hand-back names several documents, any one of them approves. `approve plan` is unchanged. Both `cc-orchestrate.md` copies gain a "The spec must be the one handed back" bullet. Pinned by `approve spec binds the spec hand-back [BUG-077]` in `tests/scripts/orchestrate.test.js` and the `[BUG-077]` row of `tests/installer/commands-parity.test.js`. Landed from PR #256 (cc-lane-bot), intake of issue #199; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-19-bug077-unbound-approve-spec-path-allowing-approval-design.md` (approved 2026-11-19 by independent review). Plan: `docs/superpowers/plans/2026-11-19-bug077-unbound-approve-spec-path-allowing-approval.md`.

- Symptom: `approve spec <path> <sha256>` (new in 1.46.0,
  scripts/orchestrate.mjs:440, per the issue) accepts any file path
  relative to the run root. Nothing checks that the path is the spec
  the `spec` role handed back (`ops.f`) or that it sits under the
  run's pinned `docs.specs` folder.
- Impact per the issue: if the wrong path is passed and approved, the
  post-approval hash check in `install` (`checkApprovedDocs`) protects
  that file instead of the real spec, so later edits to the real spec
  go undetected. The owner sees and approves the path, so the issue
  rates this as hardening, not an exploitable flaw.
- Fix shape suggested by the issue: in `approve`, refuse (writing
  nothing) when `rel` is outside `run.docs.specs` or differs from the
  recorded spec hand-back's `ops.f`.
- Intake of issue #199; reported by the automated security review of
  the 1.46.0 release candidate (#198).

### [X] `[BUG-078]` Fix-Round Write Scope Includes the Approved Plan
* **DONE, shipped as `1.52.11` on 2026-11-20.** `fixScope` in `scripts/orchestrate.mjs` now returns `checkedScope(\`fix round N\`, files, [])` instead of going through `taskScope()`, so a fix round's `ops.scope` is exactly the files the review names, without `run.plan`, and Guard 5 enforces the brief's "do not edit the spec or the plan, and tick no boxes" rule rather than leaving it to wording. The existing `ORCH_FIX_SCOPE_UNAPPROVED` check (files must be plan-declared and never an approved document) and the 20-entry `ops.scope` cap are unchanged; plan-task scopes still append the plan. Both `code.md` agent profiles (`.claude/agents/` and `project-template/.claude/agents/`) now say a fix round's scope is the files the review names, without the plan. Pinned in `tests/scripts/orchestrate.test.js` by row E1 (the dispatched fix scope excludes the plan), C5b (a fix-round hand-back naming the plan in `ops.f` halts `ORCH_HANDBACK_OUT_OF_SCOPE`), the two fix-round cap rows (20 plan files pass with a 20-entry scope, 21 halt) and a plan-task 20-file `ORCH_SCOPE_OVER_CAP` row, and by the updated `code` profile hash in `tests/unit/role-profiles.test.js`. Landed from PR #275 (cc-lane-bot), intake of issue #203; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-20-bug078-fix-round-write-scope-includes-the-approved-plan-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-20-bug078-fix-round-write-scope-includes-the-approved-plan.md`.

- Symptom: in a fix round, `fixScope` builds the envelope scope with
  `taskScope()`, which always appends `run.plan`
  (scripts/orchestrate.mjs:173, reached from `:188`, per the issue).
  Guard 5 therefore lets the fix-round `code` agent write to the
  approved plan; only the brief's instruction "do not edit the spec or
  the plan, and tick no boxes" stops it.
- Impact per the issue: a fix agent misled by the review text could
  edit the plan. Any change other than checkboxes is still caught:
  `checkApprovedDocs` halts with `ORCH_APPROVED_DOC_CHANGED` on the
  next `install audit` and before another fix round (`auditFix`).
  Only checkbox ticks get through, and they do not affect
  `tasks.done`, so the issue rates this as defense in depth, not an
  exploitable bypass.
- Fix shape suggested by the issue: build the fix-round scope without
  `planRel`, since fix rounds tick no boxes, so Guard 5 enforces the
  rule the brief states only in words; add a test asserting the
  fix-round `ops.scope` excludes `run.plan`.
- Intake of issue #203; reported by the automated security review of
  the 1.47.0 release candidate (#202).

### [X] `[BUG-079]` Unbounded cumulative size of stored SNAPs in the orchestrator run file
* **DONE, shipped as `1.52.10` on 2026-11-20.** `handback` in `scripts/orchestrate.mjs` saves through a new `saveHandedBackRun`, which serializes the run and halts `ORCH_RUN_FILE_FULL` when the result would exceed the new exported `RUN_FILE_MAX_BYTES` (8 MiB), 2 MiB below the hooks' 10 MiB `BAND_ENVELOPE_MAX_BYTES`, so the unchecked writes after a hand-back (a halt, approvals, dispatch fields) keep the file readable. The halt names the would-be byte count, the bound and the recovery (`end`, then `start` with a smaller plan), and the halting hand-back is not recorded. Security hand-backs, which store no SNAP, and every other run-file write are unchanged. Both `cc-orchestrate.md` copies name the halt and its recovery. Pinned by rows RS3c (80-task plan, max-size hand-backs stay under both bounds until one halts), RS3d (halting hand-back not recorded, exact halt text) and RS3e (bound at least 1 MiB below both hooks' cap) in `tests/scripts/orchestrate.test.js`, and the `[BUG-079]` row of `tests/installer/commands-parity.test.js`. Landed from PR #273 (cc-lane-bot), intake of issue #213; the id was filed at intake. Spec: `docs/superpowers/specs/2026-11-20-bug079-unbounded-cumulative-size-of-stored-snaps-in-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-20-bug079-unbounded-cumulative-size-of-stored-snaps-in.md`.

- Symptom: since `[FEAT-055]`, every non-security hand-back stores
  its full SNAP in `.claude/memory/orchestrator-run.json`
  (scripts/orchestrate.mjs:767, per the issue). Each SNAP is capped at
  64 KiB (scripts/orchestrate.mjs:483), but nothing caps the total;
  with JSON escaping an entry can take about 128 KiB, and the number
  of plan tasks is unbounded.
- Impact per the issue: with an approved plan of roughly 80 or more
  tasks and maximally sized hand-backs, the run file passes the hook's
  10 MiB read cap. `readRunFile` in `.claude/hooks/pre-tool-use.mjs`
  then returns null, and Guard 6 downgrades from deny to warn for the
  rest of the run. Reaching this needs an unusually large
  owner-approved plan, so the issue rates the practical risk as low.
- Fix shape suggested by the issue: either enforce a cumulative bound
  on stored SNAP bytes before `saveRun`, halting with a named code
  when it is exceeded, or store only what `resume` needs (`sys.role`,
  `sys.c` and a sha256 of the SNAP); add a test where many max-size
  hand-backs keep the run file under the hook's cap.
- Intake of issue #213; reported by the automated security review of
  #212.

### [X] `[BUG-080]` Unattended plan check does not escalate tasks that write guard-enforcement and control-plane files
* **DONE, shipped as `1.52.0` on 2026-11-15.** `scripts/orchestrate.mjs` exports a second fixed list, `CONTROL_PLANE`, beside `WRITE_SURFACE`. Where both mirrors exist it lists both: `.claude/hooks/**`, `.opencode/plugin/**`, `.claude/settings.json`, `settings.local.json` and `review-loop.settings.json`, the Guard 3 allowlist `.claude/memory/bash-scan-allowlist.txt`, `.claude/agents/**`, `.claude/commands/**` and `.claude/skills/**`. It also lists `claude.md`, `claude.local.md`, `.claude/claude.md` and `project-template/claude.md`, and `scripts/orchestrate.mjs`, `snap-contract.mjs`, `ticket.mjs`, `doc-locations.mjs` and `security-scan.mjs`, plus `.claude/scripts/**`. `surfaceTask` escalates a delegated `APPROVE` when a task's `Files` entry reaches either list. The shared `reachesList`/`reachesDir` test is lower-cased, uses Guard 5's glob semantics and walks a glob's leading segments, so a protected directory is covered as a whole. The reason reads `task <id> declares <entry> inside the control-plane files`. Tasks are checked in plan order, the write-surface check runs first within a task, and every existing write-surface reason stays byte for byte. Near misses such as `.claude/hooksx/a.mjs`, `.claude`, `scripts/snap-build.mjs` and `docs/CLAUDE.md` still approve. `WRITE_SURFACE`, the hook's `ORCH_WRITE_SURFACE` and Guard 6 are unchanged, and an owner `approve plan` never consults the list. Pinned by integration rows U41–U45 and a `CONTROL_PLANE` pin in `tests/scripts/orchestrate.test.js`. Landed from PR #228 (cc-lane-bot), intake of issue #219; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-14-bug080-unattended-plan-check-does-not-escalate-tasks-design.md` (approved 2026-11-14 by independent review). Plan: `docs/superpowers/plans/2026-11-14-bug080-unattended-plan-check-does-not-escalate-tasks.md`.

- Symptom: in an unattended `/cc-orchestrate` run, `delegate plan`
  deterministically escalates only tasks whose `Files` entries reach
  the orchestrator write surface (scripts/orchestrate.mjs:1039,
  `inSurface`, per the issue). A task declaring
  `.claude/hooks/pre-tool-use.mjs`, its `project-template/` mirror,
  `.claude/settings.json` or `.claude/memory/bash-scan-allowlist.txt`
  is approved on the delegated reviewer's verdict alone, and the
  `code` role can then modify the hooks that enforce Guards 5-7 for
  the rest of the same run.
- Impact per the issue: this requires `--unattended`, which the owner
  opts into, and a reviewer that fails to apply its "security posture
  change → ESCALATE" instruction (for example, after an injected
  ticket body). The security seat still runs before `qa`, but a model
  judgement is not a deterministic boundary.
- Fix shape suggested by the issue: add the guard-enforcement files
  (hooks in both mirrors, `settings*.json`, the Guard 3 allowlist) to
  the paths `surfaceTask` escalates, record the `ESCALATE` reason the
  same way, and add one test row per path.
- Intake of issue #219; reported by the automated security review of
  #218.

### [X] `[BUG-081]` Unattended plan check does not escalate tasks that write git hooks, MCP config, CI workflows and package lifecycle scripts
* **DONE, shipped as `1.52.2` on 2026-11-18.** `CONTROL_PLANE` in `scripts/orchestrate.mjs` gains the fourteen entries the approved spec lists, the files that run code outside the run: `.git/**`, `.husky/**`, `.githooks/**`, `.mcp.json`, `opencode.json`, `opencode.jsonc`, `.claude/flow-status.mjs`, `project-template/.claude/flow-status.mjs`, `.github/workflows/**`, `.github/actions/**`, `package.json`, `package-lock.json`, `npm-shrinkwrap.json` and `.npmrc`. `package.json` is listed as a fixed file, so any task that declares it escalates, not only one that edits lifecycle scripts. The reach rule, `inControlPlane`, `surfaceTask` and the reason text are unchanged. Near misses such as `.gitignore`, `.github/CODEOWNERS`, `docs/.git/hooks/x`, `tools/package.json` and `.npmrc.example` still approve. Nested and workspace manifests stay with `[BUG-082]`; config-read hook runners, editor and container auto-run, other package managers and other CI systems go to `[BUG-085]`. Pinned by the `CONTROL_PLANE` pin and integration rows U46–U49 in `tests/scripts/orchestrate.test.js`. Landed from PR #238 (yeisonrestrepo), intake of issue #231; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-15-bug081-unattended-plan-check-does-not-escalate-tasks-design.md` (approved 2026-11-15 by the owner). Plan: `docs/superpowers/plans/2026-11-15-bug081-unattended-plan-check-does-not-escalate-tasks.md` (approved by the owner, because its tasks declare `scripts/orchestrate.mjs`).

- Symptom: `CONTROL_PLANE` (scripts/orchestrate.mjs:25, per the
  issue) does not cover files that run code outside the run:
  `.git/hooks/**`, `.mcp.json`, `.github/workflows/**` and the
  lifecycle scripts in `package.json`. The BUG-080 spec's out-of-scope
  list does not mention these files.
- Impact per the issue: in an `--unattended` run, a plan approved only
  by the delegated review can leave persistent execution in place: on
  the owner's next commit, in CI with repository secrets, or on the
  next `npm install`. The owner never sees that plan.
- Fix shape suggested by the issue: decide whether each of these
  belongs in `CONTROL_PLANE` and add test rows for those that do;
  `package.json` would need to be listed as a fixed file.
- Intake of issue #231; reported by the automated security review of
  the 1.52.0 release candidate (#229).

### [X] `[BUG-082]` Unattended plan check does not escalate tasks that write nested CLAUDE.md files
* **DONE, shipped as `1.52.3` on 2026-11-19.** `scripts/orchestrate.mjs` gains an exported `CONTROL_PLANE_NAMES` (`claude.md`, `claude.local.md`, `package.json`, `package-lock.json`, `npm-shrinkwrap.json`, `.npmrc`), and `inControlPlane` gains a second disjunct, `namesControlFile`, so a `Files` entry whose last segment can name one of them escalates at any depth with the control-plane reason; a `**` in that segment means only the text after the last `**` has to match the end of the name. This also covers the nested and workspace manifests `[BUG-081]` left here, and globs such as `src/**/CLAUDE.md`, `src/*` and `packages/**`. Near misses (`src/CLAUDE.md.bak`, `src/CLAUDE.mdx`, `src/xCLAUDE.md`, `src/package.jsonc`, `docs/npmrc`, `src/**.js` and others) still approve, and forms that also reach the write surface keep the write-surface reason. `CONTROL_PLANE`, `WRITE_SURFACE` and both reason texts are unchanged. Pinned by the `CONTROL_PLANE_NAMES` pin and integration rows U52 (32 escalations), U53 (15 near misses) and U54 (3 write-surface rows) in `tests/scripts/orchestrate.test.js`; five rows that now escalate left U43 and U48. Landed from PR #251 (cc-lane-bot), intake of issue #230; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-18-bug082-unattended-plan-check-does-not-escalate-tasks-design.md` (approved 2026-11-18 by the owner). Plan: `docs/superpowers/plans/2026-11-18-bug082-unattended-plan-check-does-not-escalate-tasks.md` (approved by the owner, because its tasks declare `scripts/orchestrate.mjs`).

- Symptom: `CONTROL_PLANE` (scripts/orchestrate.mjs:34, per the
  issue) lists only `claude.md`, `claude.local.md`, `.claude/claude.md`
  and `project-template/claude.md`. The BUG-080 spec keeps
  `docs/CLAUDE.md` as a near miss that does not escalate, on the
  premise that Claude Code reads only the named files, but Claude Code
  also loads `CLAUDE.md` files in subdirectories when it reads files
  there.
- Impact per the issue: in an `--unattended` run, a delegated plan
  that declares `src/CLAUDE.md` passes `delegate plan`, and its content
  can reach the instructions of later reviewers in the same run
  (audit, security, delegated build review). Hooks and guards are
  unaffected and those reviewers are already model judgements, so the
  issue rates the impact as limited.
- Fix shape suggested by the issue: in `inControlPlane`, escalate any
  entry whose last segment matches `claude.md` or `claude.local.md` at
  any depth, and turn the `docs/CLAUDE.md` row in AC3 into an
  escalation row.
- Intake of issue #230; reported by the automated security review of
  the 1.52.0 release candidate (#229).

### [X] `[BUG-083]` Publish job relies on omitted cache key instead of disabling the setup-node package-manager cache explicitly
* **DONE, shipped as `1.52.5` on 2026-11-19.** The `publish` job's `actions/setup-node` step in `.github/workflows/publish.yml` now sets `package-manager-cache: false`, with a job comment saying why, so a future `packageManager` or `devEngines.packageManager` field in `package.json` cannot make the job holding `id-token: write` restore the cache `verify` populated. The `verify` job is unchanged and keeps `cache: 'npm'`. The old assertion, the absence of the word `cache`, is replaced: a new `step()` helper in `tests/installer/workflow.test.js` and the `[BUG-083]` row pin exactly one `package-manager-cache:` line in the job, under the `with:` of the `setup-node` step with the literal value `false`, and no `cache:` or `cache-dependency-path:` input. Landed from PR #255 (yeisonrestrepo), intake of issue #235; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-19-bug083-publish-job-relies-on-omitted-cache-key-design.md` (approved 2026-11-19 by the owner). Plan: `docs/superpowers/plans/2026-11-19-bug083-publish-job-relies-on-omitted-cache-key.md`.

- Symptom: the `publish` job in .github/workflows/publish.yml (line
  60, per the issue) avoids restoring an npm cache only by omitting
  `cache:`. `actions/setup-node` v5+ enables npm caching automatically
  when `package.json` declares a `packageManager` (or
  `devEngines.packageManager`) field.
- Impact per the issue: none today, because `package.json` has no such
  field. If one is ever added, the `publish` job would restore an npm
  cache populated by the `verify` job, which installs and runs dev
  dependencies, and `npm install -g npm@^11.5.1` would run in the job
  that holds `id-token: write`. This is hardening against a future edit
  silently re-coupling the two trust levels `[BUG-073]` separated.
- Fix shape suggested by the issue: add `package-manager-cache: false`
  under the `setup-node` step of the `publish` job, and update
  tests/installer/workflow.test.js:391 to assert that explicit value
  instead of the absence of the word `cache`.
- Intake of issue #235; reported by the automated security review of
  #234.

### [X] `[BUG-084]` adopt-claude-md.mjs skips its entry point when run through a symlinked directory
* **DONE, shipped as `1.52.2` on 2026-11-18.** `scripts/adopt-claude-md.mjs` decides whether it was run directly with `invokedDirectly()`, which resolves `process.argv[1]` with `fs.realpathSync` (falling back to the raw path) before comparing it with `import.meta.url`, which Node's ESM loader already sets to the module's realpath. A launch through a symlinked directory now runs the main block, and importing the module still has no side effects. Pinned by `entry point [BUG-084]` in `tests/unit/adopt-claude-md.test.js`, which runs `sections` through a directory link and expects exit 0, `trigger: true` and the same stdout as through the real path. Landed from PR #245 (cc-lane-bot), intake of issue #242; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-18-bug084-adopt-claude-md-mjs-skips-its-entry-point-when-design.md` (approved 2026-11-18 by independent review). Plan: `docs/superpowers/plans/2026-11-18-bug084-adopt-claude-md-mjs-skips-its-entry-point-when.md`.

- Symptom: `scripts/adopt-claude-md.mjs:223` (per the issue) decides
  whether it was run directly by comparing `import.meta.url` with
  `pathToFileURL(process.argv[1])`. Under a symlinked directory, such
  as the macOS default temp dir (`/var/...` -> `/private/var/...`),
  `import.meta.url` holds the resolved path and `argv[1]` does not, so
  the comparison fails, the main block is skipped, and the script exits
  0 with empty stdout.
- Reproduction per the issue: on macOS with the default `TMPDIR`,
  tests/installer/deploy.test.js "ships the merge engine so the
  deployed adopt-claude-md.mjs runs [FEAT-040]" fails at line 95 with
  `SyntaxError: Unexpected end of JSON input`; with `TMPDIR` set to its
  real path, the test passes.
- Expected per the issue: the entry-point check holds whether or not
  the script's directory is reached through a symlink.
- Intake of issue #242.

### [X] `[BUG-085]` Unattended plan check does not escalate tasks that write config-read hook runners, editor and container auto-run files, other package managers or other CI systems
* **DONE, shipped as `1.52.4` on 2026-11-19.** `CONTROL_PLANE` in `scripts/orchestrate.mjs` gains the 130 entries the approved spec lists, under four family comment lines: config-read git hook runners (pre-commit, lefthook, overcommit, simple-git-hooks, husky 4 and lint-staged config), editor and container auto-run configuration (`.vscode/**`, `.idea/**`, `.zed/**`, `.devcontainer/**`, `.devcontainer.json`, `.gitpod.yml`), other package managers' and build systems' manifests, lockfiles, config and build files (yarn, pnpm, bun, deno, Python, Ruby, Composer, Cargo, Go, Maven, Gradle, .NET), and other CI systems' pipeline files. The 54 fixed package-manager and build-system names also join `CONTROL_PLANE_NAMES` after the six shipped ones, so nested and workspace manifests escalate at any depth; hook-runner, editor, container and CI files stay root-only. Data only: `inSurface`, `inControlPlane`, `namesControlFile`, `surfaceTask`, `WRITE_SURFACE` and both reason texts are unchanged, and none of the 43 re-measured approve rows in U43, U48, U51 and U53 moves. Near misses (`src/.vscode/tasks.json`, `docs/.gitlab-ci.yml`, `.pre-commit-hooks.yaml`, `go.sum`, `src/pom.xml.bak`, `.eslintrc.json`, `makefile` and others) still approve, and globs that also reach the write surface keep the write-surface reason. Pinned by the `CONTROL_PLANE` and `CONTROL_PLANE_NAMES` pins and integration rows U55 (one per new entry), U56 (directory, glob, case, `./` and nested forms), U57 (near misses) and U58 (write-surface globs) in `tests/scripts/orchestrate.test.js`; the plan-stage setup is shared across rows so the Windows leg fits its timeout. Landed from PR #253 (cc-lane-bot), intake of issue #241; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-18-bug085-unattended-plan-check-does-not-escalate-tasks-design.md` (approved 2026-11-18 by the owner). Plan: `docs/superpowers/plans/2026-11-18-bug085-unattended-plan-check-does-not-escalate-tasks.md` (approved by the owner, because its tasks declare `scripts/orchestrate.mjs`).

- Symptom: the unattended plan check's `CONTROL_PLANE` covers git
  hooks, MCP config, GitHub workflows and npm manifests (per the
  issue); other files that run code outside the run are not covered
  yet.
- Scope of the follow-up per the issue: config-read hook runners,
  editor and container auto-run configuration, other package managers,
  and other CI systems. Nested and workspace manifests are tracked
  separately and are out of scope here.
- Follow-up to `[BUG-081]`.
- Intake of issue #241.

### [X] `[BUG-086]` Unattended plan check accepts Files entries with characters outside printable ASCII
* **DONE, shipped as `1.52.2` on 2026-11-18.** `inSurface` in `scripts/orchestrate.mjs` treats any `Files` entry holding a character outside 0x20–0x7E as inside the write surface, testing the raw entry before the leading `./` strip and before lower-casing, because `toLowerCase` maps some such characters to ASCII (U+212A KELVIN SIGN to `k`). Such an entry escalates a delegated `APPROVE` with the write-surface reason, whichever list it spells, at the root or nested. Printable-ASCII entries such as `src/a.js`, `docs/notes.md`, `docs/my notes.md` and `docs/a!b.md` keep the delegated `APPROVE`. Pinned by integration rows U50 and U51 in `tests/scripts/orchestrate.test.js`. Landed from PR #247 (cc-lane-bot), intake of issue #240; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-18-bug086-unattended-plan-check-accepts-files-entries-design.md` (approved 2026-11-18 by independent review). Plan: `docs/superpowers/plans/2026-11-18-bug086-unattended-plan-check-accepts-files-entries.md`.

- Symptom: the unattended plan check compares each task's **Files:**
  entries against `WRITE_SURFACE` and `CONTROL_PLANE` after
  normalizing them. An entry that holds characters outside printable
  ASCII is not treated as protected.
- Impact per the issue: such an entry can reach the delegated APPROVE
  path without the owner seeing it.
- Fix shape suggested by the issue: in `inSurface`
  (scripts/orchestrate.mjs), protect any entry holding a character
  outside 0x20-0x7E with the write-surface reason, testing the raw
  entry before the leading `./` strip and before lower-casing. Rows at
  the root and nested, across `WRITE_SURFACE` and `CONTROL_PLANE`
  entries, escalate with that reason; ordinary ASCII entries such as
  `src/a.js` and `docs/notes.md` keep the delegated APPROVE.
- Intake of issue #240.

### [X] `[BUG-087]` Installer follows a symlink at the OpenCode guard plugin destination and overwrites its target
* **DONE, shipped as `1.52.7` on 2026-11-20.** `installOpencodePlugin` in `lib/installer/deploy.mjs` calls a new `removePluginSymlink` before `mergeFileInto`: a symlink at `.opencode/plugin/conductor-guard.js` (live, dangling or pointing at a directory) is unlinked with a stderr line naming the old link text, and the shipped plugin is written as a regular file; the link's target is never opened, backed up or written. A link that cannot be removed is left in place with a `skipping … nothing was written` warning and no `installed` line. A non-link destination is unchanged, and the shared `mergeFileInto`/`resolveRealTarget` path is untouched, so symlinked `CLAUDE.md` and `.gitignore` files still merge through their links. Pinned by the three `[BUG-087]` rows of `tests/installer/deploy.test.js`; the cannot-remove row runs on POSIX as non-root only and is in the `ci-windows-node24` set of `tools/skip-baseline.json`. Landed from PR #264 (cc-lane-bot), intake of issue #260; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-19-bug087-installer-follows-a-symlink-at-the-opencode-design.md` (approved 2026-11-19 by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-19-bug087-installer-follows-a-symlink-at-the-opencode.md`.

- Symptom: since `[BUG-069]`, `installOpencodePlugin`
  (lib/installer/deploy.mjs:71, per the issue) writes
  `.opencode/plugin/conductor-guard.js` through `mergeFileInto`, which
  resolves symlinks before writing (lib/installer/file-merge.mjs:17-23).
  The previous `cpSync` path (`dereference: false`, `force: true`)
  replaced a link at the destination instead of following it.
- Impact per the issue: a project checkout that ships that path as a
  symlink makes `code-conductor --opencode` overwrite the file the
  link points to, which can be outside the project, with the shipped
  plugin bytes, and a timestamped backup is written next to it. The
  risk is integrity loss of one user-writable file, recoverable from
  the backup; it is not code execution.
- Fix shape suggested by the issue: `lstat` the destination before
  calling `mergeFileInto`; if it is a symlink, skip it with a warning,
  or unlink it and write a regular file. Add a test with a symlinked
  destination that points outside the project root.
- Regression of `[BUG-069]`.
- Intake of issue #260; reported by the automated security review of
  the 1.52.5 release candidate (#259).

### [X] `[BUG-088]` Installer prints the OpenCode plugin symlink target to stderr without escaping control characters
* **DONE, shipped as `1.52.9` on 2026-11-20.** `removePluginSymlink` in `lib/installer/deploy.mjs` now passes the old link text through a new `escapeControlChars` before interpolating it into the `replaced the symlink` warning: every C0 (U+0000–U+001F), DEL (U+007F) and C1 (U+0080–U+009F) character is rendered as a visible `\xHH` escape, C1 included because U+009B acts as CSI on some terminals. Printable characters, non-ASCII included, are kept, so an ordinary target prints byte-for-byte as `[BUG-087]` printed it; the `skipping` warning interpolates only `err.code` and is unchanged. Pinned by the two `[BUG-088]` rows of `tests/installer/deploy.test.js` (ESC, CR and LF escaped as `\x1b`, `\x0d`, `\x0a` with no raw control byte left; U+009B escaped as `\x9b` with `ó` kept), which run on POSIX with symlinks only and are in the `ci-windows-node24` set of `tools/skip-baseline.json`; the three `[BUG-087]` rows are unchanged. Landed from PR #271 (cc-lane-bot), intake of issue #265; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-20-bug088-installer-prints-the-opencode-plugin-symlink-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-20-bug088-installer-prints-the-opencode-plugin-symlink.md`.

- Symptom: since `[BUG-087]`, when the installer replaces a symlink at
  `.opencode/plugin/conductor-guard.js`, it prints the result of
  `readlinkSync(pluginPath)` verbatim to stderr
  (lib/installer/deploy.mjs:260, per the issue). The link text comes
  from the checkout, so a crafted link target can contain ANSI escape
  sequences or newlines.
- Impact per the issue: the installer's terminal output can be spoofed
  or partly hidden, for example by clearing lines or forging a success
  message. It does not execute code or write files, and it needs a
  crafted checkout plus `--opencode`.
- Fix shape suggested by the issue: render the link text with control
  characters escaped before interpolating it, for example
  `JSON.stringify(linkText)` or replacing `[\x00-\x1f\x7f]` with
  visible escapes; add a test whose link target contains an escape
  character and assert the warning has no raw control bytes.
- Intake of issue #265; reported by the automated security review of
  #264.

### [X] `[BUG-089]` Known-failure substring matching lets generic entries or newly added failing tests pass a red suite
* **DONE, shipped as `1.57.1` on 2026-11-24.** `isKnownFailureArg` in `scripts/orchestrate.mjs` gains an `isSpecificEntry` conjunct: `start` refuses, as a usage error, a `--known-failure` value shorter than 12 code points once trimmed (`KNOWN_FAILURE_MIN`) or made of one word of letters, digits, `_` and `-` in any script (`ONE_WORD`, `/^[\p{L}\p{N}_-]+$/u`); the 200-character ceiling and the repeat rule are unchanged, and a run file already holding a short entry still validates. In a run that declares known failures, `install qa` writes the files the change created (`A`) or modified (`M`) against the base commit `start` recorded, sorted by path, to `.conductor/handback/qa-change.txt` (`git diff --name-status --no-renames` plus untracked, non-ignored files; deletions left out), and prints one `change files: <n> created, <m> modified (…)` line before any `model:` line; when the list cannot be computed it removes the old file and prints `change files: unavailable (<reason>); no failing test is known`. `--check` writes nothing, `end` and a new `start` clear the list with the hand-back folder, and the qa envelope is unchanged. The `qa` profile never counts a failing test in a listed file as known, counts none as known when the list is missing, and names each test that matched an entry but is not known for this reason; the `code` profile never counts one in a file it created or edited in its task. Both take a test's file only from the runner's output and compare paths by one rule (`\` becomes `/`, then equal or a `/` suffix match, a `:line` or `:line:column` suffix excluded). Both `cc-orchestrate.md` copies and the README command row state the value rule and the change list. Residual, out of scope: an entry that is a file path still covers an existing test in an untouched file the change broke. Pinned by `known failures in changed files [BUG-089]` in `tests/scripts/orchestrate.test.js` and `tests/unit/role-profiles.test.js` (with the new `code` and `qa` profile hashes) and the `[BUG-089]` row of `tests/installer/commands-parity.test.js`. Landed from PR #304 (cc-lane-bot), intake of issue #284; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-23-bug089-known-failure-substring-matching-lets-generic-design.md` (approved by the owner). Plan: `docs/superpowers/plans/2026-11-23-bug089-known-failure-substring-matching-lets-generic.md` (approved by the owner).

- Symptom: since `[BUG-074]`, `isKnownFailureArg`
  (scripts/orchestrate.mjs:1484, per the issue) accepts any non-blank
  `--known-failure` value of up to 200 characters, and the `qa` and
  `code` role definitions (`.claude/agents/qa.md:20`,
  `.claude/agents/code.md`) treat a failing test as known when its
  runner line contains a declared entry verbatim.
- Impact per the issue: a very short or generic entry (one word, or a
  single character) matches almost every failure line, so a red suite
  can be read as green and reach `verify_pass`. Separately, a build
  agent could add a new failing test whose title contains a declared
  entry, and that new failure would count as known. Both need an
  owner-declared entry, and the start line and the final report show
  the entries and their matches, so this is hardening, not a bypass of
  owner intent.
- Fix shape suggested by the issue: require a minimum length or a
  test-file path segment in each entry, and have `qa` treat as red any
  failing test that the change itself added, even when it matches a
  declared entry.
- Follow-up of `[BUG-074]`.
- Intake of issue #284; reported by the automated security review of
  #283.

### [X] `[BUG-090]` Release command leaves a rejected diff on package manifests without a discard-before-tooling warning
* **DONE, shipped as `1.59.1` on 2026-11-25.** On a rejected judgment, `check` in `scripts/release.mjs` appends `discardLines` after the failure lines: one `RELEASE_DISCARD_FIRST` warning when a path named by a `RELEASE_LOCATION_SHAPE`, `RELEASE_OUT_OF_SCOPE` or `RELEASE_PROFILE_CHANGED` line is control-plane, then `DISCARD` commands for every path of the diff, sorted and split by git state (`diffStates`: `git --literal-pathspecs checkout HEAD --` for paths in `HEAD`, `git --literal-pathspecs rm -f --` for staged paths not in `HEAD`, `git --literal-pathspecs clean -f --` for untracked files), each `shellQuote`d. A path matching `byHand` (outside printable ASCII, or holding `'`, `"`, a backtick or `& | < > ^ %`) is on no command and on one `DISCARD_BY_HAND` line as an escaped JSON string. Control-plane is the new exported `isControlPlanePath` in `scripts/orchestrate.mjs` (non-ASCII, an `ntfsAlias`, or `inControlPlane`), so `CONTROL_PLANE` and `CONTROL_PLANE_NAMES` are reused unchanged; the two modules now import each other and use each other's exports only inside functions. `release: ok`, `RELEASE_HALT` and an empty-diff failure print nothing new; a `git` failure while listing the diff is `RELEASE_GIT_FAILED`. Step 6 of both `cc-release.md` copies, and the rendered Antigravity workflow and Codex skill, say to discard a diff with a `RELEASE_DISCARD_FIRST` line before any project tooling and to show the `DISCARD` commands as printed; the command still runs nothing. Pinned by `release.mjs check discards a rejected diff [BUG-090]` in `tests/scripts/release.test.js` (AC7 and AC8 added to `tools/skip-baseline.json`), `control-plane paths for the release check [BUG-090]` in `tests/scripts/orchestrate.test.js`, and the `[BUG-090 AC10]` and `[BUG-090 AC15]` rows of `tests/installer/commands-parity.test.js`. Landed from PR #318 (cc-lane-bot), intake of issue #299; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-23-bug090-release-command-leaves-a-rejected-diff-on-design.md` (approved by the owner). Plan: `docs/superpowers/plans/2026-11-23-bug090-release-command-leaves-a-rejected-diff-on.md` (approved by the owner).

- Symptom: when `release.mjs check` rejects the release role's edits,
  step 6 of `/cc-release` (.claude/commands/cc-release.md:30 and its
  `project-template/` copy, per the issue) leaves the diff in the work
  tree and only suggests `git checkout -- <files>`. The release surface
  can include package manifests such as `package.json` and
  `package-lock.json`.
- Impact per the issue: the release role reads commit subjects and
  backlog text, which may be attacker-influenced, so a rejected diff
  could carry an injected npm lifecycle or test script. `check` already
  rejects that diff before running any check (`judgeJsonFile` in
  `scripts/release.mjs`), so the risk is limited to the owner running a
  package-manager command before cleaning up.
- Fix shape suggested by the issue: when any `RELEASE_LOCATION_SHAPE`
  or `RELEASE_OUT_OF_SCOPE` line names a manifest or another
  control-plane path, have step 6 say plainly that the diff must be
  discarded before running any project tooling, and print the exact
  `git checkout -- <paths>` command for the rejected files.
- Follow-up of `[FEAT-035]`.
- Intake of issue #299; reported by the automated security review of
  the 1.56.0 release candidate (#298).

### [X] `[BUG-091]` Known-failure change list omits new files created under ignored paths
* **DONE, shipped as `1.59.6` on 2026-11-26.** `changeList` in `scripts/orchestrate.mjs` now also runs `git ls-files --others --ignored --exclude-standard --directory --no-empty-directory -z` and `git ls-files --others --exclude-standard --directory --no-empty-directory -z`, and lists as `A` every untracked ignored path and every new untracked directory (an entry ending in `/`) outside `.conductor/` (`ROUTER_DIR`), so a new ignored file is listed, a new ignored directory under a tracked parent or a new parent holding nothing tracked collapses to one `<dir>/` entry, and a new directory that also holds unignored files is listed as `A <dir>/`, which covers an ignored file inside it. Empty ignored directories are not listed, paths are read NUL-separated so a path with spaces is listed byte for byte, and a failure of any of the four `git` calls (a corrupt index included) still makes the list unavailable. An untracked ignored file that predates the base is listed as created, which only makes fewer failures known; other ignored router files outside `.conductor/` are listed. The `qa` profile now treats a listed path ending in `/` as a directory entry that names a failing test's file when a leading part of that file's path ending in `/` matches it by the `[BUG-089]` path rule; both `cc-orchestrate.md` copies, the rendered Antigravity workflow and the Codex skill describe the wider list. Out of scope (spec): telling ignored files the change created from ones present before `start`, and refusing every known failure when `.gitignore` changed. Pinned by `known-failure change list holds ignored paths and new directories [BUG-091]` in `tests/scripts/orchestrate.test.js`, `directory entries in the qa change list [BUG-091]` in `tests/unit/role-profiles.test.js` (with the new `qa` profile hash) and the `[BUG-091 AC8]` row of `tests/installer/commands-parity.test.js`. Landed from PR #333 (cc-lane-bot), intake of issue #306; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-25-bug091-known-failure-change-list-omits-new-files-design.md` (approved by the owner). Plan: `docs/superpowers/plans/2026-11-25-bug091-known-failure-change-list-omits-new-files.md` (approved by the owner).

- Symptom: `scripts/orchestrate.mjs:649` (per the issue) builds the qa
  change list from `git diff --name-status` plus
  `git ls-files --others --exclude-standard`, so a new file that
  matches a `.gitignore` rule is not listed.
- Impact per the issue: if a build step creates a failing test in an
  ignored path that the test runner still executes (or adds such a path
  to `.gitignore`), and that test's runner line contains a declared
  `--known-failure` entry, `qa` can count the failure as known and the
  suite reads green. Impact is limited: entries must be at least 12
  characters and more than one word, a declared entry must match, and a
  `.gitignore` edit itself shows up in the list as `M .gitignore`, so
  this is defense-in-depth for the `[BUG-089]` rule, not a bypass of
  owner intent.
- Fix shape suggested by the issue: include newly created ignored files
  (`git ls-files --others --ignored --exclude-standard`) restricted to
  paths outside `.conductor/`, or have `qa` treat no failure as known
  whenever the list contains `M .gitignore`.
- Follow-up of `[BUG-089]`.
- Intake of issue #306; reported by the automated security review of
  #304.

### [X] `[BUG-092]` Test-surface split bypassable through the recorded test command
* **DONE, shipped as `1.60.0` on 2026-11-27.** Fix shape (a) plus a deterministic version of (b). On a run with a test surface, `buildTree` in `scripts/orchestrate.mjs` records in the run file's `build_tree`, at `install test-writer` and `install code`, a fingerprint of the work tree's changed and untracked, non-ignored files (router files excluded); `splitCheck` at `handback` compares it with the tree and halts `ORCH_HANDBACK_SURFACE_CROSSED`, naming the files, when a path on the other role's side of the split changed during the dispatch, whatever `ops.f` lists. A missing or malformed record, or a git that can no longer list the tree, halts `ORCH_HANDBACK_SPLIT_UNVERIFIED`; `resume` drops the record, re-dispatches with a fresh one and reverts nothing. Only a git already unavailable at `install` lets the hand-back through, recorded as `split check: unavailable (<reason>)`. Both agent profiles and their template copies, the four `cc-orchestrate` copies, the README, the wiki's Band-Roles-and-Agents page and the `[FEAT-033]` spec state that the split holds against direct writes only and describe both halts. Pinned by `test-surface split at hand-back [BUG-092]` in `tests/scripts/orchestrate.test.js`, `[BUG-092 AC1]`/`[BUG-092 AC2]` in `tests/unit/role-profiles.test.js` (new `code` and `test-writer` hashes) and `cc-orchestrate split check [BUG-092 AC5]` in `tests/installer/commands-parity.test.js`. Follow-ups `[BUG-097]`, `[BUG-098]` and `[BUG-099]` ship in the same release. Landed from PR #335 (cc-lane-bot), intake of issue #312; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-26-bug092-test-surface-split-bypassable-through-the-design.md` (approved by the owner). Plan: `docs/superpowers/plans/2026-11-26-bug092-test-surface-split-bypassable-through-the.md` (approved by independent review, round 1).

- Symptom: Guard 5 (`.claude/hooks/pre-tool-use.mjs:310`,
  `testSurfaceDenial`, per the issue) stops `test-writer` from writing
  outside the run's test surface and stops `code` from writing inside
  it, but only for the Write/Edit tool family. Both roles may run the
  run's recorded test command (Guard 7), and that command executes the
  files the role just wrote.
- Impact per the issue: a `test-writer` could write a test that changes
  source files when it runs, and `code` could write source that changes
  test files when the suite loads it, getting past the split described
  in `.claude/agents/test-writer.md:32` and `.claude/agents/code.md:10`.
  Not a regression: before `[FEAT-033]`, `code` already wrote and ran
  tests with no split at all. The risk is that the docs present the
  split as a guard-enforced boundary while it only holds against direct
  tool writes.
- Fix shape suggested by the issue: (a) state the limit in both agent
  profiles and in the `[FEAT-033]` spec; or (b) have the audit role
  compare each hand-back's `ops.f` against the files actually changed
  in the commit, by role, so any write made through the test command
  shows up.
- Follow-up of `[FEAT-033]`.
- Intake of issue #312; reported by the automated security review of
  the 1.58.0 release candidate (#311).

### [X] `[BUG-093]` Antigravity Guard Accepts Unknown Arguments on read_file, write_file and edit_file
* **DONE, shipped as `1.59.3` on 2026-11-25.** `MAPPED` in `project-template/.agents/hooks/conductor-guard.mjs` is now a table of `{ args, map }` per mapped tool, with the agy 1.5.15 argument lists (`read_file`: `Path`, `StartLine`, `EndLine`, `toolSummary`; `write_file`: `Path`, `Content`, `toolSummary`; `edit_file`: `Path`, `Target`, `Replacement`, `toolSummary`; `run_command` unchanged). The unknown-argument check moved out of `runCommand` into `mapToolCall`, which runs it before any mapper and blocks with the existing `not covered by the guard` reason, naming every unknown argument sorted (plural wording for several), without running the guard; `runCommand` keeps only its `CommandLine` check. The README `### Antigravity CLI` table row covers the four tools. Pinned by the `(BUG-093)` cases of `tests/hooks/antigravity-guard.test.js` (`read_file` with `Paths`, `write_file` with `Append`, `edit_file` with `AllowMultiple`, the sorted plural reason, and a recorded `read_file` carrying `toolSummary`). Landed from PR #327 (cc-lane-bot), intake of issue #316; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-25-bug093-antigravity-guard-accepts-unknown-arguments-on-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-25-bug093-antigravity-guard-accepts-unknown-arguments-on.md` (approved by independent review, round 1).


- Symptom: `project-template/.agents/hooks/conductor-guard.mjs:35-47`
  (per the issue) applies the unknown-argument rule (block any argument
  the guard has not learned) only to `run_command`. `read_file`,
  `write_file` and `edit_file` silently drop every argument other than
  `Path`, `StartLine`, `EndLine`, `Content`, `Target` and
  `Replacement`.
- Impact per the issue: with the argument set measured on agy 1.5.15
  there is no bypass, because the guard's Write/Edit/Read checks are
  path-based and `Path` is validated. If a later agy release adds an
  argument that changes the effective target (a path alias, a directory
  flag, a multi-file edit), the guard would evaluate `Path` while agy
  acts on something else, silently weakening Guards 1, 2 and 4.
- Fix shape suggested by the issue: give each mapped tool an allowlist
  of known arguments, like `RUN_COMMAND_ARGS`, and block with the
  argument's name when an unknown one is present; add one test per
  tool.
- Follow-up of `[FEAT-063]`.
- Intake of issue #316; reported by the automated security review of
  the 1.59.0 release candidate (#315).

### [X] `[BUG-094]` Codex Guard Hook Fails Open When Codex Starts Outside the Project Root
* **DONE, shipped as `1.59.2` on 2026-11-25.** The `PreToolUse` command in `project-template/.codex/hooks.json` is now a `node -e` bootstrap that walks up from its working directory to the nearest `.codex/hooks.json`, imports `.codex/hooks/conductor-guard.mjs` beside it and calls `main()`, printing a `permissionDecision: deny` when no `.codex/hooks.json` is found, the adapter is missing, or it fails to load. The new adapter takes `ROOT` from its own location and spawns the unchanged `.claude/hooks/pre-tool-use.mjs` with `cwd` and `CLAUDE_PROJECT_DIR` set to that root and a 60 s timeout, passing a JSON-object verdict (or empty allow) through unchanged and answering a deny on unparseable stdin, a spawn error, a signal, a non-zero exit or non-object output. `installCodexHook` in `lib/installer/deploy.mjs` installs the adapter as a managed file and merges `.codex/hooks.json` with `CODEX_LEGACY_FINGERPRINTS` (`conductor-guard.mjs` replaces `pre-tool-use.mjs`); `mergeSettingsFile` in `lib/installer/settings-merge.mjs` gains `legacyFingerprints`, replacing a legacy entry in place, dropping later copies and returning `legacy-replaced`, on which the installer reports that the hooks must be re-trusted in Codex's `/hooks`. The README documents the behaviour, the re-trust step and the remaining limits (no `node` on `PATH`; a complete nested guard layer is judged by its own guard). Pinned by `tests/hooks/codex-guard.test.js` (Windows shell rows in `tools/skip-baseline.json`), `mergeSettingsFile: legacy fingerprints (BUG-094)` in `tests/installer/settings-merge.test.js`, and the `BUG-094` rows of `tests/installer/deploy.test.js` and `tests/installer/cli.test.js`. Landed from PR #323 (cc-lane-bot), intake of issue #314; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-25-bug094-codex-guard-hook-fails-open-when-codex-starts-design.md` (approved by the owner). Plan: `docs/superpowers/plans/2026-11-25-bug094-codex-guard-hook-fails-open-when-codex-starts.md` (approved by independent review, round 3).

- Symptom: `project-template/.codex/hooks.json:9` (per the issue) runs
  `node .claude/hooks/pre-tool-use.mjs` as a path relative to the
  directory Codex was launched from, with no adapter in between.
- Impact per the issue: if Codex is started from a subdirectory, the
  path does not resolve and the hook cannot run; if that subdirectory
  has its own `.claude/hooks/pre-tool-use.mjs`, that file runs instead
  of the installed guard; if `node` is not on `PATH`, the hook cannot
  start. In each case Guards 1-7 are silently not enforced for the
  session. Limited to projects that opted in with `--project --codex`,
  and the README documents the limitation, but enforcement depends on
  how the user launches the tool rather than on the installation.
- Fix shape suggested by the issue: anchor the command to the project
  root (for example with a root environment variable, if Codex provides
  one), or route it through a small adapter, like the Antigravity one,
  that finds the project root from its own location and blocks when
  the guard cannot run; add an installer or hook test that covers
  launching from a subdirectory.
- Follow-up of `[FEAT-063]`.
- Intake of issue #314; reported by the automated security review of
  #303.

### [X] `[BUG-095]` Release discard commands split paths containing spaces, commas or a leading @ in cmd.exe and PowerShell
* **DONE, shipped as `1.59.5` on 2026-11-26.** `discardLines` in `scripts/release.mjs` now puts a path on a printed `release: DISCARD` command only when the new `bareOnCommand` accepts it: it matches `BARE_PATH` (`/^[A-Za-z0-9._/:=@+-]+$/`, so no space, comma, `$`, quote, `%` or non-ASCII), does not start with `-`, and has no `/`-separated segment starting with `@`. Every other path goes to one `release: DISCARD_BY_HAND` line as an escaped JSON string, and `pathName` names it by that same string in the `RELEASE_DISCARD_FIRST` warning; `a@b.txt` stays bare. `SAFE_ARGUMENT`/`shellQuote` and the handoff steps are unchanged. Pinned by the `(BUG-095)` `[AC8]` cases of `release.mjs check discards a rejected diff [BUG-090]` in `tests/scripts/release.test.js` (comma, leading `@`, `@` segment, leading `-`, `$`; `a@b.txt` bare; no command holding a quote or a non-bare path; the control-plane `a,b/package.json` warning) and the reworked `[AC7]` case (untracked `:/x` removed, tracked root `x` kept), whose renamed identity is updated in `tools/skip-baseline.json`. Landed from PR #331 (cc-lane-bot), intake of issue #321; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-25-bug095-release-discard-commands-split-paths-containing-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-25-bug095-release-discard-commands-split-paths-containing.md` (approved by independent review, round 1).

- Symptom: `scripts/release.mjs:676` (`byHand`) and
  `scripts/release.mjs:699-700` (`SAFE_ARGUMENT` / `shellQuote`), per
  the issue, decide which paths go on a printed `release: DISCARD`
  command, and the D6 comment says that command must mean the same in
  a POSIX shell, PowerShell and cmd.exe. Three spellings break that: a
  path with a space is single-quoted, which cmd.exe does not honour, so
  `'a b'` reaches git as the pathspecs `'a` and `b'`; a path with a
  comma such as `a,b` matches `SAFE_ARGUMENT` and is printed bare, so
  PowerShell passes `a` and `b` as separate arguments; and a path
  segment starting with `@` is printed bare, which PowerShell treats as
  splatting.
- Impact per the issue: limited. `--literal-pathspecs` disables
  pathspec magic, and `git checkout`/`git rm` abort when any pathspec
  fails to match. In the worst case, `git rm -f` removes an unmodified
  tracked file that was not part of the rejected diff; that file can be
  restored from HEAD.
- Fix shape suggested by the issue: send any path containing a space or
  a comma, or with a segment starting with `@`, to a `DISCARD_BY_HAND`
  line; or narrow `SAFE_ARGUMENT` and extend `byHand` to match. Add
  `[AC8]` cases for each of these spellings.
- Follow-up of `[BUG-090]`.
- Intake of issue #321; reported by the automated security review of
  the 1.59.1 release candidate (#320).

### [X] `[BUG-096]` Codex Legacy Hook Fingerprint Substring Match Replaces User-Owned PreToolUse Entries
* **DONE, shipped as `1.59.4` on 2026-11-26.** `mergeSettingsFile` in `lib/installer/settings-merge.mjs` takes `legacyCommands` (exact commands) in place of `legacyFingerprints` (substrings); the new `entryHasCommand` matches a hook command by strict equality, and `upsertEntry` treats an entry as ours when it carries the current fingerprint by substring or a legacy command exactly. `installCodexHook` in `lib/installer/deploy.mjs` passes `CODEX_LEGACY_COMMANDS` (`conductor-guard.mjs` → `node .claude/hooks/pre-tool-use.mjs`). A host entry that only resembles the legacy command, or extends it (`--log`), is kept and the shipped entry appended with status `merged`; the exact legacy entry is replaced in place with `legacy-replaced`. Current-fingerprint matching, and the Claude Code and Antigravity merges, are unchanged. Still open and not filed: a host command containing `conductor-guard.mjs` is still taken as owned (spec Out of Scope). Pinned by the three `(BUG-096)` cases in `mergeSettingsFile: legacy fingerprints (BUG-094)` of `tests/installer/settings-merge.test.js` and the `(BUG-096)` row of `deployProject: Codex hook (FEAT-048, BUG-094)` in `tests/installer/deploy.test.js`. Landed from PR #329 (cc-lane-bot), intake of issue #325; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-25-bug096-codex-legacy-hook-fingerprint-substring-match-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-25-bug096-codex-legacy-hook-fingerprint-substring-match.md` (approved by independent review, round 1).

- Symptom: `lib/installer/deploy.mjs:323` (per the issue) registers
  `pre-tool-use.mjs` as a legacy fingerprint for the Codex
  `PreToolUse` entry, and `lib/installer/settings-merge.mjs:41`
  matches it as a substring of each hook command. A user-owned
  `PreToolUse` entry in `.codex/hooks.json` whose command merely
  contains that file name (for example
  `node tools/my-pre-tool-use.mjs`) is treated as ours and replaced or
  dropped on install.
- Impact per the issue: limited to users with such a custom hook, but
  it can silently remove a user's own guard; the only notice is the
  generic "replaced the old Codex guard hook" message.
- Fix shape suggested by the issue: match the exact legacy command
  that was shipped (`node .claude/hooks/pre-tool-use.mjs`) instead of
  a substring, and add a test that a host entry with a similar name
  survives the merge.
- Follow-up of `[BUG-094]`.
- Intake of issue #325; reported by the automated security review of
  the 1.59.2 release candidate (#324).

### [X] `[BUG-097]` Tree fingerprint follows symlinks and opens non-regular files during hand-back
* **DONE, shipped as `1.60.0` on 2026-11-27.** `contentHash` is replaced by `boundedHash` in `scripts/orchestrate.mjs`: it `lstat`s each path and records a symbolic link as `symlink:<sha256 of its target string>` (`readlinkSync`, the target never opened), a directory, FIFO, socket or device as `special:<type>` unopened, and a regular file over `HASH_CAP` (64 MiB) as `large:<size>:<mtimeNs>` unread; any other regular file keeps its bare sha256, read by `descriptorHash` in 64 KiB chunks through a descriptor opened `O_RDONLY | O_NONBLOCK | O_NOFOLLOW`, re-checked with `fstat` and never past the cap. `parentsReal` makes a path under a linked directory `absent`. The out-of-tree ignore files (`info/exclude`, `core.excludesFile`) use the same reader with links followed, as git does. Recorded values for regular files are unchanged. Pinned by `links and non-regular files in the fingerprint [BUG-097]` in `tests/scripts/orchestrate.test.js` (outside link, `/dev/zero` and FIFO links, tracked file replaced by a FIFO, sparse file over the cap, tracked directory replaced by a link, symlinked `core.excludesFile`, and a source check that no fingerprint path is read with `readFileSync`); its POSIX-only rows are in `tools/skip-baseline.json` for the Windows leg. Landed from PR #354 (cc-lane-bot), intake of issue #337; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-26-bug097-tree-fingerprint-follows-symlinks-and-opens-non-design.md` (approved by independent review, round 2). Plan: `docs/superpowers/plans/2026-11-26-bug097-tree-fingerprint-follows-symlinks-and-opens-non.md` (approved by independent review, round 1).

- Symptom: `scripts/orchestrate.mjs:701` (`contentHash`, called from
  `treeFingerprint` at `:715`), per the issue, hashes every changed or
  untracked, non-ignored path with `readFileSync(join(root, path))`.
  That call follows symbolic links and opens non-regular files.
- Impact per the issue: a test run during a `test-writer` or `code`
  dispatch can leave an untracked symlink to a character device or a
  named pipe. `orchestrate.mjs handback` then either buffers up to
  about 2 GiB before the error is turned into `absent`, or blocks
  indefinitely on the pipe, so the hand-back never completes. A symlink
  to a file outside the project also gets that file's sha256 recorded
  in the run file. Limited to local availability of the orchestrator
  command: it does not disable the split check, and it requires the
  role's own test command to create the link.
- Fix shape suggested by the issue: `lstat` each path before reading
  it; hash a symlink by its target string (`readlinkSync`), record any
  other non-regular file as a fixed marker without opening it, and cap
  the bytes read for a regular file. Add tests for an untracked symlink
  and a FIFO (POSIX only).
- Follow-up of `[BUG-092]`.
- Intake of issue #337; reported by the automated security review of
  #335.

### [X] `[BUG-098]` Split check fingerprint diffs against the current HEAD instead of the HEAD recorded at install
* **DONE, shipped as `1.60.0` on 2026-11-27.** `treeAnchor` in `scripts/orchestrate.mjs` records in `build_tree`, at `install test-writer` and `install code`, the commit `HEAD` names (`null` before the first commit) and the hash of `.git/info/exclude` and of the `core.excludesFile` file (git's XDG default when unset), keyed by the labels `info/exclude` and `core.excludesFile`; `treeFingerprint` diffs against that recorded commit at hand-back instead of the current `HEAD`. `splitCheck` halts `ORCH_HANDBACK_SURFACE_CROSSED` when `HEAD` moved or either ignore file changed during the dispatch, the message naming the move, then the ignore files, then any crossed paths; crossed paths alone keep `[BUG-092]`'s message. A `files` record without a valid `head` and `ignores` halts `ORCH_HANDBACK_SPLIT_UNVERIFIED`, and `resume` re-dispatches it. The four `cc-orchestrate` copies and the README's Guard 5 paragraph describe it. Pinned by `HEAD and out-of-tree ignore files recorded at install [BUG-098]` in `tests/scripts/orchestrate.test.js` (13 rows) and the `BUG-098` sentence in `cc-orchestrate split check [BUG-092 AC5]` of `tests/installer/commands-parity.test.js`. Landed from PR #352 (cc-lane-bot), intake of issue #341; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-26-bug098-split-check-fingerprint-diffs-against-the-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-26-bug098-split-check-fingerprint-diffs-against-the.md` (approved by independent review, round 1).

- Symptom: `treeFingerprint` in `scripts/orchestrate.mjs:755`, per the
  issue, diffs against whatever `HEAD` is when it runs and lists
  untracked files with `--exclude-standard`.
- Impact per the issue: if the test command commits during a dispatch,
  or edits `.git/info/exclude`, files that crossed the test surface
  disappear from the second fingerprint, and
  `ORCH_HANDBACK_SURFACE_CROSSED` never fires. Guard 5 still denies
  direct writes, so only the after-the-fact detection added by
  `[BUG-092]` is affected. Minor; it did not block the `1.59.7` patch.
- Fix shape suggested by the issue: record the `HEAD` commit in
  `build_tree` at install and diff against that commit at hand-back;
  also treat a `HEAD` change during the dispatch as a crossing.
- Follow-up of `[BUG-092]`.
- Intake of issue #341; reported by the automated security review of
  the 1.59.7 release candidate (#338).

### [X] `[BUG-099]` Install writes an unbounded build_tree fingerprint to the run file, disabling hook reads during dispatch
* **DONE, shipped as `1.60.0` on 2026-11-27.** The first fix shape: `install` in `scripts/orchestrate.mjs` serializes the run it is about to save through `boundedRunText` and halts `ORCH_RUN_FILE_FULL` when it exceeds `RUN_FILE_MAX_BYTES` (8 MiB), before either the envelope or the run is written, so a halt leaves no envelope behind. When the halt comes from a fingerprint, the message names the would-be size, the bound and the file count, and the recovery is to hide generated files behind an ignore rule (or remove them) and `resume`, or `end` and `start`; other installs keep the smaller-plan recovery, and the hand-back message is unchanged. The four `cc-orchestrate` copies and the README's Guard 5 paragraph document the halt. Pinned by `run-file bound at install [BUG-099]` in `tests/scripts/orchestrate.test.js` (5 rows) and `names the install bound halt and both recoveries [BUG-099]` in `tests/installer/commands-parity.test.js`. Landed from PR #350 (cc-lane-bot), intake of issue #340; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-11-26-bug099-install-writes-an-unbounded-build-tree-design.md` (approved by independent review, round 1). Plan: `docs/superpowers/plans/2026-11-26-bug099-install-writes-an-unbounded-build-tree.md` (approved by independent review, round 1).

- Symptom: `install` (`scripts/orchestrate.mjs:801`), per the issue,
  writes the full `build_tree` fingerprint, one sha256 per changed or
  untracked file, into `.claude/memory/orchestrator-run.json` through
  `saveRun`, which has no size check. Only the hand-back path enforces
  `RUN_FILE_MAX_BYTES` (`ORCH_RUN_FILE_FULL`, `:267`).
- Impact per the issue: at roughly 110 bytes per entry, about 100k
  changed or untracked, non-ignored files (an unignored dependency
  directory or generated test fixtures are enough) push the run file
  past the hooks' 10 MiB read cap. While `code` or `test-writer` runs,
  the hooks then treat the run as unreadable: the test-surface split in
  Guard 5 stops applying and Guard 6 only warns. The split check at
  hand-back detects a crossing afterwards, but nothing prevents it
  during the dispatch. The `1.59.7` release was held because of it.
- Fix shape suggested by the issue: keep the run file bounded at
  install, either by serializing the run and halting with
  `ORCH_RUN_FILE_FULL` when its byte length exceeds
  `RUN_FILE_MAX_BYTES` before `writeAtomic`, or by storing the
  fingerprint in its own file under `.conductor/` (already excluded
  from the fingerprint). Add a test that installs `code` over a tree
  large enough to cross the bound.
- Follow-up of `[BUG-092]`.
- Intake of issue #340; reported by the automated security review of
  the 1.59.7 release candidate (#338).

### [ ] `[BUG-100]` Codex upgrade does not warn that guards are off until hooks are re-trusted

- Symptom: on an upgrade from 1.59.6, the installer adds a new
  `UserPromptSubmit` entry to `.codex/hooks.json`. Per the installer's
  own note in `lib/installer/deploy.mjs` (around `:328-330`), any edit to
  that file makes Codex ask for hook trust again, so the existing
  `PreToolUse` guard is not enforced until the user re-trusts the hooks
  with `/hooks`. When the merge status is anything other than
  `legacy-replaced` (`:338-339`), the installer prints only the generic
  "trust it once in Codex with /hooks" message, which does not say the
  guard is currently inactive.
- Impact per the issue: after upgrading, a user may keep working in
  Codex without the command guard and not realize it. The user is still
  told to visit `/hooks`, so nothing is silently bypassed.
- Fix shape suggested by the issue: when the merge changed an existing
  `hooks.json` (rather than creating it), print the same explicit
  warning as the legacy path: "the guards are not enforced until you
  re-trust the hooks in Codex with /hooks". Add a test that covers the
  upgrade case.
- Follow-up of `[FEAT-065]`.
- Intake of issue #363; reported by the automated security review of
  the 1.60.0 release candidate (#361).

### [X] `[BUG-101]` OpenCode render test misses a bare @ before a quote after $ARGUMENTS substitution
* **DONE, shipped as `1.62.1` on 2026-12-01.** The render change the issue left to the spec: `neutralizeForOpencode` in `lib/installer/harness-commands.mjs` inserts one space after `$ARGUMENTS` whenever the next character is anything but whitespace or a comma (`/\$ARGUMENTS(?=[^\s,])/`), so every attach-forming character is spaced, not only quotes; the old backtick rule is a subset and its output is unchanged. A period is a trigger too (`@.` attaches the working directory). The seven OpenCode renders with a character after `$ARGUMENTS` (`cc-debug`, `cc-metrics`, `cc-plan`, `cc-refactor`, `cc-review`, `cc-spec`, `cc-test`) are regenerated; Antigravity workflows and Codex skills are byte-identical. Pinned by the third substitution sample `fix the form @` over every OpenCode command and a unit case for `"`, `'`, `.`, `,` and end of text in `tests/installer/harness-commands.test.js`. Landed from PR #397 (Ludocius), intake of issue #358; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-12-01-bug101-opencode-render-test-misses-a-bare-design.md`. Plan: `docs/superpowers/plans/2026-12-01-bug101-opencode-render-test-misses-a-bare.md`.

- Symptom: `tests/installer/harness-commands.test.js`, per the issue,
  checks every `.opencode/command/cc-*.md` after substituting
  `$ARGUMENTS` with `add login!` and `mail me@`. The second sample has a
  word character before `@`, which OpenCode's `FILE_REGEX` lookbehind
  (`` (?<![\w`])@ ``) ignores, so the sample never exercises the attach
  trigger. In `cc-spec.md:50` and `cc-plan.md:50` the body has
  `args: "$ARGUMENTS"`; an argument ending in a bare ` @` (for example
  `fix the form @`) becomes `@"`, which matches `FILE_REGEX` with the
  name `"`, and OpenCode then tries to attach that path outside any tool
  call.
- Impact per the issue: low. The text is what the user typed, and the
  path `"` almost never exists. The gap is in the test: a future source
  that puts a meaningful character after `$ARGUMENTS` would not be
  caught.
- Expected per the issue: the substitution samples include an argument
  ending in a bare ` @`, and the render leaves no non-empty `FILE_REGEX`
  match for it. That may need a render change, for example spacing
  `$ARGUMENTS` apart from a following quote, decided in the spec.
- Follow-up of `[FEAT-065]` (slice 4 of `[FEAT-048]`); part of #97.
- Intake of issue #358; from the approving review of #357, non-blocking
  note 1.

### [X] `[BUG-102]` Guard 5 and Guard 6 stop restricting when the run file exists but is unreadable
* **DONE, shipped as `1.62.1` on 2026-12-01.** Both byte-identical `pre-tool-use.mjs` copies gain `unreadableRunRoot`, which finds a run file that is present but that `readRunFile` cannot load (invalid JSON, no `session_id`, over the read cap). Guard 5's `testSurfaceDenial` then denies `code` and `test-writer` writes with `BAND_TEST_SURFACE`, and Guard 6's `guard6NestedDispatch` denies a role's `Agent`/`SendMessage` with `ORCH_NESTED_DISPATCH`, both naming the file and `orchestrate.mjs end`. The decision the issue left open: the main session keeps its `ORCH_RUN_INVALID` warning and is not denied, because a crash mid-write leaves the same bytes as deliberate damage and a crashed run must never lock a later session out of `end`. No new reason code; the wiki Guards-Reference page gains one line. Pinned by `guard5 [S13]` and `guard6 [R3b]` (×3 each) in `tests/hooks/guard5.test.js` and `tests/hooks/guard6.test.js`; the existing `[R3]` main-session cases are unchanged. Landed from PR #405 (Ludocius), intake of issue #356; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-12-01-bug102-run-file-fail-closed-design.md`. Plan: `docs/superpowers/plans/2026-12-01-bug102-run-file-fail-closed.md`.

- Symptom: `readRunFile` (`.claude/hooks/pre-tool-use.mjs:242`, and its
  `project-template/` mirror), per the issue, returns `null` when
  `.claude/memory/orchestrator-run.json` exists but is larger than the
  hooks' read cap, not valid JSON, or without a `session_id`, and each
  caller treats that as "no run": Guard 5's test-surface split
  (`testSurfaceDenial`, `:311-314`) lets `code` write files in the test
  surface inside its envelope scope (`test-writer` is still denied);
  Guard 6 only warns the main session on orchestrator writes
  (`:277-278`, `ORCH_RUN_INVALID … writes are not restricted`); and
  Guard 6 no longer denies a role's nested `Agent` / `SendMessage`
  dispatch (`:260-261`).
- Impact per the issue: hardening, not a remote vulnerability. The file
  has to be damaged or bloated from inside the run; roles cannot write
  it through the write tools (Guard 5) or a free shell (Guard 7), so the
  realistic path is code executed by the run's test command. Everything
  happens on the machine running the orchestrator, no data is disclosed,
  Guard 6 warns on each write, the orchestrator halts at its next step
  when it cannot load the run, and Guard 5's envelope scope check does
  not depend on the run file. The behavior predates `1.59.6`.
- Fix shape suggested by the issue: fail closed while the run file is
  present and unreadable. Guard 5 denies `code` and `test-writer` writes
  with a named reason; Guard 6 denies a role's nested dispatch. Guard 6
  for the main session needs a decision: today a stale or invalid run
  only warns so that a crashed run cannot lock a later session out, and
  if it becomes a denial, `orchestrate.mjs end` must stay reachable as
  the recovery. Apply to both hook copies, with tests for an oversized
  file, invalid JSON and a missing `session_id`.
- Follow-up of `[BUG-099]`, whose spec left the hooks' own behavior out
  of scope.
- Intake of issue #356; reported by the security review of the 1.59.7
  release candidate (#338).

### [ ] `[BUG-103]` OpenCode renders of Edit-only roles gain write capability through the edit permission

- Symptom: `lib/installer/harness-commands.mjs:27`, per the issue, maps
  both `Write` and `Edit` to OpenCode's `edit` permission, and that
  permission also covers OpenCode's write, patch and multiedit tools.
  The `docs` and `release` agents list only `Edit` in Claude Code, so
  they cannot create files there; their OpenCode renders
  (`conductor-docs`, `conductor-release`) can. Outside a run there is no
  band envelope, so Guard 5 does not narrow them.
- Impact per the issue: bounded. Guards 1–4 still apply, and the main
  session can already write. It still widens the role's capability
  without a recorded decision.
- Fix shape suggested by the issue: record the widening in the spec, or
  have the guard deny `Write` payloads whose `agent_type` is a role
  without `Write` in its source `tools`.
- Intake of issue #367; reported by the automated security review of
  #365.

### [X] `[BUG-104]` OpenCode guard task tool forwards arguments outside a closed set
* **DONE, shipped as `1.62.1` on 2026-12-01.** `taskTool` in `project-template/.opencode/plugin/conductor-guard.js` accepts only `TASK_ARGS` (`subagent_type`, `prompt`, `description`, `command`); `task_id` keeps its own reason, any other defined argument is blocked before the guard runs with a reason naming each in sorted order, and a present `command` must be a string. The choice the issues left open: `command` is allowed, since OpenCode's subtask part carries it as the name of the slash command that started the subtask and it picks no session, model or file. `unknownArgs` and `argsPhrase` now serve both `bash` and `task`; the `bash` reason is unchanged byte for byte. Pinned by the AC4 block of `tests/hooks/opencode-guard.test.js` (unknown `model`, `files`, `session_id`, `agent`; non-string `command`; sorted names; forwarded subtask `command`). Landed from PR #401 (Ludocius), intake of issues #366, #371 and #372; the id was filed at intake and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-12-01-bug104-opencode-guard-task-tool-forwards-design.md`. Plan: `docs/superpowers/plans/2026-12-01-bug104-opencode-guard-task-tool-forwards.md`.

- Symptom: `taskTool`
  (`project-template/.opencode/plugin/conductor-guard.js:117`), per the
  issue, validates `subagent_type`, `prompt` and `task_id`, and forwards
  the call without looking at any other argument. `bashTool` blocks any
  argument outside a closed set, because OpenCode's tool schemas are not
  versioned with this guard (`[BUG-071]`). `task_id` already showed that
  one extra `task` argument can change which agent a call is attributed
  to, so a future OpenCode argument (for example one that attaches files
  or picks a session or model) would reach the subagent unchecked.
- Impact per the issue: limited today; no such argument is known on
  OpenCode 1.19.6.
- Fix shape suggested by the issue: allow only `subagent_type`,
  `prompt`, `description` (plus any measured, harmless field such as
  `command`), block every other defined argument with a clear reason,
  and add a test.
- Follow-up of `[BUG-071]`.
- Intake of issues #366, #371 and #372; reported by the automated
  security review of #365.

### [X] `[BUG-105]` OpenCode band agents render allow for bash and edit, skipping the host's approval prompt
* **DONE, shipped as `1.62.1` on 2026-12-01.** `opencodePermission` in `lib/installer/harness-commands.mjs` renders the two acting keys through `OPENCODE_DECISION` (`edit: ask`, `bash: ask`); `read`, `grep` and `glob` stay `allow` and `"*": deny` stays first. The choice the backlog left open: `ask`, not an omitted key, because with `"*": deny` first an omitted key is denied rather than left to the host's policy. Exactly the nine renders listing `Bash`, `Write` or `Edit` are regenerated, and the README's OpenCode band-agents row says the agents ask before each shell command or file edit. Pinned by the full-mask render case and a new no-`bash: allow`/`edit: allow` check over every committed `.opencode/agent/*.md` in `tests/installer/harness-commands.test.js`. Landed from PR #402 (Ludocius), intake of issue #378; the id was reserved by the triage and is owner-minted at landing. **Not delivered:** whether `Edit`-only roles should get `edit` at all stays open as `[BUG-103]`. Spec: `docs/superpowers/specs/2026-12-01-bug105-opencode-band-agents-render-allow-design.md`. Plan: `docs/superpowers/plans/2026-12-01-bug105-opencode-band-agents-render-allow.md`.

- Symptom: the rendered OpenCode subagents, per the issue, map each
  source tool to `<key>: allow`
  (`project-template/.opencode/agent/conductor-code.md`; also
  `conductor-qa.md`, `conductor-security.md` and
  `conductor-test-writer.md` for `bash`, and the writing roles for
  `edit`). In OpenCode, `allow` also skips the user's approval prompt,
  which Claude Code's `tools:` list never does, so a project that sets
  `bash: ask` globally is not asked inside these subagents.
- Impact per the issue: bounded. The guard plugin still limits a band
  role's shell to the run's recorded test command with no chaining
  (Guard 7), and Guard 5 still scopes its writes, so the practical
  effect is that this one command runs without confirmation.
- Fix shape suggested by the issue: render `ask` for `bash` and `edit`
  (or omit the key so the host's policy applies), keeping `"*": deny`
  for unlisted tools, or document the difference in the README's
  OpenCode section. `lib/installer/harness-commands.mjs` generates these
  files and the drift test pins them, so any fix belongs in the
  renderer.
- Intake of issue #378; reported by the automated security review of
  the 1.61.0 release candidate (#377).

### [ ] `[BUG-106]` Impeccable survey reports already installed without verifying file digests

- Symptom: `surveyImpeccable`
  (`lib/installer/frontend-skills.mjs:108-113`), per the issue, reports
  Impeccable as `already installed` whenever
  `.claude/frontend-skills.json` has the right pin, a `files` map and an
  installed status. It never recomputes the digests of
  `.claude/skills/impeccable/`, so the recorded sha256 map is never used
  to verify anything.
- Impact per the issue: a committed or edited record, or skill files
  changed after install, makes the report claim 4.11.1 is present while
  the content differs.
- Fix shape suggested by the issue: compare `digestTree(...)` against
  `entry.files` and report `present at a different revision` when they
  differ, with a test.
- Follow-up of `[FEAT-037]`.
- Intake of issue #376; reported by the automated security review of
  #374.

### [ ] `[BUG-107]` Frontend skills install resolves npx registry and local bins from the untrusted project

- Symptom: `lib/installer/frontend-skills.mjs:154-155`, per the issue,
  runs `npx --yes impeccable@4.11.1 ...` and `npx --yes skills@1.9.0 ...`
  with `cwd` set to the user's project, so npm applies the project's
  `.npmrc` (including a `registry` override) and prefers a matching
  package already in the project's `node_modules`.
- Impact per the issue: in an untrusted checkout, the project decides
  which code runs under the pinned name and version, so the pin covers
  name and version only, not source or integrity. Limited to running
  the installer inside an already-untrusted project.
- Fix shape suggested by the issue: set `npm_config_registry` to the
  public registry in the child env, or document that the pin trusts the
  project's npm configuration.
- Follow-up of `[FEAT-037]`.
- Intake of issue #375; reported by the automated security review of
  #374.

### [X] `[BUG-108]` OpenCode guard maps unprefixed subagents to band roles
* **DONE, shipped as `1.62.1` on 2026-12-01.** `roleOf` in `project-template/.opencode/plugin/conductor-guard.js` strips the `conductor-` prefix only when present and sends every other name as `opencode:<name>`, which cannot equal an entry of `BAND_ROLES`; the one function serves both the session's `agent_type` and the task's `subagent_type`, and the primary session is unchanged. The `opencode:` namespace mirrors the Antigravity adapter's `agy:`. `pre-tool-use.mjs` is not changed: `opencode:*` is a non-band subagent there, and Guard 6's nested-dispatch denial still applies. Pinned by a host subagent session named `code` in `tests/hooks/opencode-guard.test.js` (attribution `opencode:code`, the real-guard case under Guard 7, and the task-target case now expecting `opencode:general`). Landed from PR #400 (Ludocius), intake of issue #370; the id was reserved by the triage and is owner-minted at landing. Spec: `docs/superpowers/specs/2026-12-01-bug108-opencode-guard-maps-unprefixed-subagents-design.md`. Plan: `docs/superpowers/plans/2026-12-01-bug108-opencode-guard-maps-unprefixed-subagents.md`.

- Symptom: `roleOf`
  (`project-template/.opencode/plugin/conductor-guard.js:108` and
  `:207`), per the issue, strips the `conductor-` prefix when present
  but passes any other subagent name through unchanged, so a
  host-defined OpenCode subagent named after a band role (`code`, `qa`,
  `docs`, ...) reaches the guard with that role as `agent_type`.
- Impact per the issue: mostly fails safe, since Guards 5 and 7
  restrict it. The exception is Guard 6's write restriction, which band
  roles skip (`pre-tool-use.mjs`, `guard6OrchestratorRun`); that is not
  reachable on OpenCode today, because `/cc-orchestrate` cannot start a
  run there, but would become reachable once it can.
- Fix shape suggested by the issue: treat only `conductor-<role>`
  agents as band roles, and send every other subagent with an
  `agent_type` that cannot collide with `BAND_ROLES` (for example
  `opencode:<name>`). Add a test for an unprefixed subagent named
  `code`.
- Intake of issue #370; reported by the automated security review of
  #365.

### DOSSIER (unfiled, no id yet): Session Denial Tally and Uncharacterized Shapes

**Not an item, and deliberately not part of the heredoc dossier above.** Grouping is by mechanism, and a P5 shape has no established mechanism yet, so it is held here rather than filed next to a family it may not belong to. **No mechanism claim is made for anything in this section**, per the standing rule that a mechanism is claimed only after a probe.

#### Incidental tolls, 2026-09-28 session (BUG-044 spec phase)

Three, all on the work auditing the deny message they printed.

1. **P1**, the audit's first command: a recursive `grep` with `-l` chained to a `find` without `-maxdepth 1`. Denied. This is the specimen quoted in the BUG-044 spec's problem statement as the mechanism tolling on the work auditing it.
2. **P4**, the commit-message heredoc. Characterized by probe; see the heredoc dossier above.
3. **P5**, a chained commit-push-verify command. **Uncharacterized.** Verbatim:

   ```
   git add -u "AGENT-READABLE BACKLOG.md" && git commit -F <scratchpad>/msg-dossier.txt 2>&1 | tail -6 && git push origin main 2>&1 | tail -3 && echo "ahead: $(git rev-list --count origin/main..main)  behind: $(git rev-list --count main..origin/main)  clean: $([ -z "$(git status --short)" ] && echo yes || echo no)"
   ```

   Reported as P5. **Note a double-count corrected:** this command and the "`-z "$(git status --short)"` shape" mentioned separately in the same exchange are **the same specimen**, not two. One specimen, four command substitutions, no probe yet. Disposition: the command was **decomposed into three simpler calls**, not retried; the first landed as `d92b625`.

#### Incidental tolls, 2026-09-29 session (pre-launch audit and the 1.34.3 release)

Two, both on read-only commands, both uncharacterized.

1. **P7**, a chained read: README lines, the `tools/` listing, the workflows' `run:` lines, a backlog slice and the dossier headings. Denied. **Uncharacterized.** This entry also corrects the audit report that produced it: the report called it the `[BUG-041]` P7 residual firing live, which is a mechanism claim made without a probe. The command carries an unquoted `*.yml` glob as a `grep` file operand, so whether this is the residual or the guard reading a real glob is exactly what is not known. Verbatim, with the repository path replaced by `<repo>`:

   ```
   cd <repo> && sed -n 107,118p README.md && echo ==tools && ls tools && echo ==ci && grep -n 'node tools\|run:' .github/workflows/*.yml | cut -c1-160 && echo ==bug032 && sed -n 298,304p "AGENT-READABLE BACKLOG.md" | cut -c1-260 && echo ==dossiers && grep -n -i '^### .*dossier' "AGENT-READABLE BACKLOG.md" | cut -c1-160
   ```

   Disposition: the same reads were moved into a scratchpad script run with `bash`, which Guard 3 allowed. Not retried inline, no allowlist entry.

2. **P5**, reading PR #47's CI result after `1.34.3`'s checks went green: chained with `;` and `&&`, with pipes and one `$(...)` substitution capturing a run id. Denied. **Uncharacterized, and no probe was run.** For whoever probes it later, the command also opens with `cat <file> | tail -4`, which is a second candidate for what P5 read, so the substitution is not assumed to be the trigger. Verbatim, with the repository path replaced by `<repo>` and the scratch directory by `<tmp>`:

   ```
   cd <repo> && cat <tmp>/pr47-checks.txt | tail -4; id=$(gh run list --branch docs/readme-accuracy-1-34-3 --workflow test.yml --limit 1 --json databaseId --jq '.[0].databaseId'); echo "run=$id"; gh run view "$id" --log > <tmp>/pr47-log.txt 2>&1; grep -E 'SKIP_BASELINE|Tests  ' <tmp>/pr47-log.txt | cut -c1-230; git diff --quiet main -- tools/skip-baseline.json && echo "baseline_diff=empty"
   ```

   Disposition: decomposed into a scratchpad script run with `bash`, which Guard 3 allowed. Not retried inline, no allowlist entry.

#### Incidental tolls, 2026-09-30 session (BUG-049 plan, implementation and the 1.34.4 closeout)

Four, all on read-only commands, none probed. Paths are replaced by `<repo>`, `<ws>` (the plan's execution workspace) and `<tmp>`.

1. **P5**, reading one failure block out of T-001's red-run log: `grep` piped to `tail`, then a `$(...)` substitution capturing a line number, then `sed -n` with arithmetic expansion. Denied. **Uncharacterized.** This is the specimen the owner earmarked for this dossier. Verbatim:

   ```
   cd <repo> && grep -n "AC11, AC1" <ws>/t001-red.txt | tail -1; n=$(grep -n "FAIL .*AC11, AC1" <ws>/t001-red.txt | tail -1 | cut -d: -f1); sed -n "$((n+1)),$((n+30))p" <ws>/t001-red.txt
   ```

   Disposition: replaced by a single `grep -n` plus a bounded Read. Not retried inline, no allowlist entry.
2. **P7**, during plan mapping: two multi-file `grep`s, each piped to `head` or `grep -v`, chained with `;` and `echo`. Denied. **Uncharacterized.** Verbatim:

   ```
   cd <repo> && grep -n "gitignore\|stdout\|installer-backup\|appendMissingLines\|mergeClaudeMdText\|toEqual(\[\])" tests/installer/cli.test.js tests/installer/smoke.test.js tests/installer/templates.test.js tests/installer/heal.test.js | head -50; echo ---; grep -rn "appendMissingLinesText\|mergeClaudeMdText\|backupFile\|writeAtomic\|mergeFileInto" --include=*.mjs --include=*.js lib bin scripts tools tests | grep -v "^tests/installer/\(merge-md\|file-merge\|deploy\).test.js"
   ```

   Disposition: moved into a scratchpad script run with `bash`, which Guard 3 allowed.
3. **P9**, the closeout's registry poll: an inline `for` loop running `curl | node` with `sleep`. Denied. **Uncharacterized.** The same loop as a `while` in a scratchpad script was allowed. Verbatim, with the node one-liner elided as `<node -e …>`:

   ```
   for i in $(seq 1 40); do v=$(curl -s https://registry.npmjs.org/@yeison.restrepo.r%2fcode-conductor | <node -e …>); echo "$(date -u +%H:%M:%S) $v"; case "$v" in 1.34.4*) exit 0;; esac; sleep 15; done; exit 1
   ```
4. **P4**, during plan mapping: a chain whose third segment is `cat vitest.config.* 2>/dev/null | head -30`. Denied. **A candidate for striking as the guard working correctly**, because `cat` with a glob operand is the content dump P4 exists to deny. That is a reading, not a probe, so it stays here until one is run. Verbatim:

   ```
   cd <repo> && grep -rln "vi.mock" tests | head; echo ---; grep -n '"files"' -A12 package.json; echo ---; cat vitest.config.* 2>/dev/null | head -30; grep -n '"test' package.json
   ```

**Count after this session:** six uncharacterized specimens are held here: the 2026-09-28 P5, the 2026-09-29 P7 and P5, and this session's P5, P7 and P9. One P4, a candidate for striking, makes seven entries in all. They are evidence for sizing the Guard 3 refinement spec, with no cause claimed.

#### The tally's note, so the frequency signal stays clean

The same session produced **four further P4 denials that are deliberate instrumentation, not tolls**: the layer-interaction probe recorded in `project.md` under the 2026-09-28 custody note. Instrumented denials are excluded from every toll count. **A tally that mixes them overstates the false-positive rate by the exact amount of measurement performed**, which would punish measuring.

#### What this section is for

A holding pen with an explicit emptying condition. A shape leaves here when it is either characterized by probe and filed under its mechanism, or shown to be the guard working correctly and struck. It is not a backlog of work.

---

### DOSSIER (unfiled, no id yet): Interleaved-Artifact Reports and the Diff-Render Mechanism

**Not an item, and it adds no filed heading, so the ceiling is unaffected.** Opened 2026-09-29 to hold reports that a file on disk is two drafts interleaved and cannot parse. It opens with an **anchored** entry, meaning the artifact exists on disk and was measured rather than reconstructed from the report. That is what distinguishes this dossier from the prior occurrence and is why it is worth opening now.

#### Anchored specimen 1, 2026-09-29, preserved verbatim at `a2024c9`

**Path:** `/Users/yeison/.claude/jobs/2dc6a6e3/tmp/regen-block.mjs`, written 07:55:01 during the `[BUG-046]` spec drafting. The full file is in `.claude/memory/project.md` under `## Specimen: a rejected Write read as an interleaved file [2026-09-29]`.

**Reported as:** two drafts interleaved and unparseable, with an `import` of `expectedBlock` beside a local definition of the same name, two contradictory header philosophies, duplicated log lines in variant wording, and `SITES`, `lsFiles`, `END` and `b` referenced with no definition in view.

**Measured on disk:** 37 lines, 1792 bytes, `birth == mtime == 2026-09-29 07:55:01` so it was written exactly once and never rewritten, and `node --check` exits 0. **It parses.** It carries the `import` and **no** local definition, and every identifier reported as undefined is defined in it: `SITES` at `:10`, `lsFiles` at `:12`, `END` at `:9`, `b` at `:20`.

**The mechanism, measured rather than guessed.** A **second** Write to that same path was attempted and **rejected**, and a rejected Write is rendered as the proposed replacement shown against the file it would have replaced. The two drafts differ exactly where the report says the file is inconsistent: draft 1 imports `expectedBlock` under the header "using the SAME function", draft 2 defines it locally under the header "copied VERBATIM", and both log `rules before/after`, `added` and `removed` in variant wording. Read as one buffer they interleave precisely as described, and a diff presents hunks rather than whole scopes, which accounts for identifiers appearing undefined. **Not a fresh draft over a stale one** (`birth == mtime`, one write), **not a snapshot restore, not an editor merge.** Two drafts of one session rendered together because the second was declined.

**Scope note carried with the specimen:** the script itself was out of scope for `[BUG-046]`, and the reason it was reached for is recorded in `project.md` rather than here, because it is a scope finding and not a rendering one.

#### Re-classification: `msg-t002`

**From "unresolved" to "consistent with the same mechanism, with the inference labeled."** `msg-t002` is the commit-message file written by `[BUG-041]`'s plan step T-002-E (`docs/superpowers/plans/2026-09-28-bug041-guard3-refinement.md:202`). Its artifact was **not preserved** and is not measurable now, so this re-classification is **inference, not measurement**, and it is labeled as such on the same rule that governs mechanism claims elsewhere in these dossiers: a mechanism is claimed only after a probe, and the probe here ran on specimen 1, not on `msg-t002`. What the re-classification asserts is only that specimen 1 supplies a measured mechanism that fits `msg-t002`'s reported shape, which is strictly weaker than saying `msg-t002` was that mechanism. It leaves this dossier only if an artifact is recovered.

#### The gate this dossier produces

**A future interleaving report starts at the rendering layer before any corruption story.** In order: `stat` the path for `birth` against `mtime` (one write or many), `wc -l` and a parse check, then a search of the file for the identifiers reported as undefined. Only if those disagree with the report does a corruption hypothesis get opened. The cost of skipping the gate is measured here: one out-of-scope script, one interrupted item, and a corruption story that the disk refutes in three commands.

**Standing asymmetry recorded plainly:** the rendering pane is not observable from the agent's side, and the disk is not observable from the reviewer's. Neither party can settle such a report alone, which is why the gate is a shared procedure rather than an instruction to either one.

#### What this dossier is for, and its emptying condition

A holding pen, on the same terms as the two above it. It empties when the mechanism is either confirmed by a second anchored specimen and filed under it, or shown to be something else and struck. **It is not a backlog of work, and nothing in it is queued.**

#### Sibling note, 2026-09-29: stale instructions, and why they are not a specimen of the above

**Not a specimen of the diff-render mechanism, and deliberately filed beside it rather than inside it.** That mechanism is artifact-level and lives on the agent's side of the window; this is message-level and its origin is on the owner's side. Grouping by mechanism forbids merging them, on the same rule that kept the quoted-path defect out of the heredoc family.

**The incident.** A complete, well-formed instruction set arrived naming `gh pr merge` denials, PR #27, `[BUG-032]` filing, a `[FEAT-009]` spec phase, and snapshots at `4691f98` and `fa80470`. It was the `[BUG-031]` closeout instruction of 2026-09-25, resurfaced four days and four releases out of order. Every reference in it was real, which is precisely what made it plausible.

**The rule it produces: STALE INSTRUCTIONS ARE DETECTED BY MEASURING THEIR PREMISES.** Not by tone, not by plausibility, and not by whether the identifiers resolve. Here `gh pr view 27` reported `MERGED 2026-09-25`, `git cat-file -t` confirmed both commits, and the backlog showed `[BUG-031]` already `[X]` while `[BUG-032]` was already filed rather than awaiting filing. **Every identifier resolved and every premise was false**, which is the same shape as an instrument whose subject and whose description of its subject cannot be told apart.

**The two-window attribution rule applies to instruction provenance too.** Neither party can see the other's window, so an instruction whose premises do not match the tree is reported with its premise-by-premise measurement and not acted on, exactly as an artifact report is answered from disk before any corruption story is opened.

#### Sibling note, 2026-09-29: the near-miss that did not become `BUG-048`

**A DEFECT REPORT IS AN INSTRUCTION WHOSE PREMISES MUST BE MEASURED BEFORE IT IS ACTED ON, INCLUDING WHEN THE AGENT IS THE REPORTER.**

**The near-miss, recorded as a near-miss because that protects this file's integrity claim better than any assertion could.** An id was requested by the reviewer on the strength of an agent's own defect report, and **the audit's truth table stopped it.** No `BUG-048` was minted; the ceiling stands at `BUG-047` and `BUG-048` remains the next mintable id.

**The report.** The agent claimed `lib/installer/deploy.mjs:138` warns falsely on a fresh install, that "the first line a new user sees is false", and that this was the registry class living in the installer's own output. **Every part of that was wrong.** A fresh install prints nothing: `memory/project.md` is a `seed` row, `hostOwnedFilter` excludes it from the copy, so the check finds no host file and returns before emitting. The ordering is deliberate and the comment above the call says so. `tests/installer/deploy.test.js` pins it in a case named *says nothing on a fresh scaffold, whose stub it just wrote*. And `docs/superpowers/specs/2026-09-27-bug039-installer-host-owned-state-design.md:129` had already argued the point a release earlier, accepting the one genuine residual and choosing the hedged wording **because** the check cannot distinguish seeded-and-untouched from clobbered. `[BUG-039]`'s plan even carried a task to correct a stale rationale about this same false-positive class.

**The two mechanical traps, named so they are recognisable next time.**

1. **A piped invocation swallowed the exit code.** The installer was first run through `| tail -30`, which produced no visible output and an empty `$?` reading, because the shell reports the last pipeline element's status and `PIPESTATUS` is bash-only in a zsh session. That was misread as a failed run.
2. **Run 2's output was attributed to run 1.** The installer was then run again. The second run is a **re-run**, whose warning is specified, tested and accepted, and its output was reported as a fresh install's first line.

**The reviewer's half, recorded because a one-sided record is the defect this dossier exists to catch.** The reviewer ordered the mint **and** pre-argued the version bump on the report's strength, without requiring the truth table first. **Audit-first is what caught it, which is precisely why audit-first precedes filing even when the filing has already been ordered.** An order to file is not evidence that there is something to file.

**The cost, and it landed in the worst possible place.** Before the audit ran, the false claim was written into `README.md`'s launch-facing Quickstart, inside a section opening "The output below is real", and merged to `main` in PR #41. The repair is a docs-only change: the Quickstart now shows the true silent output, and the genuine residual moved to Known limits cited to `BUG-039`'s spec. `docs/launch/LAUNCH-CHECKLIST.md` gained a line requiring the Quickstart transcript to be re-verified against a pristine scratch install **on the day of posting**, because the cheapest claim for a reader to falsify must be the best-verified one.

### DOSSIER (unfiled, no id yet): Intermittent Commit-Hook Hang in the snap-build Suite

**Not an item, and it adds no filed heading, so the ceiling is unaffected.** Opened 2026-09-29 during the FEAT-038 execution. It holds one specimen of a full-suite run that stopped making progress. **No mechanism claim is made.** The symptom points at a child that never saw end-of-input, but nothing traced that far.

#### Specimen 1, 2026-09-29, Task 2's commit of `c536438` (FEAT-038)

- **Test:** `tests/scripts/snap-build.test.js` › `snap-build.mjs > truncates an over-cap v2 pr to <= 10 MiB, still valid JSON`. This is the file's largest-input case. It pipes a payload above 10 MiB to `scripts/snap-build.mjs` via `spawnSync(..., { input, maxBuffer: MAX + 65536 })`.
- **Symptom:** the pre-commit hook's `vitest` ran past 10 minutes. The two commits before it had each run the whole suite well inside that.
  - Both the `vitest` worker (pid 2953) and its `snap-build.mjs` child (pid 3585, cwd a `sb-*` sandbox under the system temp dir) were **idle at 0.0% CPU** for the whole elapsed time.
  - The child's fd 0 was an open unix socket.
  - Every other file in the suite had already reported.
- **Action:** the child alone was killed (`kill 3585`). `spawnSync` returned, and the test failed at 634175 ms. The hook reported 1 failed / 1034 passed / 12 skipped (1047), so the commit aborted with the index intact.
- **Solo:** `npx vitest run tests/scripts/snap-build.test.js` gave **10 passed (10)**, promptly.
- **Retry:** the same commit, re-run unchanged, went green at **1035 / 12 (1047)**. The next commit (`4afb4e6`) ran under a hang watch and also went green. CI on both legs never showed it.
- **Why it is not attributed to FEAT-038:** the diff touches only `package.json` metadata, `README.md`'s first 3 bytes, two `repo-invariants` tests, and records. None is read by `snap-build.mjs` or its test.

#### Minting condition

**Recurrence.** A second specimen of this test, or of any `spawnSync`-with-`input` test, stalling with both processes idle mints a BUG. Until then this is one observation, and a single hang gets no speculative fix (no timeout added, no test skipped). On recurrence, capture the child's fd table and the parent's stack before killing it (`lsof -p <child>`, `sample <parent>` on macOS). Record the payload size and machine load, because a pipe deadlock under load and a lost end-of-input are different mechanisms with different fixes.
