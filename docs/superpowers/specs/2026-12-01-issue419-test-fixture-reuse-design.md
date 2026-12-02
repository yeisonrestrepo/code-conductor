# Issue #419: stop rebuilding the same fixture state with a process per step

**Item:** issue #419. Pillar 5: infrastructure, ecosystem and QA. Measurements and the POCs are posted on the issue.

## Problem

Measured locally, 6121 of the suite's 6158 s of file time is spent waiting on 12 962 child processes. The six
`tests/scripts/orchestrate*.test.js` files take 69 % of the Windows CI time. Before a test can assert anything,
`driveTo(role)` replays the workflow through the CLI, about 17 orchestrate processes to reach `qa`. Most of those
processes only build a precondition. Several tests in a file build the same one. `tests/scripts/release.test.js`
repeats the same pattern with a git repository per profile.

## Solution

1. **One driven state per file (A).** `memoState(key, build)` in `tests/helpers/orchestrate-fixture.js`:
   - The first test that needs a state builds it through the real CLI. Its `root` and `home` are then copied to a template.
   - A later test with the same key gets a copy of the template in its own fresh directories.
   - The key is the helper's arguments plus a sha256 of what `root` and `home` already hold. A lockfile written before
     `driveTo` therefore gives a different key.
   - A `prep` callback is never cached.
   - `driveTo`, `awaiting`, and unattended's `atSpec` and `atPlan` go through it.
   - `release.test.js` builds each profile's repository once per file. Later tests copy it and reset the absolute
     origin URL.
2. **Fixture steps in process (B).** `step()` runs a precondition verb through the exported `cli()` of the same
   `orchestrate.mjs`. It runs in one long-lived worker per file, and the test thread blocks on `Atomics.wait`, so
   `step()` stays synchronous. Inside the worker:
   - stdin is served from the message;
   - stdout and stderr are captured;
   - the per-call env replaces `process.env`, so the `snap-build.mjs` and git children still start for real;
   - a throw maps to status 1 and the stack.
3. **A Vitest project for the orchestrate files on the forks pool.** `os.homedir()` reads the OS environment, which
   only a process's main thread can change. The helper refuses to run on a worker thread rather than read the
   developer's real home. Every other file stays on threads.

## Choices made

1. **The calls a test asserts on still start the process.** Every `orch()` a test asserts on starts the real CLI,
   with argv, stdin, env and exit status. So the contract the recommendation's separate contract file would cover is
   already covered in every file. No new file is added.
2. **A failing precondition still fails, in fewer tests.** The first test that drives a precondition runs the real
   CLI. A regression in a precondition step fails that test rather than every test that shares the state.
3. **The defaults change, with no environment switches.** A switch would leave CI running the slow path.
4. **The other files are not touched.** The hook suites start a process per case because that start is the contract
   they test. The pool, isolation and worker settings measured within 3 %.

## Acceptance criteria

1. The six orchestrate files and `release.test.js` pass with the same test count and the same names as on `main`.
2. The skip baseline passes on every leg, unchanged.
3. Each CI leg on this PR is faster than on `main`, and the PR reports the measured times.

## Out of scope

- Process starts in the hook, docs-sync and security-scan suites.
- The CHANGELOG and the backlog: owner-side records.

## Files

- `tests/helpers/orchestrate-fixture.js`, plus the new `tests/helpers/orch-inproc.js` and
  `tests/helpers/orch-inproc-worker.mjs`.
- `tests/scripts/orchestrate-unattended.test.js`, `tests/scripts/release.test.js`.
- `vitest.config.js`: two projects.
- `.gitignore`: the spec's leaf line.

## Open questions

None.
