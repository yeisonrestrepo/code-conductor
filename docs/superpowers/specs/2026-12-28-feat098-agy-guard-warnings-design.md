# FEAT-098: guard warnings and Guard 2's question on Antigravity CLI

Issue: #595 (part of epic #593, FEAT-100). Status: approved 2026-12-28 (the user asked for #595 end to end, without a stop at each approval).

## Problem

On Antigravity CLI (`agy`) the guard adapter drops two things:

- **Warnings.** The guard answers a write with a warning when an orchestrator run file is stale or unreadable. The adapter reads only the decision, so nobody sees it.
- **Guard 2's question.** Overwriting a file asks on Claude Code. On agy it is a block whose text says "Confirm you want to overwrite (re-issue the command)", which never works.

## Measurement (2026-12-28, agy 1.6.4, Windows 11, headless `-p`, scratch projects)

| Question | Result | Source |
|---|---|---|
| Is there an `ask` decision? | Yes: `ask`, and `force_ask`, which ignores cached permissions | agy's bundled `hooks.md` |
| `force_ask`, headless | The call is denied and the turn ends | live run |
| `force_ask`, `--dangerously-skip-permissions` | **The file was overwritten, with no user involved** | live run |
| Does the hook know the mode or agy's version? | No. Neither is in the payload, nor in an environment variable named after agy | live run |
| Does an allow's `reason` reach the model? | No, with `decision: "allow"` or with no decision | live run |
| Does a deny's `reason` reach the model? | Yes, verbatim | live run |
| Can `PreInvocation` inject in the middle of a turn? | Yes, at `invocationNum` 1; the model quoted it | live run |
| What does the transcript hold by then? | The finished round: the tool calls and their results | live run |

agy's changelog adds that before 1.5.24 the non-strict modes skipped `force_ask` on file writes.

**Not measured:** the approval prompt itself in an interactive session, what `auto` mode does with `force_ask`, and macOS or Linux.

## Approaches for Guard 2's question

| | Approach | Trade-off |
|---|---|---|
| A | Reply `force_ask` | A native prompt, bound by agy to one call. But skip-permissions and agy before 1.5.24 approve it with no user, and the adapter cannot tell. Today both are blocked, so this weakens Guard 2 |
| B | Accept a phrase in the user's last message, or a token file | The model can write a file, and can forge a user message by starting agy on the same conversation from the shell. The phrase also stays valid for the whole turn |
| C | Keep the block; its reason names a step the user performs by hand | No prompt: the user leaves the session for a moment. Nothing new to forge |

**Chosen: C.** The step is to rename or delete that one file. The approval is then the state of the disk: it is bound to one exact path, and it is used up by the write that follows. The adapter stores nothing.

The model could remove the file with `run_command`, as it can today on every harness: no guard has a rule for `rm`. The reason tells it not to. This change neither opens nor closes that.

## Approaches for the warnings

| | Approach | Trade-off |
|---|---|---|
| A | The `reason` of an allow | Does not reach the model |
| B | The guard adapter writes a state file, the context adapter injects it | Needs protection against planted links, concurrent sessions, and a file that puts text in a system message |
| C | The context adapter runs the guard again on a call of the round that just ended, read from the transcript | One more guard run after a round that writes. No state |

**Chosen: C.** The transcripts are already what the adapter identifies an agent by.

## Behavior

**Warnings.** After a tool round (`invocationNum` above 0), `conductor-context.mjs` asks `conductor-guard.mjs` for a warning. It takes the last model step of the transcript, reading at most its last 1 MiB, and runs the guard on its first `Write` or `Edit` call. These are the only tools the guard warns on, and its text is the same for each of them. A warning becomes one injected system message, unless the part it read already shows the same text. The flow log records nothing for this run. When a call is blocked and carries a warning, the block's reason includes it.

**Guard 2.** In the main conversation the reason names the path, offers `edit_file`, and tells the model to ask the user to rename or delete the file themselves and then repeat the call. In a subagent, band role or not, it names no such step: the agent reports to the one that dispatched it.

**Untrusted text.** A path, and the item and date in a run file, can hold anything. Both texts are cut at 1000 characters. Control, format, line-separator and surrogate characters, angle brackets and double quotes become `\uXXXX`. The message says the quoted text is data, and that the user decides whether to run a command it names.

**An allowed call still gets no reply**, so agy's own permission check is untouched. The `ask` that Guards 1 and 3 give under the lean profile stays a block with its own reason.

**Errors.** The guard adapter fails closed, as today. The warning is advisory and fails open: a conversation that cannot be identified, a torn transcript or a missing guard adds nothing.

## Acceptance Criteria

- [x] 1. A warning on an allowed write or edit is injected before the next model call, once.
- [x] 2. Overwriting a file is a deny, never `ask` or `force_ask`, and its reason names the exact path and the user's step.
- [x] 3. The user's words, a repeated call or an extra argument do not lift the block. Moving the file lifts it for that path and one write.
- [x] 4. A subagent is offered no approval.
- [x] 5. Hostile text in a path or a run file is escaped and bounded.
- [x] 6. No file is written to pass state, and the flow log gets no second event.
- [x] 7. Live on agy 1.6.4: the model quotes the warning and Guard 2's reason.
- [x] 8. The Harness Support page describes the new state.

## Out of Scope

- `.claude/hooks/pre-tool-use.mjs`, and the Claude Code, Codex and OpenCode adapters.
- A native prompt. It becomes possible if agy tells a hook its permission mode.

## System Impact

`project-template/.agents/hooks/conductor-guard.mjs`, `project-template/.agents/hooks/conductor-context.mjs`, one new test file and the wiki page. `hooks.json` and the installer do not change.

## Complexity Estimate

S: two adapters. The risk is in what counts as an approval, which the tests pin.
