# BUG-105: OpenCode band agents render allow for bash and edit, skipping the host's approval prompt

**Item:** `[BUG-105]` (intake of issue #378). Pillar 3: multi-agent software factory.

## Problem

`opencodePermission` (`lib/installer/harness-commands.mjs:88-92`) renders every tool a band agent lists as
`<key>: allow`. In OpenCode, `allow` also skips the user's approval prompt, which a Claude Code `tools:` list never
does: the list only says which tools exist, and the session's permission mode still decides whether to ask. An
agent's `permission` block overrides the project's for that agent, so a project that sets `bash: ask` is not asked
inside `conductor-code`, `conductor-qa`, `conductor-security` or `conductor-test-writer`. The same holds for `edit` in
the writing roles. Nine renders carry `bash: allow` or `edit: allow` on `main`.

The guard plugin still limits a band role's shell to the run's recorded test command (Guard 7) and scopes its writes
(Guard 5), so in practice that one command, or a scoped write, runs without confirmation.

## Solution

Render `ask` for the two keys that act: `bash` and `edit`. `read`, `grep` and `glob` stay `allow`, and `"*": deny`
stays first, so every tool the source does not list is still denied.

```yaml
permission:
  "*": deny
  read: allow
  grep: allow
  glob: allow
  edit: ask
  bash: ask
```

## Choices made

1. **`ask`, not an omitted key.** The backlog offers either. With `"*": deny` first, an omitted key is denied, not
   left to the host's policy, so the agent could not do its job. `ask` is the closest to Claude Code: the user is
   asked, and OpenCode's prompt offers to always allow it for the session.
2. **Reads stay `allow`.** Claude Code does not prompt for `Read`, `Grep` or `Glob` inside the project, and these keys
   change nothing.
3. **The renderer, not the files.** The renders are generated and the drift test pins them, so the change is one map
   in `harness-commands.mjs` and a `--write` regeneration.
4. **The README's OpenCode row says so.** One sentence in the "Band agents" row: the agent asks before each shell
   command or file edit. This is the OpenCode section, not the Known-limits list.

## Behavior

- Every rendered OpenCode band agent with `Bash` in its source has `bash: ask`; with `Write` or `Edit`, `edit: ask`.
- `read`, `grep`, `glob` stay `allow`; `"*": deny` stays first.
- Antigravity renders, workflows, skills and commands are unchanged.
- No new error case: an unknown tool still throws in `mapTools`.

## Acceptance criteria

1. `renderAgent` of an agent with `Read, Grep, Glob, Write, Edit, Bash` renders
   `"*": deny`, `read: allow`, `grep: allow`, `glob: allow`, `edit: ask`, `bash: ask`, in that order.
2. A read-only agent renders no `ask` line.
3. No committed `.opencode/agent/*.md` contains `bash: allow` or `edit: allow`, and the drift test passes.

## Out of scope

- Whether an Edit-only role should get OpenCode's `edit` permission at all: that is `[BUG-103]`.
- The README "Known limits" line for `[BUG-105]`, the CHANGELOG and the backlog: owner-side records.

## Files

- `lib/installer/harness-commands.mjs`: `opencodePermission` and a decision map.
- `project-template/.opencode/agent/conductor-*.md`: regenerated (nine files).
- `tests/installer/harness-commands.test.js`: the band agent render cases.
- `README.md`: the OpenCode "Band agents" row.

## Open questions

None.
