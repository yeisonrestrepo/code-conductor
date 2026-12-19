# BUG-130: Guard 3 misses a mass read when another word comes before the reader

**Status:** Proposed 2026-12-19 by an outside contributor; approval is the owner's review of the PR.

**Item:** `[BUG-130]` (issue #553), found by `[BUG-115]` (#466). Pillar 3: multi-agent software factory.

## Problem

Guard 3 denies `cat *.ts` and allows `LC_ALL=C cat *.ts`, which dumps the same files. `P4` and `P7` look for the
reader in command position, and `G3_POS` and `G3_MOD` do not know that an assignment, `if`, `nice`, `timeout` or a
redirection may come first, or that `'cat'` and `\cat` run `cat`.

## Solution

`g3BareReaders` makes a copy of the masked command, with the same length, for `P4` and `P7` only:

- What may stand before a command is written as spaces: `if`, a name assignment, a leading redirection, and a wrapper
  with its options and operands (`nice -n 5`, `timeout -s KILL 5`, `sudo -u root`).
- A command name that is quoted or escaped is written plain: `'cat'`, `"cat"`, `\cat`, `c\at`.

`P4` and `P7` then run as they are, with no new pattern.

### Choices

- **Only `P4` and `P7` read the copy.** A wider `G3_POS` would also move `P5`: `if grep -q x f; then y=$(date); fi` is
  ordinary shell, and `P5` would deny it. So no verdict moves outside these two checks.
- **A wrapper's options are read, not skipped blindly.** `nice grep -n cat *.ts` searches for the word `cat` and stays
  allowed.
- **The words of `G3_MOD` are read past and not blanked**, so every verdict they give today stays.
- **One item covers every row.** This answers the issue's question: the quoted and escaped names are a few lines on
  top of the prefixes.
- **The frozen reference is not touched.** It needs an owner ruling, which was asked for on the issue. The new rows
  are a table of their own, `PREFIXED`, judged by the hook alone, as `POWERSHELL` is. The four `KNOWN-GAP` rows move
  there from `CORPUS` as deny rows. A test keeps the difference visible: it goes red if the reference ever denies them.

### Alternative for the owner

The same change written for `guard3-reference.sh`, as sanctioned exception 9, is on the issue. It gave the same verdict
as the hook on 672 commands. With it, the four rows would stay in `CORPUS`.

## Acceptance Criteria

- [x] AC 1. The 12 commands the issue measured as allowed are denied, and the controls keep their verdict.
- [x] AC 2. `echo nice cat` and `grep -n cat *.ts` stay allowed, and so does a quoted search word (`grep 'cat' *.ts`).
- [x] AC 3. The four `KNOWN-GAP` rows are deny rows.
- [x] AC 4. No other row of the corpus changes its verdict. Two rows that were denied as `OBF` now name `P4` too:
  `$"cat" *.ts` and `c'a't *.ts`.
- [x] AC 5. The two copies of the hook are identical, and `guard3-reference.sh` is unchanged.

## Out of Scope

- A wrapper that is not in the list, and a name built from a variable.
- The same prefixes in front of the other checks, such as `LC_ALL=C find .` for `P1`.

## System Impact

- `.claude/hooks/pre-tool-use.mjs` and its copy in `project-template/`: `g3BareReaders` and its helpers, and the string
  `P4` and `P7` receive in `guard3BashScan`.
- `tests/fixtures/guard3-corpus.js`, `tests/hooks/guard3-port.test.js`, `tests/hooks/guard3.test.js`.
- `.github/wiki/pages/Guards-Reference.md`.
- The README line under Known limits is a record and is left to the owner.
