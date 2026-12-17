# BUG-116: the post-compact hook refuses symlinked memory paths, implementation plan

**Goal:** `post-compact.sh` never writes through a symlinked `.claude/memory` directory or a symlinked
`turn-count.txt.tmp`; regression rows pin both cases, plus a symlinked `turn-count.txt` and the no-leftover state.

**Architecture:** two line changes in `.claude/hooks/post-compact.sh`, copied byte for byte to
`project-template/.claude/hooks/post-compact.sh`: a `-L` guard before the existing `-e`/`-d` guard, and a `mktemp`
temp file in place of the fixed `turn-count.txt.tmp`. Tests go in `tests/hooks/context-guard.test.js` next to the
existing post-compact row; the Windows skips go in `tools/skip-baseline.json`.

**Tech stack:** bash hook, vitest, `node:` builtins only.

**Spec:** `docs/superpowers/specs/2026-12-17-bug116-post-compact-hook-writes-through-a-symlinked-design.md`
(approved; sha256 `bf98fd8e5b8462004cfcdaf6074f60d1c4bca0f932a60b64968cf2aa5fc64be1`).

## Global constraints

- Records are not touched: `VERSION`, `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency. Protected surface touched: the hook `post-compact.sh`, in both copies, exercised only through
  tests. `settings.json`, the installer, `context-guard.sh` and the `.ps1` hooks are not changed (spec, Out of Scope).
- `.claude/hooks/` is edited with the editor tools, not with shell redirects.
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new and its directory is ignored until its leaf lands, so `git add -f`; every
  other file in this plan (`.gitignore`, both hook copies, `tests/hooks/context-guard.test.js`,
  `tools/skip-baseline.json`) is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Decisions this plan takes

1. **The hook lines after the change**, lines 4-11 of both copies (prototyped against today's hook in a temp
   project, results under Test predictions):

   ```sh
     _mem="${CC_PROJECT_ROOT:-.}/.claude/memory"
     if [ -L "$_mem" ]; then exit 0; fi
     if [ -e "$_mem" ] && [ ! -d "$_mem" ]; then exit 0; fi
     mkdir -p "$_mem" 2>/dev/null || exit 0

     _target="${_mem}/turn-count.txt"
     _tmp=$(mktemp "${_mem}/turn-count.XXXXXX" 2>/dev/null) || exit 0
     printf '0\n' > "$_tmp" && mv -f "$_tmp" "$_target" \
       || { rm -f "$_tmp" 2>/dev/null; exit 0; }
   ```

   The `|| exit 0` sits outside the command substitution, so a failed `mktemp` ends `main`, not a subshell. The
   rest of the file is unchanged.
2. **AC4 is a new row, not an edit of the existing one.** The spec asks that the existing row
   `post-compact.sh resets turn-count.txt to 0` still passes; leaving its body as it is keeps that check honest. The
   new row runs on every leg (it needs no symlink), so it is not skipped on Windows.
3. **The test file's `fs` import gains `readdirSync`** besides the spec's `symlinkSync` and `lstatSync`: AC1 asserts
   no new file in the outside directory and AC4 lists the memory directory. Both are a listing; nothing else in the
   file lists a directory today.
4. **Outside targets live in their own `mkdtempSync` directory**, pushed onto the existing `dirs` cleanup list.
   `rmSync(..., { recursive: true })` removes a symlink without following it, so the project directory's cleanup
   never reaches the outside one, and the outside one is removed on its own.
5. **Row names and their skip identities.** The skip identity is `<file> > <describe> <test>` (`tools/skip-baseline.mjs`
   line 44), and the rows sit in the describe `context-guard.sh`, so the three Windows skips are:

   ```
   tests/hooks/context-guard.test.js > context-guard.sh post-compact.sh leaves a symlinked memory directory's target untouched (BUG-116)
   tests/hooks/context-guard.test.js > context-guard.sh post-compact.sh never opens a symlinked turn-count.txt.tmp (BUG-116)
   tests/hooks/context-guard.test.js > context-guard.sh post-compact.sh replaces a symlinked turn-count.txt without writing its target (BUG-116)
   ```

   The list is sorted; all three sort after the `codex-guard.test.js` line and before
   `... > context-guard.sh unreadable threshold file — fallback 25`, in the order shown.

## Test predictions

Prototype of today's hook and of Decision 1 in a temp project (Linux, bash 5):

| Case | Today's hook | Decision 1 |
|---|---|---|
| AC1 `.claude/memory` → outside dir, `turn-count.txt` = `9` | outside reads `0` | outside reads `9`, only `turn-count.txt` there |
| AC2 `turn-count.txt.tmp` → outside file `secret` | outside reads `0`, `turn-count.txt` a symlink | outside reads `secret`, `turn-count.txt` regular, `0` |
| AC3 `turn-count.txt` → outside file `7` | outside `7`, `turn-count.txt` regular, `0` | same |
| AC4 normal run | only `turn-count.txt` | only `turn-count.txt` (mode `600`, spec "File mode") |
| dangling `.claude/memory` link | exit 0, nothing created | exit 0, nothing created |

So the AC1 and AC2 rows reproduce the bug; the AC3, AC4 and parity rows are guards that pass before and after.

- **Local (`npm test`, Linux, Node 24, bash present, no PowerShell):** every new row passes; no new skip.
- **`ci-node20`, `ci-node24` (ubuntu):** bash present, not win32: every new row runs; their keys in
  `tools/skip-baseline.json` do not change.
- **`ci-windows-node24`:** the three symlink rows skip (`it.skipIf(WIN32)`) and are added to that key (AC6); the AC4
  row and the parity entry run there through Git Bash, whose coreutils ship `mktemp`.
- If a leg's skipped set moves anyway, the skip-baseline step fails naming the tests; the fix is that key's entry in
  this same change, never a widened gate.

---

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Add the leaf `!/docs/superpowers/plans/2026-12-17-bug116-post-compact-hook-writes-through-a-symlinked.md` to the `.gitignore` tracked-surface block, after `!/docs/superpowers/plans/2026-12-08-feat083-multi-harness-scope-in-the-public-project.md`.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-17-bug116-post-compact-hook-writes-through-a-symlinked.md`, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: plan for the post-compact hook refusing symlinked memory paths [BUG-116]"`

### Task 1: regression rows, then the hook

**Files:**
- Modify: `.claude/hooks/post-compact.sh` (lines 4-11)
- Modify: `project-template/.claude/hooks/post-compact.sh` (byte-identical copy of the above)
- Test: `tests/hooks/context-guard.test.js` (import line 3; four rows after the row `post-compact.sh resets turn-count.txt to 0`, lines 98-104; the parity row, line 317)

- [X] [T-001] Tests first, then the fix
  - [X] [T-001-A] Modify `tests/hooks/context-guard.test.js` line 3: the `fs` import adds `symlinkSync`, `lstatSync` and `readdirSync` (Decision 3).
  - [X] [T-001-B] Modify `tests/hooks/context-guard.test.js`: after the row `post-compact.sh resets turn-count.txt to 0`, inside the describe `context-guard.sh`, add four rows with a one-line `// BUG-116: …` comment saying why (the hook must not write through a link it did not create). A local helper `mkOutside()` makes an `mkdtempSync(join(tmpdir(), 'cg-out-'))` directory and pushes it onto `dirs` (Decision 4). Rows, names exactly as Decision 5:
    - (a) AC1, `it.skipIf(WIN32)('post-compact.sh leaves a symlinked memory directory\'s target untouched (BUG-116)')`: outside dir with `turn-count.txt` = `9\n`; a project `d = mkdtempSync(...)` pushed onto `dirs`, `mkdirSync(join(d, '.claude'))`, `symlinkSync(outside, join(d, '.claude', 'memory'), 'dir')`; `runPC(d)` is `0`; the outside `turn-count.txt` reads `9\n`; `readdirSync(outside)` equals `['turn-count.txt']`.
    - (b) AC2, `it.skipIf(WIN32)('post-compact.sh never opens a symlinked turn-count.txt.tmp (BUG-116)')`: `d = mkTmp(25, 42)`; outside file `secret.txt` = `secret\n`; `symlinkSync(<outside file>, <memory>/turn-count.txt.tmp)`; `runPC(d)` is `0`; the outside file reads `secret\n`; `lstatSync(<memory>/turn-count.txt).isFile()` is `true` and its content trimmed is `'0'`; `lstatSync(<memory>/turn-count.txt.tmp).isSymbolicLink()` is `true` (the link is left where it is).
    - (c) AC3, `it.skipIf(WIN32)('post-compact.sh replaces a symlinked turn-count.txt without writing its target (BUG-116)')`: `d = mkTmp(25)`; outside file `count.txt` = `7\n`; `symlinkSync(<outside file>, <memory>/turn-count.txt)`; `runPC(d)` is `0`; the outside file reads `7\n`; `lstatSync(<memory>/turn-count.txt).isFile()` is `true` and its content trimmed is `'0'`.
    - (d) AC4, `it('post-compact.sh leaves no turn-count temp file behind (BUG-116)')` (no skip, Decision 2): `d = mkTmp(25, 42)`; `runPC(d)` is `0`; `readdirSync(<memory>).filter(n => n.startsWith('turn-count.'))` equals `['turn-count.txt']`.
  - [X] [T-001-C] Modify `tests/hooks/context-guard.test.js` line 317: the parity row's list becomes `['context-guard.sh', 'context-guard.ps1', 'post-compact.ps1', 'post-compact.sh']` (AC5).
  - [X] [T-001-D] Run `npx vitest run tests/hooks/context-guard.test.js`. Expected red, the file's full match set: in `context-guard.sh`, rows (a) and (b) FAIL (outside content `0`; in (b) also `turn-count.txt` is a symlink), rows (c) and (d) PASS, every existing row PASSES; in `context-guard.sh — session reset (BUG-056)` every row PASSES; `context-guard.ps1 — session reset (BUG-056)` is SKIPPED (no PowerShell here); in `context-guard template copies (BUG-056)` all four entries PASS (the copies are identical today). Any other result halts the task.
  - [X] [T-001-E] Modify `.claude/hooks/post-compact.sh`: add `  if [ -L "$_mem" ]; then exit 0; fi` before line 5, and replace line 9 `  _tmp="${_mem}/turn-count.txt.tmp"` with `  _tmp=$(mktemp "${_mem}/turn-count.XXXXXX" 2>/dev/null) || exit 0`; the result is Decision 1. Nothing else in the file changes.
  - [X] [T-001-F] Modify `project-template/.claude/hooks/post-compact.sh` with the same two edits; then `cmp .claude/hooks/post-compact.sh project-template/.claude/hooks/post-compact.sh` exits 0.
  - [X] [T-001-G] Run `npx vitest run tests/hooks/context-guard.test.js tests/hooks/shell-hook.test.js tests/hooks/hook-project-root.test.js`. Expected: every row passes; the only skips are the `context-guard.ps1 — session reset (BUG-056)` describe and any skip those files already show on `main` here (`shell-hook.test.js` resets the count through `post-compact.sh`, so it exercises the new temp-file path too).
  - [X] [T-001-H] `git add -u .claude/hooks/post-compact.sh project-template/.claude/hooks/post-compact.sh tests/hooks/context-guard.test.js docs/superpowers/plans/2026-12-17-bug116-post-compact-hook-writes-through-a-symlinked.md`
  - [X] [T-001-I] `git commit -m "fix: post-compact hook refuses a symlinked memory directory and writes the count through mktemp [BUG-116]"`

### Task 2: Windows skip baseline and full suite

**Files:**
- Modify: `tools/skip-baseline.json` (`ci-windows-node24`)

- [X] [T-002] Baseline, then the suite
  - [X] [T-002-A] Modify `tools/skip-baseline.json`: in `ci-windows-node24`, insert the three identities of Decision 5, in that order, between the `tests/hooks/codex-guard.test.js > … sh -c …` line and the `… context-guard.sh unreadable threshold file — fallback 25` line. `ci-node20` and `ci-node24` are unchanged (AC6).
  - [X] [T-002-B] Run `node -e "const j=require('./tools/skip-baseline.json');for(const[k,v]of Object.entries(j)){const s=[...v].sort();if(JSON.stringify(s)!==JSON.stringify(v))throw k}"`. Expected: exit 0 (every key stays sorted, as `skip-baseline.mjs` sorts the measured set).
  - [X] [T-002-C] Run `npm test`. Expected: exit 0, no failure; the four new rows and the parity entry add passes, no new skip (Test predictions).
  - [X] [T-002-D] `git add -u tools/skip-baseline.json docs/superpowers/plans/2026-12-17-bug116-post-compact-hook-writes-through-a-symlinked.md`
  - [X] [T-002-E] `git commit -m "test: list the BUG-116 symlink rows as Windows skips [BUG-116]"`

### Task 3: closeout

- [X] [T-003] Plan ticks
  - [X] [T-003-A] `git add -u docs/superpowers/plans/2026-12-17-bug116-post-compact-hook-writes-through-a-symlinked.md`, `git commit -m "docs: tick the BUG-116 plan [BUG-116]"`.

## Test list

- [X] [T-101] `tests/hooks/context-guard.test.js` (Task 1): a symlinked `.claude/memory` leaves its target's count and listing unchanged (AC1); a symlinked `turn-count.txt.tmp` is never opened, its target unchanged, the count reset in a regular file (AC2); a symlinked `turn-count.txt` is replaced, its target unchanged (AC3); a normal run leaves only `turn-count.txt` (AC4); `post-compact.sh` byte-identical in `project-template` (AC5).
- [X] [T-102] `tools/skip-baseline.json` (Task 2): the three symlink rows listed under `ci-windows-node24`, keys sorted (AC6).

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (the spec is already committed).
2. Task 1: both hook copies and the regression rows.
3. Task 2: the Windows skip baseline.
4. Task 3: plan ticks.

## Identified risks

- **`mktemp` on Git for Windows bash**: if it were missing, the hook would exit 0 before the reset and the existing
  reset row and the AC4 row would fail on `ci-windows-node24`. Git for Windows ships coreutils `mktemp`; that leg is
  where a gap would show.
- **The `0600` mode of `turn-count.txt`** after a reset (spec "File mode"): `context-guard.sh` runs as the same user,
  so it still reads and rewrites the file. The existing row `post-compact then a prompt — counts 1 in that session`
  in `context-guard.sh — session reset (BUG-056)` resets through the new path and then counts; it runs in T-001-D
  and T-001-G.
- **A wrong skip identity** (a typo or an unsorted line) fails the skip-baseline step on `ci-windows-node24` naming
  the test; T-002-B catches unsorted keys locally, and the names come from Decision 5, which the rows copy.
- **Template drift**: the parity row (AC5) fails if the two hook copies differ by a byte; T-001-F checks it with `cmp`
  before the suite runs.
- **Symlink cleanup following a link**: Decision 4; `rmSync` removes links without following them, and every outside
  directory is on the cleanup list.
