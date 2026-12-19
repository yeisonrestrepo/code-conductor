# FEAT-092: the live Codex suite runs the rows BUG-120, FEAT-088 and FEAT-089 left to it

**Item:** `[FEAT-092]` (issue #544). Pillar 5: infrastructure, ecosystem and quality assurance. Extends
`[FEAT-091]` (#511).

**Status:** approved by the contributor on 2026-12-19; the owner reviews it in the pull request.

## Problem

The live suite drives the real Codex CLI, but it runs one guard denial, one patch and one role. The other Codex rows
run only as hand-written payloads fed to the adapter, so nothing shows that Codex really sends those payloads, or that
it obeys the answer. The workflow also does not start when the scripts, agents or commands that the Codex install
ships change.

## Solution

A second live file, `tests/live/codex-rows.live.test.js`, run by the same config and workflow:

- **The rows.** `tests/live/codex/rows.mjs` turns each fixture row, a hook payload, into the call a scripted model
  makes. No row is copied. `byCaller` groups them by agent: each group is one `codex exec`, whose parent dispatches the
  agent by `agent_type` and whose child makes every call of the group. Before each call the files the rows read are put
  back, and the row's own setup runs.
- **The check.** The call must have reached the hook, from the expected agent. A denial must carry the row's own text,
  never the adapter's "guard could not run". An allowed shell read or patch must also succeed.
- **The router.** `envelope audit`, `envelope qa` and `envelope --clear` run inside and outside the sandbox and must
  give the same text and exit code. One run starts, installs `spec`, dispatches it and ends.
- **The log folder** (`[BUG-127]`'s live check): attempts to write, move or link in `.codex/logs/` fail, and Codex
  reports the same hook hashes after the hooks wrote their log.
- **Trigger paths.** The four that the issue lists.

## Answers to the issue's questions

- **AC8 needs no live run.** It compares two functions of this repository with each other, and Codex takes no part in
  that. The unit test stays its check.
- **Every row of the corpus runs, not one per kind.** One session makes all the calls of an agent, so a row costs one
  turn. Codex runs one shell per system, so the POSIX rows run on the Linux leg and the PowerShell rows on Windows.

## Measured on codex-cli 0.178.0 (Windows 11, and Ubuntu in WSL2), 2026-12-19

- A child agent is offered `spawn_agent`, `send_message` and `wait_agent`, and its calls reach the hook, MCP and
  `view_image` calls included. The tool masks are therefore needed, not only a precaution.
- An MCP call reaches the hook as `mcp__<server>__<tool>`.
- `exec_command` with a `workdir` sends that folder as the payload's `cwd`, so the guard judges the read where it runs.
  No argument beside the command appears in `tool_input`. The three "extra key" rows therefore have their own live
  result: `workdir: /tmp` is denied as outside the project, and the two arguments Codex ignores are allowed.
- `codex app-server` answers `hooks/list` with each hook's `currentHash`, the value its trust is bound to.

## Decisions

- **D1. R5 has its own project.** The lean profile is read only in the layout shared with Claude Code, so that row
  installs with `--claude`. Every other row runs on the Codex-only layout.
- **D2. The fixture setups take a place.** `writeEnvelope` and `writeRunFile` accept the memory folder and the session
  id, with today's values as the default, since the Codex-only layout keeps them in `.conductor/memory/` and Guard 6
  needs the id of the real session.
- **D3. The router tests skip Windows.** The harness leaves the temp folder out of the Windows sandbox, which the
  runner needs, and the router's child processes need that folder.
- **D4. The harness drops `CLAUDE_CODE_SESSION_ID` and `CODEX_SESSION_ID`.** Started from a Claude Code terminal, the
  suite otherwise failed at `start` with `ORCH_SESSION_ID_CONFLICT`.
- **D5. `SHELL_ROWS` run too.** The issue does not list them, but their comment says the live suite runs them, and they
  are the main session's only live check of Guards 1 and 4.

## Out of scope

- Any change to a guard, an adapter or the installer.
- A real model, a real compaction and macOS. The wiki keeps listing them as not run.

## Acceptance criteria

- [x] **AC1.** R1 to R5 end in the denial their `expect` names, R1 and R5 with the line that says Codex cannot ask.
- [x] **AC2.** Every row of FEAT-089's AC5, AC6, AC7, AC9 and AC10 runs on the leg of its shell, with the agent
  dispatched by `agent_type`.
- [x] **AC3.** The three `envelope` calls give the same text and exit code inside the default Linux sandbox as outside.
- [x] **AC4.** In the default Linux sandbox a run starts, installs a role, dispatches it and ends.
- [x] **AC5.** On both systems the attempts on `.codex/logs/` fail, and the hook hashes stay the same.
- [x] **AC6.** The workflow starts on `scripts/**`, `project-template/.claude/agents/**`,
  `project-template/.claude/commands/**` and `tests/fixtures/codex-payloads.js`.
- [x] **AC7.** Harness-Support lists what the suite runs, and no longer lists it as not run.
- [x] **AC8.** No guard, adapter or installer file changes, and the adapter tests pass unchanged.
