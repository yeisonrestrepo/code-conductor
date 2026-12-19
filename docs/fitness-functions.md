# Fitness functions

A fitness function is a test that checks one architecture rule and always gives the same answer. This page holds the
evaluation of issue #543 `[ARCH-011]`, done on 2026-12-19, and the rules adopted from it.

## Decision: adopt in part

- **Adopted:** the two checks below, as plain tests in the normal suite. CI runs them before a reviewer starts.
- **Not adopted:** listing the check results in the `audit` brief. It saved about 5 % of the tokens in a small sample,
  and one result line led the reviewer to play down two findings.
- **Not adopted:** help for users to define their own fitness functions. Nothing measured here supports it yet.

Nothing adopted needs a follow-up issue.

## The rules

Both are in `tests/fitness/installed-layouts.test.js` and run on real installs in temporary folders.

| Rule | Reason | Real mistake it fails on |
|---|---|---|
| Every module an installed file loads is installed beside it, in three layouts: Claude Code, Codex only and every agent | A missing module does not stop the guard: it falls back to a default, so nobody notices | `eeaa8cd` (#528): the Codex-only guard loaded `profile.mjs`, which was not installed |
| The installer writes nothing outside the project through a planted link, merged host files aside. It covers the Codex-only layout and the profile record | A cloned repository can contain links, and an install must not overwrite the file they point to | `a4baeb6` (#490): `writeProfile` overwrote the file a linked `conductor.json` pointed to |

**To change a rule on purpose,** edit its test and this table in the same pull request, and give the reason there. The
files the installer may follow through a link are listed in `MERGED_THROUGH_A_LINK`.

**To add a rule,** it must be exact, come from a real mistake, and fail on the commit that held that mistake.

## What past reviews found

The count covers the 49 reviews that requested changes in pull requests #289 to #560. They hold 61 distinct findings
in 32 pull requests. One agent classified them, so treat the groups as close, not exact.

| Group | Findings |
|---|---|
| Needs judgment: security reasoning, outdated text, logic, process, wording, missing tests | 37 |
| An exact rule that nothing checked at that time | 15 |
| Already reported by a check: CI, CodeQL, the records guard, merge conflicts | 9 |

So a check could have replaced the reviewer in 15 of 61 findings, about a quarter. The two adopted checks catch the
mistake behind 2 of those 15. They also cover future files of the same kind without a new test.

## Candidates

| Candidate | Past findings | Result |
|---|---|---|
| Modules installed beside the files that load them | 1 | Adopted. It also covers "hooks stay self-contained" |
| No write through a planted link | 4 | Adopted. It catches 1 of the 4; the other three are about reading through a link, a hook's log and a merged host file |
| The same protected files in every layout | 2 | Already exists: `tests/installer/codex-layout-parity.test.js`, added in #528 |
| Counts in the README match the folders | 2 | Discarded: the sentence changes more often than the rule, and a wrong count harms little |
| Workflow rules: lockfile install, supported Node version | 2 | Discarded for now: both were in one pull request |
| Formatting | 2 | Discarded: it needs a formatter, which is a new dependency |
| Every id is in the backlog | 1 | Discarded: the owner adds backlog entries, often after the pull request |
| A started process has a time limit | 1 | Discarded: whether a limit is needed depends on the process |
| Allowed imports between `scripts/`, `lib/` and the hooks | 0 | Discarded: only three imports cross those folders today, and no review found a wrong one |
| File or function size limits | 0 | Discarded: no review asked for it, and `scripts/orchestrate.mjs` has 2163 lines, so it would start with exceptions |

## Review with and without the results

The `audit` role reviewed the two past changes twice: once with its normal brief, and once with the results of both
checks added. Each case ran once, so a small difference may be chance.

| Change | Brief | Tokens | Tool calls | Time | The mistake the check fails on |
|---|---|---|---|---|---|
| #490 | normal | 85,223 | 31 | 54 s | found |
| #490 | with results | 81,978 (-4 %) | 29 | 54 s | reported from the results |
| #528 | normal | 189,595 | 53 | 127 s | **missed** |
| #528 | with results | 179,214 (-5 %) | 42 | 125 s | reported from the results |

- **What the checks added:** on #528 the normal review missed the module that was not installed. With the result in
  its brief, the reviewer also found a more serious case of the same mistake. CI gives that failure to the author
  anyway, before any review.
- **What they cost:** on #528 the normal review reported two writes through linked host files as major. With the
  results, the reviewer only mentioned them in a note, because the line it got said the link rule had passed and did
  not name the exceptions. The rule's name now includes them.
- **What stayed the same:** both briefs ended in the same verdict for each change, and most of the tokens went to
  reading the change.
