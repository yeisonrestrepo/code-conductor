# BUG-101: OpenCode render test misses a bare @ before a quote after $ARGUMENTS substitution

**Item:** `[BUG-101]` (intake of issue #358, follow-up of `[FEAT-065]`, slice 4 of `[FEAT-048]`, part of #97).
Pillar 5: infrastructure, ecosystem and quality assurance.

## Problem

OpenCode substitutes `$ARGUMENTS` in a command template, then attaches every `@path` that matches its `FILE_REGEX`
(`` (?<![\w`])@(\.?[^\s`,.]*(?:\.[^\s`,.]+)*) ``, v1.19.6), outside any tool call. The render in
`lib/installer/harness-commands.mjs` (`neutralizeForOpencode`, `:36-42`) spaces out a backtick next to `$ARGUMENTS`,
but no other character.

Seven sources put a quote right after `$ARGUMENTS`: `args: "$ARGUMENTS"` in `cc-debug`, `cc-plan`, `cc-refactor`
(twice), `cc-review`, `cc-spec` and `cc-test`, and `'$ARGUMENTS'` in `cc-metrics`. An argument ending in a bare ` @`
(`fix the form @`) becomes `@"` or `@'`, which `FILE_REGEX` matches with the name `"` or `'`. Reproduced on `main`:
8 attach triggers across those 7 renders.

The test that should catch this (`tests/installer/harness-commands.test.js:118`) substitutes `add login!` and
`mail me@`. In `mail me@` a word character precedes `@`, which the lookbehind ignores, so the sample never exercises
the attach trigger.

## Solution

1. **Render.** In `neutralizeForOpencode`, replace the rule that spaces `$ARGUMENTS` from a following backtick with one
   that spaces it from any following character `FILE_REGEX` could read as part of a name: anything but whitespace and
   a comma. `"$ARGUMENTS"` renders as `"$ARGUMENTS "`; `` $ARGUMENTS` `` renders as `` $ARGUMENTS ` `` as before.
2. **Test.** Add the sample `fix the form @` to the substitution test, and a `renderCommand` unit case for a quote, a
   single quote and a period after `$ARGUMENTS`.
3. **Renders.** Regenerate `project-template/.opencode/command/` with `node lib/installer/harness-commands.mjs --write`.

## Choices made

1. **Space every attach-forming follower, not only quotes.** The backlog leaves the render change to the spec. A
   period is also a trigger: `@.` matches with the name `.`, which attaches the working directory. A rule that names
   only quotes would leave the next source with `$ARGUMENTS.` or `$ARGUMENTS)` open, which is the gap the issue names.
   Whitespace ends the name and a comma is outside the name class, so both are left as they are.
2. **The value gets one trailing space inside its quotes.** `args: "fix the form @ "` is read by the model, which
   ignores it. `cc-metrics` passes the value to `session-metrics.mjs`, whose `parseArgs` (`scripts/session-metrics.mjs:372-376`)
   trims the `--dir` value, so `'--dir x '` still resolves to `x`.
3. **OpenCode only.** The Antigravity and Codex renders do not attach `@path`, so they stay byte-identical.
4. **The existing unit case `Say hi to $ARGUMENTS.` changes its expectation** to `Say hi to $ARGUMENTS .`, which is the
   rule working on a period (choice 1).
5. **An argument that starts with `@`** (`"@file`) is what the user typed and attaches as in any OpenCode prompt. It is
   out of scope.

## Behavior

- An argument ending in ` @`, ` @.` or `!` leaves no non-empty `FILE_REGEX` match and no shell trigger in any rendered
  `cc-*` command.
- `$ARGUMENTS` followed by whitespace, a comma or the end of the text is unchanged.
- No new error case.

## Acceptance criteria

1. The substitution test runs `fix the form @` against every OpenCode command and finds nothing to run or attach.
2. `renderCommand` spaces `$ARGUMENTS` from a following `"`, `'` and `.`, and leaves `$ARGUMENTS,` and a trailing
   `$ARGUMENTS` alone.
3. The committed renders match `renderCommand` (the drift test).
4. Workflows and skills are unchanged.

## Out of scope

- Arguments that begin with `@`, and OpenCode's own substitution order.
- The README "Known limits" line, the CHANGELOG and the backlog: owner-side records.

## Files

- `lib/installer/harness-commands.mjs`: `neutralizeForOpencode`.
- `tests/installer/harness-commands.test.js`: the `renderCommand: OpenCode command` describe and the substitution test.
- `project-template/.opencode/command/cc-{debug,metrics,plan,refactor,review,spec,test}.md`: regenerated.

## Open questions

None.
