# BUG-106: verify Impeccable's recorded digests before reporting it installed, implementation plan

**Goal:** a second run reports Impeccable `already installed` only when `.claude/skills/impeccable/` still matches the
digests recorded at install; otherwise it reports `present at a different revision (files changed since install)`.

**Architecture:** `surveyImpeccable` compares `impeccableFiles(cwd)` with `entry.files` through a new `sameFiles`
helper. A mismatch keeps `entry.files` in the outcome, and the survey re-checks a record already in that state.

**Tech stack:** Node ESM, `node:` builtins only, vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-bug106-impeccable-survey-reports-already-installed-design.md`.

## Global constraints

- Records are not touched: `VERSION`, `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency. Protected surface touched: the installer (`lib/installer/frontend-skills.mjs`), exercised only
  through its tests.
- Never bare `git add -u`; every staging step names its paths.
- Affected suites only, locally: `tests/installer/frontend-skills.test.js`, `tests/installer/frontend-skills-cli.test.js`
  and `tests/unit/gitignore-block-parity.test.js`. The full suite runs in CI.

## Decisions this plan takes

1. **`sameFiles(a, b)`** returns true when both are objects with the same key count and `a[k] === b[k]` for every key
   of `a`. Module-private.
2. **`CHANGED_FILES = 'files changed since install'`** is the detail string, one constant.
3. **`surveyImpeccable` stays under 30 lines** with guard clauses: no matching record → today's line; digests differ →
   changed-files outcome; else `already installed`.
4. **`surveyedOutcome` passes `found.files`** on the different-revision path too; `recordEntry` already writes `files`
   for Impeccable whenever the outcome has them.

---

- [X] [T-000] Task 0: commit the spec and the plan
  - [X] [T-000-A] Add the two leaves to the `.gitignore` tracked-surface block, each after the last `2026-11-30` leaf of its folder.
  - [X] [T-000-B] `git add -f` the spec and the plan, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: add the BUG-106 Impeccable digest check spec and plan [BUG-106]"`

### Task 1: the digest check

**Files:**
- Modify: `lib/installer/frontend-skills.mjs` (`surveyImpeccable`, 108-114; `surveyedOutcome`, 214-217)
- Test: `tests/installer/frontend-skills.test.js` (describe `what is already there`)

- [X] [T-001] Tests, then the survey
  - [X] [T-001-A] Modify `tests/installer/frontend-skills.test.js`, describe `what is already there`: a helper `recordedInstall(cwd)` that writes the three skills, the two lock entries and a record whose Impeccable entry is `installed` with `files: { 'SKILL.md': sha('# impeccable\n') }`; a constant `CHANGED = 'frontend design skill impeccable: present at a different revision (files changed since install); not changed'`. Cases: (A) `F17b reports changed files when SKILL.md differs from the record (BUG-106)`: rewrite `SKILL.md`, offer interactively with an `ask` that throws; no spawn; `stderr` equals `[CHANGED]`; the record's Impeccable entry has `status: 'present at a different revision'` and the original `files`. (B) `F17c reports changed files when a file was added (BUG-106)`: add `.claude/skills/impeccable/extra.md`; `stderr` equals `[CHANGED]`. (C) `F17d reports already installed again once the files are restored (BUG-106)`: change, offer, restore `SKILL.md`, offer again; the second `stdout` contains `frontend design skill impeccable: already installed` and the record's status is `already installed`.
  - [X] [T-001-B] Run `npx vitest run tests/installer/frontend-skills.test.js`. Expected red: FAIL (A), (B) and (C), since today's survey never reads the tree; PASS every other test, F17 included. Any other result halts the task.
  - [X] [T-001-C] Modify `lib/installer/frontend-skills.mjs` per decisions 1-4, with a comment saying why: the recorded digests are the only evidence of what was installed, so the survey checks them (BUG-106).
  - [X] [T-001-D] Run `npx vitest run tests/installer/frontend-skills.test.js tests/installer/frontend-skills-cli.test.js`. Expected: all green.
  - [X] [T-001-E] `git add -u lib/installer/frontend-skills.mjs tests/installer/frontend-skills.test.js docs/superpowers/plans/2026-12-01-bug106-impeccable-survey-reports-already-installed.md`
  - [X] [T-001-F] `git commit -m "fix: verify Impeccable's recorded digests before reporting it installed [BUG-106]"`

### Task 2: closeout

- [X] [T-002] Verify and open the PR
  - [X] [T-002-A] Run `npx vitest run tests/unit/gitignore-block-parity.test.js`. Expected: green.
  - [X] [T-002-B] Capture the before and after screenshots (the edited-skill demo on `main` and on the branch, and the test runs) as PNGs in the scratchpad; never committed.
  - [X] [T-002-C] `git add -u` the plan, `git commit -m "docs: tick the BUG-106 plan [BUG-106]"`, push, and open the PR with `Closes #376` and the screenshots attached.

## Test list

- [X] [T-001] `tests/installer/frontend-skills.test.js` (Task 1): changed file, added file, restored file.

## Commit order

1. Task 0: spec, plan and the two `.gitignore` leaves.
2. Task 1: tests and survey change in one commit.
3. Task 2: plan ticks.

## Identified risks

- A record written by an older release with files that no longer match the shipped tree after a legitimate
  re-install by hand. It now reports the changed-files line, which is the truthful outcome; the user can re-run the
  manual command.
