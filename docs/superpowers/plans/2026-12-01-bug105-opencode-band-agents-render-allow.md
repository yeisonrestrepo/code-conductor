# BUG-105: render ask for bash and edit in the OpenCode band agents, implementation plan

**Goal:** an OpenCode band agent asks before each shell command or file edit, as Claude Code's permission prompt
does, while reads stay allowed and unlisted tools stay denied.

**Architecture:** `opencodePermission` looks up each mapped key in a small decision map (`edit` and `bash` → `ask`,
the rest → `allow`). The committed renders are regenerated with `--write`.

**Tech stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-bug105-opencode-band-agents-render-allow-design.md`.

## Global constraints

- Records are not touched: `VERSION`, `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency. Protected surface touched: the installer's render module and its committed OpenCode renders.
- Never bare `git add -u`; every staging step names its paths.
- Affected suites only, locally: `tests/installer/harness-commands.test.js`, `tests/installer/templates.test.js`,
  `tests/installer/commands-parity.test.js`, `tests/unit/role-profiles.test.js`, `tests/wiki` and
  `tests/unit/gitignore-block-parity.test.js`. The full suite runs in CI.

## Decisions this plan takes

1. **`OPENCODE_DECISION = { edit: 'ask', bash: 'ask' }`**, default `allow`, beside `OPENCODE_PERMISSION`, with the
   comment why: `allow` skips OpenCode's approval prompt, which a Claude Code tool list never does (BUG-105).
2. **The README sentence** goes after "Each one denies every tool its Claude Code tool list does not name.": "It asks
   before each shell command or file edit, as Claude Code's permission prompt does, since `allow` in OpenCode would
   skip that prompt."

---

- [ ] [T-000] Task 0: commit the spec and the plan
  - [X] [T-000-A] Add the two leaves to the `.gitignore` tracked-surface block, each after the last `2026-11-30` leaf of its folder.
  - [X] [T-000-B] `git add -f` the spec and the plan, then `git add -u .gitignore`.
  - [ ] [T-000-C] `git commit -m "docs: add the BUG-105 OpenCode agent ask spec and plan [BUG-105]"`

### Task 1: ask in the renderer

**Files:**
- Modify: `lib/installer/harness-commands.mjs` (`OPENCODE_PERMISSION`, 27-29; `opencodePermission`, 88-92)
- Modify: `project-template/.opencode/agent/conductor-{analyst,code,docs,plan,qa,release,security,spec,test-writer}.md` (regenerated)
- Modify: `README.md` (the OpenCode "Band agents" row)
- Test: `tests/installer/harness-commands.test.js` (band agent render cases, 135-160)

- [ ] [T-001] Tests, then the renderer
  - [ ] [T-001-A] Modify `tests/installer/harness-commands.test.js`: the full-mask case at line 148 expects `['  "*": deny', '  read: allow', '  grep: allow', '  glob: allow', '  edit: ask', '  bash: ask']`, and its name ends `, asking before edit and bash (BUG-105)`; add `no committed OpenCode agent allows bash or edit without asking (BUG-105)`: every `.opencode/agent/*.md` render in `rendered` matches neither `/^\s+bash: allow$/m` nor `/^\s+edit: allow$/m`.
  - [ ] [T-001-B] Run `npx vitest run tests/installer/harness-commands.test.js`. Expected red: FAIL the full-mask case and the new case; PASS every other test, the read-only case at line 143 and the drift cases included. Any other result halts the task.
  - [ ] [T-001-C] Modify `lib/installer/harness-commands.mjs` per decision 1, run `node lib/installer/harness-commands.mjs --write`, then edit the README row per decision 2.
  - [ ] [T-001-D] `git status --short` lists only the render module, the test file, the README, the plan and the nine agents above. Run the affected suites from the global constraints. Expected: all green.
  - [ ] [T-001-E] `git add -u lib/installer/harness-commands.mjs tests/installer/harness-commands.test.js README.md project-template/.opencode/agent docs/superpowers/plans/2026-12-01-bug105-opencode-band-agents-render-allow.md`
  - [ ] [T-001-F] `git commit -m "fix: render ask for bash and edit in the OpenCode band agents [BUG-105]"`

### Task 2: closeout

- [ ] [T-002] Verify and open the PR
  - [ ] [T-002-A] Run `npx vitest run tests/unit/gitignore-block-parity.test.js`. Expected: green.
  - [ ] [T-002-B] Capture the before and after screenshots (the permission demo on `main` and on the branch, and the test runs) as PNGs in the scratchpad; never committed.
  - [ ] [T-002-C] `git add -u` the plan, `git commit -m "docs: tick the BUG-105 plan [BUG-105]"`, push, and open the PR with `Closes #378` and the screenshots attached.

## Test list

- [ ] [T-001] `tests/installer/harness-commands.test.js` (Task 1): full mask renders `edit: ask` and `bash: ask`; no committed agent allows bash or edit.

## Commit order

1. Task 0: spec, plan and the two `.gitignore` leaves.
2. Task 1: tests, renderer, regenerated agents and README row in one commit.
3. Task 2: plan ticks.

## Identified risks

- A docs test pins the README row text. Caught by T-001-D (`tests/wiki`, `commands-parity`).
