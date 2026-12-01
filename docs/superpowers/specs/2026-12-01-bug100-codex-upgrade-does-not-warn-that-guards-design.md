# BUG-100: Codex upgrade does not warn that guards are off until hooks are re-trusted

**Item:** `[BUG-100]` (intake of issue #363, follow-up of `[FEAT-065]`). Pillar 5: infrastructure, ecosystem and
quality assurance.

## Problem

Codex asks for hook trust again whenever `.codex/hooks.json` changes, and it does not run untrusted hooks. So after
any edit of that file, the conductor's `PreToolUse` guard is off until the user re-trusts the hooks with `/hooks`.

`installCodexHook` (`lib/installer/deploy.mjs:348-358`) says so only for the status `legacy-replaced`. For every other
in-place status it prints the generic line:

> code-conductor: installed the Codex guard hook in .codex/hooks.json; trust it once in Codex with /hooks

On an upgrade from 1.59.6, `hooks.json` holds our `PreToolUse` entry but no `UserPromptSubmit` entry yet. The merger
adds the context entry and returns `merged`, so the user sees the generic line. Nothing says the guard is off until
the re-trust, and the user may keep working without it. Reproduced on `main`: the upgrade prints the generic line.

## Solution

Choose the report line from the merge status (`mergeSettingsFile`, `lib/installer/settings-merge.mjs:93-146`):

| Status | Was an existing `hooks.json` edited? | Line |
|---|---|---|
| `created` | No, the file is new | the generic line, unchanged |
| `unchanged` | No, nothing written, trust kept | the generic line, unchanged |
| `merged` | Yes | new **updated** line |
| `malformed-replaced` | Yes, backed up and replaced | new **updated** line |
| `legacy-replaced` | Yes | the **replaced** line, unchanged |

The updated line is:

> code-conductor: updated the Codex hooks in .codex/hooks.json; Codex asks for trust again after this edit, so the
> guards are not enforced until you re-trust the hooks in Codex with /hooks

It ends with the same clause as the replaced line, which is the wording the backlog entry asks for.

## Choices made

1. **`malformed-replaced` gets the updated line too.** The backlog entry names "the merge changed an existing
   `hooks.json`". A malformed file that is backed up and replaced is an existing file that changed, so Codex asks for
   trust again. Its existing `[warn]` line about the backup stays.
2. **`unchanged` keeps the generic line.** Nothing is written, so Codex keeps the trust it had. A warning there would
   be false and would fire on every re-run.
3. **One shared clause.** The re-trust clause is one constant used by both edit lines, so the two cannot drift.
4. **The guard is named in the plural, "the guards".** The replaced line already does this, and since FEAT-048 slice 5
   the file holds the guard and the context adapter.

## Behavior

- Fresh install (`created`): the generic line, as today.
- Re-run with no change (`unchanged`): the generic line, as today.
- Upgrade over a 1.59.6 file, or a host `hooks.json` with entries of its own (`merged`): the updated line, never the
  generic line.
- Malformed file (`malformed-replaced`): the backup warning, then the updated line.
- Old FEAT-048 entry (`legacy-replaced`): the replaced line, as today.
- `skipped-dir`, `skipped-dangling` and the other skip statuses: no Codex hook line, as today.

Error cases are unchanged: no new status, warning or exit code.

## Acceptance criteria

1. An upgrade over a `hooks.json` that holds only our `PreToolUse` entry prints the updated line and not the generic
   line (the backlog's upgrade test).
2. A `hooks.json` holding only host entries prints the updated line on the first run and the generic line on an
   unchanged re-run.
3. A malformed `hooks.json` prints the updated line.
4. A fresh install prints the generic line and neither edit line; the `legacy-replaced` case still prints the replaced
   line.
5. The updated line names `.codex/hooks.json`, says "not enforced until" and names `/hooks`.

## Out of scope

- The README "Known limits" line for `[BUG-100]`, the CHANGELOG and the backlog: owner-side records.
- The Antigravity and OpenCode report lines: neither host has a trust step tied to file edits.
- Any change to the merger or its statuses.

## Files

- `lib/installer/deploy.mjs`: `installCodexHook` and the new line constants.
- `tests/installer/deploy.test.js`: describe `deployProject: Codex hook (FEAT-048, BUG-094)`.

## Open questions

None. The backlog entry fixes the wording and the trigger; choices 1 and 2 settle the two statuses it does not name.
