# BUG-115: Guard 3 attributes a glob in a later chained command to a preceding pager or cat reader

**Status:** Approved 2026-12-17 by independent review (round 1)

**Item:** `[BUG-115]` (intake of issue #466). Pillar 5: infrastructure, ecosystem and QA.

## Problem

Guard 3 denies a chain of two commands that it allows one at a time, when the first is a
read through a pager or `cat` and the second carries an unquoted glob:

| Command | Today |
|---|---|
| `sed -n 1,5p README.md && grep -n 'run:' .github/workflows/*.yml` | deny `P7` |
| `cat VERSION && grep -n 'run:' .github/workflows/*.yml` | deny `P4` |
| `tail -2 CHANGELOG.md && ls docs/*.md` | deny `P7` |
| `cat package.json && ls docs/*.md` | deny `P4` |
| the same chains with `;`, `\|\|`, a newline, or `\| head -3 &&` | deny `P7` |
| `grep -n 'run:' .github/workflows/*.yml && sed -n 1,5p README.md` (reverse order) | allow |

The shape denied is the one the denial message recommends: a bounded read followed by a
targeted search. The cause is in `g3GlobWalk` (`.claude/hooks/pre-tool-use.mjs:903` and its
mirror in `project-template/`), shared by `g3P4CatGlob` and `g3P7PagerGlob`, and in its bash
counterparts `_g3_p4_cat_glob` and `_g3_p7_pager_glob` in `tests/fixtures/guard3-reference.sh`.
Each finds a reader (`cat`, or `less|more|head|tail|sed|awk`) at a command position and hands
**everything after it, to the end of the command string,** to the glob scan. A glob that belongs
to a later command is therefore attributed to the reader.

All verdicts above were re-measured for this spec on `fe46145` against both subjects (the
`.mjs` hook and the bash authority), and they agree on every row.

The README's Known limits (`README.md:325`) and the wiki Guards Reference
(`.github/wiki/pages/Guards-Reference.md:119`) already describe the measured mechanism, not the
`[BUG-041]` quote-parity residual: that half of the entry's acceptance criteria was done on
`main` before this spec. The `[BUG-041]` specimens (`KNOWN-FP P7-1`, `KNOWN-FP P7-2`) are
`allow` rows today and do not move.

## Solution

Bound the glob scan to the simple command the reader heads. After a reader match, the walk cuts
the remainder at the first unescaped command separator (`;`, `&&`, `||`, `|`, `|&`, a lone `&`,
and the newline, which the dispatch has already turned into `;`) that is not inside a
parenthesis opened after the reader, and scans only the part before it. The walk then
continues from the same place as today, so a reader in a later command is still matched at its
own position and scanned over its own arguments. The change is made
identically in both hook files, a byte-identical mirrored pair, and in the bash authority as a
new sanctioned exception, with corpus rows that pin the issue's table, the controls, and the
coverage the old scan held only by accident.

## Decisions

1. **Separators are found on the masked string, so quoted separators never count.** The walks
   already receive the `[BUG-043]` mask, where every character inside a quoted span is replaced
   by `x` and heredoc bodies are blanked. A `;` or `&&` left in the mask is outside quotes by
   construction, so the walk needs no quote tracking of its own: `echo "a && b" && head -5 *.md`
   and `head -5 "a;b" *.md` still deny `P7`.
2. **A backslash-escaped character is never a separator.** `head -5 f \; *.md` hands head the
   files `;` and `*.md`; it is a dump and keeps denying `P7`. The cut skips the character after
   every backslash, in both subjects.
3. **The `&` and `|` of a redirection are not separators.** `2>&1`, `<&`, `&>`, `&>>` and `>|`
   are part of the reader's own simple command: `head -5 2>&1 *.md`,
   `tail -1 &>/dev/null *.md` and `head -5 >|out *.md` keep denying `P7`. The rule is the
   narrowest one that measures right: `&` is skipped when the character before it is `>` or `<`
   or the one after it is `>`; `|` is skipped when the character before it is `>`.
4. **A pipe ends the scan** (the entry's first open question). A pipeline is several simple
   commands, and the acceptance criterion says "same simple command". The example the issue
   raises, `head -5 f | xargs cat *.ts`, keeps denying: `P3` (xargs) denies it on both subjects
   with or without this change. Only `P7` stops firing on it.
5. **Grouping and substitution characters do not end the scan, and a separator inside a
   parenthesis opened after the reader does not either.** `(`, `)`, `{`, `}`, `$(`, a backtick
   and `<(` are not separators here, which keeps the scan wider, never narrower, than a real
   parse: `head -5 <(ls *.md)` and ``head -5 `ls *.md` `` keep denying `P7`. The cut tracks
   parenthesis depth from the reader onward: `(` (alone or as part of `$(`, `<(`, `>(`) raises
   it, `)` lowers it, a `)` at depth 0 is ignored (it closes a group opened before the reader,
   as in `(head -1 f) && ls *.md`), escaped characters are skipped as in Decision 2, and only a
   separator at depth 0 ends the scan. So `cat <(sort a | uniq) *.ts` keeps denying `P4`,
   `head -5 <(true; echo a) *.md` and `head -5 <(ls a; ls *.md)` keep denying `P7`, and
   `head -5 $(true; ls *.md)` keeps `P7` as well as `P5`. Without the depth rule the first two
   would flip from deny to allow and no other check covers them. A parenthesis left open
   after the reader means no later separator is at depth 0, so the scan runs to the end, as
   today. Backticks carry no depth: ``head -5 `true; ls *.md` `` loses `P7` and keeps denying
   under `P5`, which owns command substitution after a reader. The rule is the same in both
   subjects.
6. **What the bounded scan misses that the old scan caught** (the entry's second open
   question), measured on both subjects:
   - A later reader that is itself at a command position (`head -1 f && tail -2 *.md`,
     `head -1 f; cat *.ts`, `head -1 f && sudo cat *.ts`) keeps denying, under its own `P7` or
     `P4` match. The walk continues past the cut, so nothing is lost there.
   - A later reader behind any prefix the position anchor does not know flips to allow. The
     gap is not a fixed list of words: it is every prefix `G3_POS` and `G3_MOD` do not
     recognize. Examples are `if`, `nice` and `timeout` (`head -1 f; if cat *.ts; then :; fi`,
     `head -1 f && nice head *.log`, `head -1 f && timeout 5 cat *.ts`), a name assignment
     (`head -1 f; LC_ALL=C cat *.ts`), `stdbuf`, `setsid`, a leading redirection, and a
     quoted or escaped reader name. Each of these is **already allowed today when it stands
     alone** (`if cat *.ts; then :; fi`, `nice head *.log`, `timeout 5 cat *.ts`,
     `LC_ALL=C cat *.ts`, `stdbuf -oL cat *.ts`, `setsid cat *.ts`, `>out cat *.ts`,
     `"cat" *.ts`, `\cat *.ts`, all measured allowed on both subjects): the gap is in the
     anchor, the old scan covered it only when a pager or `cat` happened to come first, and
     fixing the anchor changes which commands every position-anchored check sees, which is a
     different item.
     This spec takes the loss (maintainer decision 1), pins four of these shapes as labelled
     `KNOWN-GAP` rows asserting the post-fix verdict so an anchor fix flips them visibly, and
     leaves the anchor gap to its own issue rather than widening scope (CONTRIBUTING, "Do not
     expand scope"). That issue names the gap as any unrecognized prefix and lists the
     examples above: `if`, `nice`, `timeout`, name assignments, `stdbuf`, `setsid`, a leading
     redirection, and a quoted or escaped reader name.
7. **The bash authority moves in step, as sanctioned exception 8.** The acceptance criterion
   says "in the hook and the bash authority alike", and CONTRIBUTING requires a change to the
   frozen authority to carry its own ruling, the header amended in the same commit, and a
   predicted red table written before any run. The header gains exception 8, worded like 3:
   the P4 and P7 walks scan only to the end of the simple command the reader heads, cut on the
   masked string at the first unescaped separator, recorded in this spec under `[BUG-115]`.
   The bash cut is a character loop (`_g3_cmd_segment`), not an ERE, so the escape,
   redirection and parenthesis-depth rules read the same in both subjects. Exception 8 is
   approved by the maintainer, limited to the cut this spec describes (maintainer decision 2).
8. **The corpus rows are predicted before the change.** No existing row flips. Measured with
   both subjects before and after a scratch copy of the cut without the depth rule: all 169
   `CORPUS` rows, the `DIALECT` rows, the one `EXCEPTIONS` row and the 56 `POWERSHELL` and
   `POWERSHELL_FLIPS` rows return the same verdict, and the existing bash case runner
   `tests/guard3-test.sh` gives the same totals against both. The depth rule of Decision 5
   cannot change that: it only moves the cut later, so the scanned part stays a prefix of
   today's scan and contains the first cut's part. A row allowed today has no glob in today's
   scan and so none in any prefix of it; a row the first cut kept denying still has its glob
   inside the longer part. The plan re-measures every corpus against the final cut before the
   run that AC3 predicts. The only movement is in the rows this item adds.

## Maintainer decisions

1. **The lost accidental coverage of Decision 6 is accepted.** The anchor gap is not widened
   here; it is pinned by the `KNOWN-GAP` rows and left to its own issue, which describes it as
   any prefix the position anchor does not know and names `if`, `nice`, `timeout`, name
   assignments such as `LC_ALL=C cat *.ts`, `stdbuf`, `setsid`, a leading redirection, and a
   quoted or escaped reader name as examples.
2. **Sanctioned exception 8 is approved by the maintainer**, limited to this spec as amended
   by these decisions, with its ritual: the header of `tests/fixtures/guard3-reference.sh`
   amended in the same commit as the cut, and the red table predicted in the plan before any
   run (AC2, AC3). With that ruling, the spec and the plan go to the independent audit.
3. **A separator inside a parenthesis opened after the reader does not end the scan.** The
   cut tracks depth, skips escaped characters and ignores a `)` at depth 0, in both subjects
   (Decision 5). Without it `cat <(sort a | uniq) *.ts` and `head -5 <(true; echo a) *.md`
   flip from deny to allow and no other check covers them. Decision 5 is corrected
   accordingly: `head -5 $(true; ls *.md)` keeps `P7` as well as `P5`.
4. **Six corpus rows are added** to the ones first proposed: three deny rows for the depth
   rule (`cat <(sort a | uniq) *.ts`, `head -5 <(true; echo a) *.md`,
   `head -5 <(ls a; ls *.md)`), two allow rows that the depth rule must not over-extend
   (`head -5 <(a | b); ls *.md`, `(head -1 f) && ls *.md`), and one `KNOWN-GAP` allow row for
   a name assignment (`head -1 f; LC_ALL=C cat *.ts`). The section has 36 rows and the corpus
   length pin becomes 205.

## Behavior

### Main path

1. The agent runs `sed -n 1,5p README.md && grep -n 'run:' .github/workflows/*.yml`.
2. Guard 3 masks the command, matches `sed` at a command position, and cuts the remainder at
   `&&`: the scanned part is `-n 1,5p README.md `, which has no glob.
3. The walk continues from after `sed`; no other reader is at a command position, so `P7` does
   not fire. No other check fires, and the command runs.
4. The bash authority returns the same verdict.

### Alternative paths

- **A later reader with a glob:** `head -1 f && tail -2 *.md` still denies `P7`, now from the
  `tail` match instead of the `head` one.
- **A glob in the reader's own command:** `head -5 *.md`, `sed -n 1,200p src/*.ts` deny `P7`
  exactly as before.
- **Background job:** `head -1 f & ls *.md` is allowed: `&` ends `head`'s command.
- **Heredoc then a glob:** `cat <<EOF`, a body line, `EOF`, then `ls *.md` is allowed; the
  terminator's newline is a separator. A here-string `cat <<< [x]` keeps denying `P4`.
- **Brace group:** `{ head -1 f; } && ls *.md` is allowed: the `;` ends `head`'s command.
- **Pipe into a search:** `tail -5 log | grep -l x *.md` is allowed: the glob is `grep`'s.
- **Separator inside a parenthesis opened after the reader:** `cat <(sort a | uniq) *.ts`
  keeps denying `P4` and `head -5 <(ls a; ls *.md)` keeps denying `P7`: the `|` and `;` are at
  depth 1 and do not end the scan.
- **Separator after the parenthesis closes:** `head -5 <(a | b); ls *.md` is allowed: the `;`
  is back at depth 0 and ends `head`'s command.
- **Reader inside a subshell:** `(head -1 f) && ls *.md` is allowed: the `)` at depth 0 closes
  a group opened before the reader and is ignored, and the `&&` ends the scan.

### Error cases

- **Unclosed quote:** unchanged. The `MALFORMED` denial fires before any pattern check.
- **Quoted or escaped separator:** never ends the scan (Decisions 1 and 2), so the command is
  judged as one simple command, as today.
- **Unbalanced parenthesis after the reader:** a `(` that never closes leaves every later
  separator above depth 0, so the scan runs to the end of the string, as today; a stray `)`
  at depth 0 is ignored. Neither narrows the scan.
- **A command that only the old over-reach caught:** see Decision 6; a later reader behind a
  prefix the anchor does not know is allowed after the change, exactly as its standalone form
  is today.

## Acceptance Criteria

- [ ] AC1: `g3GlobWalk` scans for a glob only up to the first unescaped separator of the masked
  remainder (Decisions 1 to 5), in `.claude/hooks/pre-tool-use.mjs` and
  `project-template/.claude/hooks/pre-tool-use.mjs`, which stay byte-identical.
- [ ] AC2: `_g3_p4_cat_glob` and `_g3_p7_pager_glob` in `tests/fixtures/guard3-reference.sh`
  apply the same cut, and the file's header records it as sanctioned exception 8 under
  `[BUG-115]`, in the same commit.
- [ ] AC3: The plan writes the predicted red table, with the suites named, before the first run
  of the changed subjects: the new rows below are red on the unchanged subjects exactly where
  the table's "today" column differs from the target verdict, and no existing row is red.
- [ ] AC4: `tests/fixtures/guard3-corpus.js` gains one `[BUG-115]` section, appended to
  `CORPUS`, with these 36 rows, each passing on both subjects
  (`tests/hooks/guard3.test.js` and `tests/hooks/guard3-port.test.js`):

  | # | Command | Today | Target |
  |---|---|---|---|
  | A1 | `sed -n 1,5p README.md && grep -n 'run:' .github/workflows/*.yml` | deny P7 | allow |
  | A2 | `cat VERSION && grep -n 'run:' .github/workflows/*.yml` | deny P4 | allow |
  | A3 | `sed -n 1,5p README.md ; grep -n 'run:' .github/workflows/*.yml` | deny P7 | allow |
  | A4 | `sed -n 1,5p README.md \| head -3 && grep -n 'run:' .github/workflows/*.yml` | deny P7 | allow |
  | A5 | `tail -2 CHANGELOG.md && ls docs/*.md` | deny P7 | allow |
  | A6 | `cat package.json && ls docs/*.md` | deny P4 | allow |
  | A7 | `sed -n 1,5p README.md`, newline, `grep -n 'run:' .github/workflows/*.yml` | deny P7 | allow |
  | A8 | `head -3 README.md \|\| ls docs/*.md` | deny P7 | allow |
  | A9 | `head -1 f & ls *.md` | deny P7 | allow |
  | A10 | `cat <<EOF`, `hello`, `EOF`, `ls *.md` (newline-separated) | deny P4 | allow |
  | A11 | `{ head -1 f; } && ls *.md` | deny P7 | allow |
  | A12 | `tail -5 log \| grep -l x *.md` | deny P7 | allow |
  | A13 | `head -5 <(a \| b); ls *.md` | deny P7 | allow |
  | A14 | `(head -1 f) && ls *.md` | deny P7 | allow |
  | D1 | `head -5 *.md` | deny P7 | deny |
  | D2 | `sed -n 1,200p src/*.ts` | deny P7 | deny |
  | D3 | `echo "a && b" && head -5 *.md` | deny P7 | deny |
  | D4 | `head -5 "a;b" *.md` | deny P7 | deny |
  | D5 | `head -5 f \; *.md` | deny P7 | deny |
  | D6 | `head -5 f \| *.md` with the pipe backslash-escaped | deny P7 | deny |
  | D7 | `head -5 2>&1 *.md` | deny P7 | deny |
  | D8 | `tail -1 &>/dev/null *.md` | deny P7 | deny |
  | D9 | `head -5 >\|out *.md` | deny P7 | deny |
  | D10 | `head -5 <(ls *.md)` | deny P7 | deny |
  | D11 | `head -5 $(true; ls *.md)` | deny P5 P7 | deny (P5 P7) |
  | D12 | `head -1 f && tail -2 *.md` | deny P7 | deny |
  | D13 | `head -1 f; cat *.ts` | deny P4 P7 | deny (P4) |
  | D14 | `head -1 f && sudo cat *.ts` | deny P4 P7 | deny (P4) |
  | D15 | `head -5 f \| xargs cat *.ts` | deny P3 P7 | deny (P3) |
  | D16 | `cat <(sort a \| uniq) *.ts` | deny P4 | deny |
  | D17 | `head -5 <(true; echo a) *.md` | deny P7 | deny |
  | D18 | `head -5 <(ls a; ls *.md)` | deny P7 | deny |
  | G1 | `KNOWN-GAP`: `head -1 f; if cat *.ts; then :; fi` | deny P7 | allow |
  | G2 | `KNOWN-GAP`: `head -1 f && nice head *.log` | deny P7 | allow |
  | G3 | `KNOWN-GAP`: `head -1 f && timeout 5 cat *.ts` | deny P7 | allow |
  | G4 | `KNOWN-GAP`: `head -1 f; LC_ALL=C cat *.ts` | deny P7 | allow |

  The ids in "Today" and "Target" are the hook's, measured; the corpus asserts verdicts only,
  as every `CORPUS` row does. The "Today" column of A13, A14, D16 to D18 and G4 was measured
  on both subjects at `fe46145`, and the hook and the bash authority agree on each. Rows are
  written with `JSON.stringify`-safe literals, and the four `KNOWN-GAP` rows carry a comment
  naming the anchor gap (any prefix the position anchor does not know) and the row's
  standalone form.
- [ ] AC5: The corpus length pin in `tests/hooks/guard3.test.js` moves from 169 to 205, and its
  comment names `[BUG-115]` and the 36 rows.
- [ ] AC6: Every existing row of `CORPUS`, `DIALECT`, `EXCEPTIONS`, `POWERSHELL` and
  `POWERSHELL_FLIPS` keeps its verdict on both subjects; the controls `head -5 *.md`,
  `sed -n 1,200p src/*.ts` and `echo "a && b" && head -5 *.md` deny (rows D1 to D3).
- [ ] AC7: The wiki Guards Reference (`.github/wiki/pages/Guards-Reference.md`) no longer says a
  chained-read false positive remains: the paragraph at line 119 states that the P4 and P7 scans
  stop at the end of the reader's simple command since `[BUG-115]` (a separator inside a
  parenthesis opened after the reader does not end it), names the anchor gap of Decision 6
  as any prefix the position anchor does not know, allowed chained as it is standalone, and
  the tally row "the guard
  being wrong" is marked fixed under `[BUG-115]` without changing the historical counts.
- [ ] AC8: `npm test` passes, and the skipped set of each CI leg is unchanged: the new rows run
  inside suites that already run on every leg, so `tools/skip-baseline.json` needs no edit. The
  plan confirms this against the file rather than assuming it.

## Out of Scope

- The position-anchor gap: any prefix the anchor does not know, such as `if`, `nice`,
  `timeout`, a name assignment, `stdbuf`, `setsid`, a leading redirection, or a quoted or
  escaped reader name (Decision 6). It is a pre-existing miss on standalone commands; it gets
  its own issue.
- The README Known limits bullet for `[BUG-115]` (`README.md:325`). It is an owner-side record
  (CONTRIBUTING, "Records are owner-side"); the release that lands this item removes it. This
  item does not touch it.
- `VERSION`, `CHANGELOG.md`, the backlog and `.claude/memory/`.
- Any other Guard 3 check. `P3`, `P5` and the rest keep their current scan extent.
- The PowerShell checks `PS1` to `PS4`; their verdicts are measured unchanged (Decision 8).
- The two failures `tests/guard3-test.sh` reports when run by hand; they are identical before
  and after the change and the script is not part of `npm test`.

## System Impact

- `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs`:
  `g3GlobWalk` and one new helper beside it. Protected surface; the mirrored pair's byte-identity
  test (`tests/installer/templates.test.js`) must stay green.
- `tests/fixtures/guard3-reference.sh`: header exception 8 and one helper beside the walks.
  Frozen authority; sanctioned-exception ritual (Decision 7, AC2, AC3).
- `tests/fixtures/guard3-corpus.js`: 36 rows. Every consumer that loops `CORPUS` picks them
  up: `tests/hooks/guard3.test.js`, `guard3-port.test.js`, `codex-guard.test.js`,
  `opencode-guard.test.js`, `antigravity-guard.test.js` and `guard3-powershell.test.js`. The
  plan checks that none of those consumers pins a row count or a per-row test name that the
  skip baseline lists.
- `tests/hooks/guard3.test.js`: the length pin and its comment.
- `.github/wiki/pages/Guards-Reference.md`: one paragraph and one table row.
- No installer, settings, dependency or workflow change. No network.

### Files Requiring Full Read (deferred to /cc-plan)

- `.claude/hooks/pre-tool-use.mjs`, around `g3GlobWalk` (line 903) and the Guard 3 dispatch
  (line 1277 onward), for the exact edit and comment placement.
- `tests/fixtures/guard3-reference.sh`, the header (lines 1 to 75) and the walks (lines 290 to
  380).
- `tests/fixtures/guard3-corpus.js`, the end of `CORPUS` (before line 416), for the section's
  placement and comment style.

## Complexity Estimate

S: a bounded cut with a parenthesis-depth counter, about fifteen lines in each of two
subjects. The cut without the depth rule was measured on scratch copies across every corpus,
and the depth rule can only keep more of today's scan (Decision 8); the weight is in the
ritual and the 36 rows.
