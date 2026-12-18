# Orchestrator Guide

`/cc-orchestrate` routes one backlog item through **Define → Build → Verify** using seven role agents (`spec`, `plan`, `test-writer`, `code`, `audit`, `security`, `qa`), each boxed by its own scope envelope and guarded by hooks.

Two more Define-band roles run from `/cc-spec`, outside any run, and only when asked. `/cc-spec --analyst` has the `analyst` agent turn the ticket into a requirements document of a fixed shape (`scripts/requirements.mjs check` decides whether one is complete), and `/cc-spec` then asks only its open questions; naming a complete `*-requirements.md` skips the analyst. `/cc-spec --ux` has the read-only `ux` agent read the installed frontend design skills and emit constraints, never code, into the spec's `## UX Constraints` section; with no design skill installed the seat stays closed (`ORCH_UX_NO_SKILLS`).

## Launch

```bash
# Any permission mode works; the review loop needs no launch settings
claude --permission-mode auto
```

Then inside the session:

```
/cc-orchestrate FEAT-123
```

## What happens

### 1. Start

The orchestrator resolves your project's test command and records it in the run file. That exact command, and nothing else, is the only shell access the build roles will have. Resolution order:

1. Package manager's `test` invocation when a root `package.json` has a `test` script (`npm test`, `pnpm test`, `yarn test`, or `bun run test` by lockfile, and `npm test` with none)
2. `detect-stack.mjs` test command (if no `package.json`)
3. Halt with `ORCH_TEST_COMMAND_UNRESOLVED` if neither resolves
4. Halt with `ORCH_TEST_COMMAND_UNSAFE` if the resolved command carries a chaining character, so nothing is recorded that Guard 7 would deny

### 2. Define

| Step | What happens |
|------|-------------|
| Spec | `spec` agent writes the specification |
| Review | `define-review` agent checks against checklist (up to 3 passes, 2 revisions) |
| Approve | **You approve** — the document is shown with the hash `orchestrate.mjs hash spec` prints; `approve spec <path> <sha256>` refuses a stale hash and records `{at, by, path, sha256}` |
| Plan | `plan` agent writes the plan |
| Review | Same review loop |
| Approve | **You approve again** — `approve plan <path> <sha256>` checks the plan's hash (checkboxes read as `[ ]`) and moves the gate to `define_approved` |

Before each approval, the review loop runs: a fresh read-only `define-review` agent checks the document against a declared checklist, its report is saved as a temporary review file, and a fresh dispatch of the author role revises the document from that file; a revision that leaves the document's hash unchanged ends the loop as a failed round. Both documents pause for your explicit approval, shown with their SHA-256 hash and re-hashed immediately before approval, so what you approved is what ships.

### 3. Build

`code` agent dispatched once per plan task, serially. For a task that declares a file in the test surface, a `test-writer` agent goes first and writes that task's tests, which `code` then turns green without editing them. The test surface is the globs of the `- Test files:` line of the project `CLAUDE.md`, `tests/**` when the line is absent; a glob that starts with a wildcard, reaches a reserved folder or overlaps the spec or plan folder halts `start`. For each role:

1. Orchestrator builds a SNAP v3 envelope
2. Validates with `snap-validate --to code`
3. Dispatches the agent
4. Waits for completion
5. Validates the one `SNAP_HANDBACK` line of its hand-back before the next

A wall of prose never reaches your context.

### 4. Verify

| Agent | What it does |
|-------|-------------|
| `audit` | Static code review (read-only, no shell). `VERDICT: RETURN` sends the named files back to a fresh `code` agent and re-audits, up to `--audit-rounds` (default 2); past them, or on `VERDICT: ESCALATE`, the run halts before `qa` |
| `security` | Runs the dependency audit (`npm audit` or `pnpm audit` by lockfile; `not covered` otherwise, or off with `--no-dependency-audit`) and a local scan for credentials and guard-denied `package.json` scripts; it cannot write files and fixes nothing. A finding the change introduces at or above `--security-threshold` (default `high`) is a blocker, and its `VERDICT: RETURN` halts the run before `qa`; a finding already present at the base commit is written only to `.conductor/security-pre-existing.txt`, for you, and never to the run's output or record, so a vulnerability in a released version is not disclosed |

The pre-existing-findings behavior changed 1.48.0: such a finding, a dependency advisory included, no longer blocks the run at any level. After updating an installed project, commit the updated `.claude/scripts/` before the next `start`.
| `qa` | Runs the recorded test command. It cannot write files: its tool mask holds no `Write` or `Edit`, and its envelope holds `tk: X`, so Guard 5 would deny a write as `BAND_READ_ONLY` |

### 5. Report

You receive every hand-back, both approvals, and each review-loop outcome. **Release stays human.**

## Flags

| Flag | Effect |
|------|--------|
| `--auto` | Skip pause between role dispatches. Spec and plan approvals always pause. |
| `--ticket 42` | Bind to a GitHub issue. Fetches once via `gh`, writes snapshot to `.conductor/ticket/<ITEM>.md`. |
| `--audit-rounds <0-5>` | How many times an audit `RETURN` sends work back to `code` (default 2). |
| `--security-threshold <low\|moderate\|high\|critical>` | The lowest severity of a new finding that blocks the run (default `high`). |
| `--no-dependency-audit` | Skip the dependency audit; the local scan still runs. |
| `--unattended` | A delegated review stands in for your approval at spec, plan and build (FEAT-054). Only `start` reads it. |
| `--known-failure '<text>'` | Declare a known pre-existing test failure for the run; repeatable. A value must be at least 12 characters and more than one word. |

More on two of them:

- `--ticket 42` (or an issue URL) binds the run to a GitHub issue. `start` fetches it once through `gh`, halts on a pull request, a closed issue, or an empty or over-65536-byte body, and writes the body into a fenced, hashed snapshot at `.conductor/ticket/<ITEM>.md`, which **only the spec role reads, as untrusted requirement input**. After release, the owner runs `node .claude/scripts/ticket.mjs writeback <ITEM> --version <v> --pr <N|url> [--changelog <file>] [--close]`, which posts one outcome comment to the bound issue, never twice for the same version, and closes it only with `--close`.
- `- Role models: default` in the project `CLAUDE.md` puts each role on the model its profile ships as `default-model:` (`opus` for `spec`, `plan`, `audit`, `security` and the `define-review` reviewer, `sonnet` for `code`, `haiku` for `qa`), so the auditor reviews on another model than the author. `<role>=<opus|sonnet|haiku|inherit>` tokens override single roles (`- Role models: default, qa=sonnet`) or set only some. `start` freezes the map in the run file and every dispatch carries the model the script prints. When an audit returns a plan task a second time, that fix round runs on `opus`, and the audit entry records why. Without the line, every role inherits the session's model, as before.

## What it needs

On Codex a run works differently in a few points, and the paths below change on a Codex-only install: read [Running cc-orchestrate on Codex](Harness-Support#running-cc-orchestrate-on-codex) first.

An agent definition for each role it dispatches (`spec`, `plan`, `test-writer`, `code`, `audit`, `security`, `qa`) in `.claude/agents/` or `~/.claude/agents/`, or `install` halts `ORCH_AGENT_MISSING`; a resolvable test command, as above; and plans in the writing-plans format (`### Task N` with a `**Files:**` block).

While a run is live, hooks enforce the boundaries: the orchestrator itself cannot write tracked files, role agents can only write inside their envelope, and only the orchestrator can dispatch agents. These are process guardrails for cooperative agents, not a security sandbox; see the README's "What this is not" and "Known limits".

Role agents load no CLAUDE.md layer (user, parent-folder or project): each profile sets `omitClaudeMd: true`, so a role starts from its profile and its brief while the guards enforce its boundaries without CLAUDE.md, and a Claude Code version that does not know `omitClaudeMd` ignores the key and falls back to inheriting every layer. This holds on Claude Code only: on Codex a role also receives the project's `AGENTS.md`.

## Review Loop Configurations

Before each define approval, `/cc-orchestrate` runs a review loop (`[FEAT-041]`, `[FEAT-058]`): a fresh read-only `define-review` agent checks the spec or plan against a declared checklist, the orchestrator saves its report under `.conductor/review/`, and while rows stay open a fresh dispatch of the role that wrote the document revises it from that file, up to three reviewer passes and two revisions. No agent is ever messaged and none depends on another's context, so the loop needs no launch settings: it runs the same way in every permission mode, headless included. The script reads each verdict from the review file itself, and a revision that leaves the document's hash unchanged closes the loop `unchanged`, a failed round. Review files exist only while the loop is open; only its outcome, round and the last reviewed hash stay in the run record. The loop never halts the run and never replaces your approval, which comes only from a message you send, but `approve` refuses until the loop has recorded an outcome, so a skipped loop is always shown to you.

| Configuration | Per round |
|---|---|
| Plain auto mode | The same loop; no step is a message to an agent, so there is no revision request for the classifier to deny |
| Auto mode with `--settings .claude/review-loop.settings.json` | The same loop; the file is no longer needed |
| Default (ask) permission mode | One approval per revision write, plus the orchestrator's `review` calls and report writes |

`.claude/review-loop.settings.json` still ships and holds the one auto mode allow rule `[FEAT-041]` wrote for its revision messages; the loop no longer sends them. The installer never writes `autoMode` into `~/.claude/settings.json`, and Claude Code ignores `autoMode` in project settings, so the rule applies only when you pass the file yourself. Read it before you pass it: a cloned repository could ship a different file under the same name.

## Recovery

A failed validation halts the run: `orchestrate.mjs` exits 1 and records the halt in the run file. A refusal (exit 2) writes nothing and the run continues. Recover from a halt with:

```
node .claude/scripts/orchestrate.mjs resume   # keep the record up to the last gate that still validates, or
node .claude/scripts/orchestrate.mjs end      # then
/cc-orchestrate <ITEM>                        # fresh start
```

`resume` (FEAT-055) keeps both approvals and every Build task hand-back that still validates, and redoes the rest, Verify included; it refuses, writing nothing, when an approved document changed or HEAD no longer descends from an approval's commit.

The band flow and the SNAP handoff are drawn on [C4 Components](C4-Components#cc-orchestrate-bands).

## Guards Active During Orchestration

| Guard | Protects |
|-------|----------|
| Guard 5 | Band scope — role can only write inside its envelope |
| Guard 6 | Orchestrator writes — non-band writers locked to run surface |
| Guard 7 | Role shell — only the exact recorded command (`security`: its two), no chaining |
