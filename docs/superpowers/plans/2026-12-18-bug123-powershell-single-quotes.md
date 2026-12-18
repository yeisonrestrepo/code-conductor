# BUG-123: single quotes in the PowerShell read allowance, implementation plan

**Goal:** under the `powershell` shell, Guard 7 allows a role's read only when PowerShell and `cmd.exe` would open the
file it checked, and every denial names a command the role may run.

**Architecture:** new checks beside `READ_CHAR_RULES` in `project-template/.claude/hooks/pre-tool-use.mjs`, copied
byte for byte to `.claude/hooks/pre-tool-use.mjs`. The grammar block (BUG-122, PR #527) does not change.
`conductor-guard.mjs` returns to its text before PR #527, so the main session's bare numbers are judged again.

**Spec:** `docs/superpowers/specs/2026-12-18-bug123-powershell-single-quotes-design.md`

## Decisions this plan takes

1. The grammar block stays untouched, so it keeps its parity with the adapter's `shellRead`. The checks run after it
   and can each give a reason.
2. The token the role wrote reaches Guards 1 and 4 under a `Symbol` key, which no JSON payload can carry.

## Tasks

- [X] [T-001] Tests first: corpus rows in `tests/fixtures/codex-payloads.js`, and the block "the powershell advice can
  be followed" in `tests/hooks/codex-guard.test.js`. The new denial rows fail; the "allowed" rows already pass.
- [X] [T-002] The quote, `=` and `type` checks, and the role texts of Guards 1 and 4. Copy the file.
- [X] [T-003] Run the affected suites: `codex-guard`, `guard7`, `guard-shell-read`, `guard3-powershell`, `guard4`,
  `pre-tool-use-contract`, `gitignore-block-parity`.
- [X] [T-004] Add both documents' leaves to `.gitignore`, commit and push.
