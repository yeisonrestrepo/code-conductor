# BUG-104: close the OpenCode task argument set, implementation plan

**Goal:** the OpenCode guard forwards a `task` call only when every defined argument is `subagent_type`, `prompt`,
`description` or `command`; anything else is blocked by name before the guard runs.

**Architecture:** a `TASK_ARGS` set beside `BASH_ARGS`, and two small helpers that both tools use to find and word
unknown arguments.

**Tech stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-bug104-opencode-guard-task-tool-forwards-design.md`.

## Global constraints

- Records are not touched: `VERSION`, `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency. Protected surface touched: the OpenCode guard plugin; `pre-tool-use.mjs` is not changed.
- Never bare `git add -u`; every staging step names its paths.
- Affected suites only, locally: `tests/hooks/opencode-guard.test.js`, `tests/installer/harness-commands.test.js` and
  `tests/unit/gitignore-block-parity.test.js`. The full suite runs in CI.

## Decisions this plan takes

1. **Helpers:** `const unknownArgs = (a, allowed) => Object.keys(a).filter((k) => a[k] !== undefined && !allowed.has(k)).sort();`
   and `const argsPhrase = (names) => { const list = names.map((k) => \`"${k}"\`).join(', '); return names.length === 1 ? \`argument ${list} is\` : \`arguments ${list} are\`; };`.
2. **`taskTool` order:** `subagent_type`, `prompt`, `task_id`, unknown arguments, `command` type, `@` reference. It
   stays under 30 lines.
3. **`TASK_ARG_REASON`** is a constant beside `BASH_ARG_REASON`.

---

- [X] [T-000] Task 0: commit the spec and the plan
  - [X] [T-000-A] Add the two leaves to the `.gitignore` tracked-surface block, each after the last `2026-11-30` leaf of its folder.
  - [X] [T-000-B] `git add -f` the spec and the plan, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: add the BUG-104 OpenCode task argument set spec and plan [BUG-104]"`

### Task 1: the closed task argument set

**Files:**
- Modify: `project-template/.opencode/plugin/conductor-guard.js` (`BASH_ARGS` block and `bashTool`, 90-104; `taskTool`, 115-123)
- Test: `tests/hooks/opencode-guard.test.js` (describe `task arguments the guard cannot attribute or see (AC4)`)

- [ ] [T-001] Tests, then the plugin
  - [X] [T-001-A] Modify `tests/hooks/opencode-guard.test.js`, AC4 describe: add to `cases` four rows, each `['an unknown "<k>" argument (BUG-104)', { description: 'd', prompt: 'p', subagent_type: 'conductor-audit', <k>: <v> }, /argument "<k>" is not supported/]` for `model: 'x/y'`, `files: ['a']`, `session_id: 's'` and `agent: 'build'`; a row `['a command that is not a string (BUG-104)', { ...same, command: 1 }, /argument "command" is missing or not a string/]`; a case `names every unknown argument in sorted order (BUG-104)`: `{ ...same, zeta: 1, alpha: 2 }` blocks with `arguments "alpha", "zeta" are not supported`; a case `forwards a subtask's command (BUG-104)`: `{ ...same, command: 'cc-review' }` returns `''` and the guard receives one `Agent` payload.
  - [X] [T-001-B] Run `npx vitest run tests/hooks/opencode-guard.test.js`. Expected red: FAIL the four unknown-argument rows, the `command: 1` row and the sorted-names case (today all six are forwarded); PASS the subtask `command` case and every other test. Any other result halts the task.
  - [X] [T-001-C] Modify `project-template/.opencode/plugin/conductor-guard.js` per the spec and decisions 1-3; `bashTool` uses the helpers and its text stays the same. The comment above `TASK_ARGS` says why: `task` starts a new session, so an argument this guard does not know could change which session, model or files it runs with, and `command` only names the slash command that started a subtask (BUG-104).
  - [X] [T-001-D] Run `npx vitest run tests/hooks/opencode-guard.test.js tests/installer/harness-commands.test.js`. Expected: all green.
  - [X] [T-001-E] `git add -u project-template/.opencode/plugin/conductor-guard.js tests/hooks/opencode-guard.test.js docs/superpowers/plans/2026-12-01-bug104-opencode-guard-task-tool-forwards.md`
  - [ ] [T-001-F] `git commit -m "fix: block OpenCode task arguments outside a closed set [BUG-104]"`

### Task 2: closeout

- [ ] [T-002] Verify and open the PR
  - [ ] [T-002-A] Run `npx vitest run tests/unit/gitignore-block-parity.test.js`. Expected: green.
  - [ ] [T-002-B] Capture the before and after screenshots (the extra-argument demo on `main` and on the branch, and the test runs) as PNGs in the scratchpad; never committed.
  - [ ] [T-002-C] `git add -u` the plan, `git commit -m "docs: tick the BUG-104 plan [BUG-104]"`, push, and open the PR with `Closes #366`, `Closes #371`, `Closes #372` and the screenshots attached.

## Test list

- [ ] [T-001] `tests/hooks/opencode-guard.test.js` (Task 1): one block per unknown argument; sorted names; `command` string forwarded, non-string blocked.

## Commit order

1. Task 0: spec, plan and the two `.gitignore` leaves.
2. Task 1: tests and plugin change in one commit.
3. Task 2: plan ticks.

## Identified risks

- An OpenCode release that sends a new harmless field on every task would be blocked until it is added to the set.
  That is the closed-set trade the guard already makes for `bash` (`[BUG-071]`), and the reason names the field.
