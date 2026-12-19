# Issue #572: records-guard on pull requests from a fork, implementation plan

**Spec:** `docs/superpowers/specs/2026-12-19-issue572-records-guard-fork-pull-requests-design.md`

**Goal:** the check judges a fork's pull request instead of failing before it starts.

## Tasks

- [x] T-001 Tests: no checkout of the pull request, one fetch of the merge commit, the new revisions.
- [x] T-002 The workflow: base checkout, fetch, and `refs/pr/merge` in place of `HEAD`.
- [x] T-003 Run the steps of the workflow against real pull requests from a fork, one with a changed record and a stale one.

## Risks

- **It cannot run in Actions before the merge,** because `pull_request_target` takes the workflow from the base branch.
  T-003 runs its steps outside Actions. After the merge, a fork's pull request needs a new run of the check.
