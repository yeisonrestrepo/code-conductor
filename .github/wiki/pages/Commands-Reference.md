# Commands Reference

All commands are tagged `(Conductor)` in the Claude Code command palette. On Codex they are skills: ask for `cc-spec` instead of typing `/cc-spec` ([Harness Support](Harness-Support#codex-cli)).

## Global Commands (all projects)

| Command | What it does |
|---|---|
| `/cc-checkpoint` | Extract decisions, conventions and debt from the current session; write to `project.md` and `personal.md` with timestamp. Run before `/compact`, after features, after key decisions. |
| `/cc-stack` | Run `detect-stack.mjs` and write detected commands + ruleset into project `CLAUDE.md`. On later sessions asks if anything changed before re-detecting. |
| `/cc-lang [code]` | Switch response language for the session. Codes: `en` `es` `pt` `fr` `de` `it` `zh` `ja` `ko`. Identifiers, filenames and commits stay English. |
| `/cc-compact` | Phase-boundary command. Serializes the current phase's essential state (decisions, pending steps, files touched, constraints) into a single-line SNAP JSON snapshot at `.claude/memory/session-snapshot.json` and, on Node `>= 22.5`, a git-hash-keyed row in the local `.conductor/cache.db`, then prompts you to run `/compact`. Run it at the end of every phase. |

## Project Commands (requires `--project` install)

### Workflow

| Command | What it does |
|---|---|
| `/cc-init` | Initialize or re-sync: detect stack, checkpoint memory, verify hook integrity. |
| `/cc-resume` | Restore full context: project identity, memory, latest spec/plan, git state, stack. Surfaces `[>]` (interrupted) and `[!]` (failed) task markers. |

### Spec-First Pipeline

| Command | What it does |
|---|---|
| `/cc-spec [name] [--delegate] [--analyst] [--ux]` | Search codebase, ask only for missing context, write a full spec, **wait for approval**. With `--delegate`, the `spec` agent writes the file inside an envelope scoped to the spec folder. With `--analyst`, the `analyst` agent first writes a requirements document from the ticket, and only its open questions are asked; naming a complete `*-requirements.md` skips it. With `--ux`, the read-only `ux` agent turns the installed frontend design skills into the spec's `## UX Constraints`. |
| `/cc-plan [--delegate]` | From approved spec: ordered tasks with exact file paths, test list, commit order, risks. Tasks carry `[T-NNN]` IDs with plain ASCII checkboxes. With `--delegate`, the `plan` agent writes the file. |
| `/cc-implement` | Execute tasks with 5-step ritual: grep-locate → single-line read → flip `[>]` → execute → flip `[X]`. Never reads the full plan. Step 4.5: OWASP security scan. Step 6: SQLite cache write. |

### Orchestration

| Command | What it does |
|---|---|
| `/cc-orchestrate <ITEM> [--auto] [--ticket <N\|issue URL>] [--audit-rounds <0-5>] [--security-threshold <low\|moderate\|high\|critical>] [--no-dependency-audit] [--known-failure '<text>']...` | Route one backlog item through Define, Build and Verify with role agents, validated SNAP envelopes, a review loop and human approval gates. With `--unattended` (`[FEAT-054]`), a delegated review stands in for your approval at spec, plan and build. Each `--known-failure` declares a known pre-existing test failure for the run; quote a value that holds a space or a shell character, as in `--known-failure 'tests/x.test.js > suite > title'`. A value must be at least 12 characters and more than one word, or `start` refuses it. See the [Orchestrator Guide](Orchestrator-Guide). |

### Utilities

| Command | What it does |
|---|---|
| `/cc-review [--spec <path> --plan <path>] [file\|dir]` | Three-layer review (Critical / Important / Suggestion) + verdict + auto-fix offer. With `--spec` and `--plan`, the read-only `audit` agent reviews against them and ends in one `VERDICT:` line. |
| `/cc-debug [problem]` | Hypothesis-driven debugging: characterize → hypothesize → investigate → report → fix after confirm. |
| `/cc-refactor [file\|module]` | Diagnose complexity, plan changes, apply one step at a time, verify tests after each. |
| `/cc-test [scope]` | Find coverage gaps, write AAA-pattern tests, run after confirmation, report results. The suite run is the `qa` agent's, which may run only the project's test command. |
| `/cc-docs [scope]` or `/cc-docs --release <ref> [--since <ref>]` | Audit documentation, write inline docs (JSDoc / docstrings / JavaDoc / GoDoc), preview before writing. With `--release`, the `docs` agent reconciles user-facing docs with that shipped release; each changed line cites its source, and the uncommitted diff is the proposal. |
| `/cc-release --init`, `/cc-release <version> [--items <IDs>]` or `/cc-release --handoff <version> [--pr <N>]` | Cut a release from the project's release profile: configure it, let the `release` agent edit exactly the release surface while the profile's checks halt on the first red one, then run the tag, push, publish and writeback steps one confirmation at a time. |
| `/cc-metrics [--dir <path>]` | Read-only report of token and time spend from local session logs, by tool, command, phase, branch, pillar and session, with recommendations that quote their numbers. |
| `/cc-flow` | Print the guard lanes with per-guard pass, deny and ask counts, then the newest 20 hook decisions. The same log drives the flow status line. |

**The `proxy` agent (`[FEAT-009]`).** `--project` also installs `.claude/agents/proxy.md`, a read-only front door the main session can dispatch before core work. It runs on `haiku` with `Read`, `Grep` and `Glob` only, answers a repository lookup itself, and otherwise ends its report in one `INTENT` block (`GOAL`, `CONSTRAINTS`, `CONTEXT`, `ROUTE`) naming the one command that owns the work: `answer`, or one of `/cc-spec`, `/cc-plan`, `/cc-implement`, `/cc-debug`, `/cc-refactor`, `/cc-review`, `/cc-test`, `/cc-docs`, `/cc-orchestrate`. `node .claude/scripts/proxy-intent.mjs check < report` parses the block, prints `PROXY_ROUTE <route> tier=<fast|core>` and exits 0, or exits 1 naming the bad field. The tier is derived from the route (`answer` is `fast`, every command `core`), never claimed by the agent. It is not a band role: no envelope, no gate, no hand-back.

## Walkthrough: diagnosis before surgery with `/cc-debug`

Most AI debugging goes: paste the error, watch the agent grep around, accept whatever fix it lands on. `/cc-debug` replaces that with a method:

```
/cc-debug "checkout total is wrong when a coupon is applied twice"
```

1. **Characterize first.** The agent states the symptom, expected behavior, reproduction steps, frequency, and context, before touching anything.
2. **Hypothesize.** It lists 2 to 4 root-cause hypotheses **ordered by probability** and asks which to investigate first. You stay in control of where the tokens go.
3. **Investigate surgically.** Sub-agents do the digging with grep and `git log`; whole files are never read inline, and raw file contents never flood the main context. For visual or UI bugs, it offers to inspect through Playwright MCP.
4. **Report with evidence.** Root cause at `file:line`, why it happens, what else could be affected, and the exact proposed change.
5. **Fix only after you confirm.** The fix passes an adversarial resilience check (does it introduce a silent failure? a new boundary condition?) before it is applied. Afterward, it suggests the test that would have caught the bug.

The result is a debugging session that reads like an incident write-up, not a casino.

## Language support

| Priority | Source | How to set |
|---|---|---|
| 1 (highest) | Session | `/cc-lang [code]` |
| 2 | Project | `language:` in project `CLAUDE.md` |
| 3 | Personal | `response_language:` in `personal.md` |
| 4 (default) | Global | English |

**Supported codes:** `en` `es` `pt` `fr` `de` `it` `zh` `ja` `ko`

Code identifiers, file names, and commit messages are always English.

## The Ideal Workflow

```
/cc-resume            ← restore context
/cc-spec user-auth    ← write spec, wait for approval
/cc-plan              ← write plan, wait for approval  
/cc-implement         ← execute tasks one at a time
/cc-checkpoint        ← save decisions to memory
/cc-compact           ← snapshot state, then /compact
```

The key idea: **nothing gets built until a human approved what will be built.**
