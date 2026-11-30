# FEAT-048 slice 8: context injection on Antigravity CLI

Issue: #97. Previous slices: 5 (Codex context, #360) and 7 (OpenCode context, #369).

## Problem

On Claude Code, two `UserPromptSubmit` hooks put context into every prompt. `verbosity-remind.sh` injects the verbosity line. `context-guard.sh` counts turns and warns before the context runs out.

`--project --antigravity` installs the guard only, so an Antigravity session gets neither hook.

## Measured on agy 1.5.18 (2026-11-30)

- `hooks.json` has no `UserPromptSubmit` event.
  - The binary does carry one, but it runs only for Agent Plugins, so a project `.agents/hooks.json` entry never fires.
  - Upstream request: google-antigravity/antigravity-cli#1829.
- `PreInvocation` fires from the project's `.agents/hooks.json` before every model call. Two shape facts:
  - It must be a **flat** list of `{type, command}` handlers. A `matcher` group never fires.
  - The handler's cwd is `.agents/`, as for the guard.
- The stdin JSON carries:
  - `hookEventName: "PreInvocation"`
  - `invocationNum`
  - `initialNumSteps`
  - `conversationId`
  - `lastUserInput`
  - `cwd`
  - `workspacePaths`
  - `transcriptPath`
  - `artifactDirectoryPath`
  - `modelName`
- `invocationNum` is 0 on the first model call of each user turn and goes up after each tool round. On a second turn of the same conversation (`agy -c`) it is 0 again, and `conversationId` is unchanged.
- Replying `{"injectSteps":[{"systemMessage":{"systemMessage":"…"}}]}` reaches the model: it quoted the injected markers back. The step stays in the conversation on later turns.

## Design

A third managed file, `.agents/hooks/conductor-context.mjs`, mirrors the Codex adapter.

- **When it runs:** only when `invocationNum === 0`, so once per user prompt. On a tool round it prints nothing and runs nothing, which keeps `context-guard.sh`'s turn count equal to the number of prompts.
- **What the hooks receive:** it translates the payload to the Claude Code shape the hooks read: `{session_id: conversationId, cwd: <project root>, hook_event_name: "UserPromptSubmit", prompt: lastUserInput}`.
- **How the hooks run:** the **unchanged** `.claude/hooks/verbosity-remind.sh` and `context-guard.sh` run under bash. On win32 that is Git for Windows' bash (BUG-062). The cwd is the project root, found from the file's own location, with `CC_PROJECT_ROOT`/`CLAUDE_PROJECT_DIR` set.
- **What it replies:** the joined, trimmed non-empty outputs, as one `systemMessage` step.
- **Failure:** it fails open. Bad JSON, missing hooks, a non-zero exit or a timeout all print nothing and exit 0.

The template's `.agents/hooks.json` gains `"PreInvocation": [{"type":"command","command":"node hooks/conductor-context.mjs"}]`.

The installer has two changes:
- `installAntigravityGuard` installs the adapter as a managed file and merges with the fingerprints `['conductor-guard.mjs', 'conductor-context.mjs']`.
- `settings-merge.mjs` learns to match a **flat** handler, whose `command` sits on the entry itself. Without that, the merge skips the flat template entry, because `entryMatches` only reads `entry.hooks`.

## Acceptance criteria

1. With `invocationNum: 0`, the adapter replies with `injectSteps[0].systemMessage.systemMessage` starting with `[VERBOSITY:MIN]` from the shipped hooks.
2. The hooks get the translated payload, with `conversationId` as `session_id` and `lastUserInput` as `prompt`, plus the project root.
3. With `invocationNum` above 0, it prints nothing and runs neither hook.
4. Non-JSON input, missing hooks or failing hooks print nothing and exit 0. A failing hook is skipped and the other is kept.
5. `deployProject(..., {antigravity: true})`:
   - installs the adapter byte for byte;
   - merges the flat `PreInvocation` entry once;
   - keeps a host `PreInvocation` handler;
   - leaves a re-run unchanged.
6. `mergeSettingsFile` upserts a flat handler by fingerprint and keeps flat host handlers.

## Known limits

- The injected system message stays in the conversation, so earlier reminders pile up in the transcript. Antigravity has no ephemeral step left: `ephemeralMessage` is deprecated and turned into a system message.
- `context-guard.sh` counts prompts. Antigravity's own compaction does not reset that count, but a new conversation does, because `conversationId` changes.
