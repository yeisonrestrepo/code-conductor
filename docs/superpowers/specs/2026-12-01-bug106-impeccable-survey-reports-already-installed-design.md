# BUG-106: Impeccable survey reports already installed without verifying file digests

**Item:** `[BUG-106]` (intake of issue #376, follow-up of `[FEAT-037]`). Pillar 4: dynamic initialization and
onboarding.

## Problem

`surveyImpeccable` (`lib/installer/frontend-skills.mjs:108-114`) reports Impeccable as `already installed` whenever
`.claude/frontend-skills.json` has the right pin, a `files` map and an installed status. It never recomputes the
digests of `.claude/skills/impeccable/`, so the sha256 map recorded at install time verifies nothing.

Reproduced on `main`: after `SKILL.md` is edited post-install, a second run prints
`frontend design skill impeccable: already installed`.

## Solution

`surveyImpeccable` recomputes `digestTree(.claude/skills/impeccable)` (through the existing `impeccableFiles`) and
compares it with `entry.files`:

- equal: `already installed`, as today;
- different: `present at a different revision`, with the detail `files changed since install`, so the line reads
  `frontend design skill impeccable: present at a different revision (files changed since install); not changed`.

The comparison is on the whole map: the same keys, and the same value for each key. A file added, removed or changed,
a symlink, or an unreadable file all count as a difference, since `digestTree` records each of them as a value.

## Choices made

1. **The record keeps the install digests on a mismatch.** The outcome carries `entry.files`, so the record still
   holds what was installed. The status written is `present at a different revision`.
2. **A record in that state is checked again on the next run.** The survey accepts `present at a different revision`
   with a `files` map as well as the installed states. So a user who restores the files gets `already installed`
   again, and one who does not keeps getting the changed-files line instead of `unlocked`. Without this, the second
   run after a mismatch would drop the digests and report `unlocked`, which reads as "no record".
3. **Nothing is reinstalled or repaired.** As for the other skills, a different revision is reported and left alone.
   The user decides.
4. **The digest map is compared key by key, in no particular order.** `digestTree` already sorts keys, but a record
   edited by hand may not be sorted.

## Behavior

- Pin, files map and an installed or different-revision status, and the tree matches: `already installed`, files kept.
- Same, and the tree differs: `present at a different revision (files changed since install); not changed`, files
  kept, status `present at a different revision`.
- Wrong pin, no files map, or another status: as today (`present at a different revision (<pin>)` or `(unlocked)`).
- The tree cannot be read: `impeccableFiles` returns `{}`, which differs from any recorded map, so the line is the
  changed-files one.
- No new error case.

## Acceptance criteria

1. A recorded install whose `SKILL.md` changed reports the changed-files line and spawns nothing.
2. A recorded install with an extra file in the folder reports the changed-files line.
3. After a mismatch, the record still holds the install digests, and a run after the file is restored reports
   `already installed`.
4. F17 (an unchanged tree) still reports `already installed` and keeps the recorded files.

## Out of scope

- The two skills-CLI skills, which are checked against `skills-lock.json`.
- The README "Known limits" line for `[BUG-106]`, the CHANGELOG and the backlog: owner-side records.

## Files

- `lib/installer/frontend-skills.mjs`: `surveyImpeccable`, `surveyedOutcome`, a small map comparison.
- `tests/installer/frontend-skills.test.js`: describe `what is already there`.

## Open questions

None.
