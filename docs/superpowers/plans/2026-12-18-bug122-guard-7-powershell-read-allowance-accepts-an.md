# BUG-122: Guard 7 PowerShell read allowance accepts an unquoted numeric-literal operand, implementation plan

**Goal:** both copies of the read allowance grammar return `null` (a miss) for a PowerShell file operand that was
written unquoted and whose whole text is a PowerShell number literal, so `gc 0x10` is no longer a read of the file
`0x10` that PowerShell would answer with the file `16`. Quoted operands, non-numeric operands and every POSIX read
are judged exactly as today.

**Architecture:** each tokenizer (`arTokens` in the guard, `shellTokens` in the Codex adapter) returns, next to the
words, whether each word was written bare (the token regex's third capture). Only the PowerShell step consults that
flag, and only for the file operand (positional, or the value of `-Path`/`-LiteralPath`), against one fixed
pattern (`AR_PS_NUMBER` / `PS_NUMBER`). The PowerShell deny text gains one clause. The guard has a byte-identical
template copy, which gets the same bytes.

**Tech stack:** Node ESM, vitest 4. Test command: `npm test`.

**Spec:** `docs/superpowers/specs/2026-12-18-bug122-guard-7-powershell-read-allowance-accepts-an-design.md`
(approved by independent review, round 1; sha256 `5694f4401a459028a9bc559eb4f70467ca65aa7c403f12423faccf8a0d3c9695`).
Its Decisions 1 to 6 are binding and are not repeated here.

## Global constraints

- Records are not touched: `VERSION`, the `package.json` and `package-lock.json` versions, `CHANGELOG.md`, the
  backlog, `.claude/memory/**`, and the README "Known limits" lines (spec, Out of Scope).
- No new dependency, no network, no workflow change, `tools/skip-baseline.json` unchanged.
- Protected surfaces touched: the pre-tool-use hook (`.claude/hooks/pre-tool-use.mjs` and its byte copy
  `project-template/.claude/hooks/pre-tool-use.mjs`) and the Codex adapter
  (`project-template/.codex/hooks/conductor-guard.mjs`). The change only narrows what the read allowance and the
  adapter's read recogniser accept; nothing is newly allowed. No change to `project-template/.codex/hooks.json`, the
  OpenCode plugin (`project-template/.opencode/`), the Antigravity adapter (`project-template/.agents/hooks/`), the
  installer, `lib/`, or `tests/fixtures/`. The installer is never run.
- Functions stay at 30 lines or fewer, flat with early returns; comments say why. No em dashes in authored text.
- Write `.mjs` and `.js` edits with the Edit tool, never a `cat` heredoc or `sed -i`. The guard and its template copy
  get the same Edit calls, then `cmp` proves them identical (`.claude/` is not writable from Bash in every
  environment, so a `cp` is not relied on).
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*`, so `git add -f`; every
  other path in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan.

1. **The tokenizer's return shape.** `arTokens` and `shellTokens` return `{ tokens, bare }` (two parallel arrays:
   the words as today, and `m[3] !== undefined` for each) instead of the bare array, or `null` as today. The POSIX
   readers keep taking `tokens` alone, so their code does not change. Checked: no caller outside each file uses
   `shellTokens`, `psRead` or `posixRead` (searched `tests/`, `lib/`, `scripts/`, `project-template/`), so the
   exported signatures can change; `shellRead`'s does not.
2. **Where the flag is consulted.** One helper per copy, beside `arSetOnce` / `setOnce`:

   ```js
   // A bare file operand shaped like a number is a number to PowerShell and opens another file (BUG-122).
   const arPsFile = (read, token, bare) => !(bare && AR_PS_NUMBER.test(token)) && arSetOnce(read, 'token', token);
   ```

   `arPsStep` / `psStep` change from `(read, token, next)` to `(read, tokens, bare, i)`, read `token` and `next`
   from the arrays, and call the helper in the positional branch (`bare[i]`) and the `-Path`/`-LiteralPath` branch
   (`bare[i + 1]`), where they call `arSetOnce(read, 'token', …)` today. The limit and `-Encoding` branches are
   untouched (spec Decision 4). `arPs` / `psRead` take `(tokens, bare)` and pass them through.
3. **The pattern**, verbatim from spec Decision 2 with the `i` flag, sits right under `AR_COUNT` / `COUNT`, inside
   the guard's grammar block so the block still loads alone:

   ```js
   // PowerShell's argument mode reads a bare word shaped like a number literal as that number, so `gc 0x10`
   // opens the file 16. The union of the literal forms of Windows PowerShell 5.1 and PowerShell 7 (BUG-122).
   const AR_PS_NUMBER = /^[+-]?(?:0x[0-9a-f]+|0b[01]+|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?)(?:[dlnsuy]|u[lsy]|lu)?(?:[kmgtp]b)?$/i;
   ```

   Measured while planning: it matches all 14 AC1 tokens and none of the AC3 tokens (`0x10.txt`, `1kb.md`,
   `10.txt`, `0xg`, `1e`, `0x`) nor `big.txt`, `a.txt`, `small.txt`.
4. **The deny text.** `READ_FORMS.powershell` becomes, byte for byte:

   ```js
   powershell: `Get-Content <file> (or gc, cat, type), with -TotalCount, -Head, -First, -Tail or -Last N, -Raw or -Encoding <name>, alone, with no pipe or other command; a file name PowerShell reads as a number, such as 0x10 or 1kb, goes in quotes; ${READ_TAIL}`,
   ```

   Nothing pins the old text whole (searched `tests/`, `docs/`, `README.md`): the existing rows check
   `NO_SHELL_TEXT` and named forms by containment.
5. **The adapter's header** line 2 becomes `// code-conductor guard adapter for the Codex CLI, BUG-094, BUG-120, BUG-121, BUG-122.`
   (the precedent BUG-121 set). Nothing pins that line.
6. **No fixture change.** Measured while planning: no command in `tests/fixtures/codex-payloads.js` (89 commands)
   or `tests/fixtures/guard3-corpus.js` (266) is a PowerShell read whose token matches the pattern, so no existing
   row moves. The new rows live in `tests/hooks/codex-guard.test.js` only, so the AC11 loop in
   `tests/hooks/guard7.test.js` over `ALLOWANCE_ROWS` is unaffected.
7. **The grammar is loaded once per describe** (`beforeAll`), not per row, so 72 rows do not write 72 temp modules.

## Test predictions

Written before any run. `npx vitest run tests/hooks/codex-guard.test.js -t "BUG-122"` selects exactly the 72 tests of
the new describe `Codex roles: numeric PowerShell operands (BUG-122)`; no existing test name in the file contains
`BUG-122` (searched).

After Task 1 (tests in, grammars unchanged), T-001-D:

| Test | Count | State | Why |
|---|---|---|---|
| `powershell: <AC1 command> is not a read in either grammar` | 56 | FAIL | today both grammars return `{ token: <n> }` (measured: none of the 56 is `null` today) |
| `powershell: <AC2 command> is a read of the quoted name in both` | 3 | PASS | quotes already stripped to the same token |
| `<shell>: <AC3/AC4 command> is judged as today` | 10 | PASS | unchanged path |
| `gc 0x10 in a project with 0x10 and 16 is denied with ROLE_SHELL_DENIED` | 1 | FAIL | today the guard reads `0x10` (3 lines) and allows |
| `gc '0x10' in a project with 0x10 and 16 is judged on 0x10 and allowed` | 1 | PASS | unchanged path |
| `the PowerShell ROLE_SHELL_DENIED text says to quote a numeric file name` | 1 | FAIL | the clause is not in the text yet |

So 72 tests: 58 failed (56 + 1 + 1), 14 passed (3 + 10 + 1), and the rest of the file skipped by the filter.

After Task 2, T-002-F: the same filter, 72 passed. T-002-G: the whole file passes with the same skipped set as before
the change; the parity describe (`Codex roles: grammar parity (FEAT-089, AC8)`) passes with its larger corpus, and
`the adapter recognises more only for less, more and cat options other than -n` still lists exactly the same four
commands (AC6). T-003-A: `npm test` exits 0, no new skip.

---

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Modify `.gitignore`: add the leaf
    `!/docs/superpowers/plans/2026-12-18-bug122-guard-7-powershell-read-allowance-accepts-an.md` to the tracked-surface
    block in sorted position, after `!/docs/superpowers/plans/2026-12-18-bug121-codex-guard-unbounded-patch-section-count-can.md`
    and before `!/docs/superpowers/plans/pillar-3/2026-12-07-feat080-orchestration-eval-harness.md`. Depends on nothing.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-18-bug122-guard-7-powershell-read-allowance-accepts-an.md`,
    then `git add -u .gitignore`. Depends on T-000-A.
  - [X] [T-000-C] Commit (runner): `docs: plan for denying an unquoted numeric PowerShell operand in the Guard 7 read allowance [BUG-122]`.
    Depends on T-000-B.

### Task 1: the tests first, and the predicted red run

**Files:**
- Test: `tests/hooks/codex-guard.test.js`

- [ ] [T-001] Task 1: the BUG-122 tests
  - [ ] [T-001-A] Modify `tests/hooks/codex-guard.test.js`: insert the block below directly after the closing `}` of
    `async function loadGrammar()` and before the `describe('Codex roles: grammar parity (FEAT-089, AC8)', …)` line.
    The constants must sit above the parity describe, which reads them while vitest collects it. Text, verbatim:

    ```js
    // BUG-122: PowerShell reads a bare word shaped like a number literal as that number, so `gc 0x10` opens 16.
    // Such an operand is a miss in both grammars; quoted, it is the file it names.
    const PS_NUMBERS = ['0x10', '0X1F', '0b101', '1e3', '1.5', '.5', '1kb', '2MB', '10l', '5d', '7uy', '+12', '123', '0123'];
    const PS_NUMBER_COMMANDS = PS_NUMBERS.flatMap((n) => [`gc ${n}`, `Get-Content -Path ${n}`, `Get-Content -LiteralPath ${n}`, `type ${n} -TotalCount 5`]);
    const PS_QUOTED = [["gc '0x10'", { token: '0x10' }], ['gc "1kb"', { token: '1kb' }], ["Get-Content -LiteralPath '1e3'", { token: '1e3' }]];
    ```

    Depends on nothing.
  - [ ] [T-001-B] Modify `tests/hooks/codex-guard.test.js`: in the parity describe, extend `extra` by appending, after
    `['powershell', 'type .\\a\\b.txt'],`, the line

    ```js
        ...PS_NUMBER_COMMANDS.map((c) => ['powershell', c]), ...PS_QUOTED.map(([c]) => ['powershell', c]),
    ```

    so the corpus gains the AC1 and AC2 commands (AC6). Depends on T-001-A.
  - [ ] [T-001-C] Modify `tests/hooks/codex-guard.test.js`: insert the block below directly after the closing `});` of
    the parity describe and before `describe('Codex roles: tool masks (FEAT-089, AC9)', …)`. It reuses
    `loadGrammar`, `adapter`, `roleProject`, `roleVerdict`, `auditBash`, `forced`, `decisionOf`, `PLATFORM`,
    `writeLines` and `beforeAll`, all already in scope; no import changes. Text, verbatim:

    ```js
    describe('Codex roles: numeric PowerShell operands (BUG-122)', () => {
      let grammar;
      beforeAll(async () => { grammar = (await loadGrammar()).allowanceGrammar; });
      const both = (command, shell) => [grammar(command, shell), adapter.shellRead(command, shell)];
      const asToday = [
        ['powershell', 'gc 0x10.txt', { token: '0x10.txt' }], ['powershell', 'gc 1kb.md', { token: '1kb.md' }],
        ['powershell', 'gc 10.txt', { token: '10.txt' }], ['powershell', 'gc 0xg', { token: '0xg' }],
        ['powershell', 'gc 1e', { token: '1e' }], ['powershell', 'gc 0x', { token: '0x' }],
        ['powershell', 'gc big.txt -TotalCount 5', { token: 'big.txt', limit: 5 }],
        ['posix', 'cat 0x10', { token: '0x10' }], ['posix', 'head -n 5 1kb', { token: '1kb', limit: 5 }],
        ['posix', "sed -n '1,5p' 1e3", { token: '1e3', offset: 1, limit: 5 }],
      ];
      it.each(PS_NUMBER_COMMANDS)('powershell: %s is not a read in either grammar', (command) => {
        expect(both(command, 'powershell')).toEqual([null, null]);
      });
      it.each(PS_QUOTED)('powershell: %s is a read of the quoted name in both', (command, expected) => {
        expect(both(command, 'powershell')).toEqual([expected, expected]);
      });
      it.each(asToday)('%s: %s is judged as today', (shell, command, expected) => {
        expect(both(command, shell)).toEqual([expected, expected]);
      });
      // 0x10 is short and 16 is long, so a read judged on 16 would be denied by Guard 1.
      const numericProject = () => roleProject({ setup: (dir) => { writeLines(dir, '0x10', 3); writeLines(dir, '16', 400); } });
      it('gc 0x10 in a project with 0x10 and 16 is denied with ROLE_SHELL_DENIED', () => {
        const dir = numericProject();
        roleVerdict(dir, auditBash(dir, 'gc 0x10'), 'ROLE_SHELL_DENIED', 'powershell');
      });
      it("gc '0x10' in a project with 0x10 and 16 is judged on 0x10 and allowed", () => {
        const dir = numericProject();
        roleVerdict(dir, auditBash(dir, "gc '0x10'"), 'allow', 'powershell');
      });
      it('the PowerShell ROLE_SHELL_DENIED text says to quote a numeric file name', () => {
        const dir = roleProject();
        const { decision, reason } = decisionOf(forced(dir, auditBash(dir, 'gc a.txt; id'), PLATFORM.powershell));
        expect(decision).toBe('deny');
        expect(reason).toContain('ROLE_SHELL_DENIED');
        expect(reason).toContain('a file name PowerShell reads as a number, such as 0x10 or 1kb, goes in quotes');
      });
    });
    ```

    Rows map to the spec: `PS_NUMBER_COMMANDS` AC1; `PS_QUOTED` AC2; `asToday` PowerShell rows AC3, POSIX rows AC4;
    the two `numericProject` rows AC5; the text row AC7; the parity corpus (T-001-B) AC6. Depends on T-001-A.
  - [ ] [T-001-D] Run `npx vitest run tests/hooks/codex-guard.test.js -t "BUG-122"`. Expected: exactly the Test
    predictions table after Task 1 (58 failed, 14 passed). Any other result halts the task. Depends on T-001-B and
    T-001-C.
  - [ ] [T-001-E] Run `npx vitest run tests/hooks/codex-guard.test.js -t "grammar parity"`. Expected: all pass (the
    added corpus commands are reads in both grammars today, with the same token, so no mismatch and no new
    adapter-only command). Depends on T-001-B.
  - [ ] [T-001-F] `git add -u tests/hooks/codex-guard.test.js docs/superpowers/plans/2026-12-18-bug122-guard-7-powershell-read-allowance-accepts-an.md`.
    Depends on T-001-A to T-001-E.

### Task 2: the check in both grammars and the deny text

**Files:**
- Modify: `.claude/hooks/pre-tool-use.mjs`
- Modify: `project-template/.claude/hooks/pre-tool-use.mjs`
- Modify: `project-template/.codex/hooks/conductor-guard.mjs`

- [ ] [T-002] Task 2: the grammars
  - [ ] [T-002-A] Modify `.claude/hooks/pre-tool-use.mjs`, inside the grammar block only, per Decisions 1 to 3:
    `AR_PS_NUMBER` with its why-comment under `AR_COUNT`; `arTokens` collects `bare` beside `tokens` and returns
    `{ tokens, bare }`, with a one-line comment that the flag is only PowerShell's file operand's business;
    `arPsFile` directly under `arSetOnce`; `arPsStep(read, tokens, bare, i)` using it in the positional and the
    `-Path`/`-LiteralPath` branches; `arPs(tokens, bare)`; `allowanceGrammar` passes `tokens` and `bare` to `arPs` and
    `tokens` alone to `arPosix`. Then `READ_FORMS.powershell` per Decision 4. Nothing else in the file changes.
    Depends on T-001-F.
  - [ ] [T-002-B] Modify `project-template/.claude/hooks/pre-tool-use.mjs` with the same Edit calls as T-002-A, then
    run `cmp .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs`. Expected: no output,
    exit 0 (spec Decision 6). Depends on T-002-A.
  - [ ] [T-002-C] Modify `project-template/.codex/hooks/conductor-guard.mjs` with the same change under the adapter's
    names: `PS_NUMBER` under `COUNT`; `shellTokens` returns `{ tokens, bare }`; `psFile` under `setOnce`;
    `psStep(read, tokens, bare, i)`; `psRead(tokens, bare)`; `shellRead` passes `tokens` and `bare` to `psRead` and
    `tokens` alone to `posixRead`. The header line per Decision 5. `shellRead`'s signature and its callers
    (`:282`) do not change. Nothing else in the file changes. Depends on T-001-F.
  - [ ] [T-002-D] Check `arTokens`, `arPsStep`, `arPs`, `allowanceGrammar` and their adapter twins: at most 30 lines,
    flat (code-simplifier). Depends on T-002-A and T-002-C.
  - [ ] [T-002-E] Run `git diff --stat origin/main -- project-template/.codex/hooks.json project-template/.opencode project-template/.agents lib tests/fixtures tests/hooks/guard7.test.js`.
    Expected: empty (spec, System Impact; Decision 6). Depends on T-002-A to T-002-C.
  - [ ] [T-002-F] Run `npx vitest run tests/hooks/codex-guard.test.js -t "BUG-122"`. Expected: 72 passed.
    Depends on T-002-A to T-002-C.
  - [ ] [T-002-G] Run `npx vitest run tests/hooks/codex-guard.test.js tests/hooks/guard7.test.js tests/installer/templates.test.js`.
    Expected: all three pass whole, the skipped set unchanged (AC3, AC6; `templates.test.js` holds the mirrored-pair
    pin). Depends on T-002-F.
  - [ ] [T-002-H] `git add -u .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs project-template/.codex/hooks/conductor-guard.mjs tests/hooks/codex-guard.test.js docs/superpowers/plans/2026-12-18-bug122-guard-7-powershell-read-allowance-accepts-an.md`.
    Depends on T-002-A to T-002-G.

### Task 3: full suite and the build commit

- [ ] [T-003] Task 3: verify and commit
  - [ ] [T-003-A] Run `npm test`. Expected: exit 0, no failure, the same skipped set as before (AC8). Depends on T-002-H.
  - [ ] [T-003-B] `git add -u docs/superpowers/plans/2026-12-18-bug122-guard-7-powershell-read-allowance-accepts-an.md`.
    Depends on T-003-A.
  - [ ] [T-003-C] Commit (runner): `fix: the Guard 7 read allowance denies an unquoted PowerShell operand that PowerShell reads as a number [BUG-122]`.
    Depends on T-003-B.

## Test list

- [ ] [T-101] `tests/hooks/codex-guard.test.js` (Task 1): the 56 AC1 commands are `null` from the guard's grammar
  loaded alone and from `shellRead` (AC1); the three quoted commands are reads of `0x10`, `1kb`, `1e3` in both (AC2);
  `0x10.txt`, `1kb.md`, `10.txt`, `0xg`, `1e`, `0x` and `gc big.txt -TotalCount 5` are judged as today in both
  (AC3); `cat 0x10`, `head -n 5 1kb`, `sed -n '1,5p' 1e3` stay POSIX reads in both (AC4); end to end, `gc 0x10` is
  denied with `ROLE_SHELL_DENIED` and `gc '0x10'` is allowed on the short `0x10` beside a long `16` (AC5); the
  parity corpus gains the AC1 and AC2 commands and finds no mismatch (AC6); the PowerShell deny text carries the
  quoting clause (AC7).

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (the spec is already committed).
2. Tasks 1 to 3: one build commit (runner) with both guard copies, the adapter, the tests and the ticked plan. Tasks
   1 and 2 stage only; the commit is T-003-C, after the full suite.

## Identified risks

- **The two guard copies drift.** T-002-B's `cmp` catches it at once, and `tests/installer/templates.test.js`
  (`ships the front door as one byte-identical mirrored pair`) catches it in the suite.
- **The grammar block stops loading alone.** `AR_PS_NUMBER` and `arPsFile` are declared between the block's head and
  tail markers; the existing `the guard's grammar block loads alone` row and the new describe's `beforeAll` both
  fail loudly if a symbol leaks out of it.
- **A missed call site of the tokenizer.** The return shape changes from an array to an object, so a caller left on
  the old shape would iterate an object and fail every read row (POSIX included), not silently pass. Searched: one
  caller per copy (`allowanceGrammar`, `shellRead`).
- **The pattern over-matches a real file name.** By design a bare numeric name is a miss (spec Decision 2); the AC3
  rows pin that names with an extension or a non-digit stay reads, and the deny text tells the role to quote.
- **Windows paths.** The new end-to-end rows use bare names in the project root, so no separator is involved; `0x10`
  and `16` are valid Windows file names and the rows run on every OS.
- **Red-run count.** 56 of the 58 red rows come from one `it.each`; if the red run shows fewer, a token in
  `PS_NUMBERS` is already a miss today (measured: none is) or the filter is wrong: stop.
- **The plan's own `.gitignore` leaf.** Until the runner commits the plan, `tests/unit/gitignore-block-parity.test.js`
  is red in the working tree (the leaf names a file `git ls-files` does not list yet); measured while planning. It is
  green once Task 0's commit lands, before Task 1 starts.
