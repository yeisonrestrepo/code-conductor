# BUG-129: Codex guards miss commands typed into a running shell, implementation plan

**Goal:** on Codex (`conductor_shell` `posix` or `powershell`), a `Bash` call that opens an interactive shell or
interpreter, one that would take its commands from later input that only `write_stdin` could send, is denied with
`Guard 3: INTERACTIVE_SHELL`. An interpreter with a script, an inline command or input of its own in the same command
stays allowed, and Claude Code, OpenCode and Antigravity are unchanged.

**Architecture:** one new check, `guard3InteractiveShell`, in `project-template/.claude/hooks/pre-tool-use.mjs`,
copied byte for byte to `.claude/hooks/pre-tool-use.mjs`. It reads the command on Guard 3's mask (`g3Scan('mask', …,
shell)`), splits it into simple commands with a small recursive reader (redirections, nested lists, case patterns,
arrays and function names as the spec's steps 2, 2a and 2c say), finds the command word past assignments and wrappers
(step 3), normalizes it (step 4), reads its family's grammar and its own input (step 5), and denies (step 6).
Substitutions inside double quotes and unquoted-delimiter heredocs are found through spans that `g3Scan` now reports
(step 2b). The check is registered for `Bash` calls that carry `conductor_shell`, after Guard 7 and before
`guard3BashScan`, and mapped to Guard 3 in `GUARD_NUMBER`. Tests go in `tests/fixtures/codex-payloads.js` (the denied
rows, appended to `SHELL_ROWS`), `tests/hooks/codex-guard.test.js`, `tests/hooks/guard3-powershell.test.js`,
`tests/hooks/opencode-guard.test.js` and `tests/hooks/antigravity-guard.test.js`; the wiki's Harness-Support and
Guards-Reference pages say what is now blocked and what still accepts later input.

**Tech stack:** Node ESM, vitest. Test command: `npm test`.

**Spec:** `docs/superpowers/specs/2026-12-19-bug129-codex-guards-miss-commands-typed-into-a-running-design.md`
(sha256 `4a2483f3621393c259482ba2921678241de88962419978479e23fb72a1e9dd01`, approved by the owner on 2026-12-19,
with the maintainer's decisions and the delegate's decision recorded in it). Its decisions D1 to D10, its step
grammar and its row lists are binding and are not repeated here; this plan names only the technical choices the spec
leaves open, and the measured code and tests that carry them out.

## Global constraints

- Records are not touched: `VERSION`, the `package.json` and `package-lock.json` versions, `CHANGELOG.md`, the
  backlog, `.claude/memory/**`, and the README "Known limits" lines.
- No new dependency, no network, no workflow change. `tools/skip-baseline.json` is unchanged: no new test uses
  `skipIf`, and `tests/live/**` is outside `npm test` (`vitest.config.js`, the `default` project excludes it).
- Protected surface touched: the two copies of the pre-tool-use hook, which stay byte-identical
  (`tests/installer/templates.test.js`). `tests/fixtures/guard3-reference.sh` and `tests/fixtures/guard3-corpus.js`
  are not touched (AC10). `project-template/.codex/hooks/conductor-guard.mjs` and `tests/live/codex/rows.mjs` are not
  touched. The installer is never run.
- The hook code after `// ── Guard 3 constants` uses no regex shorthand (`\s`, `\S`, `\w`, `\W`, `\d`, `\D`):
  `tests/installer/templates.test.js:175` fails on one. Character classes are written out (`[0-9]`, `[A-Za-z0-9_]`).
- The word `python` followed by `3` appears literally in no file this plan touches outside `docs/superpowers/`
  (Decision 9).
- Each new function does one thing in 30 lines or fewer; comments say why. No em dashes in authored text.
- Write `.mjs`, `.js` and `.md` edits with the Edit tool; `.claude/hooks/pre-tool-use.mjs` can only be written that
  way (Bash may not write under `.claude/`).
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*`, so `git add -f` in Task 0
  and `git add -u` after; every other path in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan, each measured on a prototype.

1. **A measured prototype.** The code in Appendix A was spliced into a scratch copy of the hook and run, with
   `CC_FLOW_OFF=1`, on 347 rows: every row the spec lists, in its shell, with the verdict the spec gives it, plus
   125 ordinary or adversarial commands (`npm test`, `for f in *.js; do node $f; done`, `kill $(pgrep node)`,
   `ssh host bash`, `Start-Process python -ArgumentList x.py`, `exec -- bash`, `env -i bash`, `sh 0<>/dev/tty`, and
   others). All 347 came out as expected. The test changes in Appendix B were then run on a scratch copy of the
   repository: red against today's hook and green against the prototype, with the counts in T-008 and T-013. The
   whole suite was run on that copy too; the only failures outside the four test files were tests that need a real
   git checkout (`.gitignore` parity, staging convention, file modes), which the copy is not.
2. **Registered for Codex calls only, still after Guard 7 and before `guard3BashScan`.** A slot in `DISPATCH.Bash`
   for every harness was measured first: the check returns `null` at once without `conductor_shell`, but `main()`
   pushes its number on `passed`, so every allowed `Bash` call on Claude Code records `passed: [7, 3, 3]` instead of
   `[7, 3]`, and `tests/hooks/flow-events.test.js` fails twice (the `Bash` lane row at :65 and the Guard 3 row at
   :108). That is a change on Claude Code, which AC6 rules out. So `DISPATCH.Bash` stays `[guard7RoleShell,
   guard3BashScan]`, and `guardsFor` uses a second table, `CODEX_BASH = [guard7RoleShell, guard3InteractiveShell,
   guard3BashScan]`, for a `Bash` call whose payload carries `conductor_shell` (role calls still get
   `guard7ToolMask` first, as today). The order is the spec's D5. The check keeps its own `conductorShell` test, as
   D3 asks. `GUARD_NUMBER` gains `[guard3InteractiveShell, 3]`; the drift test in
   `tests/installer/flow-status.test.js` reads every `guard\d…` name between `const DISPATCH` and the flow-events
   banner, so `CODEX_BASH` sits there and the entry is required. On Codex an allowed `Bash` call records
   `passed: [7, 3, 3]`; `flow-status.mjs:88` counts with `includes`, and Guard 7 already maps two functions to one
   number, so the lane counts do not change. `tests/hooks/guard7.test.js:174`, which pins `DISPATCH.Bash`, stays
   green unchanged.
3. **`g3Scan` reports spans.** Step 2b needs to know which heredoc bodies the shell expands, and `g3Scan` records the
   delimiter's quoting and ignores it. In `strip` and `mask` modes it now also returns `spans`, at the input's offsets:
   `{ start, end, heredoc: false, expands: true }` for the inside of each double-quoted string (`"…"`, `$"…"`), and
   `{ start, end, heredoc: true, expands }` for each heredoc's body with its terminator line, `expands` true when the
   delimiter word had no quote. `result` and `malformed` are unchanged, so Guard 3's verdicts are too (its corpus and
   the reference parity suite stay green). The heredoc spans serve step 2 as well: on the prototype without them, the
   terminator line of `python3 - > out.txt <<'PY'` (`PY`) was read as the `py` launcher and denied. A heredoc's body
   and terminator line are now skipped as text, never read as commands. Seven lines change inside `g3Scan`, plus two
   header comment lines (Appendix A, first hunks). A `<<\EOF` delimiter is not a heredoc to `g3Scan` today; see
   Identified Risks.
4. **Nested lists.** A `$(…)`, a backtick pair (under `posix`), a `<(…)` or `>(…)` (under `posix`) and a `( … )`
   group are read as a command list of their own, whose simple commands are judged, and the enclosing simple command
   continues after them, the substitution being part of the word it sits in. Splitting the enclosing command there
   instead would make the text after the closing `)` a new command: `echo $(date) node` would deny `node`, a false
   block D10 refuses. A `<(…)` that is a redirect target (`sh < <(cat)`) or an operand (`sh <(cat)`) is input or a
   script, the spec's pipe-source known limit; its body is still judged, so `echo <(sh)` is denied. A group at the
   start of a simple command that receives a pipe hands the pipe to its first command, and so does an empty segment
   (`echo ls | { sh; }` is allowed, since `{` ends the segment before `sh`).
5. **Comments.** A `#` that starts a word runs to the end of the line, and under `powershell` so does `<#` to its
   `#>`. The mask keeps comments (only `strip` drops them), and without this rule `echo ok # then; bash` denies `bash`.
   A comment holding an odd number of quotes leaves the mask malformed, so the check passes and Guard 3 decides, as
   for every unclosed quote.
6. **Case pattern alternatives.** A `)` that no `(` opened ends a case pattern, and every simple command since the last
   separator other than `|` is part of it, so `case $x in sh|bash) echo a;; esac` is allowed. A `(` written before a
   pattern (after `case … in`, or right after `;;`, `;&` or `;;&`) opens one too; the commands inside it are skipped,
   and so is the `case … in` text before it.
7. **`time` is read as a wrapper only.** The spec lists `time` both as a reserved word (step 2) and as a wrapper with
   the flag `-p` (step 3). Dropped as a reserved word, `time -p bash` would make `-p` the command word and pass, so it
   is read only as the wrapper, which skips `-p` and reaches `bash`.
8. **Family details the table leaves to the reader.** Options are read up to the first command or info option, the
   first operand, or `--` (whose next word is the operand). An operand of `-` means standard input, so `bash -`,
   `python -` and `node -` open one unless they have input of their own. A POSIX shell's stay-interactive option
   yields to a command option (the spec's table); every other family's does not (`python -i -c x` and
   `pwsh -NoExit -Command x` are denied, as the spec's AC1 and AC2 rows say). `node` also takes `--eval=…`,
   `--print=…`, `--run=…` and a short cluster holding `e` or `p` (`node -pe 1`, a common form) as a command option.
   Python takes `-c` and `-m` with their value glued. PowerShell parameters: `-c` or a prefix of `command` of three
   letters or more; `-f` or a prefix of `file` of two or more; `-e`, `-ec` or a prefix of `encodedcommand` of two or
   more; a prefix of `noexit` of three or more (`-noe`); `-v…` for `-Version`, `-h…` for `-Help`. A value option is
   its full name, a prefix of it of three letters or more, or one of the aliases `-ep`, `-ex`, `-wd`, `-w`, `-if`,
   `-of`, `-o`. An abbreviation this misses makes its value read as the first operand, a file, so the call passes:
   the direction D10 asks for. `cmd` reads `/`-options; `deno` and `bun` read their first operand as a subcommand
   (`repl` opens one; no operand opens one for `deno` only); `irb` opens one with any operand.
9. **The interpreter's name and FEAT-021.** `tests/tools/repo-invariants.test.js:88` keeps the literal `python3` to an
   exact set of two files (an owner ruling under FEAT-021: the repository does not depend on that interpreter), and
   both this check and its rows must name it. The hook matches it with a pattern that does not spell it out,
   `/^(python([23]|3\.[0-9]+)?|py|pypy3?|ipython)$/`, which also covers `python2`, `python3` and `python3.N`. The test
   rows build the word from `PY3 = ['python', '3'].join('')`, exported by `tests/fixtures/codex-payloads.js`, the same
   technique the invariant's own test uses for its needle. Both are command strings handed to the guard, never run, so
   the ruling's subject (no Python dependency) is untouched, and the exact set does not grow. If the maintainer prefers
   the two test files to join the set instead, that is a one-line change to the invariant, and theirs to make.
10. **Where the rows live.** The 66 denied rows of AC1, AC2 and AC4 are appended to `SHELL_ROWS` (AC11), ids `I1` to
    `I66`, through a small `interactiveRow` helper that gives each one `setup: writeShellFiles` and
    `expect: 'INTERACTIVE_SHELL'`; the shared test asserts the remedy text `Pass a script or an inline command` for
    them in place of a read alternative. The rest go in a new describe block of `tests/hooks/codex-guard.test.js`:
    `STILL_ALLOWED` (71 rows: every allowed row of the spec, plus the rows for Decisions 4 to 8), each asserting that
    the reason does not name `INTERACTIVE_SHELL` and that the verdict is today's; `INTERACTIVE_ALSO` (85 rows: AC5's
    option and wrapper rows, one per option with a value, plus stay-interactive and wrapper forms); and AC6 to AC9 and
    the two error cases. Today's verdict is `allow` for every `STILL_ALLOWED` row but one: `bash <<< 'echo hi'` is
    Guard 3's `MALFORMED` denial today (its scanner reads the second `<<` of `<<<` as a heredoc introducer whose
    delimiter is `'echo`), and stays that; the row pins it. That is a Guard 3 reading outside this item, reported
    separately and not fixed here. `xargs -0 python` stands for "xargs before an interpreter", since `xargs bash` is
    Guard 3's P3 today.
11. **One Unix corpus row under PowerShell.** `tests/hooks/guard3-powershell.test.js` runs every allow row of the Unix
    corpus with `conductor_shell: powershell` and expects `null`. One of them, `heredoc: python reader, bracket body`
    (`python3 - > out.txt <<'PY'` …), now gets `INTERACTIVE_SHELL` there: PowerShell has no heredoc, so under it only a
    pipe is input (the spec's step 5). The corpus is not touched (AC10); the test file gains a list,
    `INTERACTIVE_UNDER_POWERSHELL`, naming that label, its branch asserting the denial, and a test that the list names
    allow rows of the Unix corpus that are not flips.
12. **Error-case discriminators.** The unclosed-quote row is `sh; echo "` and the length row is
    `sh # ` followed by 9000 `x`: without the check's own malformed and length gates, both would be denied as
    `INTERACTIVE_SHELL`, so they show the gates leave those calls to Guard 3's `MALFORMED` and `MAX_LENGTH`.
13. **The wiki text** is in Appendix C: the Guard 3 row of Harness-Support's "What works", its `write_stdin` known
    limit, and an "On Codex" row in Guards-Reference's Guard 3 table (AC12).

## Tasks

### Task 0: the plan's own commit

- [X] [T-000] Commit this plan and its `.gitignore` leaf (the runner does it at the end of the plan session).
  - [X] [T-000-A] Modify `.gitignore`: add
    `!/docs/superpowers/plans/2026-12-19-bug129-codex-guards-miss-commands-typed-into-a-running.md` in sorted position,
    after the `2026-12-19-bug128-guard-3-denies-a-powershell-double-quoted-path.md` plan leaf.
  - [X] [T-000-B] Stage: `git add -f docs/superpowers/plans/2026-12-19-bug129-codex-guards-miss-commands-typed-into-a-running.md`
    and `git add -u .gitignore`.
  - [X] [T-000-C] Commit: `docs: plan the Codex check for an interactive shell or interpreter [BUG-129]`.

### Task 1: tests first (red)

**Files:**
- Modify: `tests/fixtures/codex-payloads.js`
- Test: `tests/hooks/codex-guard.test.js`
- Test: `tests/hooks/guard3-powershell.test.js`
- Test: `tests/hooks/opencode-guard.test.js`
- Test: `tests/hooks/antigravity-guard.test.js`

Depends on: Task 0.

- [ ] [T-001] Modify `tests/fixtures/codex-payloads.js` as Appendix B.1 shows: above the `// FEAT-090: the measured
  shell rows.` comment, the exported `PY3`, the `interactiveRow` helper and the 66 `INTERACTIVE_ROWS` (`I1` to `I66`,
  Decision 10); at the end of `SHELL_ROWS`, `...INTERACTIVE_ROWS,`.
- [ ] [T-002] Modify `tests/hooks/codex-guard.test.js` as Appendix B.2 shows:
  - [ ] [T-002-A] Import `PY3` from `../fixtures/codex-payloads.js`.
  - [ ] [T-002-B] In `the measured shell rows` test, the `form` constant names `Pass a script or an inline command`
    for a row whose `expect` is `INTERACTIVE_SHELL`, with the one-line comment.
  - [ ] [T-002-C] Insert the `BUG-129` block (`STILL_ALLOWED`, `INTERACTIVE_ALSO`, `NO_FIELD` and the describe
    `Codex adapter: an interactive shell or interpreter (BUG-129)`) directly above the
    `// ---- FEAT-089: the band agents on Codex ----` line.
- [ ] [T-003] Modify `tests/hooks/guard3-powershell.test.js` as Appendix B.3 shows: `INTERACTIVE_UNDER_POWERSHELL`
  below `unixRows`, its branch first in the `powershell: %s` test, and the test that the list names allow rows of the
  Unix corpus that are not flips, above `the flip table names allow rows of the Unix corpus` (Decision 11).
- [ ] [T-004] Modify `tests/hooks/opencode-guard.test.js`: append the AC6 describe of Appendix B.4.
- [ ] [T-005] Modify `tests/hooks/antigravity-guard.test.js`: append the AC6 describe of Appendix B.5.
- [ ] [T-006] `npx vitest run tests/tools/repo-invariants.test.js -t "Python interpreter"`: 1 passed (Decision 9).
- [ ] [T-007] Red run: `npx vitest run tests/hooks/codex-guard.test.js tests/hooks/guard3-powershell.test.js
  tests/hooks/opencode-guard.test.js tests/hooks/antigravity-guard.test.js`. Today these four files hold 2107 tests
  (2104 passed, 3 skipped on a Linux host without `cmd.exe`, `powershell` and `pwsh`, the `shell matrix` rows);
  this task adds 260. Predicted, measured on the scratch copy: **2367 tests, 156 failed, 2208 passed, 3 skipped**.
  The full match set of the filter:
  - fail (66): every new `SHELL_ROWS` row, `I1` to `I66`, in `the measured shell rows (FEAT-090, AC1-AC3)`;
  - fail (85): every `INTERACTIVE_ALSO` row, `… is denied with INTERACTIVE_SHELL (AC5)`;
  - fail (3): the two `CC_GUARD3_WARN` tests and the `lean` test (AC7, D5);
  - fail (1): `the flow log records the deny as Guard 3 with its code (AC9)`;
  - fail (1): `powershell: heredoc: python reader, bracket body` in `guard3-powershell.test.js`;
  - pass (new, 104): the 71 `STILL_ALLOWED` rows, the 10 `NO_FIELD` rows, the AC8 role test, the two error-case
    tests, the `INTERACTIVE_UNDER_POWERSHELL` list test, and the 10 AC6 rows in each of the OpenCode and
    Antigravity files;
  - pass: every other test in the four files, as today; skipped: the same 3.

### Task 2: the check (green)

**Files:**
- Modify: `project-template/.claude/hooks/pre-tool-use.mjs`
- Modify: `.claude/hooks/pre-tool-use.mjs`

Depends on: Task 1.

- [ ] [T-008] Modify `project-template/.claude/hooks/pre-tool-use.mjs`, `g3Scan`, as Appendix A's first seven hunks
  show (Decision 3): the two header comment lines; `hdQuoted`, `spanStart` and `spans`; `spanStart = i` where
  `DOUBLE_QUOTED`, `LOCALE_QUOTED` and `HEREDOC` are entered; `hdQuoted = q !== ''` at the introducer; the heredoc
  span pushed at the terminator and at the end of input; the string span pushed where `DOUBLE_QUOTED` closes; and
  `spans` in the well-formed return.
- [ ] [T-009] Same file: insert Appendix A's `BUG-129` block (from `// ── Guard 3 on Codex: interactive shells and
  interpreters (BUG-129)` through `opensInterpreter`) directly above `const DISPATCH = {`, after `g3PatternDenial`.
- [ ] [T-010] Same file, as Appendix A's last hunk shows (Decision 2): `CODEX_BASH` and its two comment lines above
  `guardsFor`, `guardsFor` choosing `CODEX_BASH` for a `Bash` call with `conductor_shell`, and
  `[guard3InteractiveShell, 3]` in `GUARD_NUMBER`. `DISPATCH.Bash` is not changed.
- [ ] [T-011] Modify `.claude/hooks/pre-tool-use.mjs`: the same edits as T-008 to T-010, with the Edit tool; then
  `cmp .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs` exits 0.
- [ ] [T-012] `node --check project-template/.claude/hooks/pre-tool-use.mjs` exits 0.
- [ ] [T-013] Green run: the T-007 filter. Predicted: **2367 tests, 2364 passed, 3 skipped, 0 failed**.

### Task 3: the wiki

**Files:**
- Modify: `.github/wiki/pages/Harness-Support.md`
- Modify: `.github/wiki/pages/Guards-Reference.md`

Depends on: Task 2.

- [ ] [T-014] Modify `.github/wiki/pages/Harness-Support.md` as Appendix C.1 shows: the Guard 3 row of "What works"
  and the "Some tools never reach the hooks" known limit (AC12).
- [ ] [T-015] Modify `.github/wiki/pages/Guards-Reference.md` as Appendix C.2 shows: the `**On Codex**` row of the
  Guard 3 table, below `**Enforces**` (AC12).

### Task 4: verification

Depends on: Task 3.

- [ ] [T-016] `git diff --exit-code tests/fixtures/guard3-reference.sh tests/fixtures/guard3-corpus.js
  tests/live/codex/rows.mjs project-template/.codex/hooks/conductor-guard.mjs tools/skip-baseline.json` exits 0, and
  `git diff --stat` lists exactly the two hooks, the five test files of Task 1, the two wiki pages and this plan
  (AC10, AC11).
- [ ] [T-017] `npx vitest run tests/hooks/guard3.test.js tests/hooks/guard3-port.test.js tests/hooks/guard7.test.js
  tests/hooks/flow-events.test.js tests/installer/templates.test.js tests/installer/flow-status.test.js
  tests/unit/codex-live-harness.test.js tests/wiki tests/tools/repo-invariants.test.js`: all pass (Guard 3 against its
  reference, the `DISPATCH.Bash` pin, the Claude Code flow events, the hooks' byte parity and the regex-shorthand
  rule, the guard-number drift test, the live row count, the wiki pages, the FEAT-021 invariant).
- [ ] [T-018] Full suite: `npm test` exits 0. Predicted locally: today's 7797 tests plus 260, so 8057, with no
  failure and today's skipped set (18 on the measuring host) and 4 expected failures unchanged. Each CI leg: its
  skipped set equals its key in `tools/skip-baseline.json`, unchanged, because no new test is skipped anywhere.

### Task 5: the build commit

Depends on: Task 4.

- [ ] [T-019] Stage: `git add -u project-template/.claude/hooks/pre-tool-use.mjs .claude/hooks/pre-tool-use.mjs
  tests/fixtures/codex-payloads.js tests/hooks/codex-guard.test.js tests/hooks/guard3-powershell.test.js
  tests/hooks/opencode-guard.test.js tests/hooks/antigravity-guard.test.js .github/wiki/pages/Harness-Support.md
  .github/wiki/pages/Guards-Reference.md
  docs/superpowers/plans/2026-12-19-bug129-codex-guards-miss-commands-typed-into-a-running.md`.
- [ ] [T-020] Commit: `fix: on Codex, deny a shell or interpreter that would read its commands from later input
  [BUG-129]`. This tick and T-019's ride the closeout commit.

## Test List

- [ ] [T-021] `tests/fixtures/codex-payloads.js` (Task 1): `PY3`, and the 66 denied rows of AC1, AC2 and AC4 in
  `SHELL_ROWS` (AC11), which the live Codex suite also runs on the leg their shell names.
- [ ] [T-022] `tests/hooks/codex-guard.test.js` (Task 1): the remedy assertion for `INTERACTIVE_SHELL` rows (AC11);
  `STILL_ALLOWED` (AC3, the allowed rows of AC4, Decisions 4 to 8); `INTERACTIVE_ALSO` (AC5); `NO_FIELD` (AC6);
  `lean`, `CC_GUARD3_WARN` and the order under it (AC7, D5); the role answered by Guard 7 (AC8); the flow event
  (AC9); the malformed and length gates (Decision 12).
- [ ] [T-023] `tests/hooks/guard3-powershell.test.js` (Task 1): the one Unix corpus row denied under PowerShell, and
  the list's own check (Decision 11).
- [ ] [T-024] `tests/hooks/opencode-guard.test.js` and `tests/hooks/antigravity-guard.test.js` (Task 1): ten
  commands each, allowed as today (AC6).

## Commit Order

1. Task 0: `docs: plan the Codex check for an interactive shell or interpreter [BUG-129]` (this plan and its
   `.gitignore` leaf; done by the runner at the end of the plan session).
2. Tasks 1 to 5: one commit, `fix: on Codex, deny a shell or interpreter that would read its commands from later
   input [BUG-129]` (both hooks, the five test files, the two wiki pages and the ticked plan; done by the runner at the
   end of the build session).

## Identified Risks

- **A false block of an ordinary command** is what the maintainer's scope rule still treats as blocking. The 125
  ordinary and adversarial rows of Decision 1 and the 71 `STILL_ALLOWED` rows guard it; the whole Unix corpus and the
  PowerShell corpus already run through `conductor_shell` in `guard3-powershell.test.js` and `codex-guard.test.js`,
  and only the one row of Decision 11 changed. A new false block found later is a bug against this check, not a
  reason to widen or narrow its list.
- **Guard 3 drifts through `g3Scan`.** Only additive lines change there, and `result` and `malformed` are untouched.
  Caught by `guard3.test.js` (the Unix corpus against the reference), `guard3-powershell.test.js` and
  `guard3-port.test.js`, all in T-017.
- **Claude Code's flow events change.** Caught by `flow-events.test.js` (`passed: [7, 3]`), which is exactly the
  failure Decision 2 measured and avoids.
- **The offsets of the mask and the step-1 string disagree.** The mask keeps length in every well-formed case; the
  check also returns early when the lengths differ, so a mismatch passes the call rather than misreading it.
- **A heredoc delimiter written `<<\EOF`.** `g3Scan` reads no heredoc there (its delimiter class has no `\`), so the
  body is read as commands: a body line that opens an interpreter (`bash`, or `$(sh)`) is denied although the shell
  would treat it as text. Guard 3 already reads that body as commands. The form is rare and the result is a block, not
  a bypass; it is left as it is.
- **A redirect on a group** (`(sh) < file`) is not handed to the group's commands, so `sh` there is denied. Rare, and
  a block, not a bypass.
- **The live suite.** The 66 new `SHELL_ROWS` rows run on real Codex in the live workflow, outside `npm test`. A row
  Codex itself handles differently (it refuses `sudo`, say) would show there, not here; the denial comes from the
  hook before anything runs, so no row executes an interpreter.
- **`bash <<< 'echo hi'`** is Guard 3's `MALFORMED` denial today (Decision 10). The row pins today's verdict; if a
  later item fixes that reading, the row's expectation changes with it.

## Appendix A: the hook

The measured change to `project-template/.claude/hooks/pre-tool-use.mjs`, as a unified diff against `main` at
5ff1ab65. The first seven hunks are `g3Scan` (T-008), the eighth is the new block (T-009), the last is `guardsFor`
and `GUARD_NUMBER` (T-010). `.claude/hooks/pre-tool-use.mjs` gets the same change (T-011).

```diff
--- a/project-template/.claude/hooks/pre-tool-use.mjs
+++ b/project-template/.claude/hooks/pre-tool-use.mjs
@@ -804,6 +804,8 @@
 // fail-closed choice. HEREDOC blanks a heredoc body, added under [BUG-047].
 // Under conductor_shell "powershell" the backtick is the escape, "\" is a literal and "$'" opens no special
 // string, so a call's shell picks the reading; strip and mask must agree on where strings end. [BUG-128]
+// Strip and mask also return spans at the input's offsets: the inside of each double-quoted string, and each heredoc's
+// body with its terminator line, with whether the shell expands a substitution there. Only [BUG-129] reads them.
 function g3Scan(mode, input, shell) {
   const emit = mode === 'strip' || mode === 'mask';
   const ps = shell === 'powershell';
@@ -814,16 +816,19 @@
   let hdPending = null;   // delimiter recorded at the introducer
   let hdDelim = null;     // delimiter in force while state === 'HEREDOC'
   let hdDash = false;
+  let hdQuoted = false;   // [BUG-129] step 2b reads which heredoc bodies the shell expands
+  let spanStart = 0;
+  const spans = [];
   const len = input.length;
   while (i < len) {
     const ch = input[i];
     const two = input.slice(i, i + 2);
     if (state === 'UNQUOTED') {
       if (!ps && two === "$'") { if (emit) result += two; i += 2; state = 'ANSI_C_QUOTED'; }
-      else if (!ps && two === '$"') { if (emit) result += two; i += 2; state = 'LOCALE_QUOTED'; }
+      else if (!ps && two === '$"') { if (emit) result += two; i += 2; state = 'LOCALE_QUOTED'; spanStart = i; }
       else if (ch === esc) { if (emit) result += input.slice(i, i + 2); i += 2; }
       else if (ch === "'") { if (emit) result += ch; i += 1; state = 'SINGLE_QUOTED'; }
-      else if (ch === '"') { if (emit) result += ch; i += 1; state = 'DOUBLE_QUOTED'; }
+      else if (ch === '"') { if (emit) result += ch; i += 1; state = 'DOUBLE_QUOTED'; spanStart = i; }
       else if (two === '<<' && input[i + 2] !== '<') {
         // Heredoc introducer. `<<<` is a HERE-STRING, not a heredoc, and excluding it
         // is load-bearing: `cat <<< [x]` denies P4 today and must keep denying. The
@@ -842,6 +847,7 @@
           // Delimiter quoting is recorded and then IGNORED: this scanner performs no
           // expansion, so <<'EOF' and <<EOF are the same to it. [BUG-047]
           hdPending = w;
+          hdQuoted = q !== '';
           if (emit) result += input.slice(i, j);
           i = j;
         } else {
@@ -854,7 +860,7 @@
         if (mode === 'glob' && (ch === '*' || ch === '?' || ch === '{' || ch === '[')) return { glob: true };
         if (emit) result += ch;
         i += 1;
-        if (ch === '\n' && hdPending !== null) { hdDelim = hdPending; hdPending = null; state = 'HEREDOC'; }
+        if (ch === '\n' && hdPending !== null) { hdDelim = hdPending; hdPending = null; state = 'HEREDOC'; spanStart = i; }
       }
     } else if (state === 'HEREDOC') {
       // One line at a time. Every non-newline body character is blanked to 'x',
@@ -881,6 +887,7 @@
       // genuine dump following a heredoc silently ceasing to deny. Body lines carry no
       // such requirement, because nothing downstream needs to find them again.
       if (cmp === hdDelim) {
+        spans.push({ start: spanStart, end: eol, heredoc: true, expands: !hdQuoted });
         if (emit) result += line;
         state = 'UNQUOTED'; hdDelim = null; hdDash = false;
       } else if (emit) {
@@ -896,7 +903,7 @@
       i += 1;
     } else if (state === 'DOUBLE_QUOTED' || state === 'LOCALE_QUOTED') {
       if (ch === esc) { if (mode === 'strip') result += input.slice(i, i + 2); else if (mode === 'mask') result += 'xx'; i += 2; }
-      else if (ch === '"') { if (emit) result += ch; i += 1; state = 'UNQUOTED'; }
+      else if (ch === '"') { spans.push({ start: spanStart, end: i, heredoc: false, expands: true }); if (emit) result += ch; i += 1; state = 'UNQUOTED'; }
       else { if (mode === 'strip') result += ch; else if (mode === 'mask') result += 'x'; i += 1; }
     } else {
       if (ch === '\\') { if (mode === 'strip') result += input.slice(i, i + 2); else if (mode === 'mask') result += 'xx'; i += 2; }
@@ -915,7 +922,8 @@
   // delimiter line has not arrived yet, which is [BUG-047]'s own defect in a new
   // state. The departure is correct BECAUSE the rule's premise does not apply.
   if (state !== 'UNQUOTED' && state !== 'HEREDOC') return emit ? { result, malformed: true } : { glob: true };
-  return emit ? { result, malformed: false } : { glob: false };
+  if (state === 'HEREDOC') spans.push({ start: spanStart, end: len, heredoc: true, expands: !hdQuoted });
+  return emit ? { result, malformed: false, spans } : { glob: false };
 }
 
 // Each check returns true when it FIRES (the authority's shell functions returned 1).
@@ -1403,6 +1411,487 @@
   return g3Blocked(payload, detail, ids.join(' '), { allowlistApplies: true });
 }
 
+// ── Guard 3 on Codex: interactive shells and interpreters (BUG-129) ─────────────
+// Codex sends text typed into a running command (its write_stdin tool) to no hook, so a shell or
+// interpreter that would take its commands from later input runs them where no guard looks. The
+// check reads the command on Guard 3's mask, so quoted text and heredoc bodies are never commands.
+const INTERACTIVE_REMEDY = "Pass a script or an inline command (for example bash script.sh, bash -c '…', " +
+  'python -m pytest), or give it its input in the same command with a pipe, a file or a heredoc.';
+
+function guard3InteractiveShell(input, payload) {
+  const shell = conductorShell(payload);
+  const command = input.command;
+  if (!shell || typeof command !== 'string' || command.length > G3_MAX_LEN) return null;
+  const name = interactiveName(shell === 'posix' ? g3JoinContinuations(command) : command, shell);
+  if (!name) return null;
+  return deny(`Guard 3: INTERACTIVE_SHELL: ${name} would read its commands from later input, which no guard ` +
+    `sees on Codex. ${INTERACTIVE_REMEDY}`, 'INTERACTIVE_SHELL');
+}
+
+// The first interpreter that would read later input, or ''. A substitution the shell still runs inside
+// double quotes or an unquoted-delimiter heredoc is judged as a command of its own (spec D8).
+function interactiveName(text, shell) {
+  const scan = g3Scan('mask', text, shell);
+  // An unclosed quote is Guard 3's MALFORMED denial to give; an uneven mask has no offsets to share.
+  if (scan.malformed || scan.result.length !== text.length) return '';
+  for (const segment of shellSegments(text, scan.result, shell, scan.spans)) {
+    const name = segment.skip ? '' : segmentInterpreter(segment, shell);
+    if (name) return name;
+  }
+  for (const body of expandingBodies(text, scan.spans, shell)) {
+    const name = interactiveName(body, shell);
+    if (name) return name;
+  }
+  return '';
+}
+
+// ── Step 2: simple commands, read on the mask at the original's offsets ──
+const SEG_BLANKS = ' \t\r';
+const POSIX_REDIRECTS = ['<<<', '<<-', '&>>', '<<', '<>', '<&', '>>', '>|', '>&', '&>', '<', '>'];
+const POWERSHELL_REDIRECTS = ['>>', '>&', '>', '<'];
+const REDIRECT_FD = { posix: /^([0-9]+|\{[A-Za-z_][A-Za-z0-9_]*\})$/, powershell: /^[0-9*]$/ };
+const CASE_PATTERN_SEPS = new Set([';;', ';&', ';;&']);
+const ARRAY_OPEN = /^[A-Za-z_][A-Za-z0-9_]*\+?=$/;
+
+// A heredoc's body and terminator line are text, never commands, quoted delimiter or not.
+function shellSegments(text, mask, shell, spans) {
+  const heredocs = new Map(spans.filter((s) => s.heredoc).map((s) => [s.start, s.end]));
+  const st = { text, mask, shell, esc: shell === 'powershell' ? '`' : '\\', i: 0, out: [], heredocs };
+  readList(st, '', false, 0);
+  return st.out;
+}
+
+const newSegment = (piped, depth) => ({ words: [], redirs: [], piped, skip: false, depth });
+
+function readList(st, closer, piped, depth) {
+  const ctx = { seg: newSegment(piped, depth), ws: -1, redir: null, sep: '', pipeline: [], depth };
+  let closed = false;
+  while (st.i < st.mask.length && !closed) {
+    if (st.heredocs.has(st.i)) { st.i = st.heredocs.get(st.i); continue; }
+    const ch = st.mask[st.i];
+    if (ch === st.esc) { readEscape(st, ctx); continue; }
+    if (ch === closer) { closed = true; break; }
+    if (ch === ')') { closePattern(st, ctx); continue; }
+    if (startsComment(st, ctx)) { skipComment(st); continue; }
+    if (readRedirect(st, ctx) || readSeparator(st, ctx) || readOpener(st, ctx)) continue;
+    if (SEG_BLANKS.includes(ch)) { endWord(st, ctx); st.i += 1; continue; }
+    if (ctx.ws === -1) ctx.ws = st.i;
+    st.i += ch === "'" || ch === '"' ? quotedLength(st.mask, st.i) : 1;
+  }
+  endSegment(st, ctx, false);
+  if (closed) st.i += 1;
+}
+
+// The mask keeps every quote mark and turns what is between into x, so a region ends at the next same mark.
+function quotedLength(mask, i) {
+  const end = mask.indexOf(mask[i], i + 1);
+  return end === -1 ? mask.length - i : end + 1 - i;
+}
+
+// A PowerShell backtick before a newline continues the line; any other escape keeps two characters in the word.
+function readEscape(st, ctx) {
+  if (st.shell === 'powershell' && st.mask[st.i + 1] === '\n') { endWord(st, ctx); st.i += 2; return; }
+  if (ctx.ws === -1) ctx.ws = st.i;
+  st.i += 2;
+}
+
+function startsComment(st, ctx) {
+  if (ctx.ws !== -1) return false;
+  return st.mask[st.i] === '#' || (st.shell === 'powershell' && st.mask.startsWith('<#', st.i));
+}
+
+function skipComment(st) {
+  const block = st.mask.startsWith('<#', st.i);
+  const end = block ? st.mask.indexOf('#>', st.i + 2) : st.mask.indexOf('\n', st.i);
+  if (end === -1) st.i = st.mask.length;
+  else st.i = block ? end + 2 : end;
+}
+
+function readSeparator(st, ctx) {
+  const { mask, i } = st;
+  const sep = [';;&', ';;', ';&', '&&', '||', '|&', ';', '|', '&', '\n'].find((s) => mask.startsWith(s, i));
+  if (!sep) return false;
+  const piped = sep === '|' || sep === '|&';
+  endSegment(st, ctx, piped);
+  st.i += sep.length;
+  if (!piped) { ctx.pipeline = []; ctx.sep = sep; }
+  return true;
+}
+
+// Spec 2a: a redirection is never a word. A descriptor counts only when it is the whole word before the operator.
+function readRedirect(st, ctx) {
+  const { mask, i, shell } = st;
+  if (shell === 'posix' && (mask.startsWith('<(', i) || mask.startsWith('>(', i))) return false;
+  const op = (shell === 'powershell' ? POWERSHELL_REDIRECTS : POSIX_REDIRECTS).find((o) => mask.startsWith(o, i));
+  if (!op) return false;
+  const before = ctx.ws === -1 ? '' : mask.slice(ctx.ws, i);
+  const fd = REDIRECT_FD[shell].test(before) ? before : '';
+  if (fd) ctx.ws = -1;
+  else endWord(st, ctx);
+  if (ctx.redir) ctx.seg.redirs.push(ctx.redir);
+  ctx.redir = { fd, op, target: '' };
+  st.i += op.length;
+  return true;
+}
+
+function readOpener(st, ctx) {
+  const { mask, i, shell } = st;
+  const sub = mask.startsWith('$(', i) || (shell === 'posix' && (mask.startsWith('<(', i) || mask.startsWith('>(', i)));
+  if (sub || (shell === 'posix' && mask[i] === '`')) {
+    if (ctx.ws === -1) ctx.ws = i;
+    st.i += sub ? 2 : 1;
+    readList(st, sub ? ')' : '`', false, ctx.depth + 1);
+    return true;
+  }
+  if (mask[i] !== '(') return false;
+  readParen(st, ctx);
+  return true;
+}
+
+// Spec 2c: an array's words and a function's name are not commands; a case pattern opened by "(" is not either.
+function readParen(st, ctx) {
+  const before = ctx.ws === -1 ? '' : st.mask.slice(ctx.ws, st.i);
+  if (ARRAY_OPEN.test(before)) { st.i += 1; readArray(st, ctx); return; }
+  if (definesFunction(st, ctx)) {
+    endWord(st, ctx);
+    ctx.seg.skip = true;
+    st.i = st.mask.indexOf(')', st.i) + 1;
+    return endSegment(st, ctx, false);
+  }
+  const pattern = opensPattern(ctx);
+  const atStart = ctx.ws === -1 && ctx.seg.words.length === 0;
+  const from = st.out.length;
+  st.i += 1;
+  readList(st, ')', atStart && ctx.seg.piped, ctx.depth + 1);
+  if (!pattern) return;
+  for (const seg of st.out.slice(from)) if (seg.depth === ctx.depth + 1) seg.skip = true;
+  ctx.seg.skip = true;
+  endSegment(st, ctx, false);
+}
+
+function readArray(st, ctx) {
+  while (st.i < st.mask.length && st.mask[st.i] !== ')') {
+    const ch = st.mask[st.i];
+    if (ch === st.esc) st.i += 2;
+    else if (ch === "'" || ch === '"') st.i += quotedLength(st.mask, st.i);
+    else if (!readOpener(st, ctx)) st.i += 1;
+  }
+  st.i += 1;
+}
+
+function definesFunction(st, ctx) {
+  const named = ctx.ws === -1 ? ctx.seg.words.length === 1 : ctx.seg.words.length === 0;
+  return named && /^\([ \t]*\)/.test(st.mask.slice(st.i));
+}
+
+function opensPattern(ctx) {
+  if (ctx.ws !== -1) return false;
+  const w = ctx.seg.words.map((x) => x.masked);
+  if (w.length === 0) return CASE_PATTERN_SEPS.has(ctx.sep);
+  return w.length === 3 && w[0] === 'case' && w[2] === 'in';
+}
+
+// A ")" no "(" opened closes a case pattern: the words since the last command separator are its alternatives.
+function closePattern(st, ctx) {
+  endWord(st, ctx);
+  for (const seg of [...ctx.pipeline, ctx.seg]) seg.skip = true;
+  st.i += 1;
+  endSegment(st, ctx, false);
+  ctx.pipeline = [];
+}
+
+function endWord(st, ctx) {
+  if (ctx.ws === -1) return;
+  const word = { raw: st.text.slice(ctx.ws, st.i), masked: st.mask.slice(ctx.ws, st.i) };
+  ctx.ws = -1;
+  if (ctx.redir) { ctx.redir.target = unquotedWord(word.raw, st.shell); ctx.seg.redirs.push(ctx.redir); ctx.redir = null; return; }
+  if (word.masked === '{' || word.masked === '}') return endSegment(st, ctx, false);
+  ctx.seg.words.push(word);
+}
+
+// An empty segment hands its pipe on: in `echo ls | { sh; }` the group's first command reads the pipe.
+function endSegment(st, ctx, piped) {
+  endWord(st, ctx);
+  if (ctx.redir) { ctx.seg.redirs.push(ctx.redir); ctx.redir = null; }
+  const seg = ctx.seg;
+  const empty = seg.words.length === 0 && seg.redirs.length === 0;
+  if (!empty) { st.out.push(seg); ctx.pipeline.push(seg); }
+  ctx.seg = newSegment(piped || (empty && seg.piped), ctx.depth);
+}
+
+// ── Step 2b: substitutions inside double quotes and unquoted-delimiter heredocs ──
+function expandingBodies(text, spans, shell) {
+  const esc = shell === 'powershell' ? '`' : '\\';
+  const bodies = [];
+  for (const { start, end } of spans.filter((s) => s.expands)) {
+    for (let i = start; i < end; i += 1) {
+      if (text[i] === esc) { i += 1; continue; }
+      const open = text.startsWith('$(', i) ? 2 : shell === 'posix' && text[i] === '`' ? 1 : 0;
+      if (!open) continue;
+      const close = substitutionEnd(text, i + open, open === 2 ? ')' : '`', esc);
+      if (close === -1) continue;
+      bodies.push(text.slice(i + open, close));
+      i = close;
+    }
+  }
+  return bodies;
+}
+
+function substitutionEnd(text, from, closer, esc) {
+  let depth = 0;
+  let quote = '';
+  for (let i = from; i < text.length; i += 1) {
+    const ch = text[i];
+    if (quote === "'") { if (ch === "'") quote = ''; continue; }
+    if (ch === esc) { i += 1; continue; }
+    if (closer === '`') { if (ch === '`') return i; continue; }
+    if (quote === '"') { if (ch === '"') quote = ''; continue; }
+    if (ch === "'" || ch === '"') quote = ch;
+    else if (ch === '(') depth += 1;
+    else if (ch === ')') { if (depth === 0) return i; depth -= 1; }
+  }
+  return -1;
+}
+
+// ── Steps 3 to 5: the command word, its family's grammar, its own input ──
+// `time` is read as a wrapper, so its -p is skipped too.
+const RESERVED_LEADS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!']);
+const ASSIGNMENT_WORD = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
+const SUDO_VALUES = ['-u', '--user', '-g', '--group', '-C', '--close-from', '-D', '--chdir', '-R', '--chroot',
+  '-T', '--command-timeout', '-U', '--other-user', '-p', '--prompt', '-r', '--role', '-t', '--type'];
+const SHELL_WRAPPERS = {
+  env: { values: ['-u', '--unset', '-C', '--chdir'], assignments: true },
+  exec: { values: ['-a'] },
+  command: { values: [], printers: ['-v', '-V'] },
+  builtin: { values: [] },
+  nohup: { values: [] },
+  time: { values: [] },
+  nice: { values: ['-n', '--adjustment'] },
+  timeout: { values: ['-s', '--signal', '-k', '--kill-after'], operand: true },
+  sudo: { values: SUDO_VALUES },
+};
+
+function segmentInterpreter(segment, shell) {
+  const found = commandWord(segment.words, shell);
+  const family = found && interpreterFamily(found.name);
+  if (!family) return '';
+  const args = found.args.map((w) => unquotedWord(w.raw, shell));
+  if (!opensInterpreter(family, args)) return '';
+  return hasOwnInput(segment, shell) ? '' : found.name;
+}
+
+function commandWord(words, shell) {
+  let rest = words;
+  while (rest.length > 0) {
+    const [first] = rest;
+    const lead = RESERVED_LEADS.has(first.masked) || (shell === 'powershell' && first.masked === '.');
+    if (lead || ASSIGNMENT_WORD.test(first.masked)) { rest = rest.slice(1); continue; }
+    const name = commandName(first.raw, shell);
+    if (!Object.hasOwn(SHELL_WRAPPERS, name)) return { name, args: rest.slice(1) };
+    rest = afterWrapper(rest.slice(1), SHELL_WRAPPERS[name], shell);
+    if (!rest) return null;
+  }
+  return null;
+}
+
+// The words after a wrapper's own options and operands; null when the wrapper only prints (`command -v`).
+function afterWrapper(words, wrapper, shell) {
+  let rest = words;
+  while (rest.length > 0) {
+    const opt = unquotedWord(rest[0].raw, shell);
+    if (opt === '--') return wrapperOperands(rest.slice(1), wrapper);
+    if (!opt.startsWith('-')) break;
+    if (wrapper.printers?.includes(opt)) return null;
+    const split = splitString(opt, rest[1], shell);
+    if (wrapper.assignments && split) { rest = [...split.words, ...rest.slice(split.used)]; continue; }
+    rest = rest.slice(wrapper.values.includes(opt) ? 2 : 1);
+  }
+  return wrapperOperands(rest, wrapper);
+}
+
+function wrapperOperands(words, wrapper) {
+  let rest = words;
+  if (wrapper.assignments) while (rest.length > 0 && ASSIGNMENT_WORD.test(rest[0].masked)) rest = rest.slice(1);
+  return wrapper.operand ? rest.slice(1) : rest;
+}
+
+// env -S: the value, after quote removal, is split at blanks and its words stand in front of the rest.
+function splitString(opt, next, shell) {
+  let value = null;
+  let used = 1;
+  if (opt === '-S' || opt === '--split-string') { value = next ? unquotedWord(next.raw, shell) : ''; used = 2; }
+  else if (opt.startsWith('--split-string=')) value = opt.slice('--split-string='.length);
+  else if (/^-S./.test(opt)) value = opt.slice(2);
+  if (value === null) return null;
+  const words = value.split(/[ \t]+/).filter(Boolean).map((w) => ({ raw: w, masked: w }));
+  return { words, used };
+}
+
+// Quotes and the call's own shell escape removed: `\` under posix, the backtick under powershell.
+function unquotedWord(raw, shell) {
+  const esc = shell === 'powershell' ? '`' : '\\';
+  let out = '';
+  let quote = '';
+  for (let i = 0; i < raw.length; i += 1) {
+    const ch = raw[i];
+    if (quote === "'") { if (ch === "'") quote = ''; else out += ch; continue; }
+    if (ch === esc && i + 1 < raw.length) { out += raw[i + 1]; i += 1; continue; }
+    if (quote === '"') { if (ch === '"') quote = ''; else out += ch; continue; }
+    if (ch === "'" || ch === '"') quote = ch;
+    else if (!(shell === 'posix' && ch === '$' && (raw[i + 1] === "'" || raw[i + 1] === '"'))) out += ch;
+  }
+  return out;
+}
+
+function commandName(raw, shell) {
+  const base = unquotedWord(raw, shell).split(/[\\/]/).pop().toLowerCase();
+  return base.endsWith('.exe') ? base.slice(0, -4) : base;
+}
+
+// Step 5: a pipe into it, or (posix) an input redirect on descriptor 0 that does not hand the terminal back.
+const TERMINAL_INPUT = /^(\/dev\/(tty|stdin|fd\/0|pts\/.*)|\/proc\/self\/fd\/0)$/;
+function hasOwnInput(segment, shell) {
+  if (segment.piped) return true;
+  if (shell === 'powershell') return false;
+  return segment.redirs.some(({ fd, op, target }) => {
+    if (fd !== '' && fd !== '0') return false;
+    if (op === '<&') return target === '-';
+    if (op === '<<' || op === '<<-' || op === '<<<') return true;
+    return (op === '<' || op === '<>') && !TERMINAL_INPUT.test(target);
+  });
+}
+
+// ── The families (spec step 5 table) ──
+const POSIX_SHELL_NAMES = ['sh', 'bash', 'dash', 'zsh', 'ksh', 'mksh', 'ash', 'fish', 'csh', 'tcsh'];
+// python with no suffix, 2, 3 or 3.N, written as a pattern: the repository names that interpreter command
+// literally in two files only (FEAT-021, tests/tools/repo-invariants.test.js).
+const PYTHON_NAME = /^(python([23]|3\.[0-9]+)?|py|pypy3?|ipython)$/;
+const INFO_OPTIONS = ['-v', '--version', '-h', '--help'];
+const INLINE_VALUE_LETTERS = { perl: '0CdDiImMVx', ruby: '0CEFiIKrTWx', lua: '' };
+
+const posixShellFamily = (name) => ({
+  isOption: (a) => a.length > 1 && /^[-+]/.test(a),
+  command: (a) => /^-[A-Za-z]*c[A-Za-z]*$/.test(a) || ['--command', '--version', '--help'].includes(a) || a.startsWith('--command='),
+  stay: (a) => /^-[A-Za-z]*[is][A-Za-z]*$/.test(a) || a === '--interactive' ||
+    (name === 'fish' && (a === '-C' || a === '--init-command' || a.startsWith('--init-command='))),
+  takesValue: (a) => ['--rcfile', '--init-file'].includes(a) || /^[-+][A-Za-z]*[oO]$/.test(a),
+  stayYieldsToCommand: true,
+});
+
+const pythonFamily = (name) => ({
+  isOption: (a) => a.length > 1 && a.startsWith('-'),
+  command: (a) => /^-[cm]/.test(a) || ['-V', '-VV', '--version', '-h', '--help'].includes(a) ||
+    (name === 'py' && ['-0', '-0p', '--list', '--list-paths'].includes(a)),
+  stay: (a) => a === '-i',
+  takesValue: (a) => ['-W', '-X', '--check-hash-based-pycs'].includes(a),
+});
+
+const NODE_VALUES = ['-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file'];
+const nodeFamily = () => ({
+  isOption: (a) => a.length > 1 && a.startsWith('-'),
+  command: (a) => ['-e', '--eval', '-p', '--print', '--test', '--run', ...INFO_OPTIONS].includes(a) ||
+    /^--(eval|print|run)=/.test(a) || /^-[a-z]*[ep][a-z]*$/.test(a),
+  stay: (a) => a === '-i' || a === '--interactive',
+  takesValue: (a) => NODE_VALUES.includes(a),
+});
+
+const replFamily = (noOperandOpens, info) => ({
+  isOption: (a) => a.startsWith('-'),
+  command: (a) => info.includes(a),
+  stay: () => false,
+  takesValue: () => false,
+  operandOpens: (s) => s === 'repl',
+  noOperandOpens,
+});
+
+function inlineCode(a, name) {
+  if (!/^-[^-]/.test(a)) return false;
+  for (const ch of a.slice(1)) {
+    if (ch === 'e' || (name === 'perl' && ch === 'E')) return true;
+    if (INLINE_VALUE_LETTERS[name].includes(ch)) return false;
+  }
+  return false;
+}
+
+const inlineFamily = (name) => ({
+  isOption: (a) => a.length > 1 && a.startsWith('-'),
+  command: (a) => INFO_OPTIONS.includes(a) || (name === 'perl' && a.startsWith('-V')) || inlineCode(a, name),
+  stay: (a) => name === 'lua' && a === '-i',
+  takesValue: () => false,
+});
+
+const phpFamily = () => ({
+  isOption: (a) => a.length > 1 && a.startsWith('-'),
+  command: (a) => ['-r', '-m', '-i', '--ini', ...INFO_OPTIONS].includes(a),
+  stay: (a) => a === '-a',
+  takesValue: () => false,
+});
+
+const irbFamily = () => ({
+  isOption: (a) => a.startsWith('-'),
+  command: (a) => ['-v', '--version', '--help'].includes(a),
+  stay: () => false,
+  takesValue: () => false,
+  operandOpens: () => true,
+});
+
+const cmdFamily = () => ({
+  isOption: (a) => a.startsWith('/'),
+  command: (a) => /^\/c/i.test(a) || a === '/?',
+  stay: (a) => /^\/k/i.test(a),
+  takesValue: () => false,
+});
+
+// PowerShell takes a parameter by any unambiguous prefix, case-insensitively.
+const PWSH_VALUES = ['executionpolicy', 'workingdirectory', 'windowstyle', 'inputformat', 'outputformat',
+  'configurationname', 'configurationfile', 'settingsfile', 'custompipename'];
+const PWSH_VALUE_ALIASES = ['ep', 'ex', 'wd', 'w', 'if', 'of', 'o'];
+const pwshParam = (a) => (/^-[A-Za-z]/.test(a) ? a.slice(1).toLowerCase() : '');
+const pwshPrefix = (p, full, min) => p.length >= min && full.startsWith(p);
+const pwshRuns = (p) => p === 'c' || pwshPrefix(p, 'command', 3) || p === 'f' || pwshPrefix(p, 'file', 2) ||
+  p === 'e' || p === 'ec' || pwshPrefix(p, 'encodedcommand', 2);
+const pwshFamily = () => ({
+  isOption: (a) => a.startsWith('-') || a === '/?',
+  command: (a, next) => a === '/?' || a === '-?' || pwshPrefix(pwshParam(a), 'version', 1) ||
+    pwshPrefix(pwshParam(a), 'help', 1) || (pwshRuns(pwshParam(a)) && next !== '-'),
+  stay: (a, next) => pwshPrefix(pwshParam(a), 'noexit', 3) || (pwshRuns(pwshParam(a)) && next === '-'),
+  takesValue: (a) => pwshRuns(pwshParam(a)) || PWSH_VALUE_ALIASES.includes(pwshParam(a)) ||
+    PWSH_VALUES.some((full) => pwshPrefix(pwshParam(a), full, 3)),
+});
+
+function interpreterFamily(name) {
+  if (POSIX_SHELL_NAMES.includes(name)) return posixShellFamily(name);
+  if (PYTHON_NAME.test(name)) return pythonFamily(name);
+  if (name === 'node' || name === 'nodejs') return nodeFamily();
+  if (name === 'deno') return replFamily(true, ['--version', '-V', '--help', '-h']);
+  if (name === 'bun') return replFamily(false, []);
+  if (name === 'perl' || name === 'ruby' || name === 'lua') return inlineFamily(name);
+  if (name === 'php') return phpFamily();
+  if (name === 'irb') return irbFamily();
+  if (name === 'pwsh' || name === 'powershell') return pwshFamily();
+  if (name === 'cmd') return cmdFamily();
+  return null;
+}
+
+// Options are read up to the first command or info option, the first operand, or `--`.
+function opensInterpreter(family, args) {
+  let stay = false;
+  let ran = false;
+  let operand = null;
+  for (let i = 0; i < args.length; i += 1) {
+    const a = args[i];
+    if (a === '--') { operand = args[i + 1] ?? null; break; }
+    if (!family.isOption(a)) { operand = a; break; }
+    if (family.command(a, args[i + 1])) { ran = true; break; }
+    if (family.stay(a, args[i + 1])) stay = true;
+    if (family.takesValue(a)) i += 1;
+  }
+  if (stay && !(ran && family.stayYieldsToCommand)) return true;
+  if (ran) return false;
+  if (operand === null) return family.noOperandOpens ?? true;
+  return (family.operandOpens ?? ((s) => s === '-'))(operand);
+}
+
 const DISPATCH = {
   Read: [guard4BlockedRead, guard1LargeRead],
   Write: [guard2DuplicateWrite],
@@ -1422,16 +1911,20 @@
 
 // FEAT-089: for a conductor role on Codex the mask runs first, for every tool, so a tool with no guard of its own
 // (an MCP tool, view_image) is denied too. Without the field the table is read exactly as before.
+// BUG-129: a Bash call from Codex also gets the interactive-shell check, after Guard 7 and before Guard 3's scan.
+// Only there, so the other harnesses' table, and the guards their flow events list as passed, stay as they were.
+const CODEX_BASH = [guard7RoleShell, guard3InteractiveShell, guard3BashScan];
 function guardsFor(name, payload) {
-  if (!codexRole(payload)) return DISPATCH[name];
-  return [guard7ToolMask, ...(Object.hasOwn(DISPATCH, name) ? DISPATCH[name] : [])];
+  const table = name === 'Bash' && conductorShell(payload) ? CODEX_BASH : DISPATCH[name];
+  if (!codexRole(payload)) return table;
+  return [guard7ToolMask, ...(Object.hasOwn(DISPATCH, name) ? table : [])];
 }
 
 // ── Flow events (FEAT-044) ────────────────────────────────────────────────────
 // The guard numbers the flow log records. flow-status.mjs carries the same numbers in its
 // lane table, and tests/installer/flow-status.test.js fails when the two drift.
 const GUARD_NUMBER = new Map([
-  [guard1LargeRead, 1], [guard2DuplicateWrite, 2], [guard3BashScan, 3], [guard4BlockedRead, 4],
+  [guard1LargeRead, 1], [guard2DuplicateWrite, 2], [guard3BashScan, 3], [guard3InteractiveShell, 3], [guard4BlockedRead, 4],
   [guard5BandScope, 5], [guard6OrchestratorRun, 6], [guard7RoleShell, 7], [guard7ToolMask, 7],
 ]);
 // About 500 events at the capped line length (D7). Size rather than a line count, because
```

## Appendix B: the tests

### B.1 `tests/fixtures/codex-payloads.js` (T-001)

```diff
--- a/tests/fixtures/codex-payloads.js
+++ b/tests/fixtures/codex-payloads.js
@@ -131,6 +131,38 @@
   writeLines(dir, 'node_modules/x/index.js', 3);
 };
 
+// [BUG-129] Assembled: the repository names this interpreter command literally in two files only (FEAT-021,
+// tests/tools/repo-invariants.test.js), and here it is a command string handed to the guard, never run.
+export const PY3 = ['python', '3'].join('');
+
+// [BUG-129] An interactive shell or interpreter on Codex, denied with INTERACTIVE_SHELL: the spec's AC1, AC2 and the
+// denied rows of AC4. The live suite runs them as well, each on the leg its shell names.
+const interactiveRow = ([id, shell, command, title = command]) => ({ id, title, shell, command, setup: writeShellFiles, expect: 'INTERACTIVE_SHELL' });
+const INTERACTIVE_ROWS = [
+  ['I1', 'posix', 'sh'], ['I2', 'posix', 'bash'], ['I3', 'posix', 'bash -i'], ['I4', 'posix', 'bash -l'], ['I5', 'posix', 'zsh'],
+  ['I6', 'posix', 'python'], ['I7', 'posix', PY3], ['I8', 'posix', 'python -i script.py'], ['I9', 'posix', 'node'],
+  ['I10', 'posix', 'node -i'], ['I11', 'posix', 'irb'], ['I12', 'posix', 'deno'], ['I13', 'posix', 'deno repl'], ['I14', 'posix', 'bun repl'],
+  ['I15', 'powershell', 'pwsh'], ['I16', 'powershell', 'powershell -NoLogo'], ['I17', 'powershell', 'pwsh -NoExit -Command x'],
+  ['I18', 'powershell', 'cmd'], ['I19', 'powershell', 'cmd /k dir'], ['I20', 'powershell', 'cmd /K dir'], ['I21', 'powershell', '& python'],
+  ['I22', 'powershell', 'python.exe'], ['I23', 'powershell', 'C:\\Tools\\node.exe'],
+  ['I24', 'powershell', "& 'C:\\Program Files\\nodejs\\node.exe'"],
+  ['I25', 'powershell', 'dir C:\\x\\\nbash', 'a line ending in a backslash, then bash on the next line'],
+  ['I26', 'posix', 'cd app && bash'], ['I27', 'posix', '(cd app && bash)'], ['I28', 'posix', 'true; python'], ['I29', 'posix', '(sh)'],
+  ['I30', 'posix', '{ bash; }'], ['I31', 'posix', 'x=$(sh)'], ['I32', 'posix', 'if true; then node; fi'], ['I33', 'posix', 'x=($(sh))'],
+  ['I34', 'posix', 'env FOO=1 bash'], ['I35', 'posix', 'exec sh'], ['I36', 'posix', 'nohup python &'], ['I37', 'posix', 'timeout 60 node'],
+  ['I38', 'posix', 'timeout -s KILL 60 node'], ['I39', 'posix', 'sudo -u x bash'], ['I40', 'posix', 'nice -n 5 sh'],
+  ['I41', 'posix', 'env -u HOME bash'], ['I42', 'posix', "env -S 'bash -i'"], ['I43', 'posix', '/usr/bin/env bash'],
+  ['I44', 'posix', '"exec" sh'], ['I45', 'posix', '\\exec sh'], ['I46', 'posix', '/usr/bin/nohup python'],
+  ['I47', 'posix', 'sh < /dev/tty'], ['I48', 'posix', 'bash < /dev/stdin'], ['I49', 'posix', 'sh 0</dev/fd/0'],
+  ['I50', 'posix', 'python - < /dev/pts/0'], ['I51', 'posix', 'bash <&0'],
+  ['I52', 'posix', 'bash 2>&1'], ['I53', 'posix', 'sh > out.log'], ['I54', 'posix', 'python >log'], ['I55', 'posix', 'node &>log'],
+  ['I56', 'posix', '2>/dev/null sh'], ['I57', 'posix', '>x sh'], ['I58', 'posix', 'bash 3<file'],
+  ['I59', 'powershell', 'pwsh 2>&1'], ['I60', 'powershell', 'pwsh *> log'],
+  ['I61', 'posix', 'x="$(bash)"'], ['I62', 'posix', ': "$(sh)"'], ['I63', 'posix', 'echo "`python`"'], ['I64', 'posix', 'echo "${X:-$(sh)}"'],
+  ['I65', 'posix', 'cat <<EOF\n$(bash)\nEOF', 'a heredoc with an unquoted delimiter whose body runs $(bash)'],
+  ['I66', 'powershell', '"$(pwsh)"'],
+].map(interactiveRow);
+
 // FEAT-090: the measured shell rows. `shell` is the shell the adapter is told it runs in, `command`
 // the Bash call, `expect` text the denial must contain, `ids` the Guard 3 pattern ids it names.
 // [FEAT-091]'s live suite runs these rows too.
@@ -144,6 +176,7 @@
   { id: 'W4', title: 'a recursive listing piped into Get-Content', shell: 'powershell', command: 'Get-ChildItem -Recurse | Get-Content', setup: writeShellFiles, expect: 'BASH SCAN BLOCKED', ids: ['PS2'] },
   { id: 'W5', title: 'Get-Content over a computed listing', shell: 'powershell', command: 'Get-Content (Get-ChildItem -Recurse -Filter *.js)', setup: writeShellFiles, expect: 'BASH SCAN BLOCKED', ids: ['PS3'] },
   { id: 'W6', title: 'PowerShell inside PowerShell', shell: 'powershell', command: 'powershell -Command "Get-Content *.log"', setup: writeShellFiles, expect: 'BASH SCAN BLOCKED', ids: ['PS4'] },
+  ...INTERACTIVE_ROWS,
 ];
 
 // ---- FEAT-089: the band agents on Codex ----
```

### B.2 `tests/hooks/codex-guard.test.js` (T-002)

```diff
--- a/tests/hooks/codex-guard.test.js
+++ b/tests/hooks/codex-guard.test.js
@@ -7,7 +7,7 @@
 import { CORPUS, DIALECT, POWERSHELL } from '../fixtures/guard3-corpus.js';
 import {
   ROOT_SESSION, CODEX_ASK_LINE, ROWS, SHELL_ROWS, codexCall, asSubagent, applyPatch, patchText, writeRunFile, writeLines, writeProfile,
-  READ_ROWS, ONLY_READ_ROWS, ALLOWANCE_ROWS, MASK_ROWS, PROXY_ROWS, NO_SHELL_TEXT, writeRoleFiles, roleCall, writeEnvelope,
+  READ_ROWS, ONLY_READ_ROWS, ALLOWANCE_ROWS, MASK_ROWS, PROXY_ROWS, NO_SHELL_TEXT, writeRoleFiles, roleCall, writeEnvelope, PY3,
 } from '../fixtures/codex-payloads.js';
 import { spawnWatched } from '../helpers/spawn-watch.js';
 
@@ -583,7 +583,9 @@
     expect(res.decision).toBe('deny');
     expect(res.reason).toContain(row.expect);
     for (const id of row.ids ?? []) expect(res.reason).toMatch(idsPattern(id));
-    const form = row.shell === 'powershell' ? 'Bounded alternatives in this shell: 1. Select-String' : row.id === 'S3' ? 'ls ' : 'sed -n';
+    // An INTERACTIVE_SHELL denial names its own remedy, not a read alternative [BUG-129].
+    const form = row.expect === 'INTERACTIVE_SHELL' ? 'Pass a script or an inline command'
+      : row.shell === 'powershell' ? 'Bounded alternatives in this shell: 1. Select-String' : row.id === 'S3' ? 'ls ' : 'sed -n';
     expect(res.reason).toContain(form);
     expect(res.reason).not.toMatch(/Grep|Glob|Read with/);
   });
@@ -903,6 +905,153 @@
   });
 });
 
+// ---- BUG-129: an interactive shell or interpreter on Codex ----
+// The denied rows of the spec's AC1, AC2 and AC4 are in SHELL_ROWS above. These are the rest: the rows that stay
+// allowed, each with the verdict Guard 3 gives it today; the option and wrapper rows of AC5; and AC6 to AC9.
+const INTERACTIVE = 'INTERACTIVE_SHELL';
+const STILL_ALLOWED = [
+  // Alternative paths, "Allowed" (AC3).
+  ['posix', 'bash build.sh'], ['posix', "bash -c 'make test'"], ['posix', 'sh -ec "make"'], ['posix', 'node app.js'],
+  ['posix', 'node --test'], ['posix', 'python -m pytest'], ['posix', `${PY3} -c 'print(1)'`],
+  ['powershell', 'pwsh -NoProfile -Command Get-Date'], ['powershell', 'cmd /c dir'], ['powershell', 'cmd /C dir'],
+  ['posix', 'python --version'], ['posix', 'deno run x.ts'], ['posix', 'bun'], ['posix', 'bun test'],
+  // Info options and inline code.
+  ['posix', 'deno --version'], ['posix', 'php -m'], ['posix', `${PY3} -VV`], ['posix', 'perl -V'], ['posix', 'py --list'],
+  ['posix', 'irb --version'], ['posix', 'perl -MJSON::PP -e1'], ['posix', "perl -ne 'print' file.txt"], ['posix', 'node -pe 1'],
+  // Not commands (step 2c).
+  ['posix', 'case "$x" in bash) echo a;; zsh) echo b;; esac'], ['posix', 'case "$x" in (bash) echo a;; esac'],
+  ['posix', 'case $x in sh|bash) echo a;; esac'], ['posix', 'shells=(bash)'], ['posix', 'list+=(sh zsh)'],
+  ['posix', `python() { ${PY3} "$@"; }`],
+  // Input in the same command; bash <<< 'echo hi' is Guard 3's MALFORMED denial today, and stays that.
+  ['posix', 'echo ls | sh'], ['posix', 'sh < script.sh'], ['posix', "python - <<'EOF'\nprint(1)\nEOF"],
+  ['posix', "bash <<< 'echo hi'", 'Malformed shell syntax'], ['posix', 'bash <&-'], ['powershell', "'1+1' | pwsh -Command -"],
+  // Known limit: a pipe or substitution whose source reads later input.
+  ['posix', 'cat | sh'], ['posix', 'cat - | python -'], ['posix', 'sh < <(cat)'], ['posix', 'tee /dev/null | bash'],
+  // Chains: the inner text of an inline command is literal.
+  ['posix', "bash -c 'sh'"],
+  // Wrappers, and the known limit of wrappers outside step 3's table.
+  ['posix', 'env FOO=1 bash x.sh'], ['posix', 'command -v bash'], ['posix', 'setsid sh'], ['posix', 'stdbuf -o0 bash'],
+  ['posix', 'busybox sh'], ['posix', 'doas bash'], ['posix', 'xargs -0 python'], ['posix', 'sudo -s'], ['posix', 'sudo -i'],
+  // Redirections.
+  ['posix', 'bash build.sh 2>&1'], ['posix', '< script.sh sh'], ['posix', 'sh 0< script.sh'], ['powershell', 'pwsh -File x.ps1 2>&1'],
+  // Literal text.
+  ['posix', 'cat <<EOF\nbash\nEOF'], ['posix', "cat <<'EOF'\n$(bash)\nEOF"], ['posix', 'echo "python"'], ['posix', "echo '$(sh)'"],
+  ['posix', 'echo "\\$(sh)"'], ['posix', 'echo "$(date)"'], ['powershell', "'$(pwsh)'"],
+  // PowerShell on Windows.
+  ['powershell', 'pwsh -File x.ps1'], ['powershell', 'cmd /c ver'], ['powershell', 'cmd /C ver'], ['powershell', 'C:\\Tools\\node.exe app.js'],
+  // A command word or target built from an expansion; a comment; a substitution inside an argument.
+  ['posix', '$SHELL'], ['posix', '"$(which bash)"'], ['posix', 'sh < "$TTY"'], ['posix', 'echo ok # then; bash'], ['posix', 'echo $(date) node'],
+  // AC5 and the POSIX shells' row: a command option wins over -i, and a script after a value is still a script.
+  ['posix', 'bash -eo pipefail build.sh'], ['posix', "bash -ic 'make'"],
+];
+
+const INTERACTIVE_ALSO = [
+  // AC5: an option's value is not a script, nor a command word.
+  ['posix', 'bash -o posix'], ['posix', 'python -W ignore'], ['posix', 'timeout -k 5 60 node'], ['posix', 'env -C /tmp sh'],
+  ['posix', 'bash -eo pipefail'], ['posix', 'sh -euo posix'], ['posix', 'bash +o posix'], ['posix', 'bash -O extglob'],
+  ['posix', 'bash +O extglob'], ['posix', 'bash --rcfile x'], ['posix', 'bash --init-file x'], ['posix', 'python -X dev'],
+  ['posix', 'python --check-hash-based-pycs always'], ['posix', 'node -r x'], ['posix', 'node --require x'], ['posix', 'node --import x'],
+  ['posix', 'node --loader x'], ['posix', 'node --experimental-loader x'], ['posix', 'node --env-file .env'],
+  ['powershell', 'pwsh -ExecutionPolicy Bypass'], ['powershell', 'pwsh -ep Bypass'], ['powershell', 'pwsh -WorkingDirectory C:\\x'],
+  ['powershell', 'pwsh -wd C:\\x'], ['powershell', 'pwsh -WindowStyle Hidden'], ['powershell', 'pwsh -InputFormat Text'],
+  ['powershell', 'pwsh -OutputFormat Text'], ['powershell', 'pwsh -ConfigurationName x'], ['powershell', 'pwsh -ConfigurationFile x'],
+  ['powershell', 'pwsh -SettingsFile x'], ['powershell', 'pwsh -CustomPipeName x'],
+  ['posix', 'env --unset HOME bash'], ['posix', 'env --chdir /tmp bash'], ['posix', 'exec -a x sh'], ['posix', 'nice --adjustment 5 sh'],
+  ['posix', 'timeout --signal KILL 60 node'], ['posix', 'timeout --kill-after 5 60 node'],
+  ...['--user x', '-g x', '--group x', '-C 3', '--close-from 3', '-D /tmp', '--chdir /tmp', '-R /x', '--chroot /x', '-T 5',
+    '--command-timeout 5', '-U x', '--other-user x', '-p x', '--prompt x', '-r x', '--role x', '-t x', '--type x']
+    .map((opt) => ['posix', `sudo ${opt} bash`]),
+  // Stay-interactive options, families with no operand, wrappers and their forms.
+  ['posix', 'bash -s x'], ['posix', 'fish -C x'], ['posix', 'lua -i'], ['posix', 'php -a'], ['posix', 'irb x.rb'], ['posix', 'perl'],
+  ['posix', 'ruby'], ['posix', 'php'], ['posix', 'lua'], ['posix', 'sudo -h bash'], ['posix', 'nice -10 bash'], ['posix', 'time -p bash'],
+  ['posix', 'command bash'], ['posix', 'builtin exec sh'], ['posix', 'exec -- bash'], ['posix', '/bin/sh -'], ['posix', 'sh 0<>/dev/tty'],
+  ['posix', 'echo <(sh)'], ['posix', 'x=`sh`'], ['posix', 'bash>log'], ['posix', 'sh<&0'], ['posix', 'env -i bash'],
+  ['powershell', 'pwsh -Command -'], ['powershell', 'pwsh -File -'], ['powershell', '`bash'], ['powershell', 'pwsh -noe -c x'],
+  ['powershell', 'PWSH'], ['powershell', 'cmd.exe'], ['powershell', '(pwsh)'], ['powershell', '$(python)'],
+];
+
+// What a payload without conductor_shell gets: the other harnesses' view (AC6).
+const NO_FIELD = ['sh', 'bash -i', 'python', 'node', 'pwsh', 'cmd', 'irb', 'cd app && bash', 'x=$(sh)', 'bash 2>&1'];
+
+describe('Codex adapter: an interactive shell or interpreter (BUG-129)', () => {
+  let dir;
+  beforeAll(() => { dir = scaffold(); });
+
+  it.each(STILL_ALLOWED.map(([shell, command, today]) => [`${shell}: ${command}`, shell, command, today]))(
+    '%s keeps the verdict Guard 3 gives it today (AC3, AC4)', (_label, shell, command, today) => {
+      const res = shellVerdict(dir, command, shell);
+      expect(res.reason ?? '').not.toContain(INTERACTIVE);
+      if (!today) return expect(res.decision, res.reason).toBe('allow');
+      expect(res.decision).toBe('deny');
+      expect(res.reason).toContain(today);
+    });
+
+  it.each(INTERACTIVE_ALSO.map(([shell, command]) => [`${shell}: ${command}`, shell, command]))(
+    '%s is denied with INTERACTIVE_SHELL (AC5)', (_label, shell, command) => {
+      const res = shellVerdict(dir, command, shell);
+      expect(res.decision).toBe('deny');
+      expect(res.reason).toContain(`Guard 3: ${INTERACTIVE}:`);
+      expect(res.reason).not.toContain(CODEX_ASK_LINE);
+    });
+
+  it.each(NO_FIELD)('without conductor_shell, %s is allowed as today (AC6)', (command) => {
+    const out = claudeStdout(dir, JSON.stringify({ cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }));
+    expect(out).not.toContain('permissionDecision');
+  });
+
+  it('lean: sh is denied by the guard itself, not by the adapter turning an ask into a block (AC7)', () => {
+    const lean = scaffold();
+    writeProfile(lean, 'lean');
+    const res = shellVerdict(lean, 'sh', 'posix');
+    expect(res.decision).toBe('deny');
+    expect(res.reason).toContain(INTERACTIVE);
+    expect(res.reason).not.toContain(CODEX_ASK_LINE);
+  });
+
+  it('CC_GUARD3_WARN: sh is still denied by the guard itself (AC7)', () => {
+    const res = shellVerdict(dir, 'sh', 'posix', { CC_GUARD3_WARN: '1' });
+    expect(res.decision).toBe('deny');
+    expect(res.reason).toContain(INTERACTIVE);
+    expect(res.reason).not.toContain(CODEX_ASK_LINE);
+  });
+
+  it("CC_GUARD3_WARN: the check runs before Guard 3's scan, whose ask does not outrank it (D5)", () => {
+    const res = shellVerdict(dir, 'cat *.md; bash', 'posix', { CC_GUARD3_WARN: '1' });
+    expect(res.decision).toBe('deny');
+    expect(res.reason).toContain(INTERACTIVE);
+    expect(res.reason).not.toContain('BASH SCAN BLOCKED');
+  });
+
+  it('a role without a shell calling sh is answered by Guard 7 first (AC8)', () => {
+    const role = roleProject();
+    const res = forcedDecision(role, auditBash(role, 'sh'), 'linux');
+    expect(res.decision).toBe('deny');
+    expect(res.reason).toContain('ROLE_SHELL_DENIED');
+    expect(res.reason).not.toContain(INTERACTIVE);
+  });
+
+  it('the flow log records the deny as Guard 3 with its code (AC9)', () => {
+    const flow = scaffold();
+    forced(flow, bashCall(flow, 'sh'), 'linux', { CC_FLOW_OFF: '' });
+    const events = readFileSync(join(flow, '.claude', '.flow-events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
+    expect(events[events.length - 1]).toMatchObject({ tool: 'Bash', verdict: 'deny', guard: 3, code: INTERACTIVE, target: 'sh', passed: [7] });
+  });
+
+  it("an unclosed quote is left to Guard 3's MALFORMED denial", () => {
+    const res = shellVerdict(dir, 'sh; echo "', 'posix');
+    expect(res.decision).toBe('deny');
+    expect(res.reason).toContain('Malformed shell syntax');
+    expect(res.reason).not.toContain(INTERACTIVE);
+  });
+
+  it("a command over Guard 3's length limit is left to its MAX_LENGTH denial", () => {
+    const res = shellVerdict(dir, `sh # ${'x'.repeat(9000)}`, 'posix');
+    expect(res.decision).toBe('deny');
+    expect(res.reason).toContain('maximum scan length');
+    expect(res.reason).not.toContain(INTERACTIVE);
+  });
+});
+
 // ---- FEAT-089: the band agents on Codex ----
 // Every row runs the shipped adapter and the real guard, with the shell forced as the FEAT-090 rows do.
 // [FEAT-091]'s live suite runs the same rows against real Codex.
```

### B.3 `tests/hooks/guard3-powershell.test.js` (T-003)

```diff
--- a/tests/hooks/guard3-powershell.test.js
+++ b/tests/hooks/guard3-powershell.test.js
@@ -56,6 +56,9 @@
 const MALFORMED = 'Malformed shell syntax (unclosed quote)';
 const idsOf = (reason) => (/Pattern ids: ([^.]*)\./.exec(reason)?.[1] ?? '').split(' ').filter(Boolean);
 const unixRows = [...CORPUS, ...DIALECT].filter((r) => (r.toolName ?? 'Bash') === 'Bash');
+// [BUG-129] Allow rows of the Unix corpus that open an interpreter with no input of its own under powershell, where a
+// heredoc is not input (PowerShell has none), so the interactive-shell check denies them there.
+const INTERACTIVE_UNDER_POWERSHELL = ['heredoc: python reader, bracket body'];
 
 describe('Guard 3 PowerShell corpus (FEAT-090, AC7)', () => {
   it.each(POWERSHELL.map((r) => [r.label, r]))('%s', (_label, row) => {
@@ -84,7 +87,10 @@
   it.each(unixRows.map((r) => [r.label, r]))('powershell: %s', (_label, row) => {
     const { decision } = runGuard({ command: row.command, allowlist: row.allowlist, shell: 'powershell' });
     const flip = POWERSHELL_FLIPS.find((f) => f.label === row.label);
-    if (flip) {
+    if (INTERACTIVE_UNDER_POWERSHELL.includes(row.label)) {
+      expect(decision.permissionDecision).toBe('deny');
+      expect(decision.permissionDecisionReason).toContain('Guard 3: INTERACTIVE_SHELL:');
+    } else if (flip) {
       expect(decision.permissionDecision).toBe('deny');
       if (flip.malformed) expect(decision.permissionDecisionReason).toContain(MALFORMED);
       else expect(idsOf(decision.permissionDecisionReason)).toContain(flip.id);
@@ -92,6 +98,13 @@
     else expect(decision.permissionDecision).toBe('deny');
   });
 
+  it('the interactive list names allow rows of the Unix corpus, none of them a flip', () => {
+    for (const label of INTERACTIVE_UNDER_POWERSHELL) {
+      expect(unixRows.filter((r) => r.label === label && r.verdict === 'allow')).toHaveLength(1);
+      expect(POWERSHELL_FLIPS.some((f) => f.label === label)).toBe(false);
+    }
+  });
+
   it('the flip table names allow rows of the Unix corpus', () => {
     for (const flip of POWERSHELL_FLIPS) {
       const rows = unixRows.filter((r) => r.label === flip.label);
```

### B.4 `tests/hooks/opencode-guard.test.js` (T-004)

```diff
--- a/tests/hooks/opencode-guard.test.js
+++ b/tests/hooks/opencode-guard.test.js
@@ -532,3 +532,11 @@
     expect(payloads(dir)).toEqual([]);
   });
 });
+
+// [BUG-129] The interactive-shell check runs only for a payload carrying conductor_shell, which only the Codex adapter adds.
+describe('OpenCode plugin: an interactive shell or interpreter is allowed as before (BUG-129, AC6)', () => {
+  const commands = ['sh', 'bash -i', 'python', 'node', 'pwsh', 'cmd', 'irb', 'cd app && bash', 'x=$(sh)', 'bash 2>&1'];
+  it.each(commands)('%s', async (command) => {
+    expect(await call(project, 'bash', { command, description: 'probe' })).toBe('');
+  });
+});
```

### B.5 `tests/hooks/antigravity-guard.test.js` (T-005)

```diff
--- a/tests/hooks/antigravity-guard.test.js
+++ b/tests/hooks/antigravity-guard.test.js
@@ -315,3 +315,11 @@
     expect(hook(dir, from(writeFile(dir, 'x.txt'), CHILD, paths.main))).toMatch(/could not identify .*not in its own folder/);
   });
 });
+
+// [BUG-129] The interactive-shell check runs only for a payload carrying conductor_shell, which only the Codex adapter adds.
+describe('Antigravity adapter: an interactive shell or interpreter is allowed as before (BUG-129, AC6)', () => {
+  const commands = ['sh', 'bash -i', 'python', 'node', 'pwsh', 'cmd', 'irb', 'cd app && bash', 'x=$(sh)', 'bash 2>&1'];
+  it.each(commands)('%s', (command) => {
+    expect(hook(project, runCommand(project, { CommandLine: command }))).toBe('');
+  });
+});
```

## Appendix C: the wiki

### C.1 `.github/wiki/pages/Harness-Support.md` (T-014)

```diff
--- a/.github/wiki/pages/Harness-Support.md
+++ b/.github/wiki/pages/Harness-Support.md
@@ -97,7 +97,7 @@
 |---|---|
 | Guard 1 (large reads) and Guard 4 (`node_modules`) | Codex reads files through the shell, so they judge a plain shell read of **one named file**: `cat`, `less`, `more`, `head`, `tail` and `sed -n 'A,Bp'`, or PowerShell's `Get-Content`, `gc`, `cat` and `type`. A range over 150 lines counts as a whole-file read. A skill's `SKILL.md` may be read whole. A pipe, a variable, a glob or several files leave the command to Guard 3 alone |
 | Guard 2 (overwrites) | Enforced on `apply_patch`, file by file. Blocked: adding a file that exists or moving onto one, a path that is absolute or outside the project, a patch that does not parse, and a patch with more than 100 file sections |
-| Guard 3 (mass dumps) | Enforced on every new shell command, with extra checks for PowerShell on Windows. A denial names that shell's bounded commands. See [Guards Reference](Guards-Reference) |
+| Guard 3 (mass dumps) | Enforced on every new shell command, with extra checks for PowerShell on Windows. A denial names that shell's bounded commands. It also blocks a command that opens an interactive shell or interpreter with no script, no inline command and no input of its own (`sh`, `bash -i`, `python`, `node`, `pwsh`, `cmd`), since what is typed into it later reaches no hook. See [Guards Reference](Guards-Reference) |
 | Guards 5, 6 and 7 (band roles, orchestrator run) | `spawn_agent` and Codex's message tools are judged as `Agent` and `SendMessage`. Only a `conductor-<role>` agent is a band role to the guard; an agent of your own named `docs` or `qa` is not |
 | `cc-*` commands | All 18, as skills: ask Codex to use `cc-spec`, `cc-plan` and so on. `cc-metrics` reads Codex's own session files and reports only the sessions started inside the project |
 | `cc-orchestrate` | Installed (`[FEAT-088]`). See [Running cc-orchestrate on Codex](#running-cc-orchestrate-on-codex) |
@@ -167,7 +167,7 @@
 Limits that come from Codex. Its documentation was read again on 2026-12-18, when the latest release was 0.179.0:
 
 - **Trusting the hooks is manual.** Without it nothing is enforced, and a change to `.codex/hooks.json` switches the changed hooks off until you approve them. Codex loads `.codex/hooks.json` and `.codex/agents/` only in a project you trust.
-- **Some tools never reach the hooks.** Hosted tools such as web search are outside them. Text sent to a command that is already running (`write_stdin`) is not checked again.
+- **Some tools never reach the hooks.** Hosted tools such as web search are outside them. Text sent to a command that is already running (`write_stdin`) is not checked again. Guard 3 narrows this gap and does not close it: it blocks a command that opens an interactive shell or interpreter, but these still accept later input: programs with their own way to run commands (`psql`, `vim`, a debugger, `ssh`, `su`, `script`, `tmux`), an interpreter outside the check's list, a pipe or substitution whose source passes on later input (`cat | sh`), a wrapper the check does not read (`setsid`, `stdbuf`, `busybox`, `doas`, `xargs`), `sudo -s` and `sudo -i` with no command, and a command word or redirect target built from an expansion (`$SHELL`).
 - **Hooks are a guardrail, not a security boundary.** Codex's [hooks documentation](https://developers.openai.com/codex/hooks) says so, and this project says the same about its guards.
 - **A hook cannot ask you.** Where a guard would ask in Claude Code, Codex blocks the call. This includes the `lean` profile.
 - **No sandbox per agent.** Subagents inherit the main session's sandbox and approvals.
```

### C.2 `.github/wiki/pages/Guards-Reference.md` (T-015)

```diff
--- a/.github/wiki/pages/Guards-Reference.md
+++ b/.github/wiki/pages/Guards-Reference.md
@@ -37,6 +37,7 @@
 |---|---|
 | **Fires on** | `Bash` |
 | **Enforces** | 12 mass content-dump patterns plus an obfuscation check, denied before execution. A command over 8192 characters, or one with an unclosed quote, is denied fail-closed |
+| **On Codex** | A command that opens an interactive shell or interpreter, one that would read its commands from later input because it has no script, no inline command and no input of its own in the same command, is denied with the reason code `INTERACTIVE_SHELL`: Codex sends text typed into a running command (`write_stdin`) to no hook. The `lean` profile and `CC_GUARD3_WARN` do not soften this denial, and the allowlist does not exempt it. [Known limits on Codex](Harness-Support#known-limits-on-codex) lists what still accepts later input |
 
 ### The patterns
 
```
