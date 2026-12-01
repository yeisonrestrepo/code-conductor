# BUG-103: block Write from Edit-only roles in the OpenCode guard plugin, implementation plan

**Goal:** on OpenCode, a band role whose Claude Code profile lists `Edit` but not `Write` cannot create or overwrite
a file, as on Claude Code.

**Architecture:** the plugin reads the role's installed profile (`.claude/agents/<role>.md`) and blocks a call whose
payloads include `Write` when the profile's `tools:` line lacks `Write`. Runs after `identify`, before the guard.

**Tech stack:** Node ESM, `node:` builtins only, vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-bug103-opencode-renders-of-edit-only-design.md`.

## Global constraints

- Records are not touched: `VERSION`, `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency. Protected surface touched: the OpenCode guard plugin; `pre-tool-use.mjs` is not changed.
- Never bare `git add -u`; every staging step names its paths.
- Affected suites only, locally: `tests/hooks/opencode-guard.test.js`, `tests/installer/harness-commands.test.js` and
  `tests/unit/gitignore-block-parity.test.js`. The full suite runs in CI.

## Decisions this plan takes

1. **`profileTools(directory, role)`** returns `null` when the role does not match `^[a-z][a-z-]*$` or the file is
   absent (`ENOENT`), `[]` when it is unreadable or its frontmatter has no `tools:` line, and the trimmed list
   otherwise.
2. **`writeDenial(directory, who, payloads, tool)`** returns the block reason or `null`; the hook throws it after
   `identify`. Both stay under 30 lines; `readFileSync` joins the `node:fs` import.
3. **Fixture:** `SESSIONS` gains `ses_docs` (`conductor-docs`), `ses_release` (`conductor-release`) and `ses_bare`
   (`conductor-ghost`, no profile), each under `ses_root`. A helper `withProfiles(dir)` copies the shipped `docs.md`,
   `release.md` and `code.md` from `project-template/.claude/agents/` into the stub project.

---

- [ ] [T-000] Task 0: commit the spec and the plan
  - [X] [T-000-A] Add the two leaves to the `.gitignore` tracked-surface block, each after the last `2026-11-30` leaf of its folder.
  - [X] [T-000-B] `git add -f` the spec and the plan, then `git add -u .gitignore`.
  - [ ] [T-000-C] `git commit -m "docs: add the BUG-103 Edit-only roles on OpenCode spec and plan [BUG-103]"`

### Task 1: the Write check

**Files:**
- Modify: `project-template/.opencode/plugin/conductor-guard.js` (imports; new helpers above `ConductorGuard`; the hook body)
- Test: `tests/hooks/opencode-guard.test.js` (`SESSIONS`; a new describe after `calls are attributed to their session's agent`)

- [ ] [T-001] Tests, then the plugin
  - [ ] [T-001-A] Modify `tests/hooks/opencode-guard.test.js` per decision 3, and add describe `OpenCode plugin: Edit-only roles cannot create files (BUG-103)` with: (A) `write` from `ses_docs` is blocked with `/the docs role may edit files but not create or overwrite them/` and `/Read, Grep, Glob, Edit/`, and `payloads` is empty; (B) a patch `*** Add File: NEW.md` from `ses_release` is blocked with `/the release role/`; (C) `edit` from `ses_docs` returns `''` with one `Edit` payload; (D) `write` from `ses_code` returns `''`; (E) with `docs.md` rewritten to frontmatter without `tools:`, `write` from `ses_docs` is blocked; (F) `write` from `ses_bare` (no profile) returns `''`.
  - [ ] [T-001-B] Run `npx vitest run tests/hooks/opencode-guard.test.js`. Expected red: FAIL (A), (B) and (E), since today every write is forwarded; PASS (C), (D), (F) and every other test. Any other result halts the task.
  - [ ] [T-001-C] Modify `project-template/.opencode/plugin/conductor-guard.js` per the spec and decisions 1-2, with the comment why: OpenCode's `edit` permission also grants `write`, so a role whose Claude Code tools have `Edit` but not `Write` could create files there; its installed profile decides (BUG-103).
  - [ ] [T-001-D] Run `npx vitest run tests/hooks/opencode-guard.test.js tests/installer/harness-commands.test.js`. Expected: all green.
  - [ ] [T-001-E] `git add -u project-template/.opencode/plugin/conductor-guard.js tests/hooks/opencode-guard.test.js docs/superpowers/plans/2026-12-01-bug103-opencode-renders-of-edit-only.md`
  - [ ] [T-001-F] `git commit -m "fix: block file creation by Edit-only roles in the OpenCode guard plugin [BUG-103]"`

### Task 2: closeout

- [ ] [T-002] Verify and open the PR
  - [ ] [T-002-A] Run `npx vitest run tests/unit/gitignore-block-parity.test.js`. Expected: green.
  - [ ] [T-002-B] Capture the before and after screenshots (the docs-role demo on `main` and on the branch, and the test runs) as PNGs in the scratchpad; never committed.
  - [ ] [T-002-C] `git add -u` the plan, `git commit -m "docs: tick the BUG-103 plan [BUG-103]"`, push, and open the PR with `Closes #367` and the screenshots attached.

## Test list

- [ ] [T-001] `tests/hooks/opencode-guard.test.js` (Task 1): write and Add File blocked for Edit-only roles; edit allowed; Write-capable role allowed; profile without `tools:` blocked; no profile allowed.

## Commit order

1. Task 0: spec, plan and the two `.gitignore` leaves.
2. Task 1: tests and plugin change in one commit.
3. Task 2: plan ticks.

## Identified risks

- A project that edited a role's `tools:` line changes what the plugin enforces. That is the profile being the source
  of truth, as on Claude Code.
