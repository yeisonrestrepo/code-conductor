# FEAT-078: CI security scanning with CodeQL and a non-blocking creep nightly

Intake of issue #427. Backlog: `[FEAT-078]`. Pillar 5.

> **Amended 2026-12-03 (PR #430): CodeQL is served by the repository's Default setup, not by `codeql.yml`.** The first PR run proved the repository already has CodeQL Default setup enabled (`Analyze (actions)`, `Analyze (javascript-typescript)`), and Code Scanning rejected the advanced workflow's upload: "CodeQL analyses from advanced configurations cannot be processed when the default setup is enabled". The contributor chose to drop `codeql.yml` and ship only the creep nightly. AC1, AC2 and AC10 are withdrawn (Default setup already runs on push and PR to `main` and reports to Code Scanning); the `[BUG-070]` pin test is left unchanged, since no workflow now uses an `owner/repo/path` action.

## Problem

None of the four workflows (`test.yml`, `publish.yml`, `records-guard.yml`, `wiki-sync.yml`) runs a security scan. The repository's tracked `.js` and `.mjs` files, most of them hooks and scripts that handle tool input, are never checked for injection or path traversal. A maintainer reviewing a PR has no static signal for those classes, and no scheduled scan of `main` exists.

## Solution

Add two workflows. `codeql.yml` runs CodeQL `javascript-typescript` on push and pull_request to `main` and weekly, and uploads to Code Scanning. It is the security gate. `creep-nightly.yml` runs creep v0.7.0 against `main` on a nightly schedule and on `workflow_dispatch`, with a local Ollama model in a service container (`qwen2.5-coder:7b` pinned by manifest digest) and no secret. It never fails the run, and it uploads its `.creep/` reports as a workflow artifact, never as SARIF to Code Scanning. The existing action-pin test learns the `owner/repo/path@sha` form that `github/codeql-action/<sub>` uses, and new tests pin both workflows' contract.

## Approaches

| Approach | Trade-off | Verdict |
|----------|-----------|---------|
| A. creep's own GitHub Action (`Ludocius/creep@<sha>`) | It installs a verified release, but it has no input for `--allow-unfit-model`, which is a flag only (no config key can set it). With the pinned 7B, calibration exits 3, sends no file and writes no report. It also uploads SARIF by default, and its Verdict step fails the job on any non-zero exit. | Rejected: the run would never produce a report. |
| B. `go install github.com/Ludocius/creep/cmd/creep@v0.7.0` | It is simple, but it needs `setup-go`, compiles every night, and creep's README notes that "`go install` has no signature to check". | Rejected: no verification. |
| C. Release archive, pinned by SHA-256, plus `gh attestation verify` | It downloads `creep_0.7.0_linux_amd64.tar.gz` and refuses it unless its SHA-256 equals the pinned value and its build attestation names `Ludocius/creep/.github/workflows/release.yml`. It passes any flag, needs no toolchain, and is the install creep documents for a verified binary. | **Chosen.** |

The pinned values were measured on 2026-12-03:

- The archive SHA-256 is `45c7e051dee075c88d619f4f1dcc2b05abf7517dec3f7c4ea9afc107fad21242`. It equals `checksums.txt`, and `gh attestation verify` passed locally with signer `release.yml@refs/tags/v0.7.0`.
- The model manifest digest is `dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364`, the value creep's own `bench.yml` pins for this model.
- The Ollama image is `ollama/ollama@sha256:ccc42bcd3d5fcf7ab0d532b300382154e1a4da56fc666bdb313b78ebdd912754` (0.40.17), as in creep's `ollama-e2e.yml` and `bench.yml`.
- `github/codeql-action` v4.39.5 is commit `915412ff23e8b7659517e607487dbeae018f2934`, the commit the annotated tag points to.

## Behavior

### Main path

**CodeQL (`codeql.yml`)**

1. Triggers: `push` to `main`, `pull_request` to `main`, and a weekly `schedule` (Monday).
2. `permissions: {}` at the workflow level. The job holds `actions: read`, `contents: read` and `security-events: write`.
3. Steps: checkout (no persisted credentials), `codeql-action/init` with `languages: javascript-typescript`, `build-mode: none` and `queries: security-extended`, then `codeql-action/analyze` with `category: /language:javascript-typescript`.
4. Results reach Code Scanning, and alerts show on the PR.

**creep nightly (`creep-nightly.yml`)**

1. Triggers: `schedule` (nightly) and `workflow_dispatch`. No `pull_request`, and never `pull_request_target`.
2. The job runs only when `github.ref == 'refs/heads/main'`. Its permissions are `contents: read` and `attestations: read`. It has `continue-on-error: true` and a `timeout-minutes` bound.
3. Service: Ollama, by image digest, on `127.0.0.1:11434`.
4. **Pinned model step:**
   - Wait for `/api/version`.
   - Pull `qwen2.5-coder:7b`, read its digest from `/api/tags`, and refuse it unless the digest equals the pin.
   - Create `creep-qwen2.5-coder-7b-dae161e27b0e` from it, with `temperature 0`, `seed 7` and `num_ctx 16384`.
5. **Install step:** download the pinned archive, check its SHA-256 with `sha256sum --check`, run `gh attestation verify` with the signer workflow, and extract it to `$RUNNER_TEMP`.
6. **Policy step:** write `$RUNNER_TEMP/creep/policy.yaml`, outside the checkout, with fixed literals only:
   - `defaults.model` is contract `openai`, endpoint `http://127.0.0.1:11434/v1`, and the created model name.
   - `egress.allow` is `["127.0.0.1:11434"]`.
   - `consent` is `["http://127.0.0.1:11434"]`.
   - `budget.max_seconds` bounds the scan.
7. **Scan step** (`CREEP_POLICY` set):
   - Run `creep doctor`.
   - Run `creep scan --mode nightly --allow-unfit-model`.
   - Record the exit code into `$GITHUB_STEP_SUMMARY`.
   - Exit 0 whatever creep returned (the run's verdict is informational).
8. **Upload step** (`if: always()`): `actions/upload-artifact` of `.creep/` as `creep-nightly`, kept for 14 days. No `upload-sarif` and no `security-events` permission.

### Alternative paths

- **A `workflow_dispatch` on a branch other than `main`:** the job is skipped by its `if`, and the run still succeeds.
- **The model is unfit (expected):** with `--allow-unfit-model`, creep scans anyway and labels every model finding `unreliable_model`. The run is marked `UNRELIABLE MODEL` and exits 4. The step records the code, and the job stays green.
- **A file too large for one discovery call:** it is listed `too_large`, and the run is incomplete (exit 4). It is recorded, not failed.
- **The scan deadline (`budget.max_seconds`) passes:** creep writes its partial reports and exits 4. They are recorded and uploaded.

### Error cases

- **The model digest differs from the pin:** the model step fails with `::error::` naming both digests, so no scan runs on an unreviewed model. `continue-on-error` keeps the workflow green, and the failed step is visible in the run.
- **The archive SHA-256 or its attestation does not match:** the install step fails before the binary is extracted or run.
- **Ollama never answers `/api/version`:** the wait loop ends, the model step fails, and no scan runs.
- **The job passes `timeout-minutes`:** the job is cancelled, and job-level `continue-on-error` keeps the workflow conclusion from failing. The upload step does not run after a timeout, which is accepted.
- **CodeQL finds an alert:** it shows in Code Scanning and on the PR. Whether an alert blocks merging is a branch-protection setting, which belongs to the owner and is not set by this change.

## Acceptance Criteria

- [~] **AC1 (withdrawn, see amendment):** `.github/workflows/codeql.yml` triggers on `push` and `pull_request` to `main` and on a weekly `schedule`. It sets `permissions: {}` at the top, and its job holds exactly `actions: read`, `contents: read` and `security-events: write`.
- [~] **AC2 (withdrawn, see amendment):** CodeQL is initialised with `languages: javascript-typescript` and `build-mode: none`, and analysed with `category: /language:javascript-typescript`. Both steps use `github/codeql-action/*@915412ff23e8b7659517e607487dbeae018f2934 # v4.39.5`.
- [ ] **AC3:** `.github/workflows/creep-nightly.yml` triggers only on `schedule` and `workflow_dispatch`, and its job runs only for `refs/heads/main`.
- [ ] **AC4:** the creep job sets `continue-on-error: true`. Its scan step cannot fail the job on a creep exit code: it records the code and exits 0.
- [ ] **AC5:** the creep job declares the Ollama service by image digest. It refuses a model whose `/api/tags` digest differs from `dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364`, and the created model name ends with that digest's first 12 characters.
- [ ] **AC6:** the creep job references no secret (`secrets.` appears nowhere in the file), and `CREEP_API_KEY` is unset.
- [ ] **AC7:** creep is installed from `creep_0.7.0_linux_amd64.tar.gz`, checked against SHA-256 `45c7e051dee075c88d619f4f1dcc2b05abf7517dec3f7c4ea9afc107fad21242` and by `gh attestation verify --signer-workflow Ludocius/creep/.github/workflows/release.yml` before it runs.
- [ ] **AC8:** the policy is written under `$RUNNER_TEMP`, never inside the checkout. Its only endpoint, egress entry and consent are `127.0.0.1:11434`.
- [ ] **AC9:** the scan passes `--mode nightly` and `--allow-unfit-model`. `.creep/` is uploaded with `actions/upload-artifact` under `if: always()`, and the workflow neither uses `upload-sarif` nor holds `security-events: write`.
- [~] **AC10 (withdrawn, see amendment):** the `[BUG-070]` pin test accepts `owner/repo/path@<40-hex> # vX.Y.Z`, and it still requires one SHA per `owner/repo` across all workflows, so `codeql-action/init` and `codeql-action/analyze` must share one commit. The existing seven pins still pass unchanged.
- [ ] **AC11:** new unit tests in `tests/installer/workflow.test.js` pin AC1 to AC9 by reading the two workflow files, following the publish-workflow tests' style: no YAML dependency, and comment lines stripped.
- [ ] **AC12:** zero new npm dependencies, and `package.json` is unchanged.

## Pre-flight analysis

- **Happy path:** each night a `main` run starts Ollama, verifies and creates the pinned model, verifies and installs creep, writes the policy, scans with the unfit model allowed, and uploads `.creep/` while staying green. CodeQL analyses every PR and push and reports to Code Scanning.
- **Failure points:**
  - The Ollama pull may time out on the runner. It is bounded by `--max-time`, and the step fails visibly.
  - Calibration on CPU takes tens of minutes. It is bounded by `timeout-minutes` and `budget.max_seconds`.
  - CodeQL Default setup, if the owner has it enabled, rejects an advanced workflow's upload. That is a repository setting, and the PR description must say so.
  - The `gh attestation verify` network call may fail. The step fails before anything runs, which is the safe direction.
- **Boundary conditions:**
  - No `.creep/` directory (a failure before the scan): `if-no-files-found: warn`.
  - A run on a non-`main` ref: skipped.
  - Two nightly runs at once: `concurrency` group, with no cancel-in-progress.
  - A docs-only PR: CodeQL still runs. That is accepted, since there is no paths filter and CodeQL on JS takes minutes.

## Out of Scope

- Making creep a PR gate. Uploading creep's SARIF to Code Scanning.
- Switching creep to the Anthropic HTTP contract with a `CREEP_API_KEY` secret. That is the issue's named follow-up.
- creep's sandbox and PoC verification (`sandbox.enabled`).
- Caching creep's calibration across nights. Every run calibrates afresh (my call: it keeps the run stateless; it can be revisited when a fit model is pinned).
- Scanning Markdown or prompt files.
- Branch-protection or ruleset changes that would make CodeQL a required check. Those are owner settings.
- Turning off CodeQL Default setup if it is on. That is an owner setting.

## System Impact

- New: `.github/workflows/codeql.yml` and `.github/workflows/creep-nightly.yml`.
- Changed: `tests/installer/workflow.test.js`. The `[BUG-070]` `PIN` regex and the key it groups by change, and new `describe` blocks are added.
- Changed: `.gitignore`, which gets the leaf lines for this spec and its plan in sorted position (the tracked-surface block; `tests/unit/gitignore-block-parity.test.js`).
- Not touched: `VERSION`, `CHANGELOG.md`, `package.json`, `AGENT-READABLE BACKLOG.md` and `README.md`. Those are owner-side records.

### Files Requiring Full Read (deferred to /cc-plan)

_None._

## Complexity Estimate

M. There are two new workflows and a test extension, with no runtime code. The cost sits in getting the pins and the non-blocking semantics exactly right.
