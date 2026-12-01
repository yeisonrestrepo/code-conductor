# BUG-102: fail closed for roles on an unreadable run file, implementation plan

**Goal:** a present but unreadable `orchestrator-run.json` denies `code` / `test-writer` writes (Guard 5) and a
role's nested dispatch (Guard 6 R7). The main session keeps its warning.

**Architecture:** one helper, `runFileUnreadable(payload)`, used by `testSurfaceDenial` and `guard6NestedDispatch`.
Both hook copies stay byte-identical.

**Tech stack:** Node ESM, `node:` builtins only, vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-bug102-run-file-fail-closed-design.md`.

## Global constraints

- Records are not touched: `VERSION`, package versions, `CHANGELOG.md`, the backlog, `.claude/memory/**`, the README
  "Known limits" lines.
- No new dependency. Protected surface touched: both `pre-tool-use.mjs` copies, kept identical.
- Never bare `git add -u`; every staging step names its paths.
- Affected suites only, locally: `tests/hooks/guard5.test.js`, `tests/hooks/guard6.test.js`,
  `tests/hooks/guard7.test.js`, `tests/wiki` and `tests/unit/gitignore-block-parity.test.js`. The full suite runs in CI.

---

- [ ] [T-000] Task 0: commit the spec and the plan
  - [X] [T-000-A] Add the two leaves to the `.gitignore` tracked-surface block.
  - [X] [T-000-B] `git add -f` the spec and the plan, then `git add -u .gitignore`.
  - [ ] [T-000-C] `git commit -m "docs: add the BUG-102 run file fail-closed spec and plan [BUG-102]"`

### Task 1: fail closed for the roles

**Files:**
- Modify: both `pre-tool-use.mjs` copies (Guard 6 section; `testSurfaceDenial`)
- Modify: `.github/wiki/pages/Guards-Reference.md:103`
- Test: `tests/hooks/guard5.test.js` (FEAT-033 describe), `tests/hooks/guard6.test.js` (after `[R3]`)

- [ ] [T-001] Tests, then the hooks
  - [ ] [T-001-A] In `guard5.test.js`, add `[S13]`: for invalid JSON, a missing `session_id` and an oversized file, `code` and `test-writer` writes are denied with the unreadable-run reason, on both hook copies. In `guard6.test.js`, add `[R3b]`: for the same three files, `Agent` from `code` is denied `ORCH_NESTED_DISPATCH` naming the unreadable file, and a main-session write is still allowed with the `ORCH_RUN_INVALID` warning.
  - [ ] [T-001-B] Run `npx vitest run tests/hooks/guard5.test.js tests/hooks/guard6.test.js`. Expected red: the new role denials only.
  - [ ] [T-001-C] Add `runFileUnreadable` and the two denials to `.claude/hooks/pre-tool-use.mjs`, copy it to `project-template/.claude/hooks/pre-tool-use.mjs`, and update the wiki line.
  - [ ] [T-001-D] Run the affected suites listed above. Expected: all green.
  - [ ] [T-001-E] `git add -u` both hooks, the two tests, the wiki page and this plan.
  - [ ] [T-001-F] `git commit -m "fix: fail closed for band roles when the run file is unreadable [BUG-102]"`

### Task 2: closeout

- [ ] [T-002] Verify and open the PR
  - [ ] [T-002-A] Before and after screenshots of the demo and the test runs, in the scratchpad; never committed.
  - [ ] [T-002-B] Tick the plan, commit, push, and open the PR with `Closes #356`.

## Test list

- [ ] [T-001] `guard5.test.js [S13]`, `guard6.test.js [R3b]`: three kinds of damage, roles denied, main session warned.

## Identified risks

- A role that had been working on a run whose file was later damaged is now stopped. The fix is the recovery the
  reason names: `orchestrate.mjs end`.
