# Issue #609: secure coding rules for contributors and agents, with CI checks

**Status:** Proposed 2026-12-28 by an outside contributor. The owner's approval of the design is the review of the pull
request that carries the code.

**Item:** issue #609, no minted id yet. Pillar 5: infrastructure, ecosystem and QA.

## Problem

`CONTRIBUTING.md` says nothing about secure coding. CodeQL analyses the code, but no check covers the rules of this
repository, and some classes of defect came in more than once.

## Solution

A *Secure coding* section in `CONTRIBUTING.md`, where each rule says **CI** or **Reviewer**, and
`tools/secure-coding-guard.mjs`, which decides the CI ones over every tracked script and workflow. Its test runs it over
this repository, so the existing test workflow is the gate and no new workflow is needed. The pull request template and
the *If you are an AI agent* section link to the rules.

## Evidence

Measured on 2026-12-28 at `f8b6f626`, over the tracked files.

| Candidate | Violations | Decision |
|---|---|---|
| `eval`, `new Function` | 0 | Blocks |
| `exec`, `execSync` | 1, a test | Blocks, 1 file excepted |
| `shell` option | 8: 2 in the installer, 6 in tests | Blocks, 5 files excepted |
| `set -euo pipefail` first | 6, all of them hooks that must fail open | Blocks, 6 files excepted |
| `${{ }}` inside `run` | 3: 2 in `test.yml`, 1 in `publish.yml` | Blocks, 2 files excepted |
| Top-level `permissions` with no write scope | 0 | Blocks |
| `pull_request_target` with a write scope or a checkout other than `main` | 0 | Blocks |
| Unquoted expansions, by shellcheck 0.9.0 (`SC2086`, `SC2046`, `SC2068`) | 1, on purpose, `tests/guard3-test.sh:175` | Reviewer |

## Choices the issue leaves open

- **Block only what passes today, with exceptions and not warnings.** An exception names a file, a rule, an exact count
  and a reason. One violation more fails, and one fewer fails too, so a fixed violation leaves the list.
- **This repository only.** `tools/` does not ship. Projects that install code-conductor get no rule from this change.
- **Parse JavaScript.** `vitest/node` exports the parser of vite, and vitest is already a declared development dependency.
  A text search would match comments, strings and the `shell` field of test data.
- **Read a subset of YAML and abort on the rest:** anchors, aliases, tabs, explicit keys, and inline maps that hold a key
  the check reads. The repository declares no YAML parser.
- **No shellcheck.** Its version on the runner is not pinned, so an image update could turn `main` red. Quoting stays
  with the reviewer.
- **The check runs on `pull_request`, with a read-only token.** A pull request can therefore change the check, so the
  reviewer reads any change to it. The alternative, `pull_request_target`, would parse untrusted files with a trusted
  token.

## Limits

It does not see code inside a string (`node -e`, `bash -c`), an option object built before the call, the `AsyncFunction`
constructor, or a `run` step that fetches and runs code of a pull request. The output says which rule failed and where,
never the source text.

## Acceptance

1. The section exists and is linked from the template and the agent section.
2. Each rule says CI or Reviewer, and a test compares the CI names with the checks that exist.
3. Each check has a test that fails on a violation.
4. The guard passes on `main` the day it lands.
