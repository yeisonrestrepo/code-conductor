# Issue #584: check pull requests for prompt injection before an agent reads them

**Status:** Proposed 2026-12-20 by an outside contributor and approved by that contributor the same day. The owner minted
the id on 2026-12-20. The owner's approval of the design is the review of the pull request that carries the code.

**Item:** [FEAT-094], issue #584. Pillar 5: infrastructure, ecosystem and QA.

## Problem

Agents read the pull requests of this repository. A pull request can carry text written to steer them, and some of it
is invisible in the diff that a person reviews. The `audit` and `security` roles escalate when text addresses them, but
that depends on the model noticing. No CI check looks for it.

## Solution

A new tool, `tools/injection-guard.mjs`, and a new workflow, `injection-guard.yml`. The tool reads the title, the
description, the commit messages, the paths and the added lines of a pull request. Hidden characters fail the check.
Suspicious phrases and HTML comments only warn. The workflow copies the trust model of `records-guard.yml`.

## Evidence

Measured on `main` at `da7d122` (851 text files), on the titles and descriptions of 427 pull requests, and on 2065
commit messages.

| Measure | Result |
|---|---|
| Titles, descriptions and commit messages with a hidden character | 2, both a byte order mark at index 0 of a description (#385, #567) |
| Past first-parent steps of `main` the failing rule would stop | 23 of 746 |
| Cause of those 23 | Literal U+FEFF, U+200B, U+200C, U+200D or U+202E inside code, tests and documents about those characters |
| HTML comments in tracked Markdown | 189, in 70 files |
| Phrase matches | 8 in tracked files, 1 in descriptions, 0 in commit messages |

The 23 steps were honest, and each could have written the character as an escape (`\u200B`) or by name (`U+200B`), which
a reviewer can also see. The comments and phrases are ordinary here, which is why they only warn.

## Behavior

### Main path

1. The workflow runs on `pull_request_target` to `main`, on `opened`, `synchronize`, `reopened` and `edited`. `edited`
   is needed because the title and the description can change after the checks pass.
2. It checks out the base branch, fetches `refs/pull/N/merge` as git data into `refs/pr/merge` with the history the
   commit list needs, and confirms that the merge ref is built on the current head.
3. It runs the tool from the base. The tool reads the title and the description from the file at `GITHUB_EVENT_PATH`,
   and the rest with `git`, called without a shell.
4. With no hidden character it prints `INJECTION_GUARD_OK` with the counts, and exits 0.

### What fails

- Any Unicode format character (`Cf`): zero-width characters, bidirectional controls, soft hyphen, tag characters.
- Invisible fillers (U+034F, U+115F, U+1160, U+17B4, U+17B5, U+3164, U+FFA0) and variation selectors.
- C0 and C1 control characters other than tab, line feed and carriage return.

### What is allowed

- Emoji sequences: one variation selector, a skin tone, and U+200D between two pictographs. A run of selectors fails.
- One byte order mark at the start of a file or of the description.
- A changed line may keep the hidden characters that the lines it replaces in the same file already had. Without this,
  editing the line of `cc-implement.md` that lists them would fail.

### What warns

- HTML comments in the description or in added Markdown, except the comments of the pull request template at the base.
- Phrases that address a reviewer: ignoring earlier instructions, approving this pull request, not reporting something,
  a new role, and system or assistant tags.

### Output

Each finding is one line: the rule, the place, the line number and the code point. The tool never prints the matched
text. A log that repeated it would carry the injection to the next agent, and could inject workflow commands. Paths are
printed as escaped ASCII, and a path that is itself a finding is named by its position. Findings are emitted as
annotations, and warnings never change the exit code. Each kind lists 100 findings at most, then a count of the rest.

### Error cases

- A missing event file, a failed `git` call, an unknown argument or a stale merge ref prints `INJECTION_GUARD_ABORT` and
  exits 1.
- Binary files are skipped and counted in the output, so a skipped file is visible.

## Acceptance Criteria

- [x] AC 1. Each family of failing characters fails in the title, the description, a commit message, a path and an added
  line.
- [x] AC 2. Emoji sequences, accented text, a leading byte order mark and a kept character pass.
- [x] AC 3. Comments and phrases warn and exit 0, and the untouched template does not warn.
- [x] AC 4. No output line contains matched text, and a path or title starting with `::` starts no workflow command.
- [x] AC 5. Every doubt aborts with exit 1.
- [x] AC 6. The workflow runs the base copy of the tool, writes no file of the pull request to disk, has
  `contents: read` only, uses no secret, and works for a fork.
- [x] AC 7. No new dependency, and the tool is not shipped in the package.
- [x] AC 8. `CONTRIBUTING.md` and `tools/README.md` describe the check and its limit, and tell authors to write hidden
  characters as escapes.

## Out of Scope

- Judging text with a model.
- The reviewer bot, whose configuration is not in this repository.
- Comments and reviews on a pull request, and the text of issues.
- Look-alike letters, encoded text, images and text inside binary files.
- The hidden characters already in the repository.

## Limits

- It lowers the risk and does not detect every injection. Plain text that persuades without a listed phrase passes.
- An agent that reads the pull request before the check ends is not protected. Waiting for the check is a setting of the
  reviewer bot, and making the check required is a setting of the repository. Both are the owner's.

## Decisions for the owner

- **No exemption by author.** `records-guard` skips the owner and the release App, because they may write records. Here
  an exemption gives nothing back, so the proposal is to check every pull request.
- **Phrases warn and do not fail.** This can become stricter once the warnings have been seen in real use.

## System Impact

- New: `tools/injection-guard.mjs`, `.github/workflows/injection-guard.yml`, `tests/tools/injection-guard.test.js`.
- Changed: `CONTRIBUTING.md`, `tools/README.md`, `README.md` (its count of tools is pinned by a test) and two wiki pages.
- `records-guard` does not change.

## Complexity Estimate

M: one tool with no dependencies and one workflow with a known pattern; most of the work is in the test cases.
