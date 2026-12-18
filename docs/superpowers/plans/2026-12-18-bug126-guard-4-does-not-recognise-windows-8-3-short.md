# BUG-126: Guard 4 and Windows 8.3 short names, implementation plan

**Goal:** Guard 4 denies a read whose path reaches `node_modules` through a Windows 8.3 short name
(`NODE_M~1`), from `Read` and from a Codex main-session shell read, while a real name holding `~1`, a path that does
not exist and a network path are decided as today.

**Architecture:** `guard4BlockedRead` in `project-template/.claude/hooks/pre-tool-use.mjs` keeps its lexical check and,
only when that check finds no `node_modules` component and some component matches `/~[0-9]/`, repeats it on
`realpathSync.native` of the path. Three small helpers sit directly under the function. The file is copied byte for
byte to `.claude/hooks/pre-tool-use.mjs`. The Codex adapter does not change. New rows in
`tests/hooks/guard4.test.js` and `tests/hooks/codex-guard.test.js`, built in temp directories with a junction named
`NODE_M~1`.

**Tech stack:** Node ESM, vitest. Test command: `npm test`.

**Spec:** `docs/superpowers/specs/2026-12-18-bug126-guard-4-does-not-recognise-windows-8-3-short-design.md`
(approved by independent review, round 2; sha256 `4b3e8d0c5dc6c0057bedcfc8723e449eea8f59377263d5a399a9bb32c3421706`).
Its Decisions 1 to 7 are binding and are not repeated here.

## Global constraints

- Records are not touched: `VERSION`, the `package.json` and `package-lock.json` versions, `CHANGELOG.md`, the
  backlog, `.claude/memory/**`, and the README "Known limits" lines (spec, Out of Scope).
- No new dependency, no network, no workflow change, `tools/skip-baseline.json` unchanged (every new test runs on
  every leg; none uses `skipIf`).
- Protected surface touched: the two copies of the pre-tool-use hook, which stay byte-identical
  (`tests/installer/templates.test.js:139` asserts it). No change to `project-template/.codex/`, the OpenCode plugin,
  the Antigravity adapter, the installer, `READ_CHAR_RULES` or `readGuards`. The installer is never run.
- Functions stay at 30 lines or fewer, flat with early returns; comments say why. No em dashes in authored text.
- Write `.mjs` and `.js` edits with the Edit tool, never a `cat` heredoc.
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*` (`.gitignore:89`), so
  `git add -f`; every other path in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan.

1. **The function.** `guard4BlockedRead` becomes (the normalization moves into `componentsOf`, with the same
   expression as today, so the flow-events check and every recorded row see identical `parts`):

   ```js
   function guard4BlockedRead(input, payload) {
     const path = targetPath(input);
     if (!path) return null; // Case A: nothing to verify
     const parts = componentsOf(path);
     if (isFlowEventsPath(parts)) return deny(FLOW_EVENTS_DENIAL, 'FLOW_EVENTS_READ');
     if (!hasBlockedComponent(parts) && !resolvesIntoBlocked(path, payload)) return null;
     return deny(g4Reason(path, conductorShell(payload), payload[ROLE_READ_TOKEN]), 'NODE_MODULES');
   }
   ```

   `&&` short-circuits, so a lexical hit never touches the filesystem (spec Decision 3). The denial text
   and flow code are unchanged and still quote the path as given (spec Decision 7).
2. **The helpers**, directly under `guard4BlockedRead` and above the `G4_EXISTENCE` comment, verbatim:

   ```js
   const componentsOf = (path) => posix.normalize(path.replace(/\\/g, '/')).split('/').filter(p => p && p !== '.');
   const hasBlockedComponent = (parts) => parts.some(p => BLOCKED_COMPONENTS.has(p.toLowerCase()));

   // Windows gives every long name an 8.3 alias (NODE_M~1) that opens the same folder, and only the OS maps it back,
   // so a path that could hold one is judged again on its real path (BUG-126). Any other path never touches the disk.
   const SHORT_NAME = /~[0-9]/;
   // \\?\C:\… and \\.\C:\… open the same file as C:\… on Windows; every other \\ or // path may reach the network.
   const LOCAL_LONG_PREFIX = /^(?:\\\\|\/\/)[?.][\\/](?=[A-Za-z]:[\\/])/;
   const NOT_LOCAL = /^(?:\\\\|\/\/)/;

   function resolvesIntoBlocked(path, payload) {
     if (!path.split(/[\\/]/).some(c => SHORT_NAME.test(c))) return false;
     const local = process.platform === 'win32' ? path.replace(LOCAL_LONG_PREFIX, '') : path;
     if (NOT_LOCAL.test(local)) return false;
     const base = typeof payload.cwd === 'string' && isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
     let real;
     try { real = realpathSync.native(resolve(base, local)); } catch { return false; }
     return hasBlockedComponent(componentsOf(real));
   }
   ```

   `realpathSync`, `posix`, `resolve` and `isAbsolute` are already imported (`pre-tool-use.mjs:7-8`); no import
   changes. A failed resolution returns `false`, so the lexical verdict stands (spec, Error cases). The prefix is
   dropped only on `win32` (spec Decision 5); elsewhere a `\\` or `//` path stays unresolved. The relative-path base
   is spec Decision 6.
3. **The header comment** above `guard4BlockedRead` gains one clause: `(BUG-017; FEAT-021 narrowed it to this one
   component; BUG-126 adds the real path of a possible 8.3 short name)`. Nothing pins that comment (searched).
4. **The link in the tests** is `symlinkSync(target, link, 'junction')` with an absolute target: a junction needs no
   privilege on Windows, and the type is ignored elsewhere (spec AC1). Link and target live in different directories,
   `<tmp>/link/NODE_M~1` and `<tmp>/real/node_modules`, as AC1 requires.
5. **One extra AC5 row, `//<tmp>/link/NODE_M~1/a.js`.** On POSIX a leading `//` still names the local root, so the
   row resolves into `node_modules` if the guard ever resolved a `//` path: its "allowed" is the observable proof of
   "allowed without being resolved". On Windows it is a UNC path with no such server and is allowed unresolved too.
   It is decided by the rule spec Decision 5 already states, so it adds no behavior.
6. **Codex rows use `cwd` at `<dir>/link`**, through `codexCall`'s `extra` argument, so the commands are the spec's
   own text: `cat NODE_M~1/a.js` and `gc NODE_M~1\a.js`. They go through the existing `forced` helper, which picks the
   shell on any OS (spec AC2). Probed while planning against a temp copy of the hook with Decision 2 applied: both
   shells deny with Guard 4's text, today's hook allows the POSIX one, and `docs~1` reads are allowed in both shells.

## Test predictions

Written before any run. No existing test name in either file contains `BUG-126` (searched), so each filter selects
only the new tests.

After Task 1 (tests in, hook unchanged), local Linux:

`npx vitest run tests/hooks/guard4.test.js -t "BUG-126"`, 9 tests:

| Test | State | Why |
|---|---|---|
| AC1: Read through a junction named NODE_M~1 is denied | FAIL | today the text has no `node_modules` component |
| AC3: Read of a real docs~1 folder is allowed | PASS | no blocked component, today and after |
| AC4: a real 8.3 alias of node_modules | PASS | off Windows the alias never exists; the "allowed" branch holds today |
| AC5: a ~1 path that does not exist is allowed | PASS | allowed today |
| AC5: network path `\\server\share\NODE_M~1\a.js` allowed | PASS | allowed today |
| AC5: network path `\\?\UNC\server\share\NODE_M~1\a.js` allowed | PASS | allowed today |
| AC5: `//<tmp>/link/NODE_M~1/a.js` allowed unresolved | PASS | allowed today |
| AC5b: `\\?\<tmp>\link\NODE_M~1\a.js` | PASS | off Windows the row expects "allowed" |
| AC5b: `//?/<tmp>/link/NODE_M~1/a.js` | PASS | off Windows the row expects "allowed" |

So 1 failed, 8 passed, and the 19 recorded rows skipped by the filter.

`npx vitest run tests/hooks/codex-guard.test.js -t "BUG-126"`, 4 tests:

| Test | State | Why |
|---|---|---|
| AC2 posix: `cat NODE_M~1/a.js` is denied by Guard 4 | FAIL | allowed today (probed) |
| AC2 powershell: `gc NODE_M~1\a.js` is denied by Guard 4 | FAIL | allowed today |
| AC3 posix: `cat docs~1/a.js` is allowed | PASS | allowed today |
| AC3 powershell: `gc docs~1\a.js` is allowed | PASS | allowed today |

So 2 failed, 2 passed.

After Task 2, local Linux: the guard4 filter 9 passed, the codex-guard filter 4 passed; both files whole pass with
their skipped sets unchanged; `npm test` exits 0.

Per CI leg (`tools/skip-baseline.json` keys unchanged; no new skip on any leg):

- **Linux and macOS legs:** as local. AC4 takes its "no alias" branch.
- **Windows leg:** all 13 new tests pass. AC1, AC2 and AC5b deny through the junction (`GetFinalPathNameByHandleW`
  follows it). AC4 denies if the runner's temp volume made the alias, else takes the "no alias" branch (the known risk
  in the spec's System Impact). Before Task 2 the AC5b rows would fail there too; that leg is not run before the
  build.

---

### Task 0: the plan

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Modify `.gitignore`: add the leaf
    `!/docs/superpowers/plans/2026-12-18-bug126-guard-4-does-not-recognise-windows-8-3-short.md` to the tracked-surface
    block in sorted position, after `!/docs/superpowers/plans/2026-12-18-bug123-powershell-single-quotes.md` and
    before `!/docs/superpowers/plans/2026-12-18-issue538-session-id-conflict.md`. Depends on nothing.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-18-bug126-guard-4-does-not-recognise-windows-8-3-short.md`,
    then `git add -u .gitignore`. Depends on T-000-A.
  - [X] [T-000-C] Commit (runner): `docs: plan for Guard 4 and Windows 8.3 short names of node_modules [BUG-126]`.
    Depends on T-000-B.

### Task 1: the tests first, and the predicted red run

**Files:**
- Test: `tests/hooks/guard4.test.js`
- Test: `tests/hooks/codex-guard.test.js`

- [X] [T-001] Task 1: the BUG-126 tests
  - [X] [T-001-A] Modify `tests/hooks/guard4.test.js`. Imports: `describe, it, expect` gains `afterAll`; the `fs`
    import becomes `{ existsSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, rmSync, symlinkSync, writeFileSync }`.
    Append after the closing `})` of the existing describe, verbatim:

    ```js
    // BUG-126: a Windows 8.3 alias (NODE_M~1) opens node_modules under another name. The junction stands in for it
    // on every leg; AC4 meets a real alias only where the volume makes one.
    const made = []
    afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }) })
    const tempDir = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'guard4-short-'))); made.push(d); return d }
    function aliasFixture() {
      const dir = tempDir()
      mkdirSync(join(dir, 'real', 'node_modules'), { recursive: true })
      writeFileSync(join(dir, 'real', 'node_modules', 'a.js'), 'x\n')
      mkdirSync(join(dir, 'link'))
      symlinkSync(join(dir, 'real', 'node_modules'), join(dir, 'link', 'NODE_M~1'), 'junction')
      return dir
    }
    const aliasRead = (dir) => join(dir, 'link', 'NODE_M~1', 'a.js')

    describe('Guard 4: Windows short names (BUG-126)', () => {
      it('AC1: Read through a junction named NODE_M~1 is denied', () => {
        expectBlocked(runRead(aliasRead(aliasFixture())), /Guard 4: direct reads of node_modules/)
      })
      it('AC3: Read of a real docs~1 folder is allowed', () => {
        const dir = tempDir()
        mkdirSync(join(dir, 'docs~1'))
        writeFileSync(join(dir, 'docs~1', 'a.js'), 'x\n')
        expectAllowed(runRead(join(dir, 'docs~1', 'a.js')))
      })
      it('AC4: a real 8.3 alias of node_modules is denied where the volume made one', () => {
        const dir = tempDir()
        mkdirSync(join(dir, 'node_modules'))
        writeFileSync(join(dir, 'node_modules', 'a.js'), 'x\n')
        const alias = join(dir, 'NODE_M~1')
        const r = runRead(join(alias, 'a.js'))
        if (existsSync(alias)) expectBlocked(r)
        else expectAllowed(r)
      })
      it('AC5: a ~1 path that does not exist is allowed', () => {
        expectAllowed(runRead(join(tempDir(), 'NODE_M~1', 'missing.js')))
      })
      it.each([
        ['\\\\server\\share\\NODE_M~1\\a.js'],
        ['\\\\?\\UNC\\server\\share\\NODE_M~1\\a.js'],
      ])('AC5: network path %s is allowed', (p) => {
        expectAllowed(runRead(p))
      })
      it('AC5: //<tmp>/link/NODE_M~1/a.js is allowed unresolved', () => {
        expectAllowed(runRead(`//${aliasRead(aliasFixture()).replace(/\\/g, '/').replace(/^\/+/, '')}`))
      })
      it.each([
        ['\\\\?\\', (p) => p],
        ['//?/', (p) => p.replace(/\\/g, '/')],
      ])('AC5b: the long-path prefix %s before the junction', (prefix, shape) => {
        const r = runRead(prefix + shape(aliasRead(aliasFixture())))
        if (WIN32) expectBlocked(r, /Guard 4: direct reads of node_modules/)
        else expectAllowed(r)
      })
    })
    ```

    On POSIX `aliasRead` starts with `/`, so the `//` row strips it before prefixing; on Windows it starts with a
    drive letter and the row is `//C:/…`, a UNC path. Depends on nothing.
  - [X] [T-001-B] Modify `tests/hooks/codex-guard.test.js`: insert directly after the closing `});` of
    `describe('Codex adapter: the measured shell rows (FEAT-090, AC1-AC3)', …)` and before
    `describe('Codex adapter: bounded forms pass (FEAT-090, AC4)', …)`, verbatim. It reuses `scaffold`, `writeLines`,
    `forcedDecision`, `codexCall`, `PLATFORM`, `join` and `symlinkSync`, all already in scope; no import changes.

    ```js
    // BUG-126: a main-session shell read through an 8.3 alias of node_modules reaches Guard 4 as a Read and is
    // judged on its real path. A junction named like the alias stands in for it on every leg.
    function shortNameProject() {
      const dir = scaffold();
      writeLines(dir, 'real/node_modules/a.js', 3);
      writeLines(dir, 'docs~1/a.js', 3);
      mkdirSync(join(dir, 'link'));
      symlinkSync(join(dir, 'real', 'node_modules'), join(dir, 'link', 'NODE_M~1'), 'junction');
      return dir;
    }
    const shortNameVerdict = (dir, cwd, command, shell) =>
      forcedDecision(dir, codexCall(dir, 'Bash', { command }, { cwd }), PLATFORM[shell]);

    describe('Codex adapter: Windows short names (BUG-126)', () => {
      it.each([['posix', 'cat NODE_M~1/a.js'], ['powershell', 'gc NODE_M~1\\a.js']])(
        'AC2 %s: %s is denied by Guard 4', (shell, command) => {
          const dir = shortNameProject();
          const res = shortNameVerdict(dir, join(dir, 'link'), command, shell);
          expect(res.decision).toBe('deny');
          expect(res.reason).toContain('Guard 4: direct reads of node_modules/');
        });
      it.each([['posix', 'cat docs~1/a.js'], ['powershell', 'gc docs~1\\a.js']])(
        'AC3 %s: %s is allowed', (shell, command) => {
          const dir = shortNameProject();
          expect(shortNameVerdict(dir, dir, command, shell).decision).toBe('allow');
        });
    });
    ```

    `mkdirSync` and `symlinkSync` are in the file's `node:fs` import already (line 3). Depends on nothing.
  - [X] [T-001-C] Run `npx vitest run tests/hooks/guard4.test.js -t "BUG-126"`. Expected: the first Test predictions
    table (1 failed, 8 passed). Any other result halts the task. Depends on T-001-A.
  - [X] [T-001-D] Run `npx vitest run tests/hooks/codex-guard.test.js -t "BUG-126"`. Expected: the second table
    (2 failed, 2 passed). Any other result halts the task. Depends on T-001-B.
  - [X] [T-001-E] `git add -u tests/hooks/guard4.test.js tests/hooks/codex-guard.test.js docs/superpowers/plans/2026-12-18-bug126-guard-4-does-not-recognise-windows-8-3-short.md`.
    Depends on T-001-A to T-001-D.

### Task 2: the real-path check in Guard 4

**Files:**
- Modify: `project-template/.claude/hooks/pre-tool-use.mjs`
- Modify: `.claude/hooks/pre-tool-use.mjs`

- [X] [T-002] Task 2: the hook
  - [X] [T-002-A] Modify `project-template/.claude/hooks/pre-tool-use.mjs` per Decisions 1 to 3: the header comment,
    the body of `guard4BlockedRead`, and the helpers under it. Nothing else in the file changes. Depends on T-001-E.
  - [X] [T-002-B] Copy it byte for byte: `cp project-template/.claude/hooks/pre-tool-use.mjs .claude/hooks/pre-tool-use.mjs`
    (the sandbox cannot write under `.claude/` from Bash; there, write the same content with the Write tool), then
    `cmp` the two files. Expected: identical (AC6). Depends on T-002-A.
  - [X] [T-002-C] Check `guard4BlockedRead` and `resolvesIntoBlocked`: at most 30 lines each, flat (code-simplifier).
    Depends on T-002-A.
  - [X] [T-002-D] Run `npx vitest run tests/hooks/guard4.test.js -t "BUG-126"` and
    `npx vitest run tests/hooks/codex-guard.test.js -t "BUG-126"`. Expected: 9 passed and 4 passed. Depends on T-002-B.
  - [X] [T-002-E] Run `npx vitest run tests/hooks/guard4.test.js tests/hooks/codex-guard.test.js tests/hooks/guard-shell-read.test.js tests/hooks/guard7.test.js tests/hooks/flow-events.test.js tests/hooks/pre-tool-use-contract.test.js tests/installer/templates.test.js`.
    Expected: all pass, the 19 recorded Guard 4 rows unchanged (AC6), skipped sets unchanged. Depends on T-002-D.
  - [X] [T-002-F] Run `git diff --stat origin/main -- project-template/.codex project-template/.opencode project-template/.agents lib tools`.
    Expected: empty (spec, Out of Scope). Depends on T-002-A.
  - [X] [T-002-G] `git add -u project-template/.claude/hooks/pre-tool-use.mjs .claude/hooks/pre-tool-use.mjs docs/superpowers/plans/2026-12-18-bug126-guard-4-does-not-recognise-windows-8-3-short.md`.
    Depends on T-002-A to T-002-F.

### Task 3: full suite and the build commit

- [X] [T-003] Task 3: verify and commit
  - [X] [T-003-A] Run `npm test`. Expected: exit 0, no failure, the same skipped set as before. Depends on T-002-G.
  - [X] [T-003-B] `git add -u docs/superpowers/plans/2026-12-18-bug126-guard-4-does-not-recognise-windows-8-3-short.md`.
    Depends on T-003-A.
  - [X] [T-003-C] Commit (runner): `fix: Guard 4 judges a possible Windows 8.3 short name on its real path [BUG-126]`.
    Depends on T-003-B.

## Test list

- [X] [T-101] `tests/hooks/guard4.test.js` (Task 1): a `Read` through a junction named `NODE_M~1` denied (AC1); a real
  `docs~1` folder allowed (AC3); a real 8.3 alias denied where it exists, else allowed (AC4); a missing `~1` path
  allowed, two network paths and a `//` local root path allowed unresolved (AC5); the `\\?\` and `//?/` prefixed
  junction path denied on Windows, allowed elsewhere (AC5b); the 19 recorded rows untouched (AC6).
- [X] [T-102] `tests/hooks/codex-guard.test.js` (Task 1): `cat NODE_M~1/a.js` (posix) and `gc NODE_M~1\a.js`
  (powershell) denied by Guard 4 (AC2); `cat docs~1/a.js` and `gc docs~1\a.js` allowed (AC3).

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (the spec is already committed).
2. Tasks 1 to 3: one build commit (runner) with both hook copies, both test files and the ticked plan. Tasks 1 and 2
   stage only; the commit is T-003-C, after the full suite.

## Identified risks

- **The Windows runner's temp path holds a short name** (`C:\Users\RUNNER~1\…`). Every Read of a temp path there now
  matches `/~[0-9]/` and is resolved. The verdict is unchanged unless the real path holds `node_modules`, and a path
  already naming `node_modules` is denied before any resolution, so existing Windows rows keep their verdicts; the
  cost is one `realpathSync.native` per such Read. T-002-E's run of the hook suites is the local check; the Windows
  leg is the real one.
- **AC4 never meets a real alias in CI** if the runner's volume makes no 8.3 names: the spec's known risk, accepted
  there. AC1, AC2 and AC5b still exercise the new branch through the junction.
- **Junction cleanup.** `rmSync(…, { recursive: true, force: true })` removes a junction or symlink without following
  it, so the target is deleted once, from its own directory. The codex scaffold's existing `afterAll` cleans its
  directories the same way.
- **A `//` path on POSIX** names the local root and is not resolved, so a link named `NODE_M~1` reached through
  `//…` is allowed. That is spec Decision 5's rule, and a link with no `~<digit>` is already outside the item
  (Out of Scope). Decision 5 of this plan pins it as a test.
- **Copying into `.claude/`.** Bash cannot write there in a sandboxed session; T-002-B names the Write-tool fallback,
  and `cmp` proves the copy either way.
- **A slow Windows leg.** Each new codex row spawns one adapter and one guard, like the FEAT-090 rows beside them, so
  their existing timeouts hold.
