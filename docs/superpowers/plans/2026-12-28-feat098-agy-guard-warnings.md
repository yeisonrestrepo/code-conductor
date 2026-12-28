# FEAT-098: Antigravity guard warnings, implementation plan

**Spec:** `docs/superpowers/specs/2026-12-28-feat098-agy-guard-warnings-design.md`

**Goal:** on agy a guard warning reaches the model, and Guard 2's block names the step the user performs.

**Architecture:** the guard adapter reads the guard's whole reply, not only its decision, and exports `warningFor(event)`. The context adapter calls it after a tool round. No state is kept.

## Global Constraints

- No new dependency. `VERSION`, `CHANGELOG.md`, `AGENT-READABLE BACKLOG.md` and `.claude/memory/project.md` stay out of every commit.
- `project-template/.claude/hooks/pre-tool-use.mjs` and `lib/installer/harness-commands.mjs` do not change.
- The guard adapter fails closed; the warning fails open.

## Review Focus

- A reply that could approve an overwrite without the user (Task 1).
- An approval offered to a subagent (Task 1).
- Text from a run file or a path that leaves its quotes or hides (Tasks 1 and 2).
- A reply on an allowed call, which could skip agy's own permission check (Task 2).

### Task 0: Commit the design

**Files:**
- Modify: `.gitignore`

- [x] [T-000] Add both leaves to the tracked-surface block, in sorted position; commit `docs: add the FEAT-098 agy guard warnings spec and plan`

### Task 1: Guard 2's reason

**Files:**
- Modify: `project-template/.agents/hooks/conductor-guard.mjs`
- Test: `tests/hooks/antigravity-warnings.test.js`

**Interfaces:**
- Produces: `overwriteReason(path, who)`, the text of the block

- [x] [T-001] Write the failing tests: the reason, the exact path, the subagent, what does not lift the block
- [x] [T-002] Implement; run them

### Task 2: The warnings

**Files:**
- Modify: `project-template/.agents/hooks/conductor-guard.mjs`
- Modify: `project-template/.agents/hooks/conductor-context.mjs`
- Test: `tests/hooks/antigravity-warnings.test.js`

**Interfaces:**
- Produces: `warningFor(event)`, a text or `''`, given a `PreInvocation` event

- [x] [T-003] Write the failing tests: injected once, silent rounds, identity, escaping, no state, fail open
- [x] [T-004] Implement; run them and the other Antigravity suites

### Task 3: Docs and live check

**Files:**
- Modify: `.github/wiki/pages/Harness-Support.md`

- [x] [T-005] Update the Antigravity rows
- [x] [T-006] In a scratch project on agy 1.6.4 with a stale run file: the model quotes the warning and Guard 2's reason
- [x] [T-007] Run the affected suites
