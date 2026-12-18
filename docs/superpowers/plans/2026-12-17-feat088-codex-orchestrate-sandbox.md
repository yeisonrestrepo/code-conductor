# FEAT-088 implementation plan: scripts that work inside Codex's sandbox

**Spec:** `docs/superpowers/specs/2026-12-17-feat088-codex-orchestrate-sandbox-design.md`. **Branch:**
`feat/issue-506-codex-orchestrate`.

## Tasks

- [x] **Task 1: failing tests.** `tests/scripts/child-io.test.js` (AC4 to AC7), `tests/scripts/session-env.test.js`
  (AC1), `tests/scripts/session-id.test.js` (AC3), `tests/scripts/orchestrate-codex.test.js` (AC2, AC8), and the
  `CONTROL_PLANE` row in `tests/scripts/orchestrate-resume.test.js`.
- [x] **Task 2: helper and resolver.** `scripts/child-io.mjs`, `scripts/session-env.mjs`.
- [x] **Task 3: wire the scripts.** The nine scripts import `./child-io.mjs`; `orchestrate.mjs` and `session-id.mjs`
  call `sessionIdFrom`; `CONTROL_PLANE` lists the two modules.
- [x] **Task 4: fixtures.** Tests that copy one script alone also copy the helpers it imports; the orchestrate
  fixture drops an inherited `CODEX_SESSION_ID` and takes extra env.
- [x] **Task 5: verify.** The new suites, the suites of the nine scripts, and the orchestrate suites one at a time
  (they flake under load), plus `tests/unit/gitignore-block-parity.test.js`.
