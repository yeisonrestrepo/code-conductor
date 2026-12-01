# FEAT-076: CI test-suite runtime reduction

**Item:** `[FEAT-076]` (intake of issue #391). Pillar 5: infrastructure, ecosystem and QA.

## Problem

Each CI run takes about 20 minutes, and the Windows leg sets that time. Measured on `main` run 46659545563
(2026-12-01), from the per-file lines of the vitest default reporter:

| Leg | Leg wall-clock | `vitest` duration | `orchestrate.test.js` | All 81 files summed |
|---|---|---|---|---|
| `windows-latest`, Node 24 | 22.4 min | 1314.9 s | 1313.7 s | 33.3 min |
| `ubuntu-latest`, Node 24 | 9.5 min | 556.1 s | 555.5 s | 12.6 min |
| `ubuntu-latest`, Node 20 | 7.9 min | 459.7 s | 459.2 s | 10.4 min |

On every leg the vitest duration equals `tests/scripts/orchestrate.test.js` alone, within a second. That one file
(6326 lines, 34 describes, 1343 tests) runs in a single worker from start to finish, and the other 80 files finish in
parallel beside it. So the suite is not slow because of its size: it is slow because its largest file is serial.
Neither the issue's sharding proposal (`vitest --shard` splits by file, so the shard holding this file still takes
22 minutes) nor in-process rewrites of the other files can lower the wall-clock until that file is split.

The top 15 files per leg, with their process-start call sites, are attached to issue #391.

## Solution

Split `tests/scripts/orchestrate.test.js` into several test files, so vitest's worker pool runs them in parallel:

1. **A shared fixture module, `tests/helpers/orchestrate-fixture.js`.** It holds what the file declares at top level:
   - its constants and helper functions (lines 21-142, 819-853 and 3453-3461 of the file on `main`), each exported;
   - the per-test `root` / `home` / `script` and the `beforeEach` / `afterEach` that make and remove them. Importing
     the module registers those hooks in the importing file.
2. **Every describe moves verbatim** into one of the new files, grouped so the measured durations balance. The first
   group keeps the name `tests/scripts/orchestrate.test.js`, so the backlog's "Pinned by" references still resolve.
3. **Two describes reassigned `root` and `script`** to rebuild the fixture mid-test. An importer cannot assign an
   import, so the module exports `resetRoot()`, which does exactly what those five lines did. The two blocks call it.
4. **`tools/skip-baseline.json`**: the five Windows rows of the BUG-092 describe name the file their describe moves
   to. Their identities otherwise stay byte-identical.

The test count per leg is unchanged, and no test body changes except the two `resetRoot()` calls.

## Choices made

1. **Split before sharding.** Splitting lets the runner's own workers (4 vCPUs on GitHub's hosted runners) take the
   file's parts in parallel. Sharding across jobs would duplicate setup and complicate the skip-baseline step, which
   reads one report per leg, so it is added only if the split leaves the Windows leg above the 10-minute target.
2. **A fixture module, not duplicated preludes.** One copy of the helpers, so the split files cannot drift.
3. **No in-process rewrites in this change.** They change what the tests exercise. The measurement shows they are not
   needed to reach the target, and they can follow file by file.
4. **The Windows `timeout-minutes` comment is updated** to the new measurement. The limit itself stays at 30.

## Acceptance criteria

1. The new files together run the same tests as the old file: the same count, and the same names apart from the
   file part.
2. The skip baseline passes on every leg, with only the five rows renamed.
3. The CI wall-clock of each leg on this PR is under 10 minutes; the PR reports the measured times.
4. The table of the top 15 files per leg with process-start counts is posted on issue #391.

## Out of scope

- Sharding across jobs and narrowing the Windows leg on PRs (steps 2 and 4 of the issue). These are revisited only if
  criterion 3 fails.
- Converting other process-starting suites to in-process calls (step 3 of the issue).
- The CHANGELOG and the backlog: owner-side records.

## Files

- `tests/scripts/orchestrate.test.js` (narrowed), the new `tests/scripts/orchestrate-*.test.js` files and
  `tests/helpers/orchestrate-fixture.js`.
- `tools/skip-baseline.json`: five rows renamed.
- `.github/workflows/test.yml`: the timeout comment only.

## Open questions

None.

## Follow-up: shard the Windows leg

The split's PR (#408) failed criterion 3 on Windows only. Measured on its run 46672032846: Windows 14.3 min, Ubuntu
4.5 and 4.1 min. Windows had 41 min of tests summed, with its largest files at 250-345 s, so its own workers bound it.
This follow-up runs step 2 of the issue for that leg alone:

1. **The Windows leg becomes two matrix jobs**, each running `vitest --shard=<part>/2`. The Ubuntu legs are unchanged.
2. **`tools/skip-baseline.mjs` accepts `--report` more than once.** It reads each report and checks each one as it
   does today, then aborts if a test file or a skipped identity appears in more than one report. It compares the
   union with the env's baseline. A missing report is still an abort, so a lost shard cannot pass as a smaller set.
3. **Each shard uploads its report**, and a `skip-baseline` job on `windows-latest` asserts the `ci-windows-node24` key
   on both. It runs on the same OS, so the absolute paths in the reports relativize against the same checkout path.
   The job is the required Windows check, `test (windows-latest, 24, ci-windows-node24)`. It runs with `if: ${{ !cancelled() }}` even when a test leg fails. It fails when `needs.test.result` is not `success`, because a skipped required check would count as passing.
4. **New actions:** `actions/upload-artifact` and `actions/download-artifact`, pinned by commit SHA like the others.
   The baseline file is unchanged.

Criterion 3 applies again: each Windows shard's wall-clock is under 10 minutes, and the PR reports it.
