# BUG-104: OpenCode guard task tool forwards arguments outside a closed set

**Item:** `[BUG-104]` (intake of issues #366, #371 and #372, follow-up of `[BUG-071]`). Pillar 3: multi-agent
software factory.

## Problem

`taskTool` (`project-template/.opencode/plugin/conductor-guard.js:117-123`) checks `subagent_type`, `prompt`,
`task_id` and `@` references, then forwards the call without looking at any other argument. `bashTool` (`:97-104`)
blocks any argument outside a closed set, because OpenCode's tool schemas are not versioned with this guard
(`[BUG-071]`). `task` starts a new agent session, and `task_id` already showed that one extra argument can change
which agent a call is attributed to. An argument a later OpenCode adds (one that attaches files, or picks a session
or a model) would reach the subagent unchecked. No such argument is known on OpenCode 1.19.6.

Reproduced on `main`: a `task` call with an extra `model` or `files` argument is forwarded, while a `bash` call with
an extra `workdir` is blocked.

## Solution

Close the `task` argument set:

- **Allowed:** `subagent_type`, `prompt`, `description` and `command`.
- **`task_id`:** still blocked with its own reason, as today.
- **Any other argument** that is not `undefined`: blocked, naming every such argument in sorted order, with the
  reason `not supported; the guard cannot check what it would change in the subagent session OpenCode starts, so drop
  the argument`.
- **`command`,** when present, must be a string; otherwise the existing `badArg` reason.

The unknown-argument listing is shared with `bashTool` through one helper, so both tools word the block the same way.

## Choices made

1. **`command` is allowed.** Two of the three issues name it as a candidate if it is descriptive only. OpenCode's
   subtask part (`SessionV1.SubtaskPart`) carries `command` as an optional string next to `prompt`, `description` and
   `agent`, and OpenCode fills it with the name of the slash command that started a subtask. It names the command; it
   does not pick a session, model or file. Blocking it would block every host command configured with `subtask`.
   Read from the schema strings of the OpenCode build installed on the measuring machine; the guard still type-checks
   it.
2. **`description` stays optional.** OpenCode sends it, and the `Agent` payload already carries it as given.
3. **`task_id` keeps its own reason,** checked before the closed set, since its reason tells the user what to do
   instead (start a new task).
4. **An argument whose value is `undefined` is ignored,** as in `bashTool`: it is not sent.
5. **One helper for both tools.** `unknownArgs(args, allowed)` returns the sorted unknown names and `argsPhrase(names)`
   words them (`argument "x" is` / `arguments "x", "y" are`). `bashTool`'s text is unchanged byte for byte.

## Behavior

- `{ description, prompt, subagent_type }` and the same with `command`: forwarded as today.
- Any other key with a defined value: blocked before the guard runs, naming the key.
- `command` that is not a string: blocked with the `badArg` text `argument "command" is missing or not a string`.
- `task_id`, a missing `subagent_type`, an empty `prompt` and an `@` reference: blocked as today.

## Acceptance criteria

1. A task with `model`, `files`, `session_id` or `agent` is blocked, naming it, and no guard runs.
2. Two unknown arguments are named together, in sorted order.
3. A task with `command: "cc-review"` is forwarded; one with `command: 1` is blocked.
4. The existing `bash` unknown-argument text is unchanged.

## Out of scope

- OpenCode releases that renamed `task` to `subagent`; the plugin already blocks a tool it does not map.
- The README "Known limits" line for `[BUG-104]`, the CHANGELOG and the backlog: owner-side records.

## Files

- `project-template/.opencode/plugin/conductor-guard.js`: `taskTool`, `bashTool`, new helpers.
- `tests/hooks/opencode-guard.test.js`: describe `task arguments the guard cannot attribute or see (AC4)`.

## Open questions

None.
