# FEAT-093: every pull request is linked to an issue with a minted id

**Status:** Proposed 2026-12-21 by an outside contributor. The owner's approval of the design is the review of the pull
request that carries the code.

**Item:** [FEAT-093], issue #587. Pillar 5: infrastructure, ecosystem and QA.

## Problem

`CONTRIBUTING.md` says that a pull request addresses one item with an id minted by the owner from an issue. Nothing
checks it, so newcomers open pull requests with no issue and somebody explains the process by hand.

## Solution

A new tool, `tools/issue-link-guard.mjs`, and a new workflow, `issue-link-guard.yml`. The tool asks the API for the
pull request and for each issue it closes, and compares ids. `CONTRIBUTING.md` and the pull request template explain the
same four steps in the same order.

## Evidence

Measured on 2026-12-21 over the 159 issues of the repository and its pull requests.

| Measure | Result |
|---|---|
| Issues whose title ends in an id | 94, and the backlog files all of those ids |
| Issues with an id elsewhere in the title | 3 (#424, #425, #426), all of them mentions and not mints |
| Pull requests of the owner with no closing reference | 73 of 76 |
| Pull requests of the App outside `release/*` and `records/*` with no closing reference | 10 |

## Behavior

1. The workflow runs on `pull_request_target` to `main`, on `opened`, `synchronize`, `reopened` and `edited`. It checks
   out `main` and fetches no code of the pull request.
2. The tool reads the title and the description from the API, and finds `Closes`, `Fixes` or `Resolves` with `#N`,
   `owner/repo#N` or the URL of an issue of this repository. Comments and code do not count, as on GitHub.
3. It reads each linked issue. Its id is the one in brackets at the end of its title.

| Pull request | Result |
|---|---|
| No closing reference | Fails: open an issue, write `Closes #N`, wait for the id, do not pick one |
| The number does not exist, moved away or is a pull request | Fails: which number is wrong |
| The issue has no id | Fails: nothing to do but wait for the owner, and what to do then |
| The issue shows an id that the backlog does not file | Fails: only the owner mints ids |
| The title lacks the id, or carries another | Fails: the exact id to write |
| Several linked issues with different ids | Fails: split it, because a pull request addresses one item |
| The title carries the id of the issue | Passes |

Each failure is one annotation and ends with a link to "How work enters this repository". No text of the pull request
or of an issue is printed. A missing variable, an API error or more than 10 linked issues prints `ISSUE_LINK_ABORT` and
exits 1.

### How a pull request gets its new result after the mint

The mint does not start the check, and it does not need to. A pull request that waits for its id also lacks that id in
its title, so its author has to add it, and that edit starts the check. If the title already had the id, any edit or
push starts it, or a maintainer runs the job again: the job reads the title, the issue and the backlog at that moment.

The alternative, a workflow on `issues: edited` that starts the checks again, needs a token that can write.

## Choices the entry leaves open

- **An id counts only when the backlog on `main` files it.** Anybody can type `[FEAT-999]` in the title of an issue.
- **The owner's pull requests are exempt,** as in `records-guard`: 73 of 76 have no issue, and the owner mints the ids.
- **Small changes have no exception.** The rule in `CONTRIBUTING.md` has none. A label for them can be added later.

## Acceptance Criteria

- [x] AC 1. Each row of the table gives its result and its message, with a test for each.
- [x] AC 2. Every failure message says what is missing and the next step, and links to `CONTRIBUTING.md`.
- [x] AC 3. `CONTRIBUTING.md` and the template explain the same steps in the same order.
- [x] AC 4. The workflow runs from the base branch, fetches no code of the pull request, has a token that only reads, and
  passes no text of a pull request or an issue to a shell.
- [x] AC 5. It runs again when the title or the description is edited.
- [x] AC 6. The App's pull requests on `release/*` and `records/*` are exempt.
- [x] AC 7. No new dependency, and the tool is not shipped in the package.

## Out of Scope

- Making the check required, which is a setting of the repository.
- Checking that the change does what the issue asks.
- An issue whose author typed an id that the backlog files for another item. The reviewer sees that one.

## Decisions for the owner

- Whether to make the check required, and whether small changes get an exception.
- The App opens some pull requests from other branches, such as `fix/*`. They are checked, so they need `Closes #N`.

## Complexity Estimate

S: one tool with no dependencies and one workflow with a known pattern.
