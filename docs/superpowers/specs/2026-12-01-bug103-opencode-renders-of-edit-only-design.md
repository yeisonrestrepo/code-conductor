# BUG-103: OpenCode renders of Edit-only roles gain write capability through the edit permission

**Item:** `[BUG-103]` (intake of issue #367). Pillar 3: multi-agent software factory.

## Problem

`lib/installer/harness-commands.mjs:29` maps both `Write` and `Edit` to OpenCode's `edit` permission, and OpenCode's
`edit` permission also covers its `write`, `patch` and `multiedit` tools. OpenCode has no finer key. The `docs` and
`release` agents list only `Edit` in Claude Code, so they cannot create or overwrite a file there. Their OpenCode
renders (`conductor-docs`, `conductor-release`) can. Outside a run there is no band envelope, so Guard 5 does not
narrow them.

Reproduced on `main`: `conductor-docs` creating `NEW.md` with OpenCode's `write` tool, or with a patch
`*** Add File:`, is let through.

## Solution

The guard plugin enforces what the permission key cannot. After it maps a call and identifies the session's agent,
the plugin checks every `Write` payload. A `Write` payload comes from `write`, from a patch `Add File`, and from the
target of a patch `Move to`. When the call comes from a role whose installed Claude Code profile
(`.claude/agents/<role>.md`) does not list `Write`, the plugin blocks the call before the guard runs:

> code-conductor guard blocked "write": the docs role may edit files but not create or overwrite them; its Claude
> Code tools are Read, Grep, Glob, Edit, so use edit

`edit`, `multiedit` and a patch `Update File` map to `Edit` payloads and are not affected.

## Choices made

1. **Enforce, not record.** The backlog offers recording the widening in a spec, or a guard check. A recorded
   widening leaves two roles able to create files on one harness and not the other. The check keeps them equal.
2. **In the plugin, not in `pre-tool-use.mjs`.** Only OpenCode folds `Write` into `edit`. On Claude Code the tool mask
   already stops it, and the shared guard does not know any role's tools today. The plugin is the adapter that
   creates the gap, so it closes it.
3. **The installed profile is the source of truth.** The plugin reads the `tools:` line of
   `.claude/agents/<role>.md` in the project's frontmatter. That is the same file the renders come from, so no second
   list can drift. The read is bounded: the role must match `^[a-z][a-z-]*$`, so a name such as `../x` or
   `opencode:general` is never turned into a path.
4. **Fail closed on a present but unreadable profile.** A profile that exists but cannot be read, or has no `tools:`
   line in its frontmatter, counts as listing no tools, so `Write` is blocked. A missing profile means the agent is
   not a code-conductor role (a host agent, or `general`), so the plugin adds nothing and the guard decides as today.
5. **The primary session is covered too.** It carries a role when its agent is `conductor-<role>`.

## Behavior

- `conductor-docs` or `conductor-release` using `write`, a patch `Add File`, or a patch `Move to`: blocked, naming
  the role and its tools.
- The same roles using `edit`, `multiedit` or a patch `Update File` without a move: forwarded to the guard as today.
- `conductor-code`, `conductor-spec`, `conductor-plan`, `conductor-analyst`, `conductor-test-writer` (profiles list
  `Write`): unchanged.
- A session with no role, or a role with no profile in `.claude/agents/`: unchanged.

## Acceptance criteria

1. A `write` from a `conductor-docs` session is blocked and no guard runs; the reason names `docs` and its tools.
2. A patch `Add File` from `conductor-release` is blocked.
3. An `edit` from `conductor-docs` is forwarded.
4. A `write` from `conductor-code` is forwarded.
5. A `write` from `conductor-docs` whose profile has no `tools:` line is blocked; from an agent whose profile is
   absent, it is forwarded.

## Out of scope

- OpenCode's permission keys themselves.
- Patch `Delete File`, which maps to an `Edit` payload today.
- The README "Known limits" line for `[BUG-103]`, the CHANGELOG and the backlog: owner-side records.

## Files

- `project-template/.opencode/plugin/conductor-guard.js`: a profile read and a `Write` check in `tool.execute.before`.
- `tests/hooks/opencode-guard.test.js`: a new describe.

## Open questions

None.
