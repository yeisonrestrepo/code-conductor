# BUG-125: Intermittent child-process hang in the second Windows CI shard, implementation plan

**Goal:** every hung child in `codex-guard.test.js` and the orchestrate fixtures ends below the test limit with a
report naming the process, its signal and its stderr; a hung `codex-guard` chain is retried once at call level; vitest
reruns once a test that hung or timed out, on a fresh fixture, and leaves a line in the CI log; the plugins timing
assertion gets room. No product file changes.

**Architecture:** a new test helper `tests/helpers/spawn-watch.js` (`spawnWatched`) wraps `spawnSync` with a per-attempt
limit, a hang report and an optional single retry with a `beforeRetry` callback. `codex-guard.test.js` and
`orchestrate-fixture.js` start their children through it. `orch-inproc.js` gets a 25 s wait, a report and a worker
reset. `vitest.config.js` takes its `retry` from `tests/helpers/retry-on-hang.js`, and a new setup file
`tests/helpers/retry-log.js` writes the rerun line.

**Tech stack:** Node ESM, vitest 4.1.12 (installed). Test command: `npm test`.

**Spec:** `docs/superpowers/specs/2026-12-18-bug125-intermittent-child-process-hang-in-the-second-design.md`
(approved by the owner; sha256 `5afdd9725d978efe6590dcbce08c732d6308a48b474068deb6a002ef4be99cb1`). Its owner decisions
1 to 8 and Solution points 1 to 8 are binding and are not repeated here.

## Global constraints

- Records are not touched: `VERSION`, the `package.json` and `package-lock.json` versions, `CHANGELOG.md`, the
  backlog, `.claude/memory/**`, the README "Known limits" lines.
- No new dependency, no network, no workflow change. `tools/skip-baseline.json` unchanged: every new test runs on every
  leg and none uses `skipIf`.
- No product file changes: `project-template/**` (so `GUARD_TIMEOUT_MS`, `conductor-guard.mjs:20`), `scripts/**`
  (so `scripts/child-process.mjs`), `lib/**`, `bin/**`, `.claude/**`, `.github/**` stay as they are. The installer is
  never run.
- Functions stay at 30 lines or fewer, flat with early returns; comments say why. No em dashes in authored text.
- Write `.js` and `.mjs` edits with the Edit or Write tool, never a `cat` heredoc.
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*` (`.gitignore:89`), so
  `git add -f` in T-000-B only; T-000 commits it, so from Task 1 on it is tracked and every later step stages it with
  `git add -u` (`CLAUDE.md`, Staging Convention); the seven new helper and test files under `tests/` are new and not
  ignored, so plain `git add`; every other path in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Measured while planning

All on the local Linux host, Node 24.22.2, vitest 4.1.12.

1. **The two 100-section tests** (`codex-guard.test.js:486` and `:491`, `{ timeout: 90000 }`), three runs of
   `npx vitest run tests/hooks/codex-guard.test.js -t "100-section patch"`: 4451, 4135, 3998 ms and 4135, 4123,
   4022 ms. The one `decide()` call is almost all of it. Highest: 4451 ms.
2. **vitest's retry loop** (`node_modules/@vitest/runner/dist/chunk-artifact.js`, `runTest` and
   `passesRetryCondition`): the condition is tested against the message of the last error; a passing attempt ends the
   loop; `test.result.retryCount` is raised only after the attempt's `afterEach` hooks have run; `it.fails` is flipped
   after the loop. A throwaway config (deleted afterwards) with
   `retry: { count: 1, condition: /^(child process hung|in-process verb hung|Test timed out in)/ }` at the root and
   two projects, one `forks` and one `threads`, ran the same file in each: a test that threw `child process hung: x`
   once ran twice and passed, a `{ timeout: 100 }` test that busy-waited 300 ms once ran twice and passed, an
   `it.fails` assertion ran once. A RegExp condition in the config reaches both pools.
3. **A setup-file `afterEach` sees the attempt before the retry decision.** In the same probe it received
   `task.result.state === 'fail'`, `retryCount === 0` and the attempt's error on the first run, then
   `state === 'pass'`, `retryCount === 1` on the second. `task.fullName` is `<file> > <describe> > <test>`.
4. **Console output of a passing test** is printed by `--reporter=default` (`stderr | <file> > <test>` then the text),
   which is the reporter the `Test` workflow passes (`.github/workflows/test.yml:64`). A plain local `npx vitest run`
   under an agent session picks a reporter that hides it, so local checks of the log line pass `--reporter=default`.
5. **A test file that imports another test file** registers the imported file's tests under the importing file: a
   `forks` project whose only file was `import './shared.test.js'` ran the shared tests, with the retry, under its own
   file name. This is how one set of AC11 and AC12 cases runs in both projects (Decision 6).
6. **Test counts today:** `npx vitest list --project default` 6298, `--project orchestrate` 1410.
7. **Node 24's `rmSync` may not honour `maxRetries` for a held folder** (`tests/hooks/guard3.test.js:57` measured it
   throwing at once). The `try` around it is therefore what guarantees Solution point 6; `maxRetries` is kept as the
   owner decided.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan.

1. **`tests/helpers/spawn-watch.js`**, verbatim:

   ```js
   // BUG-125: a synchronous child that never ends blocks the worker, so vitest cannot stop the test at its limit, and the
   // killed result used to vanish in an assertion. Each attempt is bounded below the test limit and a hang is reported
   // with the process, its signal and its output.
   import { spawnSync } from 'node:child_process';

   export const ATTEMPT_MS = 12000;

   const tail = (text, n) => (text ? String(text).slice(-n) : '(empty)');

   function hangReport(file, args, options, res, ms) {
     return `child process hung: ${file} ${args.join(' ').slice(0, 300)} | pid ${res.pid} | cwd ${options.cwd ?? process.cwd()}` +
       ` | killed by ${res.signal} after ${ms} ms | stderr: ${tail(res.stderr, 2000)} | stdout: ${tail(res.stdout, 500)}`;
   }

   function attempt(file, args, options, attemptMs) {
     const started = Date.now();
     const res = spawnSync(file, args, { ...options, timeout: attemptMs });
     if (res.error?.code !== 'ETIMEDOUT') return { res };
     const report = hangReport(file, args, options, res, Date.now() - started);
     console.warn(report);
     return { res, report };
   }

   // A second attempt only where running the child again is the same check; the caller's beforeRetry puts back what the
   // first attempt may have written.
   export function spawnWatched(file, args, { attemptMs = ATTEMPT_MS, retryHung = false, beforeRetry, ...options } = {}) {
     const first = attempt(file, args, options, attemptMs);
     if (!first.report) return first.res;
     if (!retryHung) throw new Error(first.report);
     beforeRetry?.();
     const second = attempt(file, args, options, attemptMs);
     if (!second.report) return second.res;
     throw new Error(`${first.report}\n${second.report}`);
   }
   ```

   A result that is not `ETIMEDOUT` (exit 0, non-zero, a crash signal, `ENOENT`) is returned untouched. The caller's
   own `timeout` is never passed any more: every call site below drops it.
2. **`tests/helpers/retry-on-hang.js`**, verbatim. It imports nothing, so `vitest.config.js` can load it:

   ```js
   // BUG-125: vitest reruns a test once only when its last error is a hang report or vitest's own timeout, so an
   // assertion failure still fails on its first run. The config and the rerun log line read this one pattern.
   export const RETRY = { count: 1, condition: /^(child process hung|in-process verb hung|Test timed out in)/ };
   ```
3. **`tests/helpers/retry-log.js`**, verbatim:

   ```js
   // BUG-125: a test vitest is about to rerun leaves a line in the CI log, so a hang that passes on its rerun stays on
   // record. It runs before vitest raises retryCount, so the attempt's own errors are what it reads.
   import { afterEach } from 'vitest';
   import { RETRY } from './retry-on-hang.js';

   afterEach(({ task }) => {
     const { state, errors = [], retryCount = 0 } = task.result ?? {};
     if (state !== 'fail' || retryCount >= RETRY.count) return;
     if (!RETRY.condition.test(errors.at(-1)?.message ?? '')) return;
     console.warn(`rerunning after a hang: ${task.fullName} | ${errors[0].message.split('\n')[0]}`);
   });
   ```

   `task.fullName` already starts with the file (Measured 3), which gives the spec's `<file> > <full test name>`.
4. **`vitest.config.js`**: `retry: RETRY` and the setup file go on the root `test`, which both projects inherit through
   `extends: true` exactly as they inherit `setupFiles` and `testTimeout` today (Measured 2 ran it that way). That is
   "for both projects" with one line, and AC11 proves it in each. Include, exclude, pool and `testTimeout` unchanged.
5. **`orchInProcess` takes `workerUrl` and `waitMs` as options** with today's worker and `WAIT_MS = 25000` as defaults.
   A call with a different `workerUrl` than the live session's drops that session first. On no answer it terminates
   the worker, closes the port, clears the session and throws the spec's report. The AC5 test writes a stub worker
   that speaks the real worker's protocol into a temp directory, so no stub file is added to the repository.
6. **One set of AC11 and AC12 cases, two projects.** `tests/helpers/retry-on-hang.test.js` holds the cases (collected
   by `default`). `tests/scripts/orchestrate-retry.test.js` is one import of that file (collected by `orchestrate`, the
   forks pool), which registers the same cases there (Measured 5). Module-scope counters are per file run, since each
   file is its own module graph. The cases read their own `task.fullName`, so the line check holds under either file
   name. The `console.warn` spy swallows the output, so the intentional reruns do not print rerun lines into the CI
   log, where they would read as real hangs.
7. **`codex-guard.test.js`: which records a retry restores.** `keepRecords(dir)` reads `<dir>/payloads.jsonl` before
   the first attempt and returns the `beforeRetry` that writes it back or deletes it. The `dir` per call site:
   - `runIn`: the project whose adapter the shipped command runs, found the way the command finds it, the nearest
     directory at or above `cwd` holding `.codex/hooks.json` (`projectOf(cwd)`); with none (the "bare" test) it falls
     back to `cwd`, where no record file exists and the restore is a no-op. `runIn`'s callers do not change.
   - `claudeStdout(dir, …)`, `forced(dir, …)`: their `dir`.
   - the direct run through a link (`viaLink`): `link`, the `CLAUDE_PROJECT_DIR` it passes, which reaches the same file.
   - the tool probe: `retryHung: true` and no `beforeRetry`.
   One helper, `watched(dir, extra)`, returns `{ retryHung: true, beforeRetry: keepRecords(dir), ...extra }` for the
   four project call sites, so AC7's rule is one expression.
8. **The two 100-section tests (spec owner decision 8).** `runIn` gains a sixth parameter `watch = {}` that is spread
   into `watched(...)` last; `run(dir, call, env = {}, watch = {})` and `decide(dir, call, env, watch)` pass it
   through. The two tests call `decide(dir, …, {}, HUNDRED_SECTIONS)` with
   `const HUNDRED_SECTIONS = { attemptMs: 40000 }` declared in their `describe`. 40000 ms is about nine times the
   highest measured 4451 ms (the spec asks at least three times, for slower Windows legs), and `2 × 40000 = 80000`
   stays below their 90000 ms. So both conditions hold and they keep `retryHung: true` with the records restore, like
   every other chain. AC9.
9. **`orchestrate-fixture.js`**: `ORCH_ATTEMPT_MS = 25000` for `orch()` and `fixtureGit()`, `retryHung` left at its
   default `false`. `orch()` keeps its `orchestrate spawn failed` throw (line 55) for a spawn error that is not a
   hang; a hang throws from `spawnWatched` first. `afterEach` removes each folder through
   `removeOrLeave(dir)`: `rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })` in a `try`
   whose `catch` leaves it.
10. **`plugins.test.js` line 453 and 456:** `setTimeout(() => {}, 5000)` becomes `30000`, `toBeLessThan(3000)`
    becomes `15000`. Nothing else in the test changes.

## Test predictions

Written before any run. Local Linux, after each step named.

| Run | When | Expected |
|---|---|---|
| `npx vitest run tests/helpers/spawn-watch.test.js` | T-001-B, helper absent | the file fails to load (`spawn-watch.js` not found), 0 tests run, exit 1 |
| same | T-001-D | 7 passed |
| `npx vitest run tests/helpers/retry-on-hang.test.js` | T-002-C, no `retry` in the config | 5 tests: `a test hung once passes on its rerun` FAIL, `a test hung twice fails` PASS (`it.fails`, 1 run), `a test that returned after its limit passes on its rerun` FAIL (`Test timed out in 200ms`), `an assertion failure runs once` PASS (`it.fails`), `counts the runs and the rerun lines` FAIL (runs `{1, 1, 1, 1}`): 3 failed, 2 passed |
| `npx vitest run tests/scripts/orchestrate-retry.test.js` | T-002-C | the same 5 tests and states under the orchestrate project: 3 failed, 2 passed |
| both, with `--reporter=default` | T-002-F | 5 passed each; the hung-once, hung-twice and slow cases show `(retry x1)`; no `rerunning after a hang` text is printed (the spy swallows it) |
| `npx vitest run tests/scripts/orchestrate-inproc.test.js` | T-003-B, `orch-inproc.js` unchanged | 1 failed: today's helper ignores `workerUrl` and `waitMs`, runs the real worker, so nothing throws as the test expects. Two forms, both "1 failed": the worker answers status 1 for script `stub` and the expectation fails at once, or the real worker does not answer and vitest ends the test at 30 s with `Test timed out in 30000ms`, which Task 2's `retry` reruns once (about 60 s in all, `(retry x1)`). Either halts nothing; any other result halts the task |
| same | T-003-D | 1 passed |
| `npx vitest run --project orchestrate` | T-004-C | every file passes, 1416 tests (1410 + 6 from Tasks 2 and 3) |
| `npx vitest run tests/hooks/codex-guard.test.js` | T-005-C | all pass, 1047 tests, the same skipped set as before the change; the two 100-section tests about 4 s each |
| `npx vitest run tests/installer/plugins.test.js` | T-006-B | all pass; "bounds a hanging CLI by the injected timeout" well under 15000 ms (its duration is reported) |
| `npm test` | T-007-F | exit 0; `vitest list` counts default 6310 (6298 + 7 + 5), orchestrate 1416; skipped set unchanged |

Per CI leg (`tools/skip-baseline.json` keys unchanged; no new skip on any leg):

- **Linux and macOS legs:** as local.
- **Windows legs (one, and the two shards):** the 18 new tests pass. AC1's `SIGTERM` holds there: Node reports the
  timeout kill of a `spawnSync` child as `SIGTERM` on Windows too. A hang on a Windows leg now shows a
  `child process hung:` or `in-process verb hung:` report and a `rerunning after a hang:` line, and the shard passes
  unless the same test fails twice.

---

### Task 0: the plan

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Modify `.gitignore`: add the leaf
    `!/docs/superpowers/plans/2026-12-18-bug125-intermittent-child-process-hang-in-the-second.md` to the tracked-surface
    block in sorted position, after `!/docs/superpowers/plans/2026-12-18-bug123-powershell-single-quotes.md` and
    before `!/docs/superpowers/plans/2026-12-18-bug126-guard-4-does-not-recognise-windows-8-3-short.md`. Depends on
    nothing.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-18-bug125-intermittent-child-process-hang-in-the-second.md`,
    then `git add -u .gitignore`. Depends on T-000-A.
  - [X] [T-000-C] Commit (runner):
    `docs: plan for the intermittent child-process hang in the second Windows CI shard [BUG-125]`. Depends on T-000-B.

### Task 1: `spawnWatched`

**Files:**
- Test: `tests/helpers/spawn-watch.test.js`
- Create: `tests/helpers/spawn-watch.js`

- [ ] [T-001] Task 1: the helper and its tests
  - [ ] [T-001-A] Create `tests/helpers/spawn-watch.test.js`, verbatim:

    ```js
    // BUG-125: spawnWatched bounds every attempt, reports a hang with the process, its signal and its output, and runs a
    // child again only when asked and only after a hang.
    import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
    import { spawnSync } from 'node:child_process';
    import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    import { spawnWatched } from './spawn-watch.js';

    const NODE = process.execPath;
    const HANG = "process.stderr.write('started'); setInterval(() => {}, 1000)";
    // Every run appends a line to the record; the first run (no marker yet) then hangs, a later one exits 0.
    const HANG_ONCE = "const fs = require('fs'); const [record, marker] = process.argv.slice(1); " +
      "fs.appendFileSync(record, 'run\\n'); if (fs.existsSync(marker)) process.exit(0); " +
      "fs.writeFileSync(marker, ''); setInterval(() => {}, 1000);";
    const EXIT_3 = "require('fs').appendFileSync(process.argv[1], 'run\\n'); process.exit(3)";

    const dirs = [];
    afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
    function files() {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cc-spawn-watch-')));
      dirs.push(dir);
      return { record: join(dir, 'record.txt'), marker: join(dir, 'marker') };
    }
    const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
    const thrown = (fn) => { try { fn(); } catch (e) { return e; } return null; };

    let warn;
    beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
    afterEach(() => warn.mockRestore());

    describe('spawnWatched (BUG-125)', () => {
      it('AC1: a child that never ends throws a report naming the process, its signal and its stderr', () => {
        const error = thrown(() => spawnWatched(NODE, ['-e', HANG], { encoding: 'utf8', attemptMs: 500 }));
        expect(error).toBeInstanceOf(Error);
        expect(error.message).toMatch(/^child process hung: /);
        expect(error.message).toContain(NODE);
        expect(error.message).toMatch(/ \| pid \d+ \| /);
        expect(error.message).toMatch(/ \| killed by SIGTERM after \d+ ms \| /);
        expect(error.message).toContain('stderr: started');
        expect(warn).toHaveBeenCalledTimes(1);
      });
      it('AC2: a child hung once runs again and its second result is returned, with one report', () => {
        const { record, marker } = files();
        const res = spawnWatched(NODE, ['-e', HANG_ONCE, record, marker], { encoding: 'utf8', attemptMs: 5000, retryHung: true });
        expect(res.status).toBe(0);
        expect(lines(record)).toHaveLength(2);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toMatch(/^child process hung: /);
      });
      it('AC3: a child hung on both runs throws both reports', () => {
        const error = thrown(() => spawnWatched(NODE, ['-e', HANG], { encoding: 'utf8', attemptMs: 1000, retryHung: true }));
        expect(error.message.match(/child process hung: /g)).toHaveLength(2);
        expect(warn).toHaveBeenCalledTimes(2);
      });
      it('AC4: a child that exits 3 is returned as spawnSync returns it, run once, with no report', () => {
        const { record } = files();
        const res = spawnWatched(NODE, ['-e', EXIT_3, record], { encoding: 'utf8', retryHung: true });
        expect(res).toMatchObject({ status: 3, signal: null, stdout: '', stderr: '' });
        expect(res.error).toBeUndefined();
        expect(lines(record)).toHaveLength(1);
        expect(warn).not.toHaveBeenCalled();
      });
      it('AC4: a file that does not exist is returned with its spawn error, with no report', () => {
        const missing = join(files().marker, 'no-such-program');
        const res = spawnWatched(missing, [], { encoding: 'utf8', retryHung: true });
        const plain = spawnSync(missing, [], { encoding: 'utf8' });
        expect(res.error.code).toBe(plain.error.code);
        expect(res).toMatchObject({ status: plain.status, signal: plain.signal, stdout: plain.stdout, stderr: plain.stderr });
        expect(warn).not.toHaveBeenCalled();
      });
      it('AC8: beforeRetry restores the record a hung attempt wrote, and is called once', () => {
        const { record, marker } = files();
        writeFileSync(record, '');
        const before = readFileSync(record);
        let calls = 0;
        const res = spawnWatched(NODE, ['-e', HANG_ONCE, record, marker], {
          encoding: 'utf8', attemptMs: 5000, retryHung: true, beforeRetry: () => { calls += 1; writeFileSync(record, before); },
        });
        expect(res.status).toBe(0);
        expect(lines(record)).toEqual(['run']);
        expect(calls).toBe(1);
      });
      it('AC8: beforeRetry is never called when the first attempt is not hung', () => {
        const { record, marker } = files();
        writeFileSync(marker, '');
        let calls = 0;
        const res = spawnWatched(NODE, ['-e', HANG_ONCE, record, marker], { encoding: 'utf8', retryHung: true, beforeRetry: () => { calls += 1; } });
        expect(res.status).toBe(0);
        expect(calls).toBe(0);
      });
    });
    ```

    Depends on nothing.
  - [ ] [T-001-B] Run `npx vitest run tests/helpers/spawn-watch.test.js`. Expected: the file fails to load, 0 tests
    run (Test predictions). Any other result halts the task. Depends on T-001-A.
  - [ ] [T-001-C] Create `tests/helpers/spawn-watch.js` with Decision 1's content, verbatim. Depends on T-001-B.
  - [ ] [T-001-D] Run `npx vitest run tests/helpers/spawn-watch.test.js`. Expected: 7 passed. Depends on T-001-C.
  - [ ] [T-001-E] `git add tests/helpers/spawn-watch.js tests/helpers/spawn-watch.test.js`, then
    `git add -u docs/superpowers/plans/2026-12-18-bug125-intermittent-child-process-hang-in-the-second.md` (tracked
    since T-000). Depends on T-001-A to T-001-D.

### Task 2: the test-level retry and its log line

**Files:**
- Test: `tests/helpers/retry-on-hang.test.js`
- Test: `tests/scripts/orchestrate-retry.test.js`
- Create: `tests/helpers/retry-on-hang.js`
- Create: `tests/helpers/retry-log.js`
- Modify: `vitest.config.js`

- [ ] [T-002] Task 2: retry and log
  - [ ] [T-002-A] Create `tests/helpers/retry-on-hang.test.js`, verbatim:

    ```js
    // BUG-125, AC11 and AC12: the config's own retry (no per-test override) reruns a test once only when it hung or
    // timed out, and the rerun leaves its line. tests/scripts/orchestrate-retry.test.js imports this file, so the same
    // cases run in the orchestrate project too. The spy swallows the lines: these reruns are on purpose.
    import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

    const runs = { hungOnce: 0, hungTwice: 0, slowOnce: 0, assertion: 0 };
    const names = {};
    let warn;
    beforeAll(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
    afterAll(() => warn.mockRestore());

    const busy = (ms) => { const end = Date.now() + ms; while (Date.now() < end); };
    const rerunLines = () => warn.mock.calls.map(([m]) => String(m)).filter((l) => l.startsWith('rerunning after a hang: '));

    describe('retry on hang (BUG-125)', () => {
      it('a test hung once passes on its rerun', ({ task }) => {
        names.hungOnce = task.fullName;
        runs.hungOnce += 1;
        if (runs.hungOnce === 1) throw new Error('child process hung: first attempt\nsecond line');
      });
      it.fails('a test hung twice fails', () => {
        runs.hungTwice += 1;
        throw new Error('child process hung: every attempt');
      });
      it('a test that returned after its limit passes on its rerun', { timeout: 200 }, () => {
        runs.slowOnce += 1;
        if (runs.slowOnce === 1) busy(500);
      });
      it.fails('an assertion failure runs once', ({ task }) => {
        names.assertion = task.fullName;
        runs.assertion += 1;
        expect(runs.assertion).toBe(0);
      });
      it('counts the runs and the rerun lines', () => {
        expect(runs).toEqual({ hungOnce: 2, hungTwice: 2, slowOnce: 2, assertion: 1 });
        const lines = rerunLines();
        expect(lines.filter((l) => l.includes(names.hungOnce)))
          .toEqual([`rerunning after a hang: ${names.hungOnce} | child process hung: first attempt`]);
        expect(lines.filter((l) => l.includes(names.assertion))).toEqual([]);
      });
    });
    ```

    Depends on T-001-E.
  - [ ] [T-002-B] Create `tests/scripts/orchestrate-retry.test.js`, verbatim:

    ```js
    // BUG-125: the retry cases of tests/helpers/retry-on-hang.test.js, registered again here so they run in the
    // orchestrate project (forks pool) and prove the config's retry for both projects.
    import '../helpers/retry-on-hang.test.js';
    ```

    Depends on T-002-A.
  - [ ] [T-002-C] Run `npx vitest run tests/helpers/retry-on-hang.test.js` and
    `npx vitest run tests/scripts/orchestrate-retry.test.js`. Expected: 3 failed and 2 passed in each, with the states
    the Test predictions table names. Any other result halts the task. Depends on T-002-B.
  - [ ] [T-002-D] Create `tests/helpers/retry-on-hang.js` (Decision 2) and `tests/helpers/retry-log.js` (Decision 3),
    verbatim. Depends on T-002-C.
  - [ ] [T-002-E] Modify `vitest.config.js` (Decision 4): add `import { RETRY } from './tests/helpers/retry-on-hang.js'`
    under the `defineConfig` import; `setupFiles` becomes `['tests/helpers/gh-guard.js', 'tests/helpers/retry-log.js']`;
    under `testTimeout: 30000,` add

    ```js
        // A test that hung or hit its own limit runs once more, on a fresh fixture; any other failure runs once (BUG-125).
        retry: RETRY,
    ```

    Nothing else in the file changes. Depends on T-002-D.
  - [ ] [T-002-F] Run `npx vitest run tests/helpers/retry-on-hang.test.js tests/scripts/orchestrate-retry.test.js --reporter=default`.
    Expected: 10 passed, three cases per file marked `(retry x1)`. Depends on T-002-E.
  - [ ] [T-002-G] `git add tests/helpers/retry-on-hang.js tests/helpers/retry-log.js tests/helpers/retry-on-hang.test.js tests/scripts/orchestrate-retry.test.js`,
    then `git add -u vitest.config.js docs/superpowers/plans/2026-12-18-bug125-intermittent-child-process-hang-in-the-second.md`.
    Depends on T-002-A to T-002-F.

### Task 3: `orchInProcess` reports a hang and drops its worker

**Files:**
- Test: `tests/scripts/orchestrate-inproc.test.js`
- Modify: `tests/helpers/orch-inproc.js`

- [ ] [T-003] Task 3: the in-process wait
  - [ ] [T-003-A] Create `tests/scripts/orchestrate-inproc.test.js`, verbatim:

    ```js
    // BUG-125, AC5: a verb with no answer is reported and its worker dropped, so a late answer never becomes the next
    // call's result. It sits in the orchestrate project because orchInProcess needs a main thread (forks pool).
    import { describe, it, expect, afterAll } from 'vitest';
    import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    import { pathToFileURL } from 'node:url';
    import { orchInProcess } from '../helpers/orch-inproc.js';

    // Speaks the real worker's protocol: answers 'slow' after a second, anything else at once.
    const STUB_WORKER = `import { parentPort, workerData } from 'node:worker_threads';
    const { signal, port } = workerData;
    const flag = new Int32Array(signal);
    const answer = (stdout) => { port.postMessage({ status: 0, stdout, stderr: '' }); Atomics.store(flag, 0, 1); Atomics.notify(flag, 0); };
    parentPort.on('message', ({ args }) => { if (args[0] === 'slow') setTimeout(() => answer('late'), 1000); else answer('fresh'); });
    `;
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cc-orch-inproc-')));
    afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    writeFileSync(join(dir, 'stub-worker.mjs'), STUB_WORKER);
    const call = (args, waitMs) => orchInProcess('stub', args, {
      cwd: dir, env: { HOME: dir, USERPROFILE: dir }, workerUrl: pathToFileURL(join(dir, 'stub-worker.mjs')), waitMs,
    });
    const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

    describe('orchInProcess: a verb with no answer (BUG-125, AC5)', () => {
      it('throws a hang report, then answers the next call from a new worker', () => {
        expect(() => call(['slow', 'x'], 200))
          .toThrow(/^in-process verb hung: orchestrate slow x \| cwd .+ \| no answer after \d+ ms; the worker was terminated$/);
        pause(1500);
        expect(call(['fast'], 10000).stdout).toBe('fresh');
      });
    });
    ```

    Without the reset, the second call would read the first worker's `late` answer, which has been waiting on the
    port since the pause. Depends on T-002-G.
  - [ ] [T-003-B] Run `npx vitest run tests/scripts/orchestrate-inproc.test.js`. Expected: 1 failed (Test
    predictions). Any other result halts the task. Depends on T-003-A.
  - [ ] [T-003-C] Modify `tests/helpers/orch-inproc.js` (Decision 5). `start()` takes `workerUrl`, passes it to
    `new Worker(workerUrl, …)` and returns it in the session object. Add, above `start()`:

    ```js
    const WORKER_URL = new URL('./orch-inproc-worker.mjs', import.meta.url);
    // Below the 30 s test limit, so the report, not vitest's generic timeout, is what a hang leaves (BUG-125).
    export const WAIT_MS = 25000;
    ```

    and under `start()`:

    ```js
    // A stuck worker is dropped, so its late answer can never be read as another call's result (BUG-125).
    function dropSession() {
      session.worker.terminate();
      session.port.close();
      session = undefined;
    }
    ```

    `orchInProcess` becomes:

    ```js
    export function orchInProcess(script, args, { cwd, env, input = '', workerUrl = WORKER_URL, waitMs = WAIT_MS }) {
      if (session && session.workerUrl.href !== workerUrl.href) dropSession();
      session ??= start(workerUrl);
      const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
      pointHomeAt(env);
      try {
        Atomics.store(session.flag, 0, 0);
        session.worker.postMessage({ script, args, cwd, env, input });
        const started = Date.now();
        Atomics.wait(session.flag, 0, 0, waitMs);
        const msg = receiveMessageOnPort(session.port);
        if (msg) return msg.message;
        dropSession();
        throw new Error(`in-process verb hung: orchestrate ${args.join(' ')} | cwd ${cwd} | no answer after ${Date.now() - started} ms; the worker was terminated`);
      } finally {
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    }
    ```

    The header comment and `pointHomeAt` do not change. Depends on T-003-B.
  - [ ] [T-003-D] Run `npx vitest run tests/scripts/orchestrate-inproc.test.js`. Expected: 1 passed. Depends on
    T-003-C.
  - [ ] [T-003-E] `git add tests/scripts/orchestrate-inproc.test.js`, then
    `git add -u tests/helpers/orch-inproc.js docs/superpowers/plans/2026-12-18-bug125-intermittent-child-process-hang-in-the-second.md`.
    Depends on T-003-A to T-003-D.

### Task 4: the orchestrate fixture

**Files:**
- Modify: `tests/helpers/orchestrate-fixture.js`

- [ ] [T-004] Task 4: spawns and cleanup (Decision 9)
  - [ ] [T-004-A] Modify `tests/helpers/orchestrate-fixture.js`:
    - line 4, `import { spawnSync } from 'node:child_process';` becomes
      `import { spawnWatched } from './spawn-watch.js';`;
    - replace the `afterEach` at lines 42 to 45 with:

      ```js
      // After a hang Windows can still hold a folder; a removal error here would fail the test and, as its last error,
      // block the rerun (BUG-125). A folder left behind sits in the OS temp directory.
      const RM = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };
      function removeOrLeave(dir) {
        try { rmSync(dir, RM); } catch { /* left for the OS temp cleanup */ }
      }
      afterEach(() => {
        removeOrLeave(root);
        removeOrLeave(home);
      });
      // Below the 30 s test limit, so a hung CLI or git ends with its report; the test is rerun, not the call (BUG-125).
      const ORCH_ATTEMPT_MS = 25000;
      ```
    - line 54 becomes
      `const r = spawnWatched(process.execPath, [script, ...args], { cwd: root, env, input, encoding: 'utf8', attemptMs: ORCH_ATTEMPT_MS });`
      (line 55, the `orchestrate spawn failed` throw, stays);
    - in `fixtureGit` (lines 112 to 113), `spawnSync('git', …, { cwd: root, env: cleanGitEnv(), encoding: 'utf8' })`
      becomes `spawnWatched('git', …, { cwd: root, env: cleanGitEnv(), encoding: 'utf8', attemptMs: ORCH_ATTEMPT_MS })`,
      the argument list unchanged.

    Depends on T-003-E.
  - [ ] [T-004-B] Run `grep -n "spawnSync\|execFileSync" tests/helpers/orchestrate-fixture.js tests/helpers/orch-inproc.js`.
    Expected: no output (AC6 for these two files). Depends on T-004-A.
  - [ ] [T-004-C] Run `npx vitest run --project orchestrate`. Expected: every file passes, 1416 tests. Depends on
    T-004-A.
  - [ ] [T-004-D] `git add -u tests/helpers/orchestrate-fixture.js docs/superpowers/plans/2026-12-18-bug125-intermittent-child-process-hang-in-the-second.md`.
    Depends on T-004-A to T-004-C.

### Task 5: `codex-guard.test.js`

**Files:**
- Modify: `tests/hooks/codex-guard.test.js`

- [ ] [T-005] Task 5: every chain through `spawnWatched` (Decisions 7 and 8; line numbers are today's)
  - [ ] [T-005-A] Modify `tests/hooks/codex-guard.test.js`:
    - delete line 2, `import { spawnSync } from 'node:child_process';`, and add
      `import { spawnWatched } from '../helpers/spawn-watch.js';` after the `codex-payloads.js` import (line 12);
    - replace `runIn` (lines 62 to 65) with:

      ```js
      // A retried chain starts from the records its first attempt started from (BUG-125).
      function keepRecords(dir) {
        const file = join(dir, 'payloads.jsonl');
        const before = existsSync(file) ? readFileSync(file) : null;
        return () => (before === null ? rmSync(file, { force: true }) : writeFileSync(file, before));
      }
      // The project whose adapter the shipped command runs: the nearest .codex/hooks.json at or above cwd.
      function projectOf(cwd) {
        for (let d = cwd; ; d = dirname(d)) {
          if (existsSync(join(d, '.codex', 'hooks.json'))) return d;
          if (dirname(d) === d) return cwd;
        }
      }
      // A verdict for a payload is the same check when run again, so a hung chain gets one more attempt (BUG-125).
      const watched = (dir, extra = {}) => ({ retryHung: true, beforeRetry: keepRecords(dir), ...extra });

      function runIn(shell, command, cwd, input, env = {}, watch = {}) {
        const [file, args, extra] = SHELLS[shell](command);
        return spawnWatched(file, args, { cwd, input, encoding: 'utf8', env: codexEnv(env), ...extra, ...watched(projectOf(cwd), watch) });
      }
      ```
    - in `claudeStdout` (lines 81 to 83), `spawnSync(process.execPath, […], { cwd: dir, input, encoding: 'utf8', timeout: 60000, env: codexEnv({ CLAUDE_PROJECT_DIR: dir }), })`
      becomes `spawnWatched(process.execPath, […], { cwd: dir, input, encoding: 'utf8', env: codexEnv({ CLAUDE_PROJECT_DIR: dir }), ...watched(dir), })`;
    - line 132 becomes
      `const probe = (cmd, args) => spawnWatched(cmd, args, { stdio: 'ignore', retryHung: true }).status === 0;`;
    - lines 247 and 248 become:

      ```js
      const run = (dir, call, env = {}, watch = {}) => runIn(PLATFORM_SHELL, commandOf(dir), dir, JSON.stringify(call), env, watch);
      const decide = (dir, call, env, watch) => decisionOf(run(dir, call, env, watch));
      ```
    - in `describe('Codex adapter: the patch section cap (BUG-121)', …)`, under `const CAP = 100;`, add:

      ```js
        // One call runs the guard 100 times in series: 4.0 to 4.5 s measured on Linux (BUG-125). Each attempt gets about
        // nine times that for slower legs, and two attempts still end before the test's 90 s.
        const HUNDRED_SECTIONS = { attemptMs: 40000 };
      ```

      and the `decide(...)` calls at lines 488 and 493 gain `, {}, HUNDRED_SECTIONS` as their last arguments;
    - in `forced` (lines 542 to 544), `spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, input: JSON.stringify(call), encoding: 'utf8', timeout: 60000, env: codexEnv(env), })`
      becomes `spawnWatched(…same file and args…, { cwd: dir, input: JSON.stringify(call), encoding: 'utf8', env: codexEnv(env), ...watched(dir), })`;
    - in `viaLink` (lines 929 to 931), `spawnSync(process.execPath, […], { cwd: dir, input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000, env: codexEnv({ CLAUDE_PROJECT_DIR: link }), })`
      becomes `spawnWatched(…, { cwd: dir, input: JSON.stringify(payload), encoding: 'utf8', env: codexEnv({ CLAUDE_PROJECT_DIR: link }), ...watched(link), })`.

    The relay stub's text (lines 726 to 735) is not touched. Depends on T-004-D.
  - [ ] [T-005-B] Verify AC6 and AC7 with
    `grep -n "spawnSync\|execFileSync\|spawnWatched(\|attemptMs\|timeout" tests/hooks/codex-guard.test.js`. Expected:
    `spawnSync` only on the two lines inside the relay stub's text (its import and its call); no `execFileSync`; five
    `spawnWatched(` calls, in `runIn`, `claudeStdout`, the probe, `forced` and `viaLink`, each but the probe carrying
    `watched(`; `attemptMs` only in `HUNDRED_SECTIONS` (40000, `2 × 40000 < 90000`), every other call on the default
    12000 (`2 × 12000 < 30000`); `timeout` only in the two `{ timeout: 90000 }` tests and the BUG-121 comment (today's line 472, "the Codex hook timeout"). Depends on
    T-005-A.
  - [ ] [T-005-C] Run `npx vitest run tests/hooks/codex-guard.test.js --reporter=verbose`. Expected: all pass, 1047
    tests, the same skipped set as before; the two 100-section tests about 4 s each, recorded here as the AC9 check.
    Depends on T-005-A.
  - [ ] [T-005-D] `git add -u tests/hooks/codex-guard.test.js docs/superpowers/plans/2026-12-18-bug125-intermittent-child-process-hang-in-the-second.md`.
    Depends on T-005-A to T-005-C.

### Task 6: the plugins timing assertion

**Files:**
- Modify: `tests/installer/plugins.test.js`

- [ ] [T-006] Task 6: room for a loaded leg (Decision 10)
  - [ ] [T-006-A] Modify `tests/installer/plugins.test.js` in "bounds a hanging CLI by the injected timeout": line 453
    `setTimeout(() => {}, 5000);` becomes `setTimeout(() => {}, 30000);`, line 456 `toBeLessThan(3000)` becomes
    `toBeLessThan(15000)`. Nothing else changes (AC13). Depends on T-005-D.
  - [ ] [T-006-B] Run `npx vitest run tests/installer/plugins.test.js -t "bounds a hanging CLI" --reporter=verbose`,
    then the whole file. Expected: passes, its duration far below 15000 ms (report it), and the whole file passes.
    Depends on T-006-A.
  - [ ] [T-006-C] `git add -u tests/installer/plugins.test.js docs/superpowers/plans/2026-12-18-bug125-intermittent-child-process-hang-in-the-second.md`.
    Depends on T-006-A and T-006-B.

### Task 7: verification and the build commit

- [ ] [T-007] Task 7: verify and commit
  - [ ] [T-007-A] AC14: `grep -n "removeOrLeave\|maxRetries" tests/helpers/orchestrate-fixture.js`. Expected: the
    `RM` constant with `maxRetries: 5`, the `try` in `removeOrLeave`, and its two calls in `afterEach`. Depends on
    T-006-C.
  - [ ] [T-007-B] Run `npx vitest list --project default tests/helpers` and
    `npx vitest list --project orchestrate tests/scripts/orchestrate-retry.test.js tests/scripts/orchestrate-inproc.test.js`.
    Expected: `spawn-watch.test.js` (7) and `retry-on-hang.test.js` (5) under `default`; `orchestrate-retry.test.js`
    (5) and `orchestrate-inproc.test.js` (1) under `orchestrate`; neither orchestrate file under `default`. Depends on
    T-006-C.
  - [ ] [T-007-C] AC12 in the log: create a throwaway `tests/helpers/bug125-log-probe.test.js` holding one test that
    throws `child process hung: probe` on its first run only, run it with
    `npx vitest run tests/helpers/bug125-log-probe.test.js --reporter=default`, and check the output shows
    `rerunning after a hang: tests/helpers/bug125-log-probe.test.js > … | child process hung: probe` under the test's
    `stderr |` header and `(retry x1)`. Then delete the file. Expected: the line is printed and the file is gone.
    Depends on T-006-C.
  - [ ] [T-007-D] AC10: `git diff --stat origin/main -- project-template scripts lib bin .claude .github tools`.
    Expected: empty. Depends on T-006-C.
  - [ ] [T-007-E] `git status --short`. Expected: only the files of Tasks 1 to 6 and the plan. Depends on T-007-C.
  - [ ] [T-007-F] Run `npm test`. Expected: exit 0, no failure, the same skipped set as before, 6310 tests in
    `default` and 1416 in `orchestrate`. Depends on T-007-A to T-007-E.
  - [ ] [T-007-G] `git add -u docs/superpowers/plans/2026-12-18-bug125-intermittent-child-process-hang-in-the-second.md`.
    Depends on T-007-F.
  - [ ] [T-007-H] Commit (runner):
    `fix: report and retry once a hung child in the test helpers, rerun a hung or timed-out test once [BUG-125]`.
    Depends on T-007-G.

## Test list

- [ ] [T-101] `tests/helpers/spawn-watch.test.js` (Task 1): a never-ending child throws a report with `child process
  hung:`, the file, the pid, `killed by SIGTERM`, the elapsed ms and stderr `started` (AC1); a child hung once is run
  again and returns status 0 with one report (AC2); hung twice throws two reports (AC3); exit 3 and a missing file
  come back as `spawnSync` returns them, no report, the first run once (AC4); `beforeRetry` restores the record and
  is called once, and never without a hang (AC8).
- [ ] [T-102] `tests/helpers/retry-on-hang.test.js` (Task 2, `default`): hung once passes in 2 runs, hung twice fails
  in 2 runs, returned after its limit passes in 2 runs, an assertion failure runs once (AC11); the rerun line of the
  first case names the test and the first error line, and the assertion case leaves none (AC12).
- [ ] [T-103] `tests/scripts/orchestrate-retry.test.js` (Task 2, `orchestrate`): the same cases, under the forks pool
  (AC11, AC12).
- [ ] [T-104] `tests/scripts/orchestrate-inproc.test.js` (Task 3): a verb with no answer throws `in-process verb hung:`
  with the args and the elapsed time, and the next call gets a new worker's answer, not the late one (AC5).
- [ ] [T-105] `tests/installer/plugins.test.js` (Task 6): the 30000 ms stub returns in under 15000 ms with the 300 ms
  injected timeout (AC13).
- [ ] [T-106] Checked in steps, not by a test: AC6 (T-004-B, T-005-B), AC7 (T-005-B), AC9 (Decision 8, T-005-C), AC10
  (T-007-D, T-007-F), AC14 (T-007-A).

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (the spec is already committed).
2. Tasks 1 to 7: one build commit (runner) with the seven new files, `vitest.config.js`, the four modified test files
   and helpers, and the ticked plan. Tasks 1 to 6 stage only; the commit is T-007-H, after the full suite.

## Identified risks

- **AC1's 500 ms is the spec's number.** The child must start and write `started` within it. Node starts in well under
  that on every leg today, but a leg as loaded as the specimens could miss it, and the test would fail on the stderr
  assertion, which is not rerun. If that happens at the build gate or on a CI leg, the value used is `attemptMs: 5000`,
  the one this file's other hang tests already use (test about 5 s, well under vitest's 30 s). Raising it keeps every
  AC1 assertion (the `child process hung:` prefix, the file, the pid, `killed by SIGTERM`, `stderr: started`, one
  report), since AC1 checks the report's content and not its timing; because the spec's AC1 text names 500, the
  change is reported in the build report as a deviation for the audit, never made silently.
- **A stray record after a call-level retry** (spec, System Impact). These assertions read `recorded(dir)` and would
  show it as their own failure, never a silent pass (today's line numbers): 345, 354, 374, 379, 386, 391, 396, 403,
  408, 413, 418, 426, 431, 457, 462, 467, 484, 489, 496, 503, 752, 764, 778, 786, 792, 798, 805.
- **`projectOf` must find the same project as the shipped command.** It walks the same way (`has(d)` on
  `.codex/hooks.json` from `cwd` up to the root). A mismatch would restore the wrong file; the nested-layer tests
  (lines 150 to 182) use stub guards that record nothing, so it would not change their outcome, and every recording
  project is a `stubProject()` or `relayProject()` called with its own `dir` as `cwd`.
- **`rmSync` may not retry** on Node 24 (Measured 7). The `try` still keeps the error out of the test; the folder is
  left in the temp directory.
- **Importing a test file into another** (Decision 6) relies on vitest registering tests at import during collection.
  Measured on 4.1.12; T-007-B lists both files' tests, so a vitest change that broke it would show as a missing count.
- **An intentional hang in `spawn-watch.test.js` costs time:** about 0.5 + 5 + 2 + 5 s, spread over one file in the
  threads pool, each test well below its 30 s.
- **The terminated in-process worker** can still write to the hung attempt's fixture (spec, System Impact); the rerun
  works on a new root and home, and the folder is left if held.
- **A real regression that hangs only sometimes** passes on its rerun. The report and the rerun line stay in the CI
  log (Measured 4); that is the trade the owner chose.
