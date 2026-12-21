# FEAT-093: issue link check, implementation plan

**Spec:** `docs/superpowers/specs/2026-12-21-feat093-issue-link-check-design.md`

**Goal:** a pull request without an issue, or without its minted id, fails a check that tells its author the next step.

## Tasks

- [x] T-001 `tests/tools/issue-link-guard.test.js`: each row of the table, the forms of a link, the tool against a local API.
- [x] T-002 `tools/issue-link-guard.mjs`.
- [x] T-003 `.github/workflows/issue-link-guard.yml`, with its shape pinned by the tests.
- [x] T-004 The four steps in `CONTRIBUTING.md` and in the pull request template.
- [x] T-005 `tools/README.md`, `README.md` and the two wiki pages that list the instruments.
- [x] T-006 Run the tool against the real API on past pull requests.

## Risks

- **It cannot run in Actions before the merge,** because `pull_request_target` takes the workflow from the base branch.
  T-006 runs the tool outside Actions.
