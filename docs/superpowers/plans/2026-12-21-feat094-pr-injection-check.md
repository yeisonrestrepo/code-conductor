# FEAT-094: pull request injection check, implementation plan

**Spec:** `docs/superpowers/specs/2026-12-20-issue584-pr-injection-check-design.md`

**Goal:** a pull request that adds characters a reviewer cannot see fails a check before an agent reads it.

## Tasks

- [x] T-001 `tests/tools/injection-guard.test.js`: each hidden family in each place, legitimate text, warnings, output, aborts.
- [x] T-002 `tools/injection-guard.mjs`.
- [x] T-003 `.github/workflows/injection-guard.yml`, with its shape pinned by the tests.
- [x] T-004 `CONTRIBUTING.md`, `tools/README.md`, `README.md` and the two wiki pages that list the instruments.
- [x] T-005 Run the tool on the merge commits of past pull requests.

## Risks

- **It cannot run in Actions before the merge,** because `pull_request_target` takes the workflow from the base branch.
  T-005 runs the tool outside Actions.
- **An open pull request gets the check on its next push or edit,** not at the moment this one merges.
