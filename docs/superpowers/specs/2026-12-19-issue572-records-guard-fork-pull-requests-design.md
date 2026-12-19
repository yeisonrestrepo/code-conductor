# Issue #572: records-guard fails on every pull request from a fork

**Status:** Proposed 2026-12-19 by an outside contributor; approval is the owner's review of the PR. No id is minted yet.

**Item:** issue #572. Pillar 5: infrastructure, ecosystem and QA.

## Problem

`records-guard.yml` runs on `pull_request_target` and checks out `refs/pull/N/merge`. `actions/checkout` v7.0.1 refuses
that for a fork, so the check fails before the guard runs, whatever the pull request changes.

## Solution

Check out the base branch, which the action allows, and bring the merge commit with `git fetch` into `refs/pr/merge`.
The guard already reads both sides through git objects, so it needs only other revisions as arguments.

The rejected alternative is `allow-unsafe-pr-checkout: true`. It is one line, but it writes the files of the fork to the
runner and turns the protection off for every step added later.

## Acceptance Criteria

- [x] AC 1. No step checks out code of the pull request, and `allow-unsafe-pr-checkout` is not used.
- [x] AC 2. The guard passes on a fork's pull request that changes no record, and fails on one that does.
- [x] AC 3. A merge ref not built on the head of the pull request still fails the job.
- [x] AC 4. The trigger, the permissions, the exemptions and the base copy of the checker do not change.

## Out of Scope

- `tools/records-guard.mjs` and its rules.
- Other workflows: none of them uses `pull_request_target`.

## System Impact

- `.github/workflows/records-guard.yml` and `tests/tools/records-guard.test.js`.
- The fetch is anonymous, as `persist-credentials` stays false. It works because the repository is public.
