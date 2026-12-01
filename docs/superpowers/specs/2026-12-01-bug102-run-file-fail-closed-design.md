# BUG-102: Guard 5 and Guard 6 stop restricting when the run file exists but is unreadable

**Item:** `[BUG-102]` (intake of issue #356). Pillar 3: multi-agent software factory.

## Problem

`readRunFile` (`pre-tool-use.mjs:242`, both copies) returns `null` when `.claude/memory/orchestrator-run.json`
exists but is over the hooks' read cap (`BAND_ENVELOPE_MAX_BYTES`), not valid JSON, or has no `session_id`. Each
caller reads that `null` as "no run":

- Guard 5's test-surface split (`testSurfaceDenial`) leaves `code` free to write files in the test surface.
- Guard 6 lets a role's nested `Agent` / `SendMessage` dispatch through (`guard6NestedDispatch`).
- Guard 6 only warns the main session (`ORCH_RUN_INVALID`).

Reproduced on `main` for all three kinds of damage: `code` writing `tests/a.test.js` and `code` dispatching an `Agent`
are both allowed.

## Solution

A run file that is present but unreadable may be hiding a live run, so the two role checks fail closed:

1. **Guard 5.** `testSurfaceDenial` denies `code` and `test-writer` writes with
   `Guard 5: BAND_TEST_SURFACE: the test surface cannot be read: .claude/memory/orchestrator-run.json is unreadable or not a valid run file. Clear it with: <orchestrate end>`.
2. **Guard 6 R7.** `guard6NestedDispatch` denies a role's `Agent` / `SendMessage` with
   `Guard 6: ORCH_NESTED_DISPATCH: <tool> from agent <role> is denied while .claude/memory/orchestrator-run.json is unreadable or not a valid run file; clear it with: <orchestrate end>`.
3. **Guard 6, main session: unchanged.** It keeps the `ORCH_RUN_INVALID` warning.

The hook copies under `.claude/hooks/` and `project-template/.claude/hooks/` change identically.

## Choices made

1. **The main session keeps the warning.** The issue leaves this open. A crash part-way through writing the run file
   produces the same bytes as damage done on purpose, and the shipped posture is that a crashed run never locks a
   later session out. The main session is the developer, and the developer can always run `orchestrate.mjs end`.
   The roles are where the damage path in the issue leads (code run by the test command), so the roles fail closed.
   Since nothing new is denied to the main session, `end` stays reachable, as the issue requires.
2. **No new reason code.** Both denials reuse their guard's existing code (`BAND_TEST_SURFACE`,
   `ORCH_NESTED_DISPATCH`), so the wiki's code table and any log consumer stay valid.
3. **"Present" means what Guard 6 already finds:** `findRootHolding` locates the file from the payload's cwd.

## Acceptance criteria

1. For each of: invalid JSON, no `session_id`, a file over `BAND_ENVELOPE_MAX_BYTES`:
   - a `code` write inside its envelope scope is denied `BAND_TEST_SURFACE`;
   - a `test-writer` write is denied `BAND_TEST_SURFACE`;
   - an `Agent` from `code` is denied `ORCH_NESTED_DISPATCH`;
   - a main-session write is allowed, with the `ORCH_RUN_INVALID` warning.
2. With no run file, or a valid run of another session, the behavior is unchanged.
3. The installed hook copy gives the same decisions.

## Out of scope

- Guard 7 and the qa envelope command. They already withhold the command on any run file (`envelopeCommand`), or
  need a live run.
- The README "Known limits" line, the CHANGELOG and the backlog: owner-side records.

## Files

- `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs`
- `tests/hooks/guard5.test.js` and `tests/hooks/guard6.test.js`
- `.github/wiki/pages/Guards-Reference.md`: the "never block" line now names the role denials.

## Open questions

None.
