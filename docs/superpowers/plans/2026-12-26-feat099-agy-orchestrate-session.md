# FEAT-099: orchestrator runs on Antigravity CLI, implementation plan

**Spec:** `docs/superpowers/specs/2026-12-26-feat099-agy-orchestrate-session-design.md`

**Goal:** `/cc-orchestrate` starts and resumes a run on agy, bound to the id Guard 6 checks.

**Architecture:** `scripts/session-env.mjs` holds one ordered table of harnesses and their variables. Both of its functions, and the `ORCH_NO_SESSION_ID` reason, read that table. The agy workflow gets its own notes through the substitution mechanism the Codex skill already uses.

## Global Constraints

- No new dependency. `VERSION`, `CHANGELOG.md`, `AGENT-READABLE BACKLOG.md` and `.claude/memory/project.md` stay out of every commit.
- Precedence: `CODEX_SESSION_ID`, `ANTIGRAVITY_ROOT_CONVERSATION_ID`, `CLAUDE_CODE_SESSION_ID`.
- The Claude Code value is returned untouched; the other two are trimmed.
- The Codex and Claude Code conflict text stays byte for byte.
- Rendered files are written only by `node lib/installer/harness-commands.mjs --write`.

## Review Focus

- agy opened from a Claude Code terminal: `start` refuses and names the variable to unset (Tasks 1 and 2).
- All three variables set: the message names all three (Task 1).
- The suite run from inside agy: the inherited variable must not reach the fixtures (Task 2).
- A blank agy id: treated as unset (Task 1).
- PowerShell on Windows: the hand-back form is in the workflow (Task 3).

### Task 0: Commit the design

**Files:**
- Create: `docs/superpowers/plans/2026-12-26-feat099-agy-orchestrate-session.md`
- Modify: `.gitignore`

- [x] [T-000] Add the plan's leaf to the tracked-surface block, in sorted position; stage `.gitignore`, the spec and the plan; commit `docs: add the FEAT-099 agy orchestrate session spec and plan`

### Task 1: The session id functions

**Files:**
- Modify: `scripts/session-env.mjs`
- Test: `tests/scripts/session-env.test.js`

**Interfaces:**
- Produces: `sessionIdFrom(env)` and `sessionIdConflict(env)`, signatures unchanged, and `NO_SESSION_ID`, the string `none of CODEX_SESSION_ID, ANTIGRAVITY_ROOT_CONVERSATION_ID and CLAUDE_CODE_SESSION_ID is set, so Guard 6 could never bind this run`

- [x] [T-001] Write the failing tests: the agy id alone, trimmed, blank, over Claude Code, under Codex; a conflict for each new pair and for all three; none when equal
- [x] [T-002] Run the file: the new rows fail and the old ones pass
- [x] [T-003] Implement the table and both functions; run the file again, all green

### Task 2: The orchestrator

**Files:**
- Modify: `scripts/orchestrate.mjs`
- Modify: `tests/helpers/orchestrate-fixture.js`
- Modify: `project-template/.agents/hooks/conductor-guard.mjs`
- Test: `tests/scripts/orchestrate-antigravity.test.js`
- Test: `tests/scripts/orchestrate-codex.test.js`
- Test: `tests/scripts/session-id.test.js`
- Test: `tests/hooks/antigravity-guard.test.js`

**Interfaces:**
- Consumes: `NO_SESSION_ID` from Task 1

- [x] [T-004] The fixture and `session-id.test.js` delete `ANTIGRAVITY_ROOT_CONVERSATION_ID` from the inherited environment
- [x] [T-005] Write the tests: start, install, hand-back, resume in a new conversation, envelope, conflict on start and resume, and the adapter denying a repository write under a run the CLI started; pin a band agent's dispatch and message during a live run
- [x] [T-006] Use `NO_SESSION_ID` at both `ORCH_NO_SESSION_ID` sites, update the exact text the Codex test pins, and correct the adapter comment that says agy has no run
- [x] [T-007] Run the files, all green; commit Tasks 1 and 2 as `feat: bind an orchestrator run to the Antigravity conversation [FEAT-099]`

### Task 3: The agy workflow

**Files:**
- Modify: `lib/installer/harness-commands.mjs`
- Modify: `project-template/.agents/workflows/cc-orchestrate.md` (rendered)
- Test: `tests/installer/harness-commands.test.js`

- [x] [T-008] Write the failing test: the workflow names `ANTIGRAVITY_ROOT_CONVERSATION_ID`, says to pass no model and holds the `cmd /c` hand-back; no other workflow has the section
- [x] [T-009] Add `ANTIGRAVITY_SUBSTITUTIONS` with the notes, share the PowerShell line with the Codex notes, and render; only the one workflow changes
- [x] [T-010] Run the file, all green; commit `feat: tell the agy workflow how a run works there [FEAT-099]`

### Task 4: Docs and live check

**Files:**
- Modify: `.github/wiki/pages/Harness-Support.md`
- Modify: `README.md`

- [x] [T-011] Update the agy guard row and the README row
- [x] [T-012] Live check on agy in a scratch project laid out by hand (the installer never runs in this repository): start, then a write denied by Guard 6
- [x] [T-013] Run the affected suites and the docs suites; commit `docs: say an orchestrator run works on Antigravity CLI [FEAT-099]`

## Test List

- [x] [T-014] tests/scripts/session-env.test.js (Task 1): precedence, trim, blank, conflicts
- [x] [T-015] tests/scripts/orchestrate-antigravity.test.js (Task 2): start, verbs, resume, conflicts, guard on a real run
- [x] [T-016] tests/hooks/antigravity-guard.test.js (Task 2): band agent dispatch and message during a run
- [x] [T-017] tests/installer/harness-commands.test.js (Task 3): the agy section

## Identified Risks

- agy may rename an undocumented variable. `start` then halts with `ORCH_NO_SESSION_ID`; it never binds to a wrong id.
- A substitution whose source line moves would ship a workflow without the notes. The substitution throws when it does not match exactly once.
