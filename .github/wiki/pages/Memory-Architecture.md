# Memory Architecture

code-conductor uses a two-tier memory system: shared project memory (committed to git) and local personal memory (never committed).

## Memory Files

```
~/.claude/memory/
  personal.md      local only, never committed: your cross-project preferences
                   and shortcuts, read at session start alongside project memory
  verbosity.md     agent-managed, set by the installer: active MIN/INFO/VERBOSE level

<project>/.claude/memory/
  project.md       in git, shared with the team: decisions, conventions,
                   debt, workarounds
  personal.md      local only, never committed: this project's copy, written by
                   /cc-checkpoint and read by /cc-resume; wins on any clash with
                   the global copy, because the most specific layer wins
```

A Codex-only install keeps the project files in `.conductor/memory/` and writes nothing in `~/.claude/` ([where the files live](Harness-Support#where-the-files-live)).

## What goes where

| File | Scope | Content |
|------|-------|---------|
| `project.md` | Team (git) | Architecture decisions, conventions, technical debt, workarounds |
| `personal.md` (project) | Local | Developer preferences, personal shortcuts for this project |
| `personal.md` (global) | Local | Cross-project preferences |

## The Lookup Chain

The `memory-first` skill enforces this order before any file read:

```
1. Check project.md + personal.md  →  answer found? STOP
2. Grep / Glob                      →  answer found? STOP
3. Targeted read (offset + limit)   →  max 150 lines
```

This is the single biggest token saver: most questions about conventions, decisions, and architecture are answered by memory without reading any source file.

## `/cc-checkpoint`

Writes `project.md` and the project's `personal.md`. Run it:

- Before `/compact`
- After completing a feature
- After key architectural decisions

Every decision captured once is a conversation the team never has again.

`project.md` history is append-only, so it grows with the project. Phase commands therefore never read it whole. A bounded `## Current State` digest at the top of the file holds the active spec, the last checkpoint, and at most 12 conventions and 12 debt items, within 40 lines. `/cc-implement`, `/cc-plan` and `/cc-resume` read it with `limit: 60` and Grep the history below for detail. `/cc-spec` and `/cc-checkpoint` update it one line per Edit. A file without the section gets it on its next `/cc-checkpoint`, and nothing in the history is moved or deleted.

## Local State Cache

On top of the markdown memory, `/cc-implement`'s Step 6 hook records each task's final state to a local SQLite cache at `.conductor/cache.db`, written by the bundled `scripts/conductor-db.mjs` engine, a zero-dependency ES module wrapping Node's built-in `node:sqlite`.

| Property | Value |
|----------|-------|
| Location | `.conductor/cache.db` |
| Engine | `scripts/conductor-db.mjs` (wraps `node:sqlite`) |
| Requires | Node >= 22.5 (self-disables below) |
| Schema | v2 (ARCH-008): `task_state`, `sessions`, `snapshots`, `raw_history` |
| Gitignored | Yes (`.conductor/` is local-only) |

- **Schema (v2, ARCH-008):** `task_state(plan_file, task_id, state, updated_at)` keyed by `(plan_file, task_id)`, with `plan_file` normalized to a repo-relative POSIX path so the same plan de-duplicates across working directories; plus `sessions`, `snapshots` (one verbatim SNAP blob per git commit, newest wins), and `raw_history`. Upserts on every write.
- **Runtime-gated:** `node:sqlite` needs Node `>= 22.5`, so every caller probes the Node version and self-disables below it. `engines.node` stays `>=20`; the cache is an optimization, never a requirement.
- **Non-authoritative and fail-safe:** the plan markdown and the `.claude/memory/session-snapshot.json` handoff remain the sources of truth. Every failure path (absent `node:sqlite`, a corrupt or non-regular file at the db path, `SQLITE_BUSY`, a newer schema, CLI misuse) degrades to a single `CONDUCTOR_DB:` stderr line and exit 0. A corrupt db is renamed aside, never deleted, and recreated.
- **Gitignored:** `.conductor/` is local-only and never committed.

### Phase-Entry Resume

`/cc-spec`, `/cc-plan` and `/cc-implement` open each phase by running `scripts/resume-read.mjs`, which resolves the current git commit hash and restores any context stored for it, surviving branch switches and rollbacks:

1. Resolve current git commit hash
2. Look for a valid DB snapshot for that commit → it wins if found
3. Fall back to the `.claude/memory/session-snapshot.json` handoff written by `/cc-compact`
4. Clean miss → start fresh
5. A readable-but-corrupt handoff → halt the phase (exit `4`) with a `SNAP_INVALID` notice so you can inspect it

A hit prints a `RESUME_HIT` block the command adopts as its starting context. This means work survives branch switches, rollbacks, and multi-day gaps. This completed the **ARCH-008** milestone: relational schema (v1.20.0), checkpoint/compact writers (v1.21.0), phase-entry readers (v1.22.0).

## Session State Files

| File | Purpose | Gitignored |
|------|---------|-----------|
| `session-snapshot.json` | SNAP JSON written by `/cc-compact` | No |
| `orchestrator-run.json` | Active orchestrate run state | Yes |
| `band-envelope.json` | Current role's SNAP envelope | Yes |
| `turn-count.txt` | Context turn counter, stored as `<session_id> <count>` and reset when the session changes ([C4 Components](C4-Components#context-guard)) | Yes |
| `context-threshold.txt` | Configurable turn threshold (default 25) | No |
| `bash-scan-allowlist.txt` | Guard 3 permanent exceptions | No |
