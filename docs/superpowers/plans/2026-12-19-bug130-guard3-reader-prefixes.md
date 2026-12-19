# BUG-130: Guard 3 finds a reader behind a prefix, implementation plan

**Spec:** `docs/superpowers/specs/2026-12-19-bug130-guard3-reader-prefixes-design.md`

**Goal:** `P4` and `P7` deny a mass read when an assignment, `if`, a redirection or a wrapper comes before the reader, or
when its name is quoted or escaped.

## Constraints

- `tests/fixtures/guard3-reference.sh` is not touched.
- The two copies of the hook stay identical.
- Records are untouched: versions, `CHANGELOG.md`, the backlog, project memory and the README Known limits.
- No new dependency. `tools/skip-baseline.json` is unchanged: no new test is skipped on its own.

## Tasks

- [x] T-001 `PREFIXED` in `tests/fixtures/guard3-corpus.js`, with the four `KNOWN-GAP` rows moved out of `CORPUS`.
- [x] T-002 `g3BareReaders` and its helpers in the hook, passed to `P4` and `P7`; copy to `.claude/hooks/`.
- [x] T-003 `guard3-port.test.js`: every row with its pattern id, and long lines of prefixes.
- [x] T-004 `guard3.test.js`: the row count and the known difference with the reference.
- [x] T-005 The wiki's Guards-Reference page.

## Risks

- **A verdict moves elsewhere.** The whole corpus was run through the hook before and after, with and without
  PowerShell. Only the four rows changed their verdict.
- **The `&` of `&>` read as the start of a command.** A first version did this and allowed
  `tail -1 &>/dev/null *.md`. The corpus row caught it.
