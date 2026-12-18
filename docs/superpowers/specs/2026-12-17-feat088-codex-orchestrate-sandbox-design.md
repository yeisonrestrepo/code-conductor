# FEAT-088: `cc-orchestrate` on Codex, and scripts that work inside its sandbox

**Item:** `[FEAT-088]` (issue #506). Pillar 5: infrastructure, ecosystem and QA. Builds on `[BUG-120]` (the Codex
guard adapter) and `[FEAT-089]` (the band agents on Codex and `scripts/child-process.mjs`), both on `main`.

## Problem

Three things keep `cc-orchestrate` off Codex:

1. `orchestrate.mjs` binds a run to `CLAUDE_CODE_SESSION_ID`, which Codex never sets. Codex sets `CODEX_SESSION_ID`
   in every shell command, and the same value reaches its hooks as `session_id`, the binding Guard 6 needs.
2. In Codex's default Linux sandbox a Node child process with piped output fails or hangs
   ([openai/codex#64509](https://github.com/openai/codex/issues/64509)). `[FEAT-089]` moved four scripts to
   `runChild`, which uses files. `conductor-db`, `resume-read`, `security-scan`, `session-id` and `session-metrics`
   still use pipes, and so does the base commit's scanner that `handback security` re-runs (`[FEAT-089]` O6).
3. `[BUG-117]` took the Codex render of `cc-orchestrate` off the install and made the installer remove it.

## Solution

**Session id.** `scripts/session-env.mjs` exports `sessionIdFrom(env)`: a non-blank `CODEX_SESSION_ID` (trimmed)
wins, otherwise `CLAUDE_CODE_SESSION_ID` is returned untouched. `orchestrate.mjs` and `session-id.mjs` use it.

**Child processes.** The other five scripts use `runChild`, so only `child-process.mjs` imports `node:child_process`.
`security-scan.mjs` now imports `./child-process.mjs`, so `baseScan` takes both files from the base commit into one
temporary directory: the change under scan can edit neither. A base that tracks the scanner and not the helper halts
`ORCH_SECURITY_SCAN_FAILED` and names the file to commit. A base scanner from before this change still loads.

**A named cause.** When a child cannot start, for example with no writable temporary directory, `orchestrate`,
`docs-sync`, `release` and `resume-read` carry the error's message instead of an empty result.

**The skill.** `cc-orchestrate` leaves `CODEX_EXCLUDED`, so the installer ships it and no longer removes it. Its
render replaces each `Agent` dispatch with `spawn_agent`, `agent_type` `conductor-<role>` and `fork_turns` `"none"`,
as `[FEAT-089]` does elsewhere, and adds an "On Codex" section. `cc-spec` and `cc-plan` keep their "a run is live in
this session" stop, and `cc-stack` its `/cc-orchestrate start` sentence, since a Codex session can now hold a run.

## Decisions

- **D1. Codex wins when both ids are set (needs owner OK).** No variable tells the two nestings apart, since both
  are inherited. The issue names Codex inside a Claude Code terminal as the case to handle. The reverse, Claude Code
  started from a Codex shell, would bind to the Codex id.
- **D2. No network: the dependency scan is recorded as not covered (needs owner OK).** `start` reads
  `CODEX_SANDBOX_NETWORK_DISABLED=1` and records `not-covered`, and the start line gives the reason. The variable's
  name comes from Codex's source and has not been measured here. If Codex does not set it, the audit fails and the
  run halts `ORCH_SECURITY_ESCALATE` or `ORCH_SECURITY_SCAN_FAILED`, as today.
- **D3. Approvals (needs owner OK).** No step of a run commits. A commit the owner asks for, `--ticket` and the ticket
  write-back request approval for that one command, and the skill stops when approvals are off or it is refused. It
  never asks for network access for the whole sandbox.
- **D4. `- Role models:` has no effect on Codex (needs owner OK).** Its values are Claude aliases. The skill passes no
  model and says so. Naming Codex models in that line is a later item.
- **D5. The halt reason with no id is unchanged,** so Claude Code's text stays as it is.

## Out of scope

- The live Codex suite and its CI job (`[FEAT-091]`, #511), and Windows and macOS sessions.

## Acceptance criteria

- [x] **AC1.** `sessionIdFrom` follows the order above.
- [x] **AC2.** `start` binds to `CODEX_SESSION_ID`, alone or beside `CLAUDE_CODE_SESSION_ID`, and with neither halts
  `ORCH_NO_SESSION_ID` with the same reason as before. `session-id.mjs` prints the same id.
- [x] **AC3.** A run started with `CODEX_SESSION_ID` is enforced by the real Codex adapter: the dispatch and a write to
  `.conductor/` pass, a repository write and a nested dispatch are denied.
- [x] **AC4.** Only `child-process.mjs` in `scripts/` imports `node:child_process`.
- [x] **AC5.** `handback security` loads the scanner and its helper from the base commit, and names a missing helper.
- [x] **AC6.** With the network off, `start` records and reports the dependency scan as not covered.
- [x] **AC7.** With no temporary directory, `start` names the cause.
- [x] **AC8.** The Codex render ships, names no Claude Code tool, and a re-install keeps it.
- [ ] **AC9.** In a live Codex session, in the default sandbox, a run starts, installs a role, dispatches it and ends.
  Pending `[FEAT-091]`.
