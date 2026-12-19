# BUG-129: deny a shell left waiting on Codex, implementation plan

**Spec:** `docs/superpowers/specs/2026-12-19-bug129-codex-waiting-shells-design.md`

**Goal:** on Codex, a call that would leave a shell or an interpreter waiting for typed commands is denied.

## Constraints

- Records are untouched: versions, `CHANGELOG.md`, the backlog, project memory and the README Known limits.
- No new dependency and no workflow change. `tools/skip-baseline.json` is unchanged: no new test is skipped on any leg.
- `pre-tool-use.mjs` and `tests/fixtures/guard3-reference.sh` are not touched.

## Decisions

1. **A reader of the line, not a pattern.** A pattern over the whole text was the first option. It cannot tell `bash`
   from `echo bash`, or a heredoc body from a command, so it would deny ordinary work.
2. **`waitingShell(text, shell)` is exported** and pure, so most rows run without a child process.
3. **Both shells share one reader.** PowerShell changes the escape character, here-strings and `{ }`.

## Tasks

- [x] T-001 `tests/fixtures/waiting-shells.js`: the waiting and the working rows, for each shell.
- [x] T-002 `conductor-guard.mjs`: the line reader, one argument reader per program, the denial text and the call in
  `shellCall`.
- [x] T-003 `tests/hooks/codex-guard.test.js`: the rows, the real guard, roles, host agents, the Guard 3 corpus and
  the longest line.
- [x] T-004 `WAITING_ROWS` in `tests/fixtures/codex-payloads.js`, run by the live suite through the real Codex CLI.
- [x] T-005 The wiki's Known limits on Codex.

## Risks

- **A safe command is denied.** The working rows cover the common forms. A miss in the other direction is allowed and
  leaves the behavior as it was.
- **A long or deeply nested line.** A test runs lines of 8192 characters, the longest Guard 3 reads.
