# BUG-120: Codex guards cover patches, subagents and dispatches, implementation plan

**Goal:** the Codex adapter maps `apply_patch`, the collaboration tools and `agent_type` to the calls the
unchanged guard knows, and answers every ask as a deny.

**Spec:** `docs/superpowers/specs/2026-12-17-bug120-codex-guards-coverage-design.md`.

**Tech stack:** Node ESM, vitest, `node:` builtins only.

## Global constraints

- The guard (`pre-tool-use.mjs`) and `.codex/hooks.json` are not edited.
- Claude Code, OpenCode and Antigravity files are not edited.
- Records (`VERSION`, `CHANGELOG.md`, the backlog, `.claude/memory/**`) are not touched.

## Tasks

- [x] **T1 (red):** `tests/hooks/codex-guard-coverage.test.js` drives the installed adapter for the five
  measured rows, the ask rewrite, the main session's create/edit/delete/dispatch, the patch grammar and
  confinement, collaboration names and identity, and pins `MARKER` to the OpenCode plugin's.
- [x] **T2 (green):** `project-template/.codex/hooks/conductor-guard.mjs` gains identity mapping, the patch
  parser, the collaboration map, the per-file loop and the ask-to-deny rewrite.
- [x] **T3:** `lib/installer/deploy.mjs` reports the lean notice from `installCodexHook`; a test in
  `tests/installer/deploy.test.js` checks it is said under lean and not under strict.
- [x] **T4:** `.github/wiki/pages/Harness-Support.md`, Codex table: Guard 2 and `apply_patch`, Guards 5-7,
  asks, `write_stdin`.
- [x] **T5:** run `tests/hooks/codex-guard-coverage.test.js`, `tests/hooks/codex-guard.test.js`,
  `tests/installer/deploy.test.js`, `tests/installer/templates.test.js`, `tests/tools/repo-invariants.test.js`
  and `tests/unit/gitignore-block-parity.test.js`.
