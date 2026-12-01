# FEAT-076: split the serial orchestrate suite, implementation plan

**Goal:** each CI leg under 10 minutes, by letting vitest run `orchestrate.test.js`'s describes in parallel files.

**Architecture:** one shared fixture module and several test files. The describes move verbatim; there is no new
dependency and no change to vitest config.

**Tech stack:** vitest 4 (`pool: 'threads'`), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-01-feat076-ci-test-runtime-design.md`.

## Global constraints

- Records are not touched: `VERSION`, package versions, `CHANGELOG.md`, the backlog, `.claude/memory/**`, the README
  "Known limits" lines.
- No new dependency; `vitest.config.js` unchanged.
- Never bare `git add -u`; every staging step names its paths.
- Affected suites only, locally: the split `orchestrate*.test.js` files, `tests/tools/skip-baseline.test.js` and
  `tests/unit/gitignore-block-parity.test.js`. The full suite runs in CI, which is also the measurement.

## Decisions this plan takes

1. **The split is mechanical**, done by a script outside the repository. It moves line ranges and never edits a test.
   The only textual change is the two fixture rebuilds becoming `resetRoot()`.
2. **The groups are balanced by the local per-describe durations** from a JSON report of the file on `main`, largest
   first into the currently lightest group.
3. **Equivalence check:** the sorted test names (file part dropped) and counts of a JSON report before and after are
   identical.

---

- [X] [T-000] Task 0: commit the spec and the plan
  - [X] [T-000-A] Add the two leaves to the `.gitignore` tracked-surface block in sorted position.
  - [X] [T-000-B] `git add -f` the spec and the plan, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: add the FEAT-076 CI test runtime spec and plan [FEAT-076]"`

### Task 1: split the suite

**Files:**
- Create: `tests/helpers/orchestrate-fixture.js` and `tests/scripts/orchestrate-*.test.js`
- Modify: `tests/scripts/orchestrate.test.js`, `tools/skip-baseline.json`, `.github/workflows/test.yml` (comment)

- [X] [T-001] Split, prove equivalence, commit
  - [X] [T-001-A] Run the split script with the balanced groups.
  - [X] [T-001-B] Run the split files with the JSON reporter and compare against the report from `main` per decision 3. Expected: identical names, count and pass/skip status.
  - [X] [T-001-C] Rename the five BUG-092 rows in `tools/skip-baseline.json` to the file that now holds that describe, and update the timeout comment in `test.yml`.
  - [X] [T-001-D] Run `npx vitest run tests/tools/skip-baseline.test.js tests/unit/gitignore-block-parity.test.js`. Expected: green.
  - [X] [T-001-E] Stage the new files with `git add`, and the modified ones with `git add -u <path>`.
  - [X] [T-001-F] `git commit -m "test: split the orchestrate suite into parallel files [FEAT-076]"`

### Task 2: closeout

- [ ] [T-002] Measure and open the PR
  - [ ] [T-002-A] Post the top-15 table per leg on issue #391.
  - [ ] [T-002-B] Push, open the PR, and read each leg's wall-clock from its CI run. Any leg at or above 10 minutes is reported in the PR, and the PR then says `Part of #391` instead of `Closes #391`.
  - [ ] [T-002-C] Before and after screenshots: the CI leg times on `main` and on the PR, and the equivalence check.

### Task 3: shard the Windows leg (spec follow-up)

**Files:**
- Modify: `tools/skip-baseline.mjs`, `tests/tools/skip-baseline.test.js`, `tools/README.md`, `.github/workflows/test.yml`

- [ ] [T-003] Combine shard reports and shard the Windows leg
  - [X] [T-003-A] Write the failing tests: repeated `--report` parses to a list; two reports union their identities; a file or identity in two reports aborts; a missing second report aborts.
  - [X] [T-003-B] Implement them in `tools/skip-baseline.mjs`; run `npx vitest run tests/tools/skip-baseline.test.js tests/tools/records-guard.test.js`. Expected: green.
  - [X] [T-003-C] Split the Windows matrix entry into parts 1 and 2 with `--shard`, upload each report, and add the `skip-baseline` job that downloads both and asserts `ci-windows-node24`.
  - [ ] [T-003-D] Stage each path with `git add -u <path>` and commit `ci: shard the Windows test leg in two jobs [FEAT-076]`.
  - [ ] [T-003-E] Push, open the PR, read each leg's wall-clock, and attach before and after screenshots.

## Test list

- [X] [T-001] Equivalence of the split: the same test names, count and statuses as `orchestrate.test.js` on `main`.
- [X] [T-003] Shard reports combine: union, cross-report duplicates abort, a missing report aborts.

## Identified risks

- A describe that relied on running after another in the same file (shared state outside the per-test root). The
  equivalence run catches it, since every describe then runs in a fresh module instance.
