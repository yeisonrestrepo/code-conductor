# FEAT-088: Scripts that work inside Codex's sandbox, and a run bound to Codex's session id

**Item:** `[FEAT-088]` (issue #506). Pillar 5: infrastructure, ecosystem and QA. Needs #503 (`[BUG-120]`) and #505
(`[FEAT-089]`) for its third part only.

## Problem

Three things keep `cc-orchestrate` off Codex (issue #506):

1. `orchestrate.mjs` binds a run to `CLAUDE_CODE_SESSION_ID`, which Codex never sets. Codex sets `CODEX_SESSION_ID`
   in every shell command, and the same value reaches its hooks as `session_id`, which is the binding Guard 6 needs.
2. In Codex's default sandbox (network access off), Linux blocks a call Node needs to give a child process piped
   stdio ([openai/codex#64509](https://github.com/openai/codex/issues/64509)). `spawnSync` returns `EPERM`, often
   with empty output, or hangs. Nine bundled scripts start child processes: `conductor-db`, `docs-sync`,
   `orchestrate`, `release`, `resume-read`, `security-scan`, `session-id`, `session-metrics` and `ticket`. The same
   calls work when the child's stdin, stdout and stderr are files.
3. `[BUG-117]` (D1) took the Codex render of `cc-orchestrate` off the install and made the installer remove it.

## Solution

**One session id resolver.** `scripts/session-env.mjs` exports `sessionIdFrom(env)`: a non-blank `CODEX_SESSION_ID`
(trimmed) wins, otherwise `CLAUDE_CODE_SESSION_ID` is returned untouched. `orchestrate.mjs`'s `cli` and
`session-id.mjs` call it instead of reading `CLAUDE_CODE_SESSION_ID`. Codex wins when both are set because a Codex
session started from a Claude Code terminal inherits `CLAUDE_CODE_SESSION_ID`, and binding to it would leave Guard 6
watching the wrong session.

**One child-process helper.** `scripts/child-io.mjs` exports `spawnSync` and `execFileSync` with
`node:child_process`'s own signatures, so each of the nine scripts changes only its import line.

- Outside the sandbox the call is `node:child_process`'s own, unchanged. Only an `EPERM` from it, which means the
  child never started, is retried through files.
- Inside the sandbox it goes through files up front, because the defect can hang rather than fail. Codex sets
  `CODEX_SANDBOX_NETWORK_DISABLED=1` in every command it runs without network access, which is exactly when the
  defect applies.
- Through files: a private directory from `mkdtempSync` under `os.tmpdir()` (owner-only, random name), which the
  workspace-write sandbox lets the agent write. A piped stdin slot reads a file holding `options.input` (empty when
  there is none), and piped stdout and stderr slots write files. A slot set to `ignore`, `inherit` or an fd is
  passed through. The result has the shape `spawnSync` returns, decoded by `options.encoding`. The directory is
  removed on every path, a missing command included.
- With no temporary directory (a read-only sandbox), the call fails with `error.code` `CHILD_IO_NO_TEMP` and a
  message naming the directory and the cause, instead of an empty result.

`orchestrate.mjs`'s `CONTROL_PLANE` gains `scripts/child-io.mjs` and `scripts/session-env.mjs`, the modules its
imports now load.

## Decisions

- **D1. The Codex render of `cc-orchestrate` is not restored in this change.** The render dispatches band agents and
  relies on Guards 5 to 7, which Codex gets only from #505 and #503, both unmerged. Restoring it now would ship a
  skill whose every dispatch fails, the reason `[BUG-117]` removed it, and would conflict with #505's edits to the
  Codex preamble and substitutions. This answers the issue's third question: the helper and the resolver ship
  first, because they fix skills that already ship on Codex. Restoring the render, and the skill's text for
  approvals when `.git` is read-only, follow #505. **Needs owner OK.**
- **D2. Codex wins when both ids are set.** No variable tells the two nestings apart, since both are inherited. The
  issue names Codex inside Claude Code as the case to handle; the reverse (Claude Code started from a Codex shell)
  would bind to the Codex id. **Needs owner OK.**
- **D3. The halt reason with no id is unchanged** (`CLAUDE_CODE_SESSION_ID is absent or empty, ...`), so Claude
  Code's halt text stays byte-identical.
- **D4. File mode does not enforce `maxBuffer`.** Files have no buffer limit; no caller depends on `ENOBUFS`.
- **D5. Sandbox detection uses `CODEX_SANDBOX_NETWORK_DISABLED`**, from Codex's source, not measured on this branch.
  The `EPERM` retry covers a sandbox that does not set it, except the hang.
- **D6. The `security` role's dependency scan without network** is left to the change that restores the skill,
  since only a run on Codex reaches it; the role's `SCANS:` line already has a `dependency=not-covered` value.

## Out of scope

- The Codex render of `cc-orchestrate` and the retired-skills list (D1).
- The live Codex suite (#511) proving a run end to end in the real sandbox.

## Acceptance criteria

- [ ] **AC1.** `sessionIdFrom` returns a non-blank, trimmed `CODEX_SESSION_ID` over `CLAUDE_CODE_SESSION_ID`, and
  `CLAUDE_CODE_SESSION_ID` untouched when there is no Codex id.
- [ ] **AC2.** `orchestrate.mjs start` binds the run to `CODEX_SESSION_ID` when it is set, alone or with
  `CLAUDE_CODE_SESSION_ID`, and halts `ORCH_NO_SESSION_ID` with the same reason as before when neither is.
- [ ] **AC3.** `session-id.mjs` prints `CODEX_SESSION_ID` the same way, cacheless.
- [ ] **AC4.** With `CODEX_SANDBOX_NETWORK_DISABLED=1`, `spawnSync` and `execFileSync` return the same result as
  through pipes (input, stdout, stderr, status, encoding or Buffer, `null` for a slot that is not piped), and leave
  no temporary files.
- [ ] **AC5.** Without it, both return what `node:child_process` returns.
- [ ] **AC6.** With no temporary directory, the call fails with `CHILD_IO_NO_TEMP` naming the cause.
- [ ] **AC7.** Each of the nine scripts imports `./child-io.mjs`, and no script but `child-io.mjs` imports
  `node:child_process`.
- [ ] **AC8.** Inside the sandbox variable, a run starts, installs a role and ends, and records the same run as
  outside it.
- [ ] **AC9.** Claude Code's behaviour, halt codes and reasons included, is unchanged: every existing suite for the
  nine scripts passes with only the fixture changes the new files need.
