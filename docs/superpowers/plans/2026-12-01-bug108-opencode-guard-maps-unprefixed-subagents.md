# BUG-108: namespace unprefixed OpenCode agents as opencode:<name>, implementation plan

**Goal:** only `conductor-<role>` reaches the guard as a band role; every other OpenCode agent name reaches it as
`opencode:<name>`.

**Architecture:** one change to `roleOf` in the OpenCode guard plugin, used by both `identify` and `taskTool`.

**Tech stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-bug108-opencode-guard-maps-unprefixed-subagents-design.md`.

## Global constraints

- Records are not touched: `VERSION`, `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency. Protected surface touched: the OpenCode guard plugin (a hook adapter). `pre-tool-use.mjs` is not
  changed.
- Never bare `git add -u`; every staging step names its paths.
- Affected suites only, locally: `tests/hooks/opencode-guard.test.js`, `tests/installer/harness-commands.test.js`
  (it reads the plugin's `AGENT_PREFIX` line) and `tests/unit/gitignore-block-parity.test.js`. The full suite runs in CI.

## Decisions this plan takes

1. **The fixture gains `ses_host: { id: 'ses_host', agent: 'code', parentID: 'ses_root' }`** for the unprefixed
   subagent the backlog names.
2. **The existing case `keeps the name of an agent that is not code-conductor's`** now expects `opencode:general`
   and is renamed `namespaces an agent that is not code-conductor's as opencode:<name> (BUG-108)`.

---

- [X] [T-000] Task 0: commit the spec and the plan
  - [X] [T-000-A] Add the two leaves to the `.gitignore` tracked-surface block, each after the last `2026-11-30` leaf of its folder.
  - [X] [T-000-B] `git add -f` the spec and the plan, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: add the BUG-108 OpenCode agent namespace spec and plan [BUG-108]"`

### Task 1: roleOf

**Files:**
- Modify: `project-template/.opencode/plugin/conductor-guard.js` (`roleOf`, 106-108)
- Test: `tests/hooks/opencode-guard.test.js` (`SESSIONS`, 30-39; describes at 184-208 and 231-261)

- [X] [T-001] Tests, then roleOf
  - [X] [T-001-A] Modify `tests/hooks/opencode-guard.test.js`: add `ses_host` (decision 1); rename and change the case in decision 2; add to `calls are attributed to their session's agent` the case `sends an unprefixed subagent named after a band role as opencode:<name> (BUG-108)`: a `write` from `ses_host` sends `agent_type: 'opencode:code'`, `session_id: 'ses_root'`; add `a subagent named code is not the band role code under Guard 7 (BUG-108)` to the AC5 describe: `bash` `git status` from `ses_host` against `project` is not denied with `Guard 7`.
  - [X] [T-001-B] Run `npx vitest run tests/hooks/opencode-guard.test.js`. Expected red: FAIL the renamed case, the new attribution case and the new Guard 7 case (today `code` is a band role, so Guard 7 denies it); PASS every other test. Any other result halts the task.
  - [X] [T-001-C] Modify `roleOf` per the spec; extend its comment: any other name is namespaced so a host agent named after a role is never taken for it (BUG-108), as the Antigravity adapter does with `agy:`.
  - [X] [T-001-D] Run `npx vitest run tests/hooks/opencode-guard.test.js tests/installer/harness-commands.test.js`. Expected: all green.
  - [X] [T-001-E] `git add -u project-template/.opencode/plugin/conductor-guard.js tests/hooks/opencode-guard.test.js docs/superpowers/plans/2026-12-01-bug108-opencode-guard-maps-unprefixed-subagents.md`
  - [X] [T-001-F] `git commit -m "fix: send unprefixed OpenCode agents to the guard as opencode:<name> [BUG-108]"`

### Task 2: closeout

- [X] [T-002] Verify and open the PR
  - [X] [T-002-A] Run `npx vitest run tests/unit/gitignore-block-parity.test.js`. Expected: green.
  - [X] [T-002-B] Capture the before and after screenshots (the host-subagent demo on `main` and on the branch, and the test runs) as PNGs in the scratchpad; never committed.
  - [X] [T-002-C] `git add -u` the plan, `git commit -m "docs: tick the BUG-108 plan [BUG-108]"`, push, and open the PR with `Closes #370` and the screenshots attached.

## Test list

- [X] [T-001] `tests/hooks/opencode-guard.test.js` (Task 1): unprefixed `code` subagent as `opencode:code`; task target `general` as `opencode:general`; Guard 7 does not treat `opencode:code` as a band role.

## Commit order

1. Task 0: spec, plan and the two `.gitignore` leaves.
2. Task 1: tests and `roleOf` in one commit.
3. Task 2: plan ticks.

## Identified risks

- A test or probe elsewhere expects the bare name. Caught by T-001-D; `tests/probes/multi-harness` is a manual probe,
  not in the suite.
