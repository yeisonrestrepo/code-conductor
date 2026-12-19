# BUG-125: Intermittent child-process hang in the second Windows CI shard

**Status:** Draft (pending independent review)

**Item:** `[BUG-125]` (issue #537). Pillar 5: infrastructure, ecosystem and quality assurance.

## Owner decisions

Decided by the owner on 2026-12-19, on the spec at `174c5dcd`. They resolve the round 3 major
finding by its way (a) and cut no acceptance criterion. The rest of the spec stands as written.

1. **Test-level retry.** `vitest.config.js` sets, for both projects,
   `retry: { count: 1, condition: /^(child process hung|in-process verb hung|Test timed out in)/ }`.
   On vitest 4.1.12 this reruns a test that threw one of those errors or returned after its
   limit, and does not rerun an assertion failure. Orchestrate tests are safe to rerun because the
   fixture's `beforeEach` creates a new root and home. This replaces the former choice 4, and
   `vitest.config.js` leaves AC10's unchanged list (Solution, point 5).
2. **Scope.** `retryHung: false` stays for the orchestrate calls; their rerun happens at test level
   on a fresh fixture. `codex-guard` keeps its call-level retry as written.
3. **Cleanup.** After a hang, the fixture's `afterEach` must not fail the test because Windows
   still holds the folder: it uses `rmSync` with `maxRetries`, then leaves the folder (Solution,
   point 6).
4. **Visibility.** A test that passes on its second run leaves a line in the CI log naming the test
   and the first error (Solution, point 7).
5. **Evidence.** The Problem section records what the CI logs of the last 100 `Test` runs show.
6. **Timing assertion.** `tests/installer/plugins.test.js`, "bounds a hanging CLI by the injected
   timeout", is in scope: its stub sleeps 30000 ms and the test asserts less than 15000 ms, which
   still proves the bound (Solution, point 8).
7. **New acceptance criterion.** A test hung once passes on the rerun, a test hung twice fails,
   and an assertion failure runs once (AC11).
8. **Plan detail.** The plan names how the two 100-section tests pass their own `attemptMs` to
   `decide()`.

## Problem

The second Windows shard of the `Test` workflow (`windows-latest, 24, ci-windows-node24, 2`)
sometimes fails one test with a timeout. The test is different each time and a rerun passes, so
every occurrence blocks a PR until someone reruns the job. The three specimens in the entry:

| Where | Test | Time |
|---|---|---|
| #528, run 50343301208, attempt 1 | `codex-guard.test.js`, adversarial corpus, `cat ^a.txt` | 60029 ms |
| #529, earlier run on 2026-12-18 | `codex-guard.test.js`, `define-review Update File docs/a.md` | 60019 ms |
| `main`, run 50318317458 | `orchestrate-handback.test.js`, `L4 [D4] a base that does not track the scanner` | over 30 s |

The CI logs of the last 100 `Test` runs add:

| Suite | Runs | What happened |
|---|---|---|
| `codex-guard.test.js` | 6 | a test stopped at 60 s: a child killed at its bound |
| orchestrate suites | 3 | a test took 31 to 44 s (2.5 to 4 s when healthy) and ended by itself with `Test timed out` |
| `codex-metrics.test.js`, `shell-hook.test.js` (shard 1) | 1 each | a test passed 30 s |
| `tests/installer/plugins.test.js`, "bounds a hanging CLI by the injected timeout" | 2 | 3068 and 3069 ms against a 3000 ms assertion (2.5 to 2.8 s when healthy) |

So there are two shapes. In `codex-guard` a child never finishes. In the orchestrate suites the
verb is very slow but does finish, and the test returns after its 30 s limit. The `main` specimen
is the second shape. The `plugins.test.js` failures are a timing assertion with too little room
for a loaded Windows leg, not a hang.

What the code shows about these failures:

1. **Every bound around a child is longer than the test limit.** `vitest.config.js` sets
   `testTimeout: 30000`. Every child start in `tests/hooks/codex-guard.test.js` is a `spawnSync`
   with `timeout: 60000` (`runIn`, `claudeStdout`, `forced` and the direct guard runs).
   `tests/helpers/orchestrate-fixture.js` spawns the CLI with `timeout: 30000`, and
   `tests/helpers/orch-inproc.js` waits up to 60000 ms (`Atomics.wait`) for an in-process verb.
2. **A synchronous call blocks vitest's own timer, and the hung result is lost in an assertion.**
   `spawnSync` and `Atomics.wait` block the worker's event loop, so vitest cannot stop the test at
   30 s. A test whose child never finishes therefore takes as long as the child's own bound (60 s
   in `codex-guard`, which matches both specimens). What the test then reports depends on how it
   ends. In the installed `@vitest/runner` (`dist/chunk-artifact.js`, the `withTimeout` wrapper), a
   synchronous test that throws is rejected with its own error whatever the elapsed time; only a
   test that *returns normally* after its limit is failed with `Test timed out in 30000ms`. A
   killed `codex-guard` child comes back with `status: null` and `error.code === 'ETIMEDOUT'`, and
   the first helper that reads it (`verdict`, line 69, `decisionOf`, line 239, or `claudeStdout`'s
   `expect(res.status).toBe(0)`) fails with `expected null to be +0`. That message names no
   process, no exit signal and no stderr: the result holding them is dropped by the assertion.
3. **Which 60 s limit fired cannot be told apart today.** The test's 60 s limit kills the shell or
   `node` that it started. The adapter's `GUARD_TIMEOUT_MS` (60000,
   `project-template/.codex/hooks/conductor-guard.mjs`) bounds the guard process inside it, and
   when it fires the adapter answers a deny (`killed by <signal>` or the error message). The two
   timers start a few hundred milliseconds apart, so the test's kill lands first and the
   adapter's message, if any, is lost with the rest of the result.
4. **A late in-process answer is read by the next call.** When `orchInProcess` gets no answer within
   60 s it throws `no answer for <args>` but keeps the worker. The worker is still running the
   old verb. When that verb finishes, its message waits on the port and the next
   `orchInProcess` call returns it as its own result. One hang can then fail later tests in the
   same file with wrong results that do not look like a timeout.

**The cause is not identified, and this spec does not claim it.** There is no Windows host to
reproduce on, and the logs show durations, not the hung process. The `codex-guard` failures are a
child `node` or shell process that does not finish (a run of the same command normally takes well
under a second, and stopping at exactly the 60 s bound shows that it never finished on its own),
in a file that starts about 1000 such chains in about 210 s, next to other suites that also start
many processes. The orchestrate failures, the `main` specimen among them, are a verb 8 to 15 times
slower than healthy that still finishes. Both shapes fit a loaded Windows runner, but nothing
shows it. The entry's acceptance criteria take this into account: "the cause is identified,
**or** the failing test reports which process hung, its exit signal and its stderr". This spec
takes the second branch: every future occurrence produces that report, and a single rerun keeps
it from failing the shard.

## Solution

One shared test helper starts every child in the two affected areas. It keeps each attempt
shorter than the test limit, so the report and not vitest's generic timeout is what the CI log
shows. Where running the child again is safe, it retries one hung attempt. Above it, vitest reruns
once a test that failed by a hang or by its own timeout, on a fresh fixture, and the CI log keeps a
line for every rerun.

1. **`tests/helpers/spawn-watch.js`, `spawnWatched(file, args, options)`.** It calls `spawnSync`
   with the caller's options and a per-attempt limit (`attemptMs`, default `ATTEMPT_MS = 12000`).
   A result is **hung** when `spawnSync` reports `error.code === 'ETIMEDOUT'`. Any other result
   (exit 0, a non-zero exit, a crash signal, a spawn error such as `ENOENT`) is returned unchanged.
   For a hung attempt the helper builds one report:
   `child process hung: <file> <args> | pid <pid> | cwd <cwd> | killed by <signal> after <ms> ms | stderr: <last 2000 chars> | stdout: <last 500 chars>`
   (args shortened to 300 characters, `(empty)` for an empty stream), and writes it to stderr with
   `console.warn`. Then:
   - with `retryHung: true`, it first calls the caller's `beforeRetry()` when one is given, then
     runs the same call once more with the same input. A second result that is not hung is returned. Because the warning is already in the log, a retry that passes
     still leaves the hang on record;
   - with `retryHung: false` (the default), or when the second attempt also hangs, it throws an
     `Error` whose message is the report (both reports when there were two attempts). The test then
     fails on that error, naming the process, its signal, its stderr and the elapsed time.
2. **`codex-guard.test.js` uses it with `retryHung: true`.** Every `spawnSync` in that file that
   starts a hook chain or a guard (`runIn`, `claudeStdout`, `forced`, the direct guard run of the
   role corpus, and the tool probe) goes through `spawnWatched`. These runs produce a verdict for a
   payload, and the only state they leave is the stub guard's record file (`payloads.jsonl`, which
   the stub appends to on every run and many tests read whole: `toHaveLength`, `toEqual` on the
   full list). So a retry has to start from the record state the first attempt started from. **The rule: every
   `retryHung: true` call that runs a project's adapter or guard passes a `beforeRetry`.** That is
   `runIn`, `claudeStdout`, `forced` and the direct guard runs, which is every retried call except
   the tool probe. `forced` is not an exception: it imports the project's `conductor-guard.mjs`,
   and the FEAT-090 tests (`codex-guard.test.js` lines 748 to 807) call it on `relayProject()`,
   whose guard appends to `payloads.jsonl` (line 732) before the tests read the whole list
   (`toEqual(['Bash', 'Read'])`, `toHaveLength(1)`). Before the first attempt, each of these calls
   reads `payloads.jsonl` of the project whose adapter or guard it runs (the adapter sets
   `CLAUDE_PROJECT_DIR` to the directory two levels above its own file, `conductor-guard.mjs` line
   24, so that is the `dir` the call's command, guard path or imported module comes from, whatever
   its `cwd`; the direct run through a link at line 929 reaches the same file through the link).
   Its `beforeRetry` writes that content back, or deletes the file if it did not exist. For a
   project with no recording guard the file never exists and the restore is a no-op, so the rule
   needs no list of which projects record.
   With that, a second run of a killed attempt is the same check made again, and a test that reads
   the records sees exactly the runs of the attempt that answered. The default `attemptMs`
   (2 × 12 s = 24 s) keeps the rule `2 × attemptMs < test timeout` for the 30 s default.
   **The tool probe** (line 132) runs while the `describe` is collected, outside any test, so
   an error there fails the whole file. It goes through `spawnWatched` with `retryHung: true` and
   no `beforeRetry` (it touches no project). If it hangs twice, it lets the error through and the
   file fails with both reports. It does not treat the hang as "pwsh unavailable": that would turn
   a hang into a silent skip of the pwsh row on the Windows legs, where the row runs today, and
   the hang would leave no failure that names it.
   **The two 100-section tests** (`{ timeout: 90000 }`) make one call that runs the guard 100
   times in series, so their healthy duration is far above a single chain's. The plan measures
   that call's duration locally and sets their `attemptMs` to at least three times the measured
   value (Windows legs are slower) while keeping `2 × attemptMs < 90000`. If no value satisfies
   both, these two calls use `retryHung: false` with `attemptMs` 80000: one attempt still ends,
   with its report, before vitest's 90 s, and a healthy run is never killed by a limit sized for
   one chain. The plan records the measured duration and the value it chose. These tests reach
   the guard through `decide(dir, call, env)` (line 248), which takes no limit today; the plan
   names how they pass their own `attemptMs` (and `retryHung`) through `decide()` to the spawn.
3. **The orchestrate fixtures use it with `retryHung: false`.** `orchestrate-fixture.js` spawns the
   CLI (`orch()`, `timeout: 30000` today) and git (`fixtureGit()`, no limit today) through
   `spawnWatched`, with `attemptMs` 25000. A verb or a git command changes the fixture's state, so
   running it again is not the same check, and these calls get the report without a call-level
   retry. The whole test is rerun instead, on a fresh fixture (point 5). In
   `orch()`, the hang report replaces today's `orchestrate spawn failed: <error message>` for a
   timeout (that line also throws on `ETIMEDOUT` today, with only `spawnSync ... ETIMEDOUT` as its
   text); a spawn error that is not a hang still throws `orchestrate spawn failed: …` as today.
   `fixtureGit()` gains its first bound, 25 s; its callers keep reading `status`, `stdout` and
   `stderr` from the unchanged result.
4. **`orchInProcess` gets the same report and drops a stuck worker.** Its wait becomes 25000 ms.
   When no answer arrives, it terminates the worker and clears the session (the next call starts
   a new worker, so a late answer can never be read as another call's result). Then it throws
   `in-process verb hung: orchestrate <args> | cwd <cwd> | no answer after <ms> ms; the worker was
   terminated`. An in-process verb has no exit signal or stderr of its own. Its child processes
   run inside the worker (through `scripts/child-process.mjs`), so the report names the verb, and
   a hang inside one of its children shows as that verb's hang.
5. **vitest reruns a test that hung or timed out, once.** `vitest.config.js` sets
   `retry: { count: 1, condition: /^(child process hung|in-process verb hung|Test timed out in)/ }`
   for both projects. The regex lives in one test helper module, `tests/helpers/retry-on-hang.js`,
   that the config and the log hook of point 7 both import, so the two cannot drift. In the
   installed `@vitest/runner` 4.1.12 (`dist/chunk-artifact.js`, `passesRetryCondition`) the
   condition is matched against the message of the attempt's **last** error, and a test that
   passes stops the loop. So:
   - a test that threw a hang report (points 1 and 4) is rerun;
   - a test that returned after its limit fails with `Test timed out in <n>ms` and is rerun; this is
     the orchestrate shape in the logs, a slow verb that still finishes;
   - an assertion failure, a spawn error or any other error is not rerun and fails as today.
   Each project's tests are safe to run again: an orchestrate test's `beforeEach`
   (`orchestrate-fixture.js` lines 35 to 41) makes a new root and home, and a `codex-guard` test
   builds its projects inside the test. Since vitest applies each attempt's own timeout, the rule
   `2 × attemptMs < test timeout` of point 2 is per attempt and does not change. A `codex-guard`
   test whose call hung twice throws both reports and is rerun once more at test level; that is
   the call-level retry as written plus the test-level one, and a child that hangs every time still
   fails the test.
6. **The fixture's cleanup cannot mask the rerun.** After a hang, Windows can still hold the root or
   home folder (a leftover `node`, or the terminated worker's verb, System Impact). Today
   `afterEach` (`orchestrate-fixture.js` lines 42 to 45) calls `rmSync(..., { recursive: true,
   force: true })`, and an `EBUSY` or `EPERM` thrown there becomes the attempt's last error: it
   fails the test and, because the condition reads the last error, blocks the rerun. Each of the
   two removals becomes `rmSync` with `maxRetries: 5` and `retryDelay: 200` (Node retries only
   on `EBUSY`, `EMFILE`, `ENFILE`, `ENOTEMPTY` and `EPERM`), inside a `try` whose `catch` leaves the
   folder. The folders are under the OS temp directory, so one left behind costs disk space and
   nothing else.
7. **A rerun leaves a line in the CI log.** A new setup file, `tests/helpers/retry-log.js`, added to
   `setupFiles` next to `tests/helpers/gh-guard.js`, registers a global `afterEach`. When the
   attempt that just ended has failed, its last error matches the condition and a retry is left
   (`task.result.retryCount` below the count), it writes with `console.warn`:
   `rerunning after a hang: <file> > <full test name> | <first line of the first error>`. The
   line is written before the rerun, so it stays in the log whether the rerun passes or fails; the
   default reporter, which the `Test` workflow uses, prints console output for passing tests. The
   plan confirms on 4.1.12 that a global `afterEach` sees the attempt's errors before the retry
   decision (the AC12 test proves it).
8. **The plugins timing assertion gets room.** `tests/installer/plugins.test.js` line 451 stubs
   a CLI that sleeps 5000 ms and asserts the install returns in less than 3000 ms with a 300 ms
   injected timeout. A healthy Windows run already takes 2.5 to 2.8 s, so the margin is 7 to 17 %.
   The stub now sleeps 30000 ms and the test asserts less than 15000 ms: a broken bound would
   take at least 30 s and fail, and a healthy run keeps about five times its duration as margin.
   Its failure is an assertion, so it is never rerun.

Choices the entry leaves open, and the ones taken:

1. **Report, then retry once, only where a retry is the same check.** The entry wants a report
   and a shard that does not fail at random, and rejects "raising the limit alone". Raising the
   limit would not help anyway: a hang lasts as long as the bound, and the result is still lost in
   an assertion (Problem, point 2). The report alone needs no particular bound, since a thrown
   `Error` reaches vitest's output whatever the elapsed time. The bound matters for the retry: a
   test that passes on its second attempt returns normally, and vitest fails a test that returns
   after its limit with `Test timed out`, so the two attempts must fit inside the test's timeout
   (`2 × attemptMs < timeout`). A single retry of a hung, side-effect-free child, with the hang written to the log, removes
   the random failure without hiding it. A child that hangs every time still fails the test, with
   both reports.
2. **12 s per attempt.** A healthy chain in this file takes well under a second (978 tests in about
   210 s, several chains in some tests). 12 s is more than ten times that, and two attempts fit in
   the 30 s test limit with 6 s to spare for the test's own work. The value is one named constant.
   It applies to calls that run one chain; a call that runs many in series (the 100-section
   patches) gets a limit sized from its own measured duration (Solution, point 2).
3. **25 s for the orchestrate paths.** These calls are not retried at call level, so the limit
   only needs to expire before vitest's 30 s, which applies to each test attempt. Any verb that
   takes 25 to 30 s today would fail the test anyway on Windows' slower legs, so no test that
   passes today can start failing because of it; a test it stops is rerun at test level (point 5).
4. **vitest's `retry`, narrowed by a condition (owner decision 1).** A plain `retry` would rerun a
   test for any failure, a real regression included, and give no report. With the condition it
   reruns only a test whose last error is a hang report or vitest's own timeout, so an assertion
   failure still fails on its first run. The orchestrate tests can run again because each attempt
   gets a fresh root and home from the fixture's `beforeEach`; the earlier version of this choice
   said they could not, and that was wrong. The reports of points 1 and 4 and the line of point 7
   keep every rerun visible.
5. **`GUARD_TIMEOUT_MS` stays 60000.** It is the product's bound on the guard inside a real Codex
   hook, not a test limit. The test's own limit, which hides the result, is the one that changes.
   With the guard's bound at 60 s and the test's at 12 s, a hung guard is now reported by the test
   (as a hung shell or `node` chain), never answered with the adapter's deny.
6. **No change to the workflow or the shard split.** The fix is in the tests, their helpers and
   the test config.

## Behavior

### Main path

1. A `codex-guard` test calls `runIn` (for example). `spawnWatched` runs the shell with the
   payload on stdin and a 12 s limit. The chain answers in under a second, and the result goes
   back to the test unchanged. Nothing is written to the log.
2. An orchestrate test drives a fixture step. The spawned or in-process verb answers within 25 s
   and the result is unchanged.

### Alternative paths

1. **One hung attempt in `codex-guard`.** The first attempt is killed at 12 s. The report goes to
   stderr (vitest prints it with the test's name), the call runs again, and the second result is
   returned. The test passes in about 13 s, and the CI log keeps the report of the hang.
2. **A child that exits non-zero or is killed by something else** (not `ETIMEDOUT`): returned as
   is, never retried. The test's own assertions judge it as they do today.
3. **A test with its own longer timeout** passes `attemptMs`. The rule `2 × attemptMs < test
   timeout` holds for each such call.
4. **Linux and macOS.** The helper behaves the same on every leg. The hang has only been seen on
   Windows, but nothing in the helper depends on the platform.
5. **One hung or slow orchestrate test.** Its spawned or in-process verb is stopped at 25 s and the
   test fails with the report, or the verb finishes late and the test fails with `Test timed out
   in 30000ms`. The log hook writes the rerun line, `afterEach` removes the folders or leaves them,
   and vitest runs the test again on a fresh root and home. It passes, and the CI log keeps the
   report and the rerun line.
6. **A `codex-guard` call that hangs twice.** The test throws both reports, the log hook writes the
   rerun line, and vitest runs the whole test again. If that run passes, the test passes.

### Error cases

1. **Both test attempts hang (`codex-guard`).** Each attempt throws an `Error` holding both of its
   call's reports, after about 24 s. vitest reports the second attempt's error as the test's
   failure: a synchronous test that throws is rejected with its own error, not with `Test timed
   out` (Problem, point 2).
2. **A hung orchestrate spawn or git call, twice.** Each attempt fails at 25 s with one report; the
   test fails after the second.
3. **A hung in-process verb.** The attempt fails at 25 s with the in-process report. The worker is
   terminated, and the next call in the file, the rerun's included, gets a new worker and that
   worker's answer. The old worker can still touch the first attempt's fixture until it stops
   (System Impact, known risks); the rerun works on a new one. A second hang fails the test.
4. **An assertion failure.** The test runs once and fails as today: its last error matches no part
   of the condition.
5. **A folder Windows still holds at cleanup.** `rmSync` retries for about a second, then the
   folder is left in the temp directory. The test's result and its rerun are unaffected.
6. **The child cannot start** (`ENOENT`, `EACCES`): the result is returned with its `error`, as
   `spawnSync` returns it today. This is not a hang.

## Acceptance Criteria

Each criterion is checked by a test in `tests/helpers/spawn-watch.test.js` (AC1 to AC4, AC8) or
`tests/scripts/orchestrate-inproc.test.js` (AC5) unless it says otherwise. AC5's file sits under
`tests/scripts/` with the `orchestrate` prefix on purpose: `orchInProcess` refuses to run outside a
process's main thread (`pointHomeAt` in `tests/helpers/orch-inproc.js` throws
`orchInProcess needs the forks pool`), the `default` project runs in the `threads` pool, and only
the `orchestrate` project (`tests/scripts/orchestrate*.test.js`, `pool: 'forks'`) runs it on a main
thread; placing it there needs no change to the projects' include or pool. AC11 and AC12 are
checked in each project, by `tests/helpers/retry-on-hang.test.js` (`default`) and
`tests/scripts/orchestrate-retry.test.js` (`orchestrate`), so the retry is proven for both. The
tests run on every leg and skip on none, so `tools/skip-baseline.json` does not change.

- [ ] **AC1.** A child that never ends (`node -e "process.stderr.write('started'); setInterval(() => {}, 1000)"`),
  with `attemptMs: 500` and no retry, makes `spawnWatched` throw an `Error` whose message holds
  `child process hung:`, the child's file, its pid, `killed by ` followed by the result's signal
  (`SIGTERM`, the default kill signal of `spawnSync`), an elapsed time and the
  stderr text `started`.
- [ ] **AC2.** With `retryHung: true`, a child that hangs on its first run and exits 0 on its second
  (a marker file in a temp directory tells the runs apart) returns the second result with status 0.
  Exactly one report is written with `console.warn`.
- [ ] **AC3.** With `retryHung: true`, a child that hangs on both runs makes `spawnWatched` throw
  an `Error` that holds two reports.
- [ ] **AC4.** A child that exits 3 and a file that does not exist are each returned exactly as
  `spawnSync` returns them, with `retryHung: true`: no report, no retry (the test counts the runs
  of the first with a marker file). A crash signal is not tested: Windows has no portable way for
  a child to die by a signal, and a test that skips there would change the skip baseline.
- [ ] **AC5.** `orchInProcess`, given a worker that never answers and a short wait, throws an
  `Error` holding `in-process verb hung:`, the args and the elapsed time. Its next call starts a new
  worker and returns that worker's answer, not a late answer from the first one.
- [ ] **AC6.** In `tests/hooks/codex-guard.test.js`, `tests/helpers/orchestrate-fixture.js` and
  `tests/helpers/orch-inproc.js` no child is started by a bare `spawnSync` or `execFileSync` any
  more. Checked by a grep in the plan's verification step, not by a test. The only exception is
  the text of the stub script written at `codex-guard.test.js` line 734, which runs inside a child
  and is not a test-side call.
- [ ] **AC7.** Every `attemptMs` passed in `codex-guard.test.js` with `retryHung: true` keeps
  `2 × attemptMs` below the timeout of the test that makes the call, and every `retryHung: true`
  call there except the tool probe passes a `beforeRetry` that restores the project's
  `payloads.jsonl` (`runIn`, `claudeStdout`, `forced`, the direct guard runs). Checked in the
  plan's verification step.
- [ ] **AC8.** With `retryHung: true` and a `beforeRetry`, a child that appends a line to a file and
  hangs on its first run, then appends and exits 0 on its second, leaves exactly one line in the
  file when `beforeRetry` restores the file's content from before the call; `beforeRetry` is called
  once, and never when the first attempt is not hung.
- [ ] **AC9.** The two 100-section tests in `codex-guard.test.js` use the `attemptMs` and
  `retryHung` the plan chose from the measured duration (Solution, point 2), and the plan records
  that measurement. Checked in the plan's verification step.
- [ ] **AC10.** `npm test` passes locally with the same test count plus the new tests, and
  `GUARD_TIMEOUT_MS`, `scripts/child-process.mjs` and `.github/` are unchanged
  (`git diff --stat` on the branch).
- [ ] **AC11.** With the config's own `retry` (no per-test override), in each project: a test that
  throws `child process hung: …` on its first run and passes on its second passes, run twice; a test
  that throws a hang report on both runs fails, run twice; a test that returns after its own short
  timeout (`Test timed out in`) on its first run and passes on its second passes, run twice; a test
  whose assertion fails runs once. Module-scope counters record the runs, the failing cases are
  declared with `it.fails` (vitest flips the result after the retry loop), and a last test in the
  file asserts the counts 2, 2, 2 and 1.
- [ ] **AC12.** The rerun of AC11's first case leaves one `console.warn` line holding
  `rerunning after a hang:`, the test's full name and the first line of its first error, and the
  assertion-failure case leaves none (a `console.warn` spy installed in the file's `beforeAll`,
  checked by the last test).
- [ ] **AC13.** `tests/installer/plugins.test.js`, "bounds a hanging CLI by the injected timeout",
  stubs a CLI that sleeps 30000 ms and asserts the install returns in less than 15000 ms, with the
  300 ms injected timeout and its other assertions unchanged.
- [ ] **AC14.** The orchestrate fixture's `afterEach` removes the root and the home each with
  `rmSync` and `maxRetries`, inside a `try` that leaves the folder on failure, so no removal error
  reaches the test. Checked in the plan's verification step.

## Out of Scope

- **Finding the cause on the Windows runner.** It needs a Windows host (the logs give durations only), and this
  item turns each future hang into a report that names the process. If those reports point to a
  cause (one layer, one shell, one suite), fixing it is a new item.
- **A timeout inside `scripts/child-process.mjs`** (`runChild` passes none). It is product code
  that ships to installed projects, and a timeout there changes what an orchestrate run does with a
  slow git. The test-side bound in point 4 of the Solution covers the test failure.
- **`GUARD_TIMEOUT_MS`** and every other product bound.
- **The workflow, the shard split and vitest's pool or worker count.** A smaller pool might lower
  the load, but nothing shows the load is the cause, and it would slow every leg.
- **Other suites that start processes with a bare `spawnSync`.** None of them is a specimen. They
  can adopt the helper when one fails the same way. Until then, the test-level retry already
  reruns one of their tests that returns after its limit (`Test timed out in`), as the
  `codex-metrics.test.js` and `shell-hook.test.js` cases in the logs would have been, had they
  failed.

## System Impact

- **New:** `tests/helpers/spawn-watch.js`, `tests/helpers/retry-on-hang.js` (the retry condition),
  `tests/helpers/retry-log.js` (the setup file of Solution point 7),
  `tests/helpers/spawn-watch.test.js` and `tests/helpers/retry-on-hang.test.js` (collected by the
  `default` project, `threads` pool), `tests/scripts/orchestrate-inproc.test.js` and
  `tests/scripts/orchestrate-retry.test.js` (collected by the `orchestrate` project, `forks` pool,
  and excluded from `default` by its `exclude`). The plan checks them with
  `npx vitest list --project <name>`.
- **Changed:** `vitest.config.js` (the `retry` option and the new setup file; include, exclude,
  pool and `testTimeout` unchanged), `tests/hooks/codex-guard.test.js` (its spawn sites and
  `decide()`), `tests/helpers/orchestrate-fixture.js` (its CLI and git spawns and its `afterEach`),
  `tests/helpers/orch-inproc.js` (its wait, report and worker reset),
  `tests/installer/plugins.test.js` (one test's stub sleep and bound). For AC5, `orch-inproc.js`
  takes the worker URL and the wait as internal parameters with today's worker as the default.
  This is a test helper, not a public surface.
- **Unchanged:** every product file (hooks, adapter, scripts, installer), `.github/workflows/`,
  `tools/skip-baseline.json`, the records.
- **Runtime:** a healthy run is unchanged. A hung `codex-guard` child now costs about 12 s instead
  of 60 s, and a hung orchestrate call 25 s instead of 30 to 60 s. A rerun adds one healthy run
  of the test; a test that fails twice costs two attempts.
- **Known risk:** a real regression that hangs or slows a test only sometimes would pass on its
  rerun. It is not hidden: the report and the rerun line stay in the CI log of every run where it
  happens. A regression that hangs every time still fails.
- **Known risk:** in the plugins test, a Windows `node` left from the killed `claude.cmd` shim now
  sleeps up to 30 s instead of 5 s. A healthy run takes 2.5 to 2.8 s against today's 5 s sleep,
  so nothing waits for that `node`; its stub folder is removed by the file's `afterEach`, which
  already retries (`RM`, line 14). The plan runs the test and reports its duration.
- **Known risk:** a retry restores the record file before it runs, for every retried call that runs
  a project's adapter or guard, `forced` included (Solution, point 2), but on Windows a `node` left
  over from the killed attempt (next risk) could still append to it after the restore. It would
  have to be the recording guard itself that hung past its own write; the stub at line 321 does
  nothing after writing but print one line, and the relay guard at line 732 only waits for the
  real guard and prints its answer. The plan lists every assertion that reads
  `recorded(dir)` so a stray record would be visible as that test's failure, not a silent pass.
- **Known risk:** on Windows, killing the shell at 12 s does not kill a `node` started under it. The
  orphan ends by itself at the adapter's 60 s bound, and it holds no file the test reads.
- **Known risk:** `worker.terminate()` is asynchronous. A worker blocked in a synchronous child
  (through `scripts/child-process.mjs`) keeps running the old verb on its `cwd` until that child
  returns, so the old verb can still write to the hung test's fixture after the test has failed.
  The next call's result is safe (it comes from a new worker on a new port); the fixture is not.
  Each orchestrate test attempt builds its own fixture (the rerun included), and the hung attempt
  has already failed, so the writes reach no other attempt's state; a hang that recurs would show
  up as more reports, not as wrong results elsewhere. A folder the old verb still holds at cleanup
  is left in the temp directory (Solution, point 6).

### Files Requiring Full Read (deferred to /cc-plan)

- `tests/hooks/codex-guard.test.js`: every spawn site (lines 51 to 90, 130 to 140, 535 to 550,
  925 to 935), the `{ timeout: 90000 }` tests (486, 491) and the readers of `recorded(dir)`.
- `tests/helpers/orchestrate-fixture.js`: the spawned CLI path (line 54), the git helper
  (line 112) and their callers' use of `status`, `stdout` and `stderr`.
- `tests/helpers/orch-inproc.js` and `tests/helpers/orch-inproc-worker.mjs`: the wait, the
  message protocol, the session lifecycle and the forks-pool check (`pointHomeAt`).
- `vitest.config.js`: the two projects' include, exclude and pool, for where the new tests land,
  and where `retry` and the setup file go so both projects inherit them.
- `tests/helpers/orchestrate-fixture.js` lines 35 to 45: `beforeEach` and `afterEach`.
- `tests/installer/plugins.test.js` lines 1 to 50 and 451 to 460: the stub, the cleanup and the
  timing test.
- `node_modules/@vitest/runner/dist/chunk-artifact.js`, the retry loop and `passesRetryCondition`:
  when a global `afterEach` sees the attempt's errors, for the log hook.
- `tests/scripts/orchestrate-handback.test.js` around line 837 (`L4 [D4]`): which of the three
  paths it drives.
- `project-template/.codex/hooks/conductor-guard.mjs` lines 25 to 40 and 305 to 320: the guard
  spawn and how a timeout is answered (to confirm the report text of Solution point 5).

## Complexity Estimate

M: three new test helpers with four test files, the test config, three call sites and one timing
test changed, no product code. The care goes into keeping each limit below the test's, into the
worker reset and into the rerun condition matching only hangs and timeouts.
