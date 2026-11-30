# Orchestrator Guide

`/cc-orchestrate` routes one backlog item through **Define → Build → Verify** using seven role agents (`spec`, `plan`, `test-writer`, `code`, `audit`, `security`, `qa`), each boxed by its own scope envelope and guarded by hooks.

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

The orchestrator resolves your project's test command and records it in the run file. Resolution order:

1. Package manager's `test` invocation (from `package.json`)
2. `detect-stack.mjs` test command (if no `package.json`)
3. Halt with `ORCH_TEST_COMMAND_UNRESOLVED` if neither resolves
4. Halt with `ORCH_TEST_COMMAND_UNSAFE` if the command chains

### 2. Define

| Step | What happens |
|------|-------------|
| Spec | `spec` agent writes the specification |
| Review | `define-review` agent checks against checklist (up to 3 passes, 2 revisions) |
| Approve | **You approve** — the document is shown with the hash `orchestrate.mjs hash spec` prints; `approve spec <path> <sha256>` refuses a stale hash and records `{at, by, path, sha256}` |
| Plan | `plan` agent writes the plan |
| Review | Same review loop |
| Approve | **You approve again** — `approve plan <path> <sha256>` checks the plan's hash (checkboxes read as `[ ]`) and moves the gate to `define_approved` |

### 3. Build

`code` agent dispatched once per plan task, serially. For a task that declares a file in the test surface (the `- Test files:` globs of the project `CLAUDE.md`, `tests/**` by default), a `test-writer` agent goes first and writes that task's tests, which `code` then turns green without editing them. For each role:

1. Orchestrator builds a SNAP v3 envelope
2. Validates with `snap-validate --to code`
3. Dispatches the agent
4. Waits for completion
5. Validates the `SNAP_HANDBACK` line

### 4. Verify

| Agent | What it does |
|-------|-------------|
| `audit` | Static code review (read-only, no shell). `VERDICT: RETURN` sends the named files back to a fresh `code` agent and re-audits, up to `--audit-rounds` (default 2); past them, or on `VERDICT: ESCALATE`, the run halts before `qa` |
| `security` | Runs the dependency audit (`npm audit` or `pnpm audit` by lockfile) and a local scan for credentials and guard-denied `package.json` scripts; fixes nothing. A finding the change introduces at or above `--security-threshold` (default `high`) is a blocker and halts the run before `qa`; a finding already present at the base commit goes only to `.conductor/security-pre-existing.txt` |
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

## Review Loop Configurations

Since FEAT-058 no agent is messaged, so the loop runs the same way in every permission mode, headless included.

| Configuration | Per round |
|---|---|
| Plain auto mode | The same loop; there is no revision request for the classifier to deny |
| Auto mode with `--settings .claude/review-loop.settings.json` | The same loop; the file still ships but is no longer needed |
| Default (ask) permission mode | One approval per revision write, plus the orchestrator's `review` calls and report writes |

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
