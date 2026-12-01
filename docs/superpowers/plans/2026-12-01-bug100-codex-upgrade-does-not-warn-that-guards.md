# BUG-100: Codex re-trust warning on every hooks.json edit, implementation plan

**Goal:** `--project --codex` says the guards are off until the hooks are re-trusted whenever it edits an existing
`.codex/hooks.json` (statuses `merged` and `malformed-replaced`), not only on `legacy-replaced`.

**Architecture:** `installCodexHook` picks its report line from the merge status through a small status-to-line map.
The re-trust clause is one constant shared by the replaced and the updated lines. The merger and its statuses do not
change.

**Tech stack:** Node ESM, `node:` builtins only, vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-bug100-codex-upgrade-does-not-warn-that-guards-design.md`.

## Global constraints

- Records are not touched: `VERSION`, `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency. No workflow file, hook, template or settings file changes.
- Protected surface touched: the installer (`lib/installer/deploy.mjs`). It is exercised only through its tests.
- Never bare `git add -u`; every staging step names its paths.
- Affected suites only, locally: `tests/installer/deploy.test.js`, `tests/installer/cli.test.js` (it pins the
  generic line on a fresh install) and `tests/unit/gitignore-block-parity.test.js` (two new docs leaves). The full
  suite runs in CI.

## Decisions this plan takes

1. **Map, not an if-chain.** `CODEX_HOOK_LINES` maps `legacy-replaced`, `merged` and `malformed-replaced` to their
   lines; any other in-place status falls back to the generic line. It keeps `installCodexHook` under 30 lines.
2. **Existing tests that drive `merged` change their expectation.** `keeps host hooks, adds ours once and leaves a
   re-run unchanged` and `keeps a host entry whose command only contains pre-tool-use.mjs (BUG-096)` start from a
   host `hooks.json`, so their first run is `merged`. Under the spec they print the updated line. The re-run in the
   first case is `unchanged` and keeps the generic line.

---

- [ ] [T-000] Task 0: commit the spec and the plan
  - [X] [T-000-A] Add `!/docs/superpowers/plans/2026-12-01-bug100-codex-upgrade-does-not-warn-that-guards.md` after line 231 and `!/docs/superpowers/specs/2026-12-01-bug100-codex-upgrade-does-not-warn-that-guards-design.md` after the last `2026-11-30` specs leaf, in the `.gitignore` tracked-surface block.
  - [X] [T-000-B] `git add -f docs/superpowers/specs/2026-12-01-bug100-codex-upgrade-does-not-warn-that-guards-design.md docs/superpowers/plans/2026-12-01-bug100-codex-upgrade-does-not-warn-that-guards.md` then `git add -u .gitignore`.
  - [ ] [T-000-C] `git commit -m "docs: add the BUG-100 Codex re-trust warning spec and plan [BUG-100]"`

### Task 1: the updated line for every edit of an existing hooks.json

**Files:**
- Modify: `lib/installer/deploy.mjs` (`installCodexHook`, 348-358; new constants above it)
- Test: `tests/installer/deploy.test.js` (describe `deployProject: Codex hook (FEAT-048, BUG-094)`, 928-1057)

**Interfaces:**
- `const CODEX_RETRUST = 'Codex asks for trust again after this edit, so the guards are not enforced until you re-trust the hooks in Codex with /hooks';`
- `CODEX_HOOK_LINES`: `legacy-replaced` → `replaced the old Codex guard hook in .codex/hooks.json; ${CODEX_RETRUST}`
  (byte-identical to today's line); `merged` and `malformed-replaced` →
  `updated the Codex hooks in .codex/hooks.json; ${CODEX_RETRUST}`.
- `installCodexHook` reports `code-conductor: ${CODEX_HOOK_LINES[status] ?? CODEX_TRUST_ONCE}` when `status` is
  truthy, where `CODEX_TRUST_ONCE` is today's generic text. The comment says why: any edit of an existing
  `hooks.json` makes Codex drop the trust, so the guards are off until `/hooks` (BUG-100).

- [ ] [T-001] Tests, then the installer
  - [ ] [T-001-A] Modify `tests/installer/deploy.test.js`: add `const UPDATED = 'code-conductor: updated the Codex hooks in .codex/hooks.json; Codex asks for trust again after this edit, so the guards are not enforced until you re-trust the hooks in Codex with /hooks';` beside `REPLACED`. Change `keeps host hooks, adds ours once and leaves a re-run unchanged`: the first run expects `UPDATED` and not `INSTALLED`; the second expects `INSTALLED` and not `UPDATED`; neither contains `REPLACED`. Change the BUG-096 case to expect `UPDATED`, not `INSTALLED`, and not `REPLACED`. Add `not.toContain(UPDATED)` to `installs the adapter and hooks.json and tells the user to trust it with the codex option` and to both runs of the BUG-094 case. Add two cases: (A) `warns that the guards are off after an upgrade from 1.59.6 (BUG-100)`: write `{ hooks: { PreToolUse: [OURS] } }`, deploy with `codex: true`; `UserPromptSubmit` equals `[OURS_CONTEXT]`; `said` contains `UPDATED` and neither `INSTALLED` nor `REPLACED`; `UPDATED` contains `.codex/hooks.json`, `not enforced until` and `/hooks`. (B) `warns that the guards are off after replacing a malformed hooks.json (BUG-100)`: write `{not json` to `hooks.json`, deploy; `warned` has a line containing `was not valid JSON`; `said` contains `UPDATED` and not `INSTALLED`.
  - [ ] [T-001-B] Run `npx vitest run tests/installer/deploy.test.js -t "Codex hook"`. Expected red, full match set of the filter (the `Codex hook (FEAT-048, BUG-094)` describe only): FAIL the two changed `merged` cases and the new (A) and (B), since today's installer prints `INSTALLED` for `merged` and `malformed-replaced`; PASS every other case of the describe (the symlink case is skipped where symlinks are unavailable). Any other result halts the task.
  - [ ] [T-001-C] Modify `lib/installer/deploy.mjs` per the interfaces above.
  - [ ] [T-001-D] Run `npx vitest run tests/installer/deploy.test.js tests/installer/cli.test.js`. Expected: all green.
  - [ ] [T-001-E] `git add -u lib/installer/deploy.mjs tests/installer/deploy.test.js docs/superpowers/plans/2026-12-01-bug100-codex-upgrade-does-not-warn-that-guards.md`
  - [ ] [T-001-F] `git commit -m "fix: warn that the Codex guards are off after any hooks.json edit [BUG-100]"`

### Task 2: closeout

- [ ] [T-002] Verify and open the PR
  - [ ] [T-002-A] Run `npx vitest run tests/unit/gitignore-block-parity.test.js`. Expected: green.
  - [ ] [T-002-B] Capture the after screenshot: the same upgrade demo run on `main` (before) and on the branch (after), plus the affected test run, rendered to PNG in the scratchpad; never committed.
  - [ ] [T-002-C] `git add -u docs/superpowers/plans/2026-12-01-bug100-codex-upgrade-does-not-warn-that-guards.md`, `git commit -m "docs: tick the BUG-100 plan [BUG-100]"`, push, and open the PR with `Closes #363` and the screenshots attached.

## Test list

- [ ] [T-001] `tests/installer/deploy.test.js` (Task 1): upgrade from 1.59.6 prints the updated line; malformed replace prints the updated line; host-only file prints the updated line then the generic line on re-run; fresh install and legacy replace unchanged.

## Commit order

1. Task 0: spec, plan and the two `.gitignore` leaves.
2. Task 1: test and installer change in one commit, so no commit leaves the suite red.
3. Task 2: plan ticks.

## Identified risks

- A test elsewhere pins the generic line for a `merged` run. Caught by T-001-D (`cli.test.js` covers the CLI path,
  which is a fresh install, `created`).
- The replaced line drifting while it moves into the map. Caught by the existing `REPLACED` constant, which pins it
  byte for byte.
