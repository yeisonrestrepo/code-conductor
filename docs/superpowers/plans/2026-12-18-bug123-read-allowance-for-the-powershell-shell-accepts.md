# BUG-123: Read allowance for the powershell shell accepts single-quoted tokens that cmd.exe does not treat as quotes, implementation plan

**Goal:** under the `powershell` shell, the read allowance accepts only a command that PowerShell and `cmd.exe` would
both read as the same one file. A command holding `'` is denied with `ROLE_SHELL_READ_DENIED`, and `type` is no
longer a reader name, so a `type` command keeps today's `ROLE_SHELL_DENIED`. Double quotes, the other readers and
every POSIX read are judged exactly as today.

**Architecture:** one new entry in `READ_CHAR_RULES.powershell` (outside the grammar block, beside the `cmd.exe`
rule for `%`, `^` and `!`), `type` dropped from `AR_PS_READERS` (inside the grammar block), and the PowerShell
`READ_FORMS` text following both. The guard has a byte-identical template copy, which gets the same bytes. The
Codex adapter does not change (spec Decision 6).

**Tech stack:** Node ESM, vitest 4. Test command: `npm test`.

**Spec:** `docs/superpowers/specs/2026-12-18-bug123-read-allowance-for-the-powershell-shell-accepts-design.md`
(approved by independent review, round 1; sha256 `2f106c0a1021fb2a2ee030fe13b12df8d743c0170faabf6a8d71dbdea0dbe909`).
Its Decisions 1 to 7 are binding and are not repeated here.

## Global constraints

- Records are not touched: `VERSION`, the `package.json` and `package-lock.json` versions, `CHANGELOG.md`, the
  backlog, `.claude/memory/**`, and the README "Known limits" lines (spec, Out of Scope).
- No new dependency, no network, no workflow change, `tools/skip-baseline.json` unchanged (no test is added to or
  removed from any skipped set: the new tests carry no `skipIf`).
- Protected surface touched: the pre-tool-use hook (`.claude/hooks/pre-tool-use.mjs` and its byte copy
  `project-template/.claude/hooks/pre-tool-use.mjs`). The change only narrows what the read allowance accepts;
  nothing is newly allowed. No change to the Codex adapter (`project-template/.codex/hooks/`), the OpenCode plugin
  (`project-template/.opencode/`), the Antigravity adapter (`project-template/.agents/hooks/`), the installer,
  `lib/`, or `tests/hooks/guard7.test.js`. The installer is never run.
- Functions stay at 30 lines or fewer, flat with early returns; comments say why. No em dashes in authored text.
  No function body changes here: only two constant tables, one array and one comment line.
- Write `.mjs` and `.js` edits with the Edit tool, never a `cat` heredoc or `sed -i`. The guard and its template copy
  get the same Edit calls, then `cmp` proves them identical (`.claude/` is not writable from Bash in every
  environment, so a `cp` is not relied on).
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*`, so `git add -f`; every
  other path in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan.

1. **The character rule**, appended as the last entry of `READ_CHAR_RULES.powershell`, right after the `[%^!]` rule,
   with its why-comment:

   ```js
       // cmd.exe has no single quotes: `type 'a b'` reads the files 'a and b' (BUG-123).
       [/'/, 'cmd.exe does not read as a quote; a file name goes in double quotes'],
   ```

   `readCharDenial` then answers `Guard 7: ROLE_SHELL_READ_DENIED: the command holds "'", which cmd.exe does not read
   as a quote; a file name goes in double quotes.` (AC1: names `'` and `cmd.exe`). Last in the list, so a command that
   also holds an earlier-listed character keeps that character's reason; every such command is denied either way.
2. **The reader list**, inside the grammar block so the block still loads alone:

   ```js
   // Not type: it is also cmd.exe's built-in, which reads every word as a file (BUG-123).
   const AR_PS_READERS = ['get-content', 'gc', 'cat'];
   ```

   The grammar block's head line keeps its `// ── Read allowance grammar (FEAT-089)` prefix (the marker
   `loadGrammar` searches for) and its description changes from `narrowed: no less or more, cat takes no option but
   -n.` to `narrowed: no less, more or type, cat takes no option but -n.`, so the comment stays true.
3. **The deny text.** `READ_FORMS.powershell` becomes, byte for byte:

   ```js
     powershell: `Get-Content <file> (or gc, cat), with -TotalCount, -Head, -First, -Tail or -Last N, -Raw or -Encoding <name>, alone, with no pipe or other command; a file name PowerShell reads as a number, such as 0x10 or 1kb, goes in double quotes; ${READ_TAIL}`,
   ```

   Only the BUG-122 text row pins the old wording (`goes in quotes`, searched `tests/`, `docs/`, `README.md`); it
   moves to `goes in double quotes` (AC5).
4. **Where the tests live.** The `type` commands of AC2 join `ALLOWANCE_ROWS` (class `cmd.exe type`, expectation
   `NO_SHELL_TEXT`), so the adversarial corpus judges them end to end, the parity corpus carries them (AC6), and
   `guard7.test.js`'s AC11 loop checks them without `conductor_shell` (measured: still `ROLE_SHELL_DENIED`). The
   single-quote rows of AC1 need files on disk for every reading, so they live in a new describe in
   `tests/hooks/codex-guard.test.js` with their own project. The three `cmd.exe` rule rows move from `type` to `gc`
   (AC4).
5. **The parity list.** With the corpus above, the commands only the adapter recognises gain exactly five, all
   `type`: `type 'x\..\f b'`, `type .\a\b.txt` (already in `extra`), `type a.txt`, `type a.txt -Encoding b.txt`,
   `type big.txt -TotalCount 5`. The BUG-122 `type <n> -TotalCount 5` commands are misses in both grammars and stay
   out of it. The test's title names `type`.

## Test predictions

Written before any run, and measured while planning on a scratch copy of the branch with these exact edits.
`npx vitest run tests/hooks/codex-guard.test.js -t "BUG-123"` selects exactly the 12 tests of the new describe
`Codex roles: cmd.exe quoting and type (BUG-123)`; no other test name in the file contains `BUG-123` (searched), and
the fixture rows' titles do not either.

After Task 1 (tests in, guard unchanged), T-001-D, the filtered run:

| Test | Count | State | Why |
|---|---|---|---|
| `powershell: <AC1 command> is denied for its single quote` | 4 | FAIL | today each is a read judged on its quoted name: allowed, or denied for another reason |
| `powershell: <type command> is not a read to the guard's grammar` | 4 | FAIL | today `type` is a reader name |
| `powershell: <gc "…"> is a read of the double-quoted name` | 2 | PASS | unchanged path |
| `posix: cat 'f b' is still allowed` | 1 | PASS | unchanged path |
| `the PowerShell ROLE_SHELL_DENIED text names gc and cat, not type` | 1 | FAIL | the text still lists `type` |

So 12 tests: 9 failed, 3 passed, the rest of the file skipped by the filter.

T-001-E, the three suites whole (`codex-guard`, `guard7`, `templates`): 15 failed, 1108 passed, 3 skipped (1126).
The 15 are the 9 above plus:

| Test | Count | Why |
|---|---|---|
| `'cmd.exe type' ('powershell'): <type command>` (adversarial corpus) | 4 | today `type` reads are allowed, or denied for a missing file |
| `the adapter recognises more only for less, more, cat options other than -n and type` | 1 | today the guard's grammar reads the five `type` commands too |
| `the PowerShell ROLE_SHELL_DENIED text says to quote a numeric file name` (BUG-122) | 1 | the text still says `goes in quotes` |

The three moved `cmd.exe` rule rows and the moved `gc "0x10"` BUG-122 row pass already (the `gc` forms reach the same
reasons today).

After Task 2, T-002-D: the filtered run, 12 passed. T-002-E: the three suites, 1123 passed, 3 skipped (1126), the same
skipped set as before. T-003-A: `npm test` exits 0, no new skip.

---

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Modify `.gitignore`: add the leaf
    `!/docs/superpowers/plans/2026-12-18-bug123-read-allowance-for-the-powershell-shell-accepts.md` to the
    tracked-surface block in sorted position, after
    `!/docs/superpowers/plans/2026-12-18-bug122-guard-7-powershell-read-allowance-accepts-an.md` and before
    `!/docs/superpowers/plans/pillar-3/2026-12-07-feat080-orchestration-eval-harness.md`. Depends on nothing.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-18-bug123-read-allowance-for-the-powershell-shell-accepts.md`,
    then `git add -u .gitignore`. Depends on T-000-A.
  - [X] [T-000-C] Commit (runner): `docs: plan for refusing single quotes and type in the PowerShell read allowance [BUG-123]`.
    Depends on T-000-B.

### Task 1: the tests first, and the predicted red run

**Files:**
- Modify: `tests/fixtures/codex-payloads.js`
- Test: `tests/hooks/codex-guard.test.js`

- [X] [T-001] Task 1: the BUG-123 tests
  - [X] [T-001-A] Modify `tests/fixtures/codex-payloads.js`, the last row of `ALLOWANCE_ROWS`: replace

    ```js
      ...ps('review', 'cmd.exe may expand or strip it', 'type %SystemDrive%\\..\\x.txt', 'type a^.txt', 'type !x!'),
    ```

    with, verbatim:

    ```js
      ...ps('review', 'cmd.exe may expand or strip it', 'gc %SystemDrive%\\..\\x.txt', 'gc a^.txt', 'gc !x!'),
      // BUG-123: type is also cmd.exe's built-in, which reads every word as a file, so it is no read form.
      ...ps('cmd.exe type', NS, 'type a.txt', "type 'x\\..\\f b'", 'type big.txt -TotalCount 5', 'type a.txt -Encoding b.txt'),
    ```

    (AC2 end to end, AC4 for the moved rows, Decision 4.) Depends on nothing.
  - [X] [T-001-B] Modify `tests/hooks/codex-guard.test.js`, the parity describe: rename the test
    `'the adapter recognises more only for less, more and cat options other than -n'` to
    `'the adapter recognises more only for less, more, cat options other than -n and type'`, and replace its
    expectation line

    ```js
        expect([...new Set(only)].sort()).toEqual(['posix: cat -An a.txt', 'posix: cat -v a.txt', 'posix: less a.txt', 'posix: more a.txt']);
    ```

    with, verbatim:

    ```js
        expect([...new Set(only)].sort()).toEqual([
          'posix: cat -An a.txt', 'posix: cat -v a.txt', 'posix: less a.txt', 'posix: more a.txt',
          "powershell: type 'x\\..\\f b'", 'powershell: type .\\a\\b.txt', 'powershell: type a.txt',
          'powershell: type a.txt -Encoding b.txt', 'powershell: type big.txt -TotalCount 5',
        ]);
    ```

    (AC6, Decision 5.) Depends on T-001-A.
  - [X] [T-001-C] Modify `tests/hooks/codex-guard.test.js`, the BUG-122 describe: the end-to-end row
    `it("gc '0x10' in a project with 0x10 and 16 is judged on 0x10 and allowed", …)` becomes
    `it('gc "0x10" in a project with 0x10 and 16 is judged on 0x10 and allowed', …)` and its command `"gc '0x10'"`
    becomes `'gc "0x10"'` (AC3); in the text row, `'… such as 0x10 or 1kb, goes in quotes'` becomes
    `'… such as 0x10 or 1kb, goes in double quotes'` (AC5). Then insert the block below directly after that
    describe's closing `});` and before `describe('Codex roles: tool masks (FEAT-089, AC9)', …)`. It reuses
    `loadGrammar`, `roleProject`, `roleVerdict`, `auditBash`, `forced`, `decisionOf`, `PLATFORM`, `writeLines` and
    `beforeAll`, all already in scope; no import changes. Text, verbatim:

    ```js
    describe('Codex roles: cmd.exe quoting and type (BUG-123)', () => {
      let grammar;
      beforeAll(async () => { grammar = (await loadGrammar()).allowanceGrammar; });
      // Every reading has a file to open: PowerShell's `f b`, and cmd.exe's `f` (through 'x\..\f) and `b'`.
      const quoteProject = () => roleProject({ setup: (dir) => {
        for (const name of ['x/keep.txt', 'f', 'f b', "b'", '0x10', "it's.txt"]) writeLines(dir, name, 3);
      } });
      const singleQuoted = ["gc 'x\\..\\f b'", "Get-Content -Path 'a.txt'", "gc '0x10'", 'gc "it\'s.txt"'];
      const typeCommands = ['type a.txt', "type 'x\\..\\f b'", 'type big.txt -TotalCount 5', 'type a.txt -Encoding b.txt'];
      it.each(singleQuoted)('powershell: %s is denied for its single quote', (command) => {
        const dir = quoteProject();
        roleVerdict(dir, auditBash(dir, command), 'ROLE_SHELL_READ_DENIED: the command holds "\'", which cmd.exe does not read as a quote', 'powershell');
      });
      it.each(typeCommands)("powershell: %s is not a read to the guard's grammar", (command) => {
        expect(grammar(command, 'powershell')).toBeNull();
      });
      it.each([['gc "my file.txt"', { token: 'my file.txt' }], ['gc "0x10"', { token: '0x10' }]])(
        'powershell: %s is a read of the double-quoted name', (command, expected) => {
          expect(grammar(command, 'powershell')).toEqual(expected);
        });
      it("posix: cat 'f b' is still allowed", () => {
        const dir = quoteProject();
        roleVerdict(dir, auditBash(dir, "cat 'f b'"), 'allow', 'posix');
      });
      it('the PowerShell ROLE_SHELL_DENIED text names gc and cat, not type', () => {
        const dir = roleProject();
        const { decision, reason } = decisionOf(forced(dir, auditBash(dir, 'gc a.txt; id'), PLATFORM.powershell));
        expect(decision).toBe('deny');
        expect(reason).toContain('ROLE_SHELL_DENIED');
        expect(reason).toContain('Get-Content <file> (or gc, cat), with');
        expect(reason).not.toMatch(/\btype\b/);
      });
    });
    ```

    Rows map to the spec: `singleQuoted` AC1 (the issue's command with `x/`, `f`, `f b` and `b'` on disk); the
    `typeCommands` grammar rows AC2 (the end-to-end half is T-001-A); the double-quoted rows AC3; the POSIX row AC4;
    the text row AC5. Depends on T-001-A.
  - [X] [T-001-D] Run `npx vitest run tests/hooks/codex-guard.test.js -t "BUG-123"`. Expected: exactly the first
    Test predictions table (9 failed, 3 passed). Any other result halts the task. Depends on T-001-B and T-001-C.
  - [X] [T-001-E] Run `npx vitest run tests/hooks/codex-guard.test.js tests/hooks/guard7.test.js tests/installer/templates.test.js`.
    Expected: exactly the 15 failures of the second table, 1108 passed, 3 skipped. Any other failure halts the task.
    Depends on T-001-D.
  - [X] [T-001-F] `git add -u tests/fixtures/codex-payloads.js tests/hooks/codex-guard.test.js docs/superpowers/plans/2026-12-18-bug123-read-allowance-for-the-powershell-shell-accepts.md`.
    Depends on T-001-A to T-001-E.

### Task 2: the character rule, the reader list and the deny text

**Files:**
- Modify: `.claude/hooks/pre-tool-use.mjs`
- Modify: `project-template/.claude/hooks/pre-tool-use.mjs`

- [X] [T-002] Task 2: the guard
  - [X] [T-002-A] Modify `.claude/hooks/pre-tool-use.mjs` per Decisions 1 to 3: the grammar block's head line
    description; the why-comment and the three-name `AR_PS_READERS`; `READ_FORMS.powershell`; the why-comment and
    the `'` entry at the end of `READ_CHAR_RULES.powershell`. Nothing else in the file changes. Depends on T-001-F.
  - [X] [T-002-B] Modify `project-template/.claude/hooks/pre-tool-use.mjs` with the same Edit calls as T-002-A, then
    run `cmp .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs`. Expected: no output,
    exit 0 (spec Decision 7). Depends on T-002-A.
  - [X] [T-002-C] Run `git diff --stat origin/main -- project-template/.codex project-template/.opencode project-template/.agents lib tests/hooks/guard7.test.js tools/skip-baseline.json`.
    Expected: empty (spec Decision 6, System Impact). Depends on T-002-B.
  - [X] [T-002-D] Run `npx vitest run tests/hooks/codex-guard.test.js -t "BUG-123"`. Expected: 12 passed.
    Depends on T-002-B.
  - [X] [T-002-E] Run `npx vitest run tests/hooks/codex-guard.test.js tests/hooks/guard7.test.js tests/installer/templates.test.js`.
    Expected: 1123 passed, 3 skipped, the same skipped set as before (AC4, AC6; `templates.test.js` holds the
    mirrored-pair pin). Depends on T-002-D.
  - [X] [T-002-F] `git add -u .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs tests/fixtures/codex-payloads.js tests/hooks/codex-guard.test.js docs/superpowers/plans/2026-12-18-bug123-read-allowance-for-the-powershell-shell-accepts.md`.
    Depends on T-002-A to T-002-E.

### Task 3: full suite and the build commit

- [X] [T-003] Task 3: verify and commit
  - [X] [T-003-A] Run `npm test`. Expected: exit 0, no failure, the same skipped set as before (AC7). Depends on T-002-F.
  - [X] [T-003-B] `git add -u docs/superpowers/plans/2026-12-18-bug123-read-allowance-for-the-powershell-shell-accepts.md`.
    Depends on T-003-A.
  - [X] [T-003-C] Commit (runner): `fix: the PowerShell read allowance refuses single quotes and type, which cmd.exe reads differently [BUG-123]`.
    Depends on T-003-B.

## Test list

- [X] [T-101] `tests/fixtures/codex-payloads.js` (Task 1): the three `cmd.exe` rule rows read `gc` (AC4); four
  `cmd.exe type` rows, `type a.txt`, `type 'x\..\f b'`, `type big.txt -TotalCount 5`, `type a.txt -Encoding b.txt`,
  denied with the `ROLE_SHELL_DENIED` text by the adversarial corpus (AC2) and without `conductor_shell` by
  `guard7.test.js`'s AC11 loop (unchanged test).
- [X] [T-102] `tests/hooks/codex-guard.test.js` (Task 1): `gc 'x\..\f b'`, `Get-Content -Path 'a.txt'`, `gc '0x10'`
  and `gc "it's.txt"` denied with `ROLE_SHELL_READ_DENIED` naming `'` and `cmd.exe`, with every reading's file on
  disk (AC1); the four `type` commands are `null` from the guard's grammar loaded alone (AC2); `gc "my file.txt"`
  and `gc "0x10"` are reads of the double-quoted names, and the BUG-122 end-to-end row moves to `gc "0x10"` (AC3);
  `cat 'f b'` stays allowed under POSIX (AC4); the deny text lists `gc` and `cat`, not `type`, and says double
  quotes (AC5); the parity list gains the five `type` commands and finds no mismatch (AC6).

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (the spec is already committed).
2. Tasks 1 to 3: one build commit (runner) with both guard copies, the fixture, the tests and the ticked plan. Tasks
   1 and 2 stage only; the commit is T-003-C, after the full suite.

## Identified risks

- **The two guard copies drift.** T-002-B's `cmp` catches it at once, and `tests/installer/templates.test.js`
  (`ships the front door as one byte-identical mirrored pair`) catches it in the suite.
- **The grammar block stops loading alone, or `loadGrammar` loses its marker.** Only the head line's description
  after the `(FEAT-089)` marker changes, and `AR_PS_READERS` stays between the markers; the existing
  `the guard's grammar block loads alone` row and the new describe's `beforeAll` fail loudly otherwise.
- **The `'` rule shadows another reason.** It is last in the list, so the existing rows that test `#`, `,`, `@`,
  `:`, the typographic quotes and dashes, and `%`, `^`, `!` keep their reasons (none of them holds `'`; measured:
  the adversarial corpus stays green).
- **A POSIX row is caught by the new rule.** The rule is in the `powershell` table only; `cat 'f b'` and the
  existing `sed -n '1,150p' big.txt` row pin that.
- **Escaping in the verbatim test text.** The commands hold backslashes and quotes; the predictions were measured
  with exactly the text above, so a red or green count that differs from the tables means a transcription slip:
  compare the row titles against the tables before going on.
- **File names with `'` and spaces on Windows.** `b'`, `f b` and `it's.txt` are valid Windows file names; the new
  rows carry no `skipIf` and run on every OS.
- **Failures that belong to the environment.** In a sandbox that write-protects `.git` and holds a nested
  `.claude/` under an agents directory, `tests/unit/staging-convention.test.js` (AC7, AC8: `-u` exits 0 instead of
  128) and `tests/unit/role-profiles.test.js` (`ships exactly the ROLES plus define-review and proxy …`) fail on
  the base branch too, without this change (measured while planning). T-003-A reports them by name as environment
  failures; any other red is this change's and is fixed.
- **The plan's own `.gitignore` leaf.** Until the runner commits the plan, `tests/unit/gitignore-block-parity.test.js`
  is red in the working tree (the leaf names a file `git ls-files` does not list yet). It is green once Task 0's
  commit lands, before Task 1 starts.
