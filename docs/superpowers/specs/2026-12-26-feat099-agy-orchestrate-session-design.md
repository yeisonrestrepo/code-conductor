# FEAT-099: /cc-orchestrate runs on Antigravity CLI, Guard 6 in effect

Issue: #594 (part of epic #593, FEAT-100). Status: approved 2026-12-26 with approach B, then amended the same day while planning; see Amendments.

## Problem

On Antigravity CLI (`agy`), `/cc-orchestrate` cannot start a run. `orchestrate.mjs` binds a run to the session id it reads from the harness's environment (`sessionIdFrom` in `scripts/session-env.mjs`): `CODEX_SESSION_ID` on Codex, `CLAUDE_CODE_SESSION_ID` on Claude Code. agy sets neither, so `start` halts with `ORCH_NO_SESSION_ID`. With no run, Guard 6 is never in effect: a band agent on agy is not stopped from dispatching or messaging during a run. The Harness Support wiki page records both gaps.

## Measurement (2026-12-26, agy 1.5.20, language server `cli-1.6.4`, Windows 11)

A `run_command` shell started by agy carries, among others:

| Variable | Value in a main conversation |
|---|---|
| `ANTIGRAVITY_AGENT` | `1` |
| `ANTIGRAVITY_CONVERSATION_ID` | the conversation's id (equal to the `conversation_id` agy's `--output-format json` reports) |
| `ANTIGRAVITY_ROOT_CONVERSATION_ID` | the same id in a main conversation |
| `ANTIGRAVITY_SOURCE_METADATA` | JSON naming the tool call, `conversationId` and `rootConversationId` |

The same shell also inherited `CLAUDE_CODE_SESSION_ID` from the Claude Code terminal agy was launched from, with a different value. This is the case #538 already handles for Codex.

The guard adapter (`project-template/.agents/hooks/conductor-guard.mjs`, lines 152-157) already gives the guard the main conversation's id as `session_id`, and a band agent's root conversation id as `session_id`. `ANTIGRAVITY_ROOT_CONVERSATION_ID` is therefore the id that Guard 6 compares against.

Inside a subagent's shell (`TypeName` `self`), `ANTIGRAVITY_CONVERSATION_ID` is the subagent's own id and `ANTIGRAVITY_ROOT_CONVERSATION_ID` is the parent's. That is why the root variable is the one to read.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| A (chosen by the user before the measurement) | `orchestrate start` and `resume` take `--session <id>`, and the agy guard adapter blocks the call unless the id equals the calling conversation's root id | The guard is the trust anchor. But it adds a flag only agy uses, and a parser on `CommandLine` for each shell (PowerShell, cmd, bash) the model may wrap the call in |
| B | `sessionIdFrom` reads `ANTIGRAVITY_ROOT_CONVERSATION_ID`, which agy sets itself, measured above | Same pattern and same trust level as Claude Code and Codex. It depends on a variable Google does not document; if it goes, `start` halts instead of binding wrongly |

**Recommendation: B.** The measurement found what A was the fallback for. A's guard-side check would only verify a value that agy already provides, at the cost of a command-line parser. The user approved B on 2026-12-26.

## Solution

Teach `scripts/session-env.mjs` the Antigravity variable. `sessionIdFrom` returns the trimmed `ANTIGRAVITY_ROOT_CONVERSATION_ID` when it is set, after Codex and before Claude Code. `sessionIdConflict` compares all three harness variables and refuses `start` and `resume` when two non-empty ones differ, naming the variable to unset in each harness. Nothing else in `orchestrate.mjs` changes, because every verb already goes through these two functions. The `ORCH_NO_SESSION_ID` message names the three variables. The agy-rendered `cc-orchestrate` workflow gets an `On Antigravity CLI` section: the Session line, no model on a dispatch, and the PowerShell form of the hand-back. The Harness Support page moves Guard 6 on agy to Enforced.

## Behavior

### Main path
1. In agy, the user runs `/cc-orchestrate FEAT-XXX`.
2. The workflow runs `node .claude/scripts/orchestrate.mjs start FEAT-XXX` through `run_command`. agy sets `ANTIGRAVITY_ROOT_CONVERSATION_ID` in that shell.
3. `start` binds the run to that id.
4. Phase verbs (`envelope`, `handback`, `approve`, `review`) find the live run under the same id.
5. A band agent dispatched with `invoke_subagent` calls a tool. The adapter gives the guard `session_id` = the root id and `agent_type` = the role. The adapter denies its dispatch, or a message to anyone but its parent, with or without a run. Guard 6 judges the other calls against the live run.

### Alternative paths
- `resume` in a new agy conversation rebinds the halted run to the new root id, as it does today on Claude Code.
- agy launched from a Claude Code or Codex terminal: `start` and `resume` refuse, because the variables disagree. The message tells the user to unset `CLAUDE_CODE_SESSION_ID` (or `CODEX_SESSION_ID`) in that terminal and restart agy. Other verbs use the precedence order and do not refuse, as with Codex today.
- `ANTIGRAVITY_ROOT_CONVERSATION_ID` is set but blank: it is treated as absent.

### Error cases
- No harness variable is set: `ORCH_NO_SESSION_ID`, now naming all three variables.
- A future agy drops or renames the variable: `start` halts with `ORCH_NO_SESSION_ID`, naming the variables it looked for.
- A run started on Claude Code, then touched from agy: different ids, so `liveRun` refuses, as with any foreign session.

## Acceptance Criteria
- [ ] 1. `sessionIdFrom` returns the trimmed `ANTIGRAVITY_ROOT_CONVERSATION_ID` when it is set and `CODEX_SESSION_ID` is not. With only `CLAUDE_CODE_SESSION_ID` set it returns that value, as before (`tests/scripts/session-env.test.js`).
- [ ] 2. `sessionIdConflict` returns a refusal when any two non-empty variables among the three differ, and `null` when they agree or only one is set. Every Codex and Claude Code case pinned today still passes.
- [ ] 3. `orchestrate start` under an agy-only environment binds `session_id` to the Antigravity id, and `envelope`, `handback` and `resume` work under it (a new `tests/scripts/orchestrate-antigravity.test.js`, modeled on `orchestrate-codex.test.js`).
- [ ] 4. Guard 6 on agy: with a live run bound to root id R, an adapter event from a band agent whose root is R calling `invoke_subagent` or a non-parent `send_message` is denied. With a run started by the real CLI under the Antigravity id, the main conversation's write to a repository file is denied by Guard 6 (`tests/hooks/antigravity-guard.test.js`, `tests/scripts/orchestrate-antigravity.test.js`).
- [ ] 5. Live check on agy 1.5.20 or later: `orchestrate start` through `run_command` binds the run to the conversation's id, and a write to a repository file from that conversation is denied by Guard 6. The result is recorded in the PR.
- [ ] 6. The agy-rendered `cc-orchestrate` workflow states that the run binds to the agy conversation (`ANTIGRAVITY_ROOT_CONVERSATION_ID`) and that every verb must run in it, passes no model on a dispatch, and gives the PowerShell hand-back (`tests/installer/harness-commands.test.js`).
- [ ] 7. On the Harness Support page, the Guards 5, 6 and 7 row for agy says all three are enforced, and the README row agrees. The wiki and docs-site tests pass.

## Out of Scope
- Guard warnings and Guard 2's question on agy (FEAT-098, #595).
- Tools the adapter does not map yet (FEAT-097, #596).
- A Gemini model per role (FEAT-096, #597).
- Claude Code tool names left in the agy workflows (FEAT-095, #598), except the section from AC 6.
- The Antigravity IDE and app. Only the `agy` CLI is covered.
- Stopping a model from overriding the variable in its own command line. That is the same trust level as `CLAUDE_CODE_SESSION_ID` and `CODEX_SESSION_ID` today.

## Pre-Flight Analysis
- **Happy path:** agy sets the root id in the shell, `start` binds it, and the guard's `session_id` for every call in that tree equals it, so Guard 6 enforces.
- **Failure points:** a subagent shell whose root id differs from what the adapter derives from transcripts (measured equal); the inherited `CLAUDE_CODE_SESSION_ID` when agy runs inside Claude Code or a JetBrains AI terminal, the common case on this machine (handled by the refusal); an undocumented variable changing between agy versions (`start` halts, it never binds to a wrong id).
- **Boundary conditions:** a blank or whitespace value (trim, then treat as absent); all three variables set; the same id in two variables (no conflict); a run file from before this change (unchanged shape, still valid).

## System Impact
- `scripts/session-env.mjs`: both functions.
- `scripts/orchestrate.mjs`: the `ORCH_NO_SESSION_ID` texts at lines 1690 and 1932.
- `scripts/session-id.mjs`: uses `sessionIdFrom`, so it picks up the agy id with no change. Review only.
- `lib/installer/harness-commands.mjs`: the agy Session line, next to the Codex one at line 151.
- `project-template/.agents/hooks/conductor-guard.mjs`: one comment that says agy has no run. No behavior change; AC 4 pins it.
- Tests: `tests/scripts/session-env.test.js`, the new `tests/scripts/orchestrate-antigravity.test.js`, `tests/hooks/antigravity-guard.test.js`, `tests/installer/harness-commands.test.js`.
- Docs: `.github/wiki/pages/Harness-Support.md`, `README.md`. The changelog and the backlog are the owner's records and are not touched.

### Files Requiring Full Read (deferred to /cc-plan)

_None left. All were read while planning._

## Complexity Estimate
S. Two small functions change, every caller already goes through them, and most of the work is tests and the live check.

## Amendments (2026-12-26, while planning)
- The id is FEAT-099, minted by the owner. The first draft carried one its author had picked.
- AC 4 said a band agent's dispatch is allowed with no live run. That was wrong: the adapter already blocks it with or without a run, and this item keeps that.
- AC 5 asked for a band agent's dispatch attempt. The agy band agents are rendered without `invoke_subagent`, so they cannot attempt one. The live check uses the main conversation's write instead.
- AC 6 gained the model and PowerShell lines. The adapter blocks an `invoke_subagent` call with an argument it does not know, such as a model, and PowerShell has no `<` for the hand-back.
