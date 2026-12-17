# FEAT-084: strict vs lean profile eval on the FEAT-080 harness

**Status:** Approved 2026-12-17 (the user pre-approved the specs of the lean-profile epic, #471)

**Item:** `[FEAT-084]`, the lean-profile epic (#471); this is its eval sub-issue, #475. Scope: tooling only; #475 stays open until a billed run fills the table and the decision is posted in #471. Pillar 5: infrastructure,
ecosystem and quality assurance.

## Problem

The epic adds an opt-in `lean` profile next to the default `strict`. The article it follows warns that its guidance
"may not apply to every harness" and recommends measuring score and cost before and after a change. Lean must not
become the default on reasoning alone, and today there is no instrument that compares the two profiles.

The FEAT-080 orchestration eval (`tools/orch-eval.mjs`, merged in PR #448) already runs a fixed corpus of backlog-shaped
items through real `claude -p` sessions and scores them. It has no profile dimension and records neither tokens, wall
time nor guard denials.

## Solution

1. **`--profiles strict,lean`** on `tools/orch-eval.mjs`. Each selected item runs its arms and reps once per named
   profile. The task session's `claude -p` gets `CC_PROFILE=<profile>` in its environment, which the profile resolver
   (#472) reads first. Without the flag the plan has no profile dimension and behaves as before (rows carry
   `profile: null`). The dry-run plan and the cost estimate count the profile dimension.
2. **Per-run measurements** on every result row:
   - `tokens`: task sessions run with `--output-format json`; the sum of the reported `usage` fields
     (`input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`). The transcript stays
     the session's final text (`result`), so the layer-1 transcript checks are unchanged. Unparseable output records
     `tokens: null`, never 0.
   - `wall_ms`: the time from dispatching the task session to its return.
   - `guard_denials`, `guard_asks`, `guard_blocked`: `deny` and `ask` verdicts in the workspace's
     `.claude/.flow-events.jsonl` (the pre-tool-use hook's flow log) after the session, and their sum. Lean turns some
     denials into asks, and in headless `claude -p` an ask still blocks the tool, so blocked is the comparable figure.
   - Tokens are taken whenever `usage` is present, error results such as `error_max_turns` included. Every mean
     reports n (measured/runs); lean is eligible only when every lean run reported tokens.
3. **`tools/orch-eval/profile-report.mjs`**: summarizes the rows per profile (pass rate, mean tokens, mean wall time,
   total denials), decides the default-change verdict and renders the markdown table. A run passes when it has no
   recorded error and every layer-1 check passed. The harness writes `profile-report-<stamp>.md` beside the results
   file; the same module is a CLI that turns any results file into the committed report.
4. **`docs/evals/feat084-strict-vs-lean.md`**: the committed report, a template with pending figures until a real run.

### Decision rule (stated in every report)

The default profile may change from strict to lean only if lean matches strict's pass rate at lower cost (mean tokens
per run). Otherwise strict stays the default. The verdict is `lean-eligible`, `keep-strict`, or `insufficient-data`
(a profile has no runs, no token figures, or the profiles ran different item sets).

## Run command

Dry run first (dispatches nothing, prints the plan and estimate):

```sh
node tools/orch-eval.mjs --profiles strict,lean --arms on --reps 3
```

With the ten reference items this plans 60 task runs and 60 judge calls (120 dispatches). Then:

```sh
node tools/orch-eval.mjs --profiles strict,lean --arms on --reps 3 --yes
node tools/orch-eval/profile-report.mjs tools/orch-eval/results/results-<stamp>.jsonl --out docs/evals/feat084-strict-vs-lean.md
```

`--arms on` keeps the installed default (proxy on), so the only difference between the two groups of runs is the
profile. The run is only meaningful once #472, #473 and #474 are on the measured branch.

## Acceptance criteria

1. `--profiles` accepts a comma-separated subset of `strict,lean`; anything else is `ORCH_EVAL_USAGE`, exit 2, zero
   dispatches.
2. With `--profiles strict,lean` every selected item runs under both profiles, and each task dispatch carries its
   profile.
3. Each row records `profile`, `tokens`, `wall_ms`, `guard_denials`, `guard_asks` and `guard_blocked`; the A/B
   summary and the failed-run list are keyed by profile.
4. The comparison and the report are unit-tested with fixture rows, including the three verdicts.
5. The committed report states the decision rule and the run command.
6. The test suite never invokes `claude -p`.

## Out of scope

- The lean behaviour itself (#472, #473, #474).
- Running the paid eval: it needs the user and bills their account.
- Changing the default profile, and recording that decision in the epic, which happen after a real run.
