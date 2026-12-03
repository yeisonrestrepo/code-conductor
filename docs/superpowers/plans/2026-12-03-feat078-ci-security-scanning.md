# FEAT-078 CI Security Scanning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a CodeQL workflow (the security gate) and a non-blocking creep nightly on a digest-pinned local Ollama model, and teach the action-pin test the `owner/repo/path@sha` form.

**Architecture:** Two new files under `.github/workflows/`, plus contract tests in `tests/installer/workflow.test.js` that read them as text. That file already pins `publish.yml` this way, with no YAML dependency and comment lines stripped. No runtime code changes.

**Tech Stack:** GitHub Actions, CodeQL, creep v0.7.0, Ollama 0.40.17, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-feat078-ci-security-scanning-design.md`

> **Amended 2026-12-03:** Tasks 1 and 2 were reverted after the first PR run (CodeQL Default setup is on, and it rejects an advanced workflow; see the spec's amendment). `codeql.yml` is deleted, and the `[BUG-070]` pin test is back to its `main` form. Task 3, the creep nightly, is what ships.

## Global Constraints

- Every `uses:` is pinned as `owner/repo[/path]@<40-hex> # vX.Y.Z` (`[BUG-070]`), with one SHA per `owner/repo` across all workflows.
- `github/codeql-action` is pinned at `915412ff23e8b7659517e607487dbeae018f2934 # v4.39.5`. `actions/checkout` and `actions/upload-artifact` reuse the SHAs already in `test.yml`.
- The Ollama image is `ollama/ollama@sha256:ccc42bcd3d5fcf7ab0d532b300382154e1a4da56fc666bdb313b78ebdd912754`.
- The model is `qwen2.5-coder:7b`, with digest `dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364`. The created model name is `creep-qwen2.5-coder-7b-dae161e27b0e`.
- creep is `creep_0.7.0_linux_amd64.tar.gz`, with SHA-256 `45c7e051dee075c88d619f4f1dcc2b05abf7517dec3f7c4ea9afc107fad21242` and signer workflow `Ludocius/creep/.github/workflows/release.yml`.
- No `secrets.` reference in `creep-nightly.yml`, no new npm dependency, and no change to `VERSION`, `CHANGELOG.md`, `package.json` or the backlog.

## Review Focus

- **A creep exit code of 3 or 4 (the expected case for an unfit model) must leave the job green.** Pinned by the "scan step exits 0" test in Task 3.
- **A `workflow_dispatch` from a non-`main` ref must not scan.** Pinned by the `refs/heads/main` `if` test in Task 3.
- **A model digest that differs from the pin must stop before any scan.** Pinned by the digest-compare test in Task 3.
- **No step may ever send creep's SARIF to Code Scanning.** Pinned by the "no upload-sarif, no security-events" test in Task 3.
- **A CodeQL sub-action pinned to a different commit than its sibling must fail the pin test.** Pinned by the one-SHA-per-repo test in Task 1.

---

### Task 0: Commit the spec and plan

**Files:**
- Modify: `.gitignore` (add two leaf lines, each in sorted position, inside the tracked-surface block)
- Modify: `.claude/memory/project.md` (the `## Spec: FEAT-078 ...` entry already appended)

- [X] [T-000-A] Add `!/docs/superpowers/plans/2026-12-03-feat078-ci-security-scanning.md` to `.gitignore` in sorted position among the plan leaves. The spec leaf is already present.
- [X] [T-000-B] Run `npx vitest run tests/unit/gitignore-block-parity.test.js`. Expected: PASS.
- [X] [T-000-C] Stage: `git add -u .gitignore .claude/memory/project.md`, then `git add -f docs/superpowers/specs/2026-12-03-feat078-ci-security-scanning-design.md docs/superpowers/plans/2026-12-03-feat078-ci-security-scanning.md`.
- [X] [T-000-D] Commit: `docs: add the FEAT-078 CI security scanning spec and plan [FEAT-078]`.

### Task 1: Pin test accepts the `owner/repo/path@sha` form

**Files:**
- Test: `tests/installer/workflow.test.js` (the `[BUG-070]` describe block)

**Interfaces:**
- Produces: `PIN` captures `owner/repo` as group 1 even when a `/path` follows. That group is the key "one SHA per action" groups by, so `github/codeql-action/init` and `/analyze` share a key.

- [~] [T-001-A] (withdrawn, reverted in 6d9529b) Add the test `accepts an owner/repo/path action and groups it by owner/repo [FEAT-078]`. It checks three things:
  - `PIN` matches `- uses: github/codeql-action/init@915412ff23e8b7659517e607487dbeae018f2934 # v4.39.5`, and group 1 is `github/codeql-action`.
  - `PIN` does not match the same line pinned by `@v4`.
  - `PIN` does not match a line with no `# vX.Y.Z` comment.
- [~] [T-001-B] (withdrawn, reverted in 6d9529b) Run `npx vitest run tests/installer/workflow.test.js -t "BUG-070"`. Expected: the new test FAILS (the path form does not match), and the two existing `[BUG-070]` tests PASS.
- [~] [T-001-C] (withdrawn, reverted in 6d9529b) Change `PIN` to `/^(?:-\s+)?uses: ([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/[A-Za-z0-9_.\/-]+)?@([0-9a-f]{40}) # (v\d+\.\d+\.\d+)$/`.
- [~] [T-001-D] (withdrawn, reverted in 6d9529b) Run the same command. Expected: all three `[BUG-070]` tests PASS.
- [~] [T-001-E] (withdrawn, reverted in 6d9529b) Run `git add -u tests/installer/workflow.test.js docs/superpowers/plans/2026-12-03-feat078-ci-security-scanning.md`, then commit `test: accept owner/repo/path action pins grouped by repository [FEAT-078]`.

### Task 2: CodeQL workflow

**Files:**
- Create: `.github/workflows/codeql.yml`
- Test: `tests/installer/workflow.test.js` (new `describe('codeql workflow [FEAT-078]')`)

- [~] [T-002-A] (withdrawn, reverted in 6d9529b) Write the tests. They read `codeql.yml` with comment lines stripped (`wf` style) and check AC1 and AC2:
  - `push` and `pull_request` both have `branches: [main]`, and there is a `schedule` with one weekly cron (`* * N` day-of-week field).
  - The top-level `permissions: {}` is present.
  - The job permissions are exactly `actions: read`, `contents: read` and `security-events: write`.
  - `languages: javascript-typescript`, `build-mode: none`, `queries: security-extended` and `category: /language:javascript-typescript` are present.
  - `persist-credentials: false` is present.
  - Both the `init` and the `analyze` `uses:` pin `915412ff23e8b7659517e607487dbeae018f2934`.
- [~] [T-002-B] (withdrawn, reverted in 6d9529b) Run `npx vitest run tests/installer/workflow.test.js -t "codeql workflow"`. Expected: every case FAILS with ENOENT.
- [~] [T-002-C] (withdrawn, reverted in 6d9529b) Create `.github/workflows/codeql.yml` per spec §Main path "CodeQL". Use one job, `analyze`, on `ubuntu-latest` with `timeout-minutes: 30`. Its steps are checkout, then init, then analyze.
- [~] [T-002-D] (withdrawn, reverted in 6d9529b) Run `npx vitest run tests/installer/workflow.test.js`. Expected: the whole file PASSES, including `[BUG-070]` over the new file.
- [~] [T-002-E] (withdrawn, reverted in 6d9529b) Run `git add .github/workflows/codeql.yml`, then `git add -u tests/installer/workflow.test.js docs/superpowers/plans/2026-12-03-feat078-ci-security-scanning.md`. Commit `ci: add CodeQL javascript-typescript scanning on push, PR and weekly [FEAT-078]`.

### Task 3: creep nightly workflow

**Files:**
- Create: `.github/workflows/creep-nightly.yml`
- Test: `tests/installer/workflow.test.js` (new `describe('creep nightly workflow [FEAT-078]')`)

- [X] [T-003-A] Write the tests (AC3 to AC9), reading `creep-nightly.yml` with comment lines stripped:
  - The `on:` keys are exactly `schedule` and `workflow_dispatch`. There is no `pull_request` and no `push`.
  - The job carries `if: github.ref == 'refs/heads/main'` and `continue-on-error: true`, and the top-level `permissions: {}` is present.
  - The service image is the pinned Ollama digest. Both the model digest and `creep-qwen2.5-coder-7b-dae161e27b0e` are present, and the step compares the `/api/tags` digest and exits non-zero on a mismatch (it contains `::error::` and `exit 1`).
  - `secrets.` and `CREEP_API_KEY` both appear nowhere.
  - The archive name, the SHA-256 and `gh attestation verify` with `--signer-workflow Ludocius/creep/.github/workflows/release.yml` are present.
  - The policy is written under `$RUNNER_TEMP`, its only host is `127.0.0.1:11434`, and `CREEP_POLICY` points at `runner.temp`.
  - The scan passes `--mode nightly` and `--allow-unfit-model`, and the scan step ends in `exit 0`.
  - `actions/upload-artifact` runs under `if: always()` with the path `.creep/`. `upload-sarif` and `security-events` appear nowhere.
- [X] [T-003-B] Run `npx vitest run tests/installer/workflow.test.js -t "creep nightly"`. Expected: every case FAILS with ENOENT.
- [X] [T-003-C] Create `.github/workflows/creep-nightly.yml` per spec §Main path "creep nightly":
  - Cron `37 3 * * *`, `concurrency: { group: creep-nightly, cancel-in-progress: false }`, `timeout-minutes: 180`.
  - Job permissions are `contents: read` and `attestations: read`.
  - `GH_TOKEN: ${{ github.token }}` is set only on the install step.
  - The policy sets `budget.max_seconds: 7200`.
  - The scan step records `creep doctor` and `creep scan` exit codes in `$GITHUB_STEP_SUMMARY` and then runs `exit 0`.
  - Upload `.creep/` with `retention-days: 14` and `if-no-files-found: warn`.
- [X] [T-003-D] Run `bash -n` over each `run:` block extracted to a temp file. Expected: no syntax error.
- [X] [T-003-E] Run `npx vitest run tests/installer/workflow.test.js`. Expected: the whole file PASSES.
- [X] [T-003-F] Run `git add .github/workflows/creep-nightly.yml`, then `git add -u tests/installer/workflow.test.js docs/superpowers/plans/2026-12-03-feat078-ci-security-scanning.md`. Commit `ci: add a non-blocking creep nightly on a digest-pinned local Ollama model [FEAT-078]`.

## Test List

- [~] [T-101] (withdrawn, reverted in 6d9529b) `tests/installer/workflow.test.js` (Task 1): the path-form pin accepted and grouped by `owner/repo`; `@v4` and a missing comment rejected.
- [~] [T-102] (withdrawn, reverted in 6d9529b) `tests/installer/workflow.test.js` (Task 2): CodeQL triggers, permissions, language, build mode, queries, category and pins.
- [X] [T-103] `tests/installer/workflow.test.js` (Task 3): creep triggers, main-only, non-blocking, digest pins, no secret, verified install, policy locality, flags, artifact-only.

## Commit Order

Task 0 (docs), Task 1 (test), Task 2 (ci), Task 3 (ci). Plan ticks ride the next group's commit; the last group's ticks ride a closeout commit.

## Identified Risks

- **CodeQL Default setup on the repository rejects an advanced workflow's upload.** The PR's CodeQL check shows it. That is an owner setting, so the PR description says so.
- **The creep nightly cannot run before merge,** because `workflow_dispatch` and `schedule` read the default branch. The mitigations are the contract tests and `bash -n`. The owner dispatches it once after merge.
- **Calibration of a 7B model on a CPU runner may approach `timeout-minutes`.** Job-level `continue-on-error` keeps the workflow green. A timeout skips the upload, which the spec accepts.
- **A future Ollama registry re-tag changes the digest.** The model step fails loudly, which is the intended behavior.
