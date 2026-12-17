# BUG-118: the Codex install writes AGENTS.md, implementation plan

**Goal:** `--project --codex` writes the project rules to `AGENTS.md`, every script reads the rules file through one
resolver, and no rendered Codex skill names `CLAUDE.md`; Claude Code installs stay byte for byte.

**Architecture:** a new resolver `scripts/instructions-file.mjs`, a new installer module
`lib/installer/agents-md.mjs` called from `deployProject` when `codex` is set, a `CLAUDE.md` to `AGENTS.md` rewrite in
`renderCommand`'s Codex skill output, and data-only additions to `CONTROL_PLANE` / `CONTROL_PLANE_NAMES`.

**Tech stack:** Node ESM, vitest, `node:` builtins only.

**Spec:** `docs/superpowers/specs/2026-12-17-bug118-codex-agents-md-design.md`

## Global constraints

- Records are not touched: `VERSION`, package versions, `CHANGELOG.md`, the backlog, `.claude/memory/**`, the README
  "Known limits" line.
- No new dependency. Protected surface touched: `scripts/orchestrate.mjs` (two constant lists and one reader),
  `scripts/doc-locations.mjs`; both exercised only through tests.
- The spec and plan files are new under directories ignored until their leaf lands: `git add -f`. The two new test
  files, the two new modules: plain `git add`. Every other file is tracked: `git add -u <path>`. Never bare `git add -u`.

## Tasks

### Task 1: failing tests

- Test: `tests/installer/codex-agents-md.test.js` (AC1, AC2, AC4, AC5, AC6)
- Test: `tests/scripts/instructions-file.test.js` (AC3: resolver, doc-locations, init-wizard)
- Test: `tests/scripts/orchestrate-test-surface.test.js` (AC3: role models from `AGENTS.md`)
- Test: `tests/scripts/orchestrate-resume.test.js` (AC7: the two pins)

### Task 2: resolver and scripts

- Files: `scripts/instructions-file.mjs`, `scripts/init-wizard.mjs`, `scripts/doc-locations.mjs`, `scripts/orchestrate.mjs`

### Task 3: installer and renders

- Files: `lib/installer/agents-md.mjs`, `lib/installer/deploy.mjs`, `bin/code-conductor.mjs`,
  `lib/installer/harness-commands.mjs`, `project-template/.agents/skills/*/SKILL.md` (regenerated with `--write`)

### Task 4: docs

- Files: `.github/wiki/pages/Harness-Support.md` (the Codex row that said no `AGENTS.md` ships), `.gitignore` (the two
  leaf lines, sorted)

## Verification

Affected suites only (CI runs the full suite): the four test files above plus `tests/installer/deploy.test.js`,
`tests/installer/cli.test.js`, `tests/installer/harness-commands.test.js`, `tests/installer/commands-parity.test.js`,
`tests/installer/templates.test.js`, `tests/scripts/doc-locations.test.js`, `tests/scripts/init-wizard.test.js`,
`tests/scripts/docs-sync.test.js`, `tests/tools/repo-invariants.test.js`, `tests/hooks/codex-guard.test.js`,
`tests/unit/gitignore-block-parity.test.js`.
