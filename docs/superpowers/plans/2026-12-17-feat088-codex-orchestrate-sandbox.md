# FEAT-088 implementation plan: `cc-orchestrate` on Codex

**Spec:** `docs/superpowers/specs/2026-12-17-feat088-codex-orchestrate-sandbox-design.md`. **Branch:**
`feat/issue-506-codex-orchestrate`.

## Tasks

- [x] **Task 1: session id.** `scripts/session-env.mjs`, used by `orchestrate.mjs` and `session-id.mjs`. Tests:
  `tests/scripts/session-env.test.js`, `session-id.test.js`, `orchestrate-codex.test.js`.
- [x] **Task 2: child processes.** `conductor-db`, `resume-read`, `security-scan`, `session-id` and `session-metrics`
  use `runChild`; `baseScan` loads `child-process.mjs` from the base commit. Tests: `child-process.test.js`,
  `orchestrate-handback.test.js` L4b and L4c.
- [x] **Task 3: named causes and the dependency scan with no network.** `orchestrate.mjs`, `docs-sync.mjs`,
  `release.mjs`, `resume-read.mjs`. Tests: `orchestrate-codex.test.js`.
- [x] **Task 4: the Codex render.** `lib/installer/harness-commands.mjs`, re-rendered skills, the wiki's Harness
  Support page. Tests: `tests/installer/harness-commands.test.js`, `deploy.test.js`.
- [x] **Task 5: verify.** The suites of the changed scripts, the orchestrate suites, the installer suites and
  `tests/unit/gitignore-block-parity.test.js`, one vitest process at a time.
- [ ] **Task 6: live check.** Pending `[FEAT-091]` (#511).
