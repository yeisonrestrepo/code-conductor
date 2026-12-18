# BUG-115: Guard 3 attributes a glob in a later chained command to a preceding pager or cat reader, implementation plan

**Goal:** the `P4` and `P7` glob scans stop at the end of the simple command the reader heads, so a bounded read
chained with a targeted search is allowed, every control still denies, and the hook and the bash authority agree.

**Architecture:** one cut, applied after each reader match and before the glob scan. `g3CmdSegment` (port) and
`_g3_cmd_segment` (authority) walk the masked remainder one character at a time, skip the character after a
backslash, track parenthesis depth from the reader onward, and stop at the first separator at depth 0. The walk keeps
advancing over the whole remainder as today, so a later reader is still matched at its own position. The port is the
mirrored pair `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs`; the authority
is `tests/fixtures/guard3-reference.sh`, changed as sanctioned exception 8.

**Tech stack:** Node ESM (the port), bash 3.2-compatible shell (the authority), vitest. Test command: `npm test`.

**Spec:** `docs/superpowers/specs/2026-12-17-bug115-guard-3-attributes-a-glob-in-a-later-chained-design.md`
(approved by independent review, round 1; sha256 `e58818eec79c7c4a6580090585f34c7ef3533c6f407007622e09e9abfb5f0b3f`).
Its Decisions 1 to 8 and its Maintainer decisions 1 to 4 are binding and are not repeated here. Sanctioned
exception 8 is approved by the maintainer, limited to the cut that spec describes, with its ritual: the authority's
header amended in the same commit as the cut, and the red table below predicted before any run of the suites.

## Global constraints

- Records are not touched: `VERSION`, the `package.json` and `package-lock.json` versions, `CHANGELOG.md`, the
  backlog, `.claude/memory/**`, and the README "Known limits" lines, including the `[BUG-115]` bullet at
  `README.md:325` (spec, Out of Scope). The release removes that bullet.
- No new dependency, no network, no workflow change, `tools/skip-baseline.json` unchanged.
- Protected surfaces touched: the guard (a mirrored pair that stays byte-identical, enforced by
  `tests/installer/templates.test.js`) and the frozen authority (sanctioned exception 8). The installer is never run.
- Source pins that must survive verbatim: `rest.slice(m.index + m[0].length)` in the hook, and
  `${rest:${#pre}+${#BASH_REMATCH[0]}}` exactly twice in the authority (`tests/hooks/guard3-port.test.js:75-88`).
  The cut is applied to `after`; neither slice line changes.
- Functions stay at 30 lines or fewer, flat with early returns; comments say why. No em dashes in authored text.
- Write `.mjs`, `.sh` and `.js` edits with the Edit tool, never a `cat` heredoc: Guard 3 applies to this work.
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*`, and its leaf lands in
  `.gitignore` first, so plain `git add`; every other path in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan.

1. **Port: two helpers beside `g3GlobWalk`.** `g3CmdSegment(s)` returns `s` up to the first separator at depth 0,
   or all of `s`; `g3IsSeparator(s, i)` holds the redirection rule of Decision 3, so each function does one thing
   and stays flat. `g3GlobWalk` changes one line: `g3Scan('glob', after)` becomes
   `g3Scan('glob', g3CmdSegment(after))`. `g3P4CatGlob` and `g3P7PagerGlob` share the walk, so both checks get the
   cut from one edit. Exact code in T-002-A.
2. **Authority: a global, not a subshell.** `_g3_cmd_segment` sets `_G3_SEG` and returns 0, and each walk calls it
   on its own line before `_g3_scan "glob" "$_G3_SEG"`. A `$( )` capture would fork per reader match; the file
   already passes results through globals (`_G3_MASK`, `_G3_IDS`). `_g3_is_separator` mirrors `g3IsSeparator`.
   Three bash traps are closed in the code and named in Identified Risks: `${s:i-1:1}` with `i = 0` is a negative
   offset that reads the LAST character, so `prev` is read only when `i > 0`; `(( i++ ))` returns 1 when `i` was 0
   and would end the script under `set -e`, so counters use `i=$((i + 1))`; and `(( depth > 0 )) && …` as a bare
   statement is replaced by an `if`. Exact code in T-003-B.
3. **The header count is pinned in a test the spec did not list.** `tests/hooks/guard3-powershell.test.js:145`
   asserts `'Seven sanctioned exceptions exist.'`. AC2 requires the header to record exception 8, so line 10 of
   the authority becomes `Eight sanctioned exceptions exist.` and that assertion moves with it (T-001-C). The rest
   of that test (`POWERSHELL`, `[FEAT-090]`) is unchanged.
4. **One source pin for exception 8**, in `tests/hooks/guard3-port.test.js` beside the `[BUG-041]` walk pins: the
   hook calls `g3Scan('glob', g3CmdSegment(after))`, the authority calls `_g3_scan "glob" "$_G3_SEG"` exactly twice
   (one per walk; a fix applied to one walk only is the regression `[BUG-041]`'s count of 2 exists to catch), and
   the header carries `Eight sanctioned exceptions exist.` and `[BUG-115]` (AC2). The corpus rows are the behavioral
   check; this pin makes AC2 a test instead of a reading.
5. **The stale comment at `tests/hooks/guard3-port.test.js:70-74` is corrected.** It says a second walk iteration
   "can never find a glob the first pass missed". After the cut that is false: rows D12 to D14 deny only through a
   later iteration. The comment is rewritten to say so; the two pins under it stay byte for byte.
6. **Labels.** The 36 rows use the prefixes `chained read:` (A rows), `reader scope:` (D rows) and
   `KNOWN-GAP anchor:` (G rows), so each label is unique across `CORPUS` and `DIALECT` (checked in T-001-E) and
   none collides with a `POWERSHELL_FLIPS` label, which `guard3-powershell.test.js` looks up by label.
7. **Verification on the bash case runner.** `tests/guard3-test.sh` is not part of `npm test`. T-001-0 records its
   last line before any edit and T-005-B requires the same line after. During planning it read
   `Results: 107 passed, 0 failed` on this machine, before and against a scratch copy of the cut (the spec's "two
   failures by hand" are environment-dependent; the requirement is equality, not a number).

## Measurement made while planning

Decision 8 of the spec asks the plan to re-measure every corpus against the final cut. Scratch copies of both
subjects with exactly the code of T-002-A and T-003-B, in a temporary directory outside the repository, gave:

- `CORPUS`, `DIALECT` and `EXCEPTIONS` (177 rows): no verdict moved on either subject.
- `POWERSHELL` and `POWERSHELL_FLIPS` (56 rows), run with `conductor_shell` `powershell` and `posix`: the hook's
  full output is byte-identical before and after on all 112 runs.
- The 36 rows of AC4: every row reaches its target on both subjects, in posix and PowerShell mode, and the hook and
  the authority agree on every row before and after. The "Today" ids match the spec's table, and the after ids are
  the spec's "Target" ids (D13 in PowerShell mode also carries `PS1`, as it did before).

Those were runs of scratch copies, not of the changed subjects in the repository. The prediction below was derived
from the spec's table first and is what T-001-F checks against.

## Predicted red table (AC3)

Written before any run of the suites. State after Task 1 (rows and pins added) and before Tasks 2 and 3 (subjects
unchanged). The 18 rows red on every verdict-asserting suite are exactly those whose "Today" differs from "Target":

- A rows: A1 to A14 (labels in T-001-A).
- G rows: G1 to G4.

| Suite | Tests red | Which |
|---|---|---|
| `tests/hooks/guard3.test.js` (bash authority) | 18 | the 18 rows above |
| `tests/hooks/guard3-port.test.js` (hook) | 19 | `corpus: <label>` for the 18 rows, and `cuts the P4 and P7 glob scan at the reader's simple command, in both subjects [BUG-115]` |
| `tests/hooks/guard3-powershell.test.js` | 37 | `posix: <label>` and `powershell: <label>` for the 18 rows, and `the reference header records the seventh exception` |
| `tests/hooks/opencode-guard.test.js` | 18 | the 18 rows |
| `tests/hooks/antigravity-guard.test.js` | 18 | the 18 rows |
| `tests/hooks/codex-guard.test.js` | 0 | its corpus loops compare the adapter's output with the guard's own, the same subject on both sides |
| **Total** | **110** | |

Every other test in those six files passes, including the length pin (`exactly 205 rows`, green because the rows
are in), the D1 to D18 rows (deny today, deny after) and every existing row. After Tasks 2 and 3 the same run is
fully green.

## Task 0: Commit the plan

**Files:**
- Create: `docs/superpowers/plans/2026-12-17-bug115-guard-3-attributes-a-glob-in-a-later-chained.md`
- Modify: `.gitignore`

- [X] [T-000-A] Modify `.gitignore`: add the plan's leaf in sorted position in the tracked-surface block, after the
  `2026-12-08-feat083-…` plan leaf and before the `2026-12-17-bug116-…` one:
  `!/docs/superpowers/plans/2026-12-17-bug115-guard-3-attributes-a-glob-in-a-later-chained.md`. Depends on nothing.
- [X] [T-000-B] Stage the plan with plain `git add "docs/superpowers/plans/2026-12-17-bug115-guard-3-attributes-a-glob-in-a-later-chained.md"`
  (new; its leaf makes it unignored). Depends on T-000-A.
- [X] [T-000-C] Stage `git add -u ".gitignore"`. Depends on T-000-A.
- [X] [T-000-D] Commit (runner): `docs: plan for bounding Guard 3's pager and cat glob scan to the reader's own command [BUG-115]`.
  Depends on T-000-B and T-000-C.

## Task 1: Rows and pins first, and the predicted red run

**Files:**
- Test: `tests/fixtures/guard3-corpus.js`
- Test: `tests/hooks/guard3.test.js`
- Test: `tests/hooks/guard3-powershell.test.js`
- Test: `tests/hooks/guard3-port.test.js`

- [X] [T-001-0] Record the bash case runner's baseline before any edit: `bash tests/guard3-test.sh 2>&1 | tail -1`.
  Keep the line for T-005-B. Depends on nothing.
- [X] [T-001-A] Modify `tests/fixtures/guard3-corpus.js`: append the `[BUG-115]` section to `CORPUS`, after the last
  `[BUG-047]` row (`heredoc: redirect after the introducer on the same line`) and before the closing `];`
  (AC4). Text, verbatim:

  ```js

  // ── [BUG-115] a reader's glob scan ends with its simple command ─────────────
  // P4 and P7 used to scan from the pager or cat to the end of the command string, so
  // a glob in a later chained command was attributed to the reader (issue #466). The
  // scan now stops at the first separator that is outside quotes, not escaped, and not
  // inside a parenthesis opened after the reader. The walk still continues past the
  // cut, so a later reader is judged on its own arguments.
  { label: 'chained read: sed range && grep glob', command: "sed -n 1,5p README.md && grep -n 'run:' .github/workflows/*.yml", verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: cat file && grep glob', command: "cat VERSION && grep -n 'run:' .github/workflows/*.yml", verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: sed range ; grep glob', command: "sed -n 1,5p README.md ; grep -n 'run:' .github/workflows/*.yml", verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: sed range | head && grep glob', command: "sed -n 1,5p README.md | head -3 && grep -n 'run:' .github/workflows/*.yml", verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: tail && ls glob', command: 'tail -2 CHANGELOG.md && ls docs/*.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: cat file && ls glob', command: 'cat package.json && ls docs/*.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: sed range, newline, grep glob', command: "sed -n 1,5p README.md\ngrep -n 'run:' .github/workflows/*.yml", verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: head || ls glob', command: 'head -3 README.md || ls docs/*.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: head in the background & ls glob', command: 'head -1 f & ls *.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: heredoc cat, then ls glob on the next line', command: 'cat <<EOF\nhello\nEOF\nls *.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: brace group with head && ls glob', command: '{ head -1 f; } && ls *.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: tail piped into grep with a glob', command: 'tail -5 log | grep -l x *.md', verdict: 'allow' }, // [BUG-115] flipped
  // The depth rule must not over-extend: the ; is back at depth 0, and a ) at depth 0
  // closes a group opened before the reader.
  { label: 'chained read: head of a process substitution with a pipe ; ls glob', command: 'head -5 <(a | b); ls *.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: head in a subshell && ls glob', command: '(head -1 f) && ls *.md', verdict: 'allow' }, // [BUG-115] flipped
  // Controls: a glob in the reader's own simple command still denies.
  { label: 'reader scope: head glob (control)', command: 'head -5 *.md', verdict: 'deny' },
  { label: 'reader scope: sed range over a glob (control)', command: 'sed -n 1,200p src/*.ts', verdict: 'deny' },
  { label: 'reader scope: quoted && before head glob (control)', command: 'echo "a && b" && head -5 *.md', verdict: 'deny' },
  { label: 'reader scope: quoted ; inside head args', command: 'head -5 "a;b" *.md', verdict: 'deny' },
  { label: 'reader scope: escaped ; inside head args', command: 'head -5 f \\; *.md', verdict: 'deny' },
  { label: 'reader scope: escaped | inside head args', command: 'head -5 f \\| *.md', verdict: 'deny' },
  { label: 'reader scope: 2>&1 inside head args', command: 'head -5 2>&1 *.md', verdict: 'deny' },
  { label: 'reader scope: &> redirect inside tail args', command: 'tail -1 &>/dev/null *.md', verdict: 'deny' },
  { label: 'reader scope: >| redirect inside head args', command: 'head -5 >|out *.md', verdict: 'deny' },
  { label: 'reader scope: glob inside a process substitution', command: 'head -5 <(ls *.md)', verdict: 'deny' },
  { label: 'reader scope: ; inside a command substitution', command: 'head -5 $(true; ls *.md)', verdict: 'deny' },
  { label: 'reader scope: later tail with its own glob', command: 'head -1 f && tail -2 *.md', verdict: 'deny' },
  { label: 'reader scope: later cat with its own glob', command: 'head -1 f; cat *.ts', verdict: 'deny' },
  { label: 'reader scope: later sudo cat with its own glob', command: 'head -1 f && sudo cat *.ts', verdict: 'deny' },
  { label: 'reader scope: head piped into xargs cat', command: 'head -5 f | xargs cat *.ts', verdict: 'deny' },
  // A separator inside a parenthesis opened after the reader does not end its scan.
  { label: 'reader scope: | inside a process substitution before a cat glob', command: 'cat <(sort a | uniq) *.ts', verdict: 'deny' },
  { label: 'reader scope: ; inside a process substitution before a head glob', command: 'head -5 <(true; echo a) *.md', verdict: 'deny' },
  { label: 'reader scope: ; and a glob inside a process substitution', command: 'head -5 <(ls a; ls *.md)', verdict: 'deny' },
  // KNOWN-GAP rows. Each asserts the verdict after [BUG-115]. The reader in the second
  // command sits behind a prefix the position anchor (G3_POS, G3_MOD) does not know, the
  // gap being any such prefix, so no check matches it. The old scan denied these only
  // because a pager came first. Each standalone form is allowed today too. An anchor fix
  // flips these rows to deny, visibly.
  // Standalone form, allowed: if cat *.ts; then :; fi
  { label: 'KNOWN-GAP anchor: if cat glob after a chained head', command: 'head -1 f; if cat *.ts; then :; fi', verdict: 'allow' }, // [BUG-115] flipped
  // Standalone form, allowed: nice head *.log
  { label: 'KNOWN-GAP anchor: nice head glob after a chained head', command: 'head -1 f && nice head *.log', verdict: 'allow' }, // [BUG-115] flipped
  // Standalone form, allowed: timeout 5 cat *.ts
  { label: 'KNOWN-GAP anchor: timeout cat glob after a chained head', command: 'head -1 f && timeout 5 cat *.ts', verdict: 'allow' }, // [BUG-115] flipped
  // Standalone form, allowed: LC_ALL=C cat *.ts
  { label: 'KNOWN-GAP anchor: name assignment before a cat glob after a chained head', command: 'head -1 f; LC_ALL=C cat *.ts', verdict: 'allow' }, // [BUG-115] flipped
  ```

  The A rows are A1 to A14 of the spec's table in order, the `reader scope:` rows D1 to D18, the `KNOWN-GAP` rows
  G1 to G4. In the file, `\\;` and `\\|` are a JS escape for one backslash, so the commands carry `\;` and `\|`;
  `\n` is a real newline. Depends on nothing.
- [X] [T-001-B] Modify `tests/hooks/guard3.test.js:91-97` (AC5): the comment ends
  `issue #454 added the 2 maxdepth-0 rows, for 169; [BUG-115] added the 36 reader-scope rows, for 205.`, the
  test title becomes `the corpus table carries exactly 205 rows`, and `toHaveLength(169)` becomes
  `toHaveLength(205)`. Depends on T-001-A.
- [X] [T-001-C] Modify `tests/hooks/guard3-powershell.test.js:145`: `'Seven sanctioned exceptions exist.'` becomes
  `'Eight sanctioned exceptions exist.'` (Decision 3 of this plan). Nothing else in that test changes. Depends on
  nothing.
- [X] [T-001-D] Modify `tests/hooks/guard3-port.test.js`:
  1. Replace the comment at lines 70-74 with:

     ```js
     // Since [BUG-115] the walk's continuation has a behavioral shadow: the scan stops
     // at the reader's simple command, so a glob owned by a later reader is found only
     // by a later iteration (the reader-scope rows "later tail", "later cat" and "later
     // sudo cat"). Where the slice starts still has none, and the hook exports nothing
     // to call directly, so that contract is asserted where it lives, in the source,
     // the same way tests/installer/templates.test.js pins the character-class trap.
     // [BUG-041].
     ```
  2. After the test `keeps the authority on the same corrected walk` (ends at line 88), insert:

     ```js

     // Sanctioned exception 8: both walks of both subjects scan only the reader's simple
     // command. The count of 2 is load-bearing for the same reason as above: a cut applied
     // to one walk only would leave P4 or P7 attributing a later command's glob. [BUG-115].
     it("cuts the P4 and P7 glob scan at the reader's simple command, in both subjects [BUG-115]", () => {
       expect(readFileSync(HOOK, 'utf8')).toContain("g3Scan('glob', g3CmdSegment(after))");
       const ref = readFileSync(join(REPO_ROOT, 'tests/fixtures/guard3-reference.sh'), 'utf8');
       expect(ref.split('_g3_scan "glob" "$_G3_SEG"').length - 1).toBe(2);
       const header = ref.split('\n').filter((l) => l.startsWith('#')).join('\n');
       expect(header).toContain('Eight sanctioned exceptions exist.');
       expect(header).toContain('[BUG-115]');
     });
     ```
  Depends on nothing.
- [X] [T-001-E] Check the rows before running: `node -e` importing `tests/fixtures/guard3-corpus.js` prints
  `CORPUS.length` (expect 205), the count of duplicate labels across `CORPUS` and `DIALECT` (expect 0), and the
  commands of the two backslash rows and the two newline rows as `JSON.stringify` output (expect `head -5 f \\; *.md`,
  `head -5 f \\| *.md`, and `\n` in the A7 and A10 commands). Write the check to a temporary file with the Write tool
  and delete it after. Depends on T-001-A.
- [X] [T-001-F] Predicted red run (AC3):
  `npx vitest run tests/hooks/guard3.test.js tests/hooks/guard3-port.test.js tests/hooks/guard3-powershell.test.js tests/hooks/opencode-guard.test.js tests/hooks/antigravity-guard.test.js tests/hooks/codex-guard.test.js`.
  Expected: exactly the 110 failures of the predicted red table, by name, and every other test in those files
  passing. Any other red, or a missing one, halts the build: report it, do not adjust the table. Depends on T-001-A
  to T-001-E.

## Task 2: The cut in the port

**Files:**
- Modify: `.claude/hooks/pre-tool-use.mjs`
- Modify: `project-template/.claude/hooks/pre-tool-use.mjs`

- [X] [T-002-A] Modify `.claude/hooks/pre-tool-use.mjs` (AC1). Insert above `function g3GlobWalk(s, re) {`
  (line 903):

  ```js
  // [BUG-115] A glob belongs to a pager or cat only when it is in the simple command
  // the reader heads. The input is the mask, so a quoted separator is already x. A
  // separator inside a parenthesis opened after the reader, as in <(a | b), is part of
  // the reader's arguments; a ) at depth 0 closes a group opened before the reader.
  function g3CmdSegment(s) {
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (c === '(') depth++;
      else if (c === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0 && g3IsSeparator(s, i)) return s.slice(0, i);
    }
    return s;
  }

  // The & and | of a redirection (2>&1, <&, &>, >|) belong to the command they redirect.
  function g3IsSeparator(s, i) {
    const c = s[i];
    if (c === ';') return true;
    if (c === '|') return s[i - 1] !== '>';
    if (c === '&') return s[i - 1] !== '>' && s[i - 1] !== '<' && s[i + 1] !== '>';
    return false;
  }

  ```

  and in `g3GlobWalk` change `    if (g3Scan('glob', after).glob) return true;` to
  `    if (g3Scan('glob', g3CmdSegment(after)).glob) return true;`. The newline is not in the separator set because
  the dispatch has already turned every real newline of the mask into `;` (`pre-tool-use.mjs:1291`). Depends on
  T-001-F.
- [X] [T-002-B] Copy the edited file over its mirror:
  `cp .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs`, then
  `cmp .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs` (exit 0) and
  `node --check .claude/hooks/pre-tool-use.mjs`. The two files were byte-identical before the edit (checked while
  planning), so the copy carries only this item's change. Depends on T-002-A.

## Task 3: The cut in the authority, sanctioned exception 8

**Files:**
- Modify: `tests/fixtures/guard3-reference.sh`

- [X] [T-003-A] Modify the header of `tests/fixtures/guard3-reference.sh` (AC2): line 10 `# Seven sanctioned exceptions
  exist. The first two are recorded in` becomes `# Eight sanctioned exceptions exist. The first two are recorded in`,
  and after exception 7 (its last line `#      No executable line moved.`) and before `# Nothing else in this file
  moves.` insert:

  ```sh
  #   8. The P4 and P7 walks scan only to the end of the simple command the reader
  #      heads. _g3_cmd_segment cuts the masked remainder at the first separator (;,
  #      &&, ||, |, |&, a lone &, and the newline the dispatch has already made a ;)
  #      that is not escaped and not inside a parenthesis opened after the reader.
  #      The & and | of a redirection (2>&1, <&, &>, >|) are not separators, and a )
  #      at depth 0 closes a group opened before the reader and is ignored. The walk
  #      still advances over the whole remainder, so a later reader is judged on its
  #      own arguments. Before, a glob in a later chained command was attributed to
  #      the reader, and `sed -n 1,5p f && ls *.md` denied P7. The cut is a character
  #      loop, not an ERE, so the escape, redirection and depth rules read the same as
  #      the port's g3CmdSegment. Corrected in both subjects under [BUG-115], recorded
  #      in
  #      docs/superpowers/specs/2026-12-17-bug115-guard-3-attributes-a-glob-in-a-later-chained-design.md.
  ```

  Depends on T-002-B.
- [X] [T-003-B] Modify the walks of `tests/fixtures/guard3-reference.sh` (AC2), in the same working tree as T-003-A
  so both ride one commit. Insert above `_g3_p4_cat_glob() {` (line 292):

  ```sh
  # [BUG-115] Sanctioned exception 8. Sets _G3_SEG to $1 cut at the first unescaped
  # command separator at parenthesis depth 0, so the P4 and P7 walks scan only the
  # simple command the reader heads. The input is the mask: quoted separators are x.
  _g3_cmd_segment() {
    local s="$1" depth=0 i=0 c
    _G3_SEG="$s"
    while (( i < ${#s} )); do
      c="${s:i:1}"
      if [[ "$c" == "\\" ]]; then
        i=$((i + 2)); continue
      elif [[ "$c" == "(" ]]; then
        depth=$((depth + 1))
      elif [[ "$c" == ")" ]]; then
        if (( depth > 0 )); then depth=$((depth - 1)); fi
      elif (( depth == 0 )) && _g3_is_separator "$s" "$i"; then
        _G3_SEG="${s:0:i}"; return 0
      fi
      i=$((i + 1))
    done
    return 0
  }

  # The & and | of a redirection (2>&1, <&, &>, >|) belong to the command they redirect.
  # prev is read only past position 0: ${s:i-1:1} at i=0 is a negative offset.
  _g3_is_separator() {
    local s="$1" i="$2" c prev="" next
    c="${s:i:1}"; next="${s:i+1:1}"
    if (( i > 0 )); then prev="${s:i-1:1}"; fi
    case "$c" in
      ';') return 0 ;;
      '|') [[ "$prev" != ">" ]] ;;
      '&') [[ "$prev" != ">" && "$prev" != "<" && "$next" != ">" ]] ;;
      *) return 1 ;;
    esac
  }

  ```

  and in both `_g3_p4_cat_glob` and `_g3_p7_pager_glob` replace the line
  `    _g3_scan "glob" "$after" || return 1   # rc=1 means glob found → block` with the two lines
  `    _g3_cmd_segment "$after"` and `    _g3_scan "glob" "$_G3_SEG" || return 1   # rc=1 means glob found → block`.
  The `${rest:${#pre}+${#BASH_REMATCH[0]}}` lines and `rest="$after"` do not change. Then `bash -n
  tests/fixtures/guard3-reference.sh`. Depends on T-003-A.

## Task 4: The wiki

**Files:**
- Modify: `.github/wiki/pages/Guards-Reference.md`

- [X] [T-004-A] Modify the tally row at `.github/wiki/pages/Guards-Reference.md:115` (AC7). It becomes, verbatim:

  ```md
  | ...the guard being **wrong** | **1** (a `P7` denial of a chained read, fixed under `[BUG-115]`) | cause measured in issue #466 |
  ```

  The count and the other cells stay. Depends on nothing.
- [X] [T-004-B] Replace the paragraph at `.github/wiki/pages/Guards-Reference.md:119` (the one starting
  `**One known false positive remains**`) with (AC7):

  ```md
  **The chained-read false positive is fixed** under `[BUG-115]`. A chain such as `sed -n 1,5p README.md && grep -n 'run:' .github/workflows/*.yml` used to deny under `P7`, and the `cat` form under `P4`, because the scan for a glob ran from the pager or `cat` to the end of the command string, so a glob that belonged to a later command was attributed to the reader. The `P4` and `P7` scans now stop at the end of the reader's simple command: the first `;`, `&&`, `||`, `|`, `&` or newline that is outside quotes and not escaped. A separator inside a parenthesis opened after the reader does not end the scan, so `cat <(sort a | uniq) *.ts` still denies. A reader in a later command is still judged on its own arguments. One gap is left, and it is not new: a reader behind any prefix the position anchor does not know, such as `if`, `nice`, `timeout`, a name assignment (`LC_ALL=C cat *.ts`), `stdbuf`, `setsid`, a leading redirection, or a quoted or escaped reader name, is allowed after a chained read exactly as it is allowed standing alone. The corpus pins four such chains as `KNOWN-GAP` rows. This page once called the chained-read denial the `[BUG-041]` quote-parity residual; that was an attribution made without a probe, and the parity residual's specimen is an `allow` row in the corpus. Issue [#466](https://github.com/yeisonrestrepo/code-conductor/issues/466) carries the reproduction.
  ```

  Depends on T-004-A.

## Task 5: Verification

- [X] [T-005-A] Green run of the predicted suites plus the mirror test:
  `npx vitest run tests/hooks/guard3.test.js tests/hooks/guard3-port.test.js tests/hooks/guard3-powershell.test.js tests/hooks/opencode-guard.test.js tests/hooks/antigravity-guard.test.js tests/hooks/codex-guard.test.js tests/installer/templates.test.js`.
  Expected: 0 failed; the 110 tests of the red table now pass (AC4, AC6). Depends on Tasks 2 and 3.
- [X] [T-005-B] `bash tests/guard3-test.sh 2>&1 | tail -1` prints the same line T-001-0 recorded. Depends on Task 3.
- [X] [T-005-C] `npm test`: exit 0 (AC8). A failure that comes from the sandbox (network, tmp permissions) is
  reported as ENV with its name; any other red is fixed. Depends on T-005-A.
- [X] [T-005-D] AC8 and records: `git diff --quiet origin/main -- tools/skip-baseline.json VERSION CHANGELOG.md
  package.json package-lock.json "AGENT-READABLE BACKLOG.md" README.md .claude/memory .github/workflows
  .github/actions` exits 0. The skipped set does not move: no entry of `tools/skip-baseline.json` names a test of
  `guard3.test.js`, `guard3-port.test.js`, `guard3-powershell.test.js`, `opencode-guard.test.js` or
  `antigravity-guard.test.js`, and its codex entries are the shell-matrix and FEAT-089 tests, none of them
  generated from `CORPUS` (checked while planning); the new rows and the new pin run inside suites that run on every
  leg. Depends on T-005-C.
- [X] [T-005-E] The spec is unchanged: `sha256sum docs/superpowers/specs/2026-12-17-bug115-guard-3-attributes-a-glob-in-a-later-chained-design.md`
  prints `e58818eec79c7c4a6580090585f34c7ef3533c6f407007622e09e9abfb5f0b3f`. Delete every temporary file the build
  created. Depends on T-005-D.

## Task 6: Stage and commit

- [X] [T-006-A] Stage the tracked files, each by path: `git add -u "tests/fixtures/guard3-corpus.js"
  "tests/hooks/guard3.test.js" "tests/hooks/guard3-powershell.test.js" "tests/hooks/guard3-port.test.js"
  ".claude/hooks/pre-tool-use.mjs" "project-template/.claude/hooks/pre-tool-use.mjs"
  "tests/fixtures/guard3-reference.sh" ".github/wiki/pages/Guards-Reference.md"`. Depends on Task 5.
- [X] [T-006-B] Stage the ticked plan: `git add -u "docs/superpowers/plans/2026-12-17-bug115-guard-3-attributes-a-glob-in-a-later-chained.md"`.
  Depends on T-006-A.
- [X] [T-006-C] Commit (runner): `fix: bound Guard 3's pager and cat glob scan to the reader's own simple command [BUG-115]`.
  The authority's header (T-003-A) and its cut (T-003-B) are in this one commit, as exception 8's ritual requires.
  Depends on T-006-B. Its own tick rides no commit; the closeout records it.

## Test List

- [X] [T-101] `tests/fixtures/guard3-corpus.js` (Task 1): the 36 `[BUG-115]` rows, A1 to A14 allow, D1 to D18 deny,
  G1 to G4 `KNOWN-GAP` allow; consumed by the six `CORPUS` suites.
- [X] [T-102] `tests/hooks/guard3.test.js` (Task 1): the length pin moves to 205; every new row against the bash
  authority.
- [X] [T-103] `tests/hooks/guard3-port.test.js` (Task 1): every new row against the hook; the exception-8 source and
  header pin; the corrected comment over the `[BUG-041]` pins.
- [X] [T-104] `tests/hooks/guard3-powershell.test.js` (Task 1): the header count pin moves to `Eight`; every new row
  in posix and PowerShell mode.
- [X] [T-105] `tests/hooks/opencode-guard.test.js`, `tests/hooks/antigravity-guard.test.js`,
  `tests/hooks/codex-guard.test.js` (no edit): pick up the rows through `CORPUS`.
- [X] [T-106] `tests/installer/templates.test.js` (no edit): the mirrored pair stays byte-identical.

## Commit Order

1. Task 0, `docs: plan for bounding Guard 3's pager and cat glob scan to the reader's own command [BUG-115]`: the
   plan and its `.gitignore` leaf. Made by the runner at the end of the plan session.
2. Tasks 1 to 6, one build commit, `fix: bound Guard 3's pager and cat glob scan to the reader's own simple command
   [BUG-115]`: rows, pins, both hook copies, the authority's header and cut together, the wiki, and the ticked plan.
   The red state of T-001-F lives only in the working tree and is never committed.

## Identified Risks

- **The bash negative offset.** `${s:i-1:1}` with `i = 0` reads the last character of `s`, so a remainder that
  starts with `&` and ends with `>` would be judged a redirection. Closed by reading `prev` only when `i > 0`
  (T-003-B). The walk's `after` starts right after the reader word, so position 0 is the reader's first argument
  character; the rows cover it through `tail -1 &>/dev/null *.md`.
- **`set -e` traps in the authority.** `(( i++ ))` from 0 and a bare `(( … )) && …` return 1 and end the script,
  which a deny-expecting test would read as a pass. Closed by `i=$((i + 1))` and `if` forms; the allow rows catch a
  regression because a dying script exits non-zero.
- **A backslash written wrong in the corpus.** A JS string `'\;'` is a plain `;`: D5 would test an unescaped `;` and
  fail as an allow. The planning measurement hit exactly this through a shell layer. T-001-E prints the stored
  commands before any run.
- **The source pins.** Editing the slice lines would break `slices the glob walk from the end of the match` and the
  count-of-2 pin. The cut is applied to `after`, never to the slice.
- **The header count pin** in `guard3-powershell.test.js` is outside the spec's file list; without T-001-C,
  `npm test` goes red at T-005-C on a string, not on behavior.
- **Mirror drift.** Editing the two hook copies separately risks a one-byte difference; T-002-B copies and compares.
- **Labels.** `guard3-powershell.test.js` finds `POWERSHELL_FLIPS` rows by label; a new label equal to one of them
  would make an allow row expect a PowerShell denial. T-001-E checks uniqueness.
- **Cost.** The cut adds one character loop per reader match. Where a separator follows the reader, the loop stops
  there and the glob scan gets a shorter string than today. With no separator at depth 0 it runs to the end, as the
  glob scan already does. Measured while planning on scratch copies with a worst case built for it, 1150 nested
  `head <(` at 8051 characters: the hook took 0.3 s; the bash authority took 293 s against 225 s unchanged. That
  quadratic cost is the authority's own walk and predates this item; the authority ships to no one, and no corpus
  row comes near it. The existing 40-reader termination row in `guard3-port.test.js` exercises the port's loop on
  every run.
