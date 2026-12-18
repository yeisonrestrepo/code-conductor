# Issue #538: implementation plan

**Spec:** `docs/superpowers/specs/2026-12-18-issue538-session-id-conflict-design.md`

### Task 1: refuse the conflict

- [x] `scripts/session-env.mjs`: `sessionIdWarning` becomes `sessionIdConflict`; `cli()` in `scripts/orchestrate.mjs`
  refuses before it runs `start` or `resume`.
- [x] `cc-orchestrate.md` (both copies), its renders and the Codex substitutions; the Harness-Support wiki row.
- [x] Tests: `session-env`, `orchestrate-codex`, `orchestrate-resume`, `commands-parity`.
