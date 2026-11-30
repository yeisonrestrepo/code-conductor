# Commands Reference

All commands are tagged `(Conductor)` in the Claude Code command palette.

## Global Commands (all projects)

| Command | What it does |
|---|---|
| `/cc-checkpoint` | Extract decisions, conventions and debt from the current session; write to `project.md` and `personal.md` with timestamp. Run before `/compact`, after features, after key decisions. |
| `/cc-stack` | Run `detect-stack.mjs` and write detected commands + ruleset into project `CLAUDE.md`. On later sessions asks if anything changed before re-detecting. |
| `/cc-lang [code]` | Switch response language for the session. Codes: `en` `es` `pt` `fr` `de` `it` `zh` `ja` `ko`. Identifiers, filenames and commits stay English. |
| `/cc-compact` | Serialize phase state to a SNAP JSON snapshot, then prompt to run `/compact`. Run at phase boundaries. |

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
| `/cc-orchestrate <ITEM> [--auto] [--ticket <N\|URL>] [--audit-rounds <0-5>] [--security-threshold <low\|moderate\|high\|critical>] [--no-dependency-audit] [--unattended] [--known-failure '<text>']...` | Route a backlog item through Define → Build → Verify with role agents. See [Orchestrator Guide](Orchestrator-Guide). |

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
