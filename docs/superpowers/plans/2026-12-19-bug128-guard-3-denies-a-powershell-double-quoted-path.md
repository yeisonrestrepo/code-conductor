# BUG-128: Guard 3 reads PowerShell quotes with PowerShell rules, implementation plan

**Goal:** under `conductor_shell: "powershell"`, Guard 3's unclosed-quote check and its masked text read quotes the
way PowerShell does (backtick escapes, `\` is literal, no `$'` or `$"` strings), so `Get-ChildItem "src\" -Name` is
allowed, a real unclosed string is still denied, and the PowerShell dump checks still see the right text. With no
field or with `posix`, nothing changes.

**Architecture:** `g3Scan` in `project-template/.claude/hooks/pre-tool-use.mjs` takes a third parameter, `shell`.
`guard3BashScan` reads `conductorShell(payload)` once and passes it to its `strip` and `mask` scans; `g3PsNested`
(PS4) scans its inner command with `'powershell'`. The file is copied byte for byte to
`.claude/hooks/pre-tool-use.mjs`. New rows in the `POWERSHELL` corpus, two malformed entries in `POWERSHELL_FLIPS`,
and small changes to `tests/hooks/guard3-powershell.test.js` and one source pin in `tests/hooks/guard3-port.test.js`.

**Tech stack:** Node ESM, vitest. Test command: `npm test`.

**Spec:** `docs/superpowers/specs/2026-12-19-bug128-guard-3-denies-a-powershell-double-quoted-path-design.md`
(approved by independent review, round 1; sha256 `19313305ad4b8ea98849a8e04ffeec32d68e58e559d4d44a801560f45bcb2494`).
Its choices (shell as a parameter, `mask` changing with `strip`, `glob` keeping bash rules, the reference and the deny
message untouched) are binding and are not repeated here.

## Global constraints

- Records are not touched: `VERSION`, the `package.json` and `package-lock.json` versions, `CHANGELOG.md`, the
  backlog, `.claude/memory/**`, and the README "Known limits" lines.
- No new dependency, no network, no workflow change, `tools/skip-baseline.json` unchanged (every new test runs on
  every leg; none uses `skipIf`).
- Protected surface touched: the two copies of the pre-tool-use hook, which stay byte-identical
  (`tests/installer/templates.test.js` asserts it). `tests/fixtures/guard3-reference.sh` is not touched. The installer
  is never run.
- No refactor of `g3Scan`: it is already over 30 lines and this item adds two. Comments say why. No em dashes in
  authored text.
- Write `.mjs` and `.js` edits with the Edit tool, never a `cat` heredoc.
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*` (`.gitignore:89`), so
  `git add -f` in Task 0 and `git add -u` after; every other path in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan.

1. **The scanner change**, exactly this and nothing else in `g3Scan` (verified on a scratch copy of the hook, see
   Decision 6):

   ```js
   function g3Scan(mode, input, shell) {
     const emit = mode === 'strip' || mode === 'mask';
     const ps = shell === 'powershell';
     const esc = ps ? '`' : '\\';
   ```

   In the `UNQUOTED` branch: `if (!ps && two === "$'")`, `else if (!ps && two === '$"')`, and
   `else if (ch === esc)` in place of `else if (ch === '\\')`. In the `DOUBLE_QUOTED || LOCALE_QUOTED` branch:
   `if (ch === esc)` in place of `if (ch === '\\')`. The `SINGLE_QUOTED`, `HEREDOC` and `ANSI_C_QUOTED` branches do
   not change (`ANSI_C_QUOTED` and `LOCALE_QUOTED` are unreachable when `ps` is true). With `shell` undefined or
   `'posix'`, `esc` is `'\\'` and both `$` guards are true, so the scanner is today's, character for character.
2. **The header comment** above `g3Scan` gains two lines saying why:
   `// Under conductor_shell "powershell" the backtick is the escape, "\" is a literal and "$'" opens no special`
   `// string, so a call's shell picks the reading; strip and mask must agree on where strings end. [BUG-128]`
3. **`guard3BashScan`** adds `const shell = conductorShell(payload);` directly above the `strip` scan, passes `shell`
   as the third argument of both `g3Scan('strip', …)` and `g3Scan('mask', chomped, shell)`, and its PowerShell branch
   reads `if (shell === 'powershell')`. The function goes from 28 to 29 lines.
4. **`g3PsNested`** calls `g3Scan('mask', inner, 'powershell')`. It runs only under `powershell`, so the literal is
   the shell it is already known to be.
5. **The source pin in `tests/hooks/guard3-port.test.js:121`** asserts the literal text of the `masked` line, which
   Decision 3 changes. It is updated to `const masked = g3Scan('mask', chomped, shell).result.split('\n').join(';');`.
   The pin's subject (the mask is built from the stripped string, before the newline join) is unchanged. The spec's
   System Impact does not list this file; it is a direct consequence of the line the spec changes and is the only
   source pin on a changed line (grep of `tests/` for every changed line).
6. **Prototype, measured** on a scratch copy of the hook with Decisions 1, 3 and 4 applied, run on Linux with
   `CC_FLOW_OFF=1`: every row of the spec's Measurements table came out as its "Prototype" column, including
   `cat "src\" *.md` denied with `P4 PS1`, and `Get-ChildItem "src\" -Name` with no field and with `posix` denied as
   malformed.
7. **How a row asks for the malformed reason.** A `POWERSHELL` row and a `POWERSHELL_FLIPS` entry carry
   `malformed: true`; the test then asserts the reason contains `Malformed shell syntax (unclosed quote)`. A flip
   entry has either `id` or `malformed`, never both.

## Tasks

### Task 0: the plan's own commit

- [X] [T-000] Commit this plan and its `.gitignore` leaf (the runner does it at the end of the plan session).
  - [X] [T-000-A] Modify `.gitignore`: add `!/docs/superpowers/plans/2026-12-19-bug128-guard-3-denies-a-powershell-double-quoted-path.md`
    in sorted position, after the `2026-12-18-issue538-session-id-conflict.md` plan leaf.
  - [X] [T-000-B] Stage: `git add -f docs/superpowers/plans/2026-12-19-bug128-guard-3-denies-a-powershell-double-quoted-path.md`
    and `git add -u .gitignore`.
  - [X] [T-000-C] Commit: `docs: plan Guard 3 reading PowerShell quotes under conductor_shell powershell [BUG-128]`.

### Task 1: tests first (red)

**Files:**
- Modify: `tests/fixtures/guard3-corpus.js`
- Test: `tests/hooks/guard3-powershell.test.js`
- Test: `tests/hooks/guard3-port.test.js`

Depends on: Task 0.

- [ ] [T-001] Modify `tests/fixtures/guard3-corpus.js`, `POWERSHELL`: add a block `// BUG-128: PowerShell quoting`
  at the end of the array, after the last "must stay allowed" row, with these twelve rows (label equal to the
  command unless given; JS literals shown):
  - [ ] [T-001-A] AC 1, verdict `allow`: `'Get-ChildItem "src\\" -Name'`, `'Test-Path "dist\\"'`,
    `'Set-Location "C:\\Users\\me\\app\\"; git status'`.
  - [ ] [T-001-B] AC 2, verdict `deny`, `malformed: true`: `'Get-ChildItem "src'` and `'Write-Output "x`'`
    (label `'Write-Output "x` (backtick before the end)'`).
  - [ ] [T-001-C] AC 3, verdict `allow`: `'Write-Output "a`"b"'`, `'Write-Output `"x'`, `'Write-Output "a""b"'`.
  - [ ] [T-001-D] AC 4, verdict `deny`: `'Get-ChildItem "src\\"; Get-Content *.log'` with `ids: ['PS1']`;
    `'Get-ChildItem "src\\"\nGet-Content *.log'` (label `'Get-ChildItem "src\\" newline Get-Content *.log'`) with
    `ids: ['PS1']`; `'cat "src\\" *.md'` with `ids: ['P4', 'PS1']`;
    `"powershell -Command \"Get-ChildItem 'src\\'; gc *.log\""` with `ids: ['PS4']`.
- [ ] [T-002] Modify `tests/fixtures/guard3-corpus.js`, `POWERSHELL_FLIPS`: add
  `{ label: 'single-quote: backslash then quote', malformed: true }` and
  `{ label: 'KNOWN-FP P5: escaped backtick inside a double-quoted grep pattern, pending [BUG-043]', malformed: true }`,
  and extend the comment above the array with one line: a backtick escapes and `'\''` is bash, so these two rows end
  inside a string under PowerShell and are denied as malformed [BUG-128].
- [ ] [T-003] Modify `tests/hooks/guard3-powershell.test.js`:
  - [ ] [T-003-A] Add `const MALFORMED = 'Malformed shell syntax (unclosed quote)';` next to the other constants.
  - [ ] [T-003-B] In the `POWERSHELL` corpus test, after the `ids` loop: `if (row.malformed) expect(reason).toContain(MALFORMED);`.
  - [ ] [T-003-C] In the `powershell: %s` flip test, inside `if (flip)`: keep the deny assertion, then
    `if (flip.malformed) expect(decision.permissionDecisionReason).toContain(MALFORMED);` else the existing
    `idsOf(…)` assertion on `flip.id`.
  - [ ] [T-003-D] Add a `describe('Guard 3 reads PowerShell quotes only under powershell (BUG-128)')` with one
    `it.each` over the three AC 1 commands: for `shell` in `[undefined, 'posix']`, the decision is `deny` and the
    reason contains `MALFORMED` (AC 5).
- [ ] [T-004] Modify `tests/hooks/guard3-port.test.js:121`: the pinned line becomes
  `"const masked = g3Scan('mask', chomped, shell).result.split('\\n').join(';');"` (Decision 5).
- [ ] [T-005] Red run: `npx vitest run tests/hooks/guard3-powershell.test.js tests/hooks/guard3-port.test.js`.
  Predicted: 730 tests (715 today + 15), **11 failed, 719 passed**. The full match set of the filter:
  - fail (8 corpus rows, today denied as malformed): the three AC 1 rows, `Write-Output "a`"b"`,
    `Write-Output `"x`, both AC 4 PS1 rows, `cat "src\" *.md`;
  - fail (2 flip rows, today allowed): `powershell: single-quote: backslash then quote` and
    `powershell: KNOWN-FP P5: escaped backtick …`;
  - fail (1 pin): `builds the mask from the stripped string, before the newline join`;
  - pass (new): `Get-ChildItem "src`, `Write-Output "x``, `Write-Output "a""b"`, the PS4 row, the three AC 5 rows;
  - pass: every other test in both files, as today.

### Task 2: the scanner (green)

**Files:**
- Modify: `project-template/.claude/hooks/pre-tool-use.mjs`
- Modify: `.claude/hooks/pre-tool-use.mjs`

Depends on: Task 1.

- [ ] [T-006] Modify `project-template/.claude/hooks/pre-tool-use.mjs`, `g3Scan`: the signature, `ps` and `esc`
  (Decision 1) and the header comment lines (Decision 2).
- [ ] [T-007] Same file, `g3Scan` `UNQUOTED` branch: the two `!ps &&` guards and `ch === esc` (Decision 1).
- [ ] [T-008] Same file, `g3Scan` `DOUBLE_QUOTED || LOCALE_QUOTED` branch: `ch === esc` (Decision 1).
- [ ] [T-009] Same file, `g3PsNested`: `g3Scan('mask', inner, 'powershell')` (Decision 4).
- [ ] [T-010] Same file, `guard3BashScan`: `const shell`, the two scans and the PowerShell branch (Decision 3).
- [ ] [T-011] Modify `.claude/hooks/pre-tool-use.mjs`: apply the same edits as T-006 to T-010 with the Edit tool
  (Bash may not write under `.claude/`), then `cmp .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs`
  exits 0.
- [ ] [T-012] Green run: the Task 1 filter. Predicted: **730 passed, 0 failed**.

### Task 3: verification

Depends on: Task 2.

- [ ] [T-013] `git diff --exit-code tests/fixtures/guard3-reference.sh` exits 0, and `git diff --stat` lists exactly
  the two hooks, `tests/fixtures/guard3-corpus.js`, `tests/hooks/guard3-powershell.test.js`,
  `tests/hooks/guard3-port.test.js` and this plan (AC 7).
- [ ] [T-014] `npx vitest run tests/hooks/guard3.test.js tests/installer/templates.test.js`: all pass (the Unix
  corpus against the reference, and the byte parity of the two hooks).
- [ ] [T-015] Full suite: `npm test` exits 0. Predicted locally: today's count plus 15 tests, no failure. Each CI leg:
  its skipped set equals its key in `tools/skip-baseline.json`, unchanged, because no new test is skipped anywhere.

### Task 4: the build commit

Depends on: Task 3.

- [ ] [T-016] Stage: `git add -u project-template/.claude/hooks/pre-tool-use.mjs .claude/hooks/pre-tool-use.mjs
  tests/fixtures/guard3-corpus.js tests/hooks/guard3-powershell.test.js tests/hooks/guard3-port.test.js
  docs/superpowers/plans/2026-12-19-bug128-guard-3-denies-a-powershell-double-quoted-path.md`.
- [ ] [T-017] Commit: `fix: Guard 3 reads PowerShell quotes under conductor_shell powershell [BUG-128]`. This tick
  and T-016's ride the closeout commit.

## Test List

- [ ] [T-018] `tests/fixtures/guard3-corpus.js` (Task 1): twelve `POWERSHELL` rows for AC 1 to AC 4, two malformed
  `POWERSHELL_FLIPS` entries for AC 6.
- [ ] [T-019] `tests/hooks/guard3-powershell.test.js` (Task 1): the malformed assertion on corpus rows (AC 2), the flip
  test accepting a malformed flip (AC 6), the AC 5 rows with no field and with `posix`.
- [ ] [T-020] `tests/hooks/guard3-port.test.js` (Task 1): the updated mask-line pin.

## Commit Order

1. Task 0: `docs: plan Guard 3 reading PowerShell quotes under conductor_shell powershell [BUG-128]` (plan and its
   `.gitignore` leaf; done by the runner at the end of the plan session).
2. Tasks 1 to 4: one commit, `fix: Guard 3 reads PowerShell quotes under conductor_shell powershell [BUG-128]`
   (both hooks, the three test files and the ticked plan; done by the runner at the end of the build session).

## Identified Risks

- **The Unix reading drifts.** A slip that touches the `'\\'` comparisons outside `esc`, or the `$'` branches without
  the `!ps` guard, changes Unix verdicts. Caught by `guard3.test.js` (the Unix corpus against the reference) and the
  `posix:` rows of `guard3-powershell.test.js`, both of which run with no field or `posix`.
- **`strip` and `mask` disagree.** If only one scan gets `shell`, the AC 4 rows are allowed (masked with bash rules,
  PS1 never sees `Get-Content *.log`) or denied as malformed. The two AC 4 PS1 rows are the discriminator.
- **Mask idempotency.** The mask is built from strip's output; under PowerShell strip keeps a backtick pair verbatim,
  so the second pass reads the same pairs. The AC 3 rows and the AC 4 rows exercise both passes.
- **An escape at the end of input** (``Write-Output "x` ``) steps `i` past the end as `\` does today and leaves the
  state `DOUBLE_QUOTED`, so it is malformed. Pinned by the AC 2 row.
- **A flip row label drifts.** The existing test `the flip table names allow rows of the Unix corpus` fails if either
  new flip label does not match exactly one Unix allow row.
- **Line continuation under PowerShell** stays bash's rule (spec, Out of Scope); no row in this plan depends on it.
