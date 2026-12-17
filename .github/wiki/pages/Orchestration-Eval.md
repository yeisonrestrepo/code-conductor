# Orchestration Eval

`tools/orch-eval.mjs` is a repo-only, opt-in eval harness that measures what an orchestrated session **produces**, not whether it followed protocol. It runs a reference corpus of ten small requests through real `claude -p` sessions in scratch workspaces, in two arms (proxy-on vs proxy-off), scores every run twice, and prices everything behind a dry-run-by-default cost gate.

> **Billing warning.** The harness is a dry run by default and dispatches nothing. Passing `--yes` dispatches **real `claude -p` sessions, billed to the runner's own Claude account** — the task sessions and the judge calls alike. The printed figure is an estimate, not a cap. Nothing in this repository's test suite, CI, installer, hooks or project template ever invokes it.

## What it measures

Each run drops a corpus item's seeded workspace into a temp directory outside the repository, installs code-conductor into it from the working tree, dispatches the item's request through `claude -p`, and captures the artifacts: the transcript, the exit code, the post-run file tree, and the proxy's `.conductor/proxy/intent.txt`. Scoring reads only those artifacts — outcomes, never protocol compliance.

## The two arms (A/B)

- **Arm A (proxy-on):** the workspace as the installer leaves it.
- **Arm B (proxy-off):** identical, except one line appended to the installed `CLAUDE.md`: `- Proxy: off` (the FEAT-009 toggle). Nothing else differs.

With `--arms both` (the default) every selected item runs its reps in both arms, and the report carries the per-item and overall A/B delta.

## The two layers of scoring

1. **Layer 1 — deterministic checks.** Each corpus item declares checks from a closed vocabulary (`file_exists`, `file_absent`, `file_contains`, `transcript_contains`, `transcript_absent`, `exit_code`) that run over the captured artifacts. A run whose artifacts are missing scores **every check failed** with reason `artifacts missing`; it is never skipped.
2. **Layer 2 — a pinned LLM judge.** The committed `tools/orch-eval/judge-prompt.md` is sent verbatim with the request, the item's `rubric_focus` and the artifacts. The verdict grammar is exactly one `SCORE: <0-10>` line and exactly one `REASON:` line; anything else is recorded against the run as `ORCH_EVAL_JUDGE_INVALID`, never coerced and never silently retried.

**The judge-hash comparability rule:** every result row records the sha256 of the judge prompt file. Two reports are comparable only when their judge hashes match; a changed rubric starts a new baseline.

## Route accuracy

For proxy-on runs the harness parses the captured `.conductor/proxy/intent.txt` with `scripts/proxy-intent.mjs`'s own `parseIntent` and records `match`, `mismatch` (naming both routes), `missing` or `invalid` against the item's `expected_route`. Proxy-off runs record `n/a`. The summary prints matches over total proxy-on runs and itemizes every mismatch.

## The corpus

`tools/orch-eval/corpus/` holds ten JSON items, one per proxy route — a pure lookup (`answer`), a defect, new behavior, a refactor, a docs request, plus plan, review, test-coverage and orchestrate items. Each item is self-contained: `id`, `request`, an inline `workspace.files` map, an `expected_route` drawn from `PROXY_ROUTES`, its layer-1 `checks`, and a one-sentence `rubric_focus`. Schema violations fail loudly as `ORCH_EVAL_CORPUS_INVALID`, before anything is priced or dispatched.

## The cost model

`tools/orch-eval/cost-model.json` is a committed assumptions table: per-run token assumptions for a task run and for a judge call, and per-model per-token prices. Every figure carries the date it was recorded — no bare numbers, no frozen defaults. The estimate printout names the model and the recorded dates and labels itself an estimate.

## How to run

```
node tools/orch-eval.mjs                      # dry run: prints the plan and the estimate, dispatches nothing
node tools/orch-eval.mjs --items c01-lookup-answer --reps 2 --yes   # a real, billed run
```

Flags: `--items <id,…>` selects corpus items, `--arms on|off|both` (default `both`), `--reps <n>` (default 3; fewer than 2 is refused — one sample of a stochastic system is not a measurement), `--out <dir>` (default `tools/orch-eval/results/`, gitignored), `--timeout <seconds>` (default 600) caps each dispatched session — an expired session is recorded as that run's outcome with a nonzero exit, never a hang — `--profiles strict,lean` runs the same items once per profile, setting `CC_PROFILE` for each task session, and records per run the tokens, wall time, and guard denials and asks ([FEAT-084]; the results table lives in `docs/evals/feat084-strict-vs-lean.md`, built by `tools/orch-eval/profile-report.mjs`), and `--yes` to execute. Without `--yes` the run always stops after the printed plan, estimate and billing line, with zero dispatches and exit 0. Exit codes follow `proxy-intent.mjs`: 0 ok, 1 refusal or any run that failed to complete and score, 2 usage.

Task sessions run non-interactively with a scoped permission configuration (`--permission-mode acceptEdits` plus an `--allowedTools` list of Read, Edit, Write, Glob, Grep and Bash), because a non-interactive `claude -p` session denies edits and shell by default and would fail every layer-1 check in both arms while still billing. Judge calls get no tools and run from an empty temporary directory, so the verdict comes only from the artifacts in the prompt, not from this repository's own CLAUDE.md or hooks.

## How to read a report

Results are JSONL under `--out`, one valid row per run (interrupt-safe), each row carrying its layer-1 outcomes, its judge score and reason, its route-accuracy record and the judge-prompt sha256. The summary prints, per item per arm: layer-1 pass rate, layer-2 mean and spread across reps, and the per-item and overall A/B delta. Its header carries the standing rule for acting on the numbers:

> **A split is kept whenever the integrated version scores worse.**

Scores never gate the exit code; a completed run that scored badly still exits 0.

## The opt-in-only contract

The harness is run by a person, by hand — **never CI, never the installer, never a hook**. `tests/tools/orch-eval.test.js` pins the absence: no file under `.github/workflows/`, `lib/installer/`, `.claude/hooks/` or `project-template/` may reference it, and no `package.json` script or `files` entry may wire it in. The same test drives the runner entirely through injected seams, so the suite itself never invokes `claude -p` and never bills anyone.
