# FEAT-088: strict vs lean profile eval

**Status:** not yet run. The table below is the template; it is filled from a real run's results file.

**Item:** `[FEAT-088]` (issue #475), part of the lean-profile epic (#471). Built on the FEAT-080 orchestration eval
harness (`tools/orch-eval.mjs`, issue #437).

## Rule

The default profile may change from strict to lean only if lean matches strict's pass rate at lower cost (mean tokens per run). Otherwise strict stays the default.

The decision, whichever way it goes, is recorded in the epic (#471).

## Results

| Profile | Runs | Pass rate | Mean tokens per run | Mean wall time (s) | Guard denials |
|---|---|---|---|---|---|
| strict | pending | pending | pending | pending | pending |
| lean | pending | pending | pending | pending | pending |

Verdict: **pending**.

## Definitions

- **Pass rate:** runs that completed with no recorded error and passed every layer-1 check, over all runs of the
  profile.
- **Tokens:** the sum of every `usage` field (`input_tokens`, `output_tokens`, `cache_creation_input_tokens`,
  `cache_read_input_tokens`) that `claude -p --output-format json` reports for the task session. The judge call is not
  counted, since it is the same for both profiles. A run with no usage figure is excluded from the mean, never
  counted as zero.
- **Wall time:** the time from dispatching the task session to its return.
- **Guard denials:** `deny` verdicts in the scratch workspace's `.claude/.flow-events.jsonl` after the session. An
  `ask` (Guard 2) is not a denial.

## How to run

Each real run bills the runner's own Claude account. First print the plan and the cost estimate (dispatches nothing):

```sh
node tools/orch-eval.mjs --profiles strict,lean --arms on --reps 3
```

Then run it, and turn the results file into this report:

```sh
node tools/orch-eval.mjs --profiles strict,lean --arms on --reps 3 --yes
node tools/orch-eval/profile-report.mjs tools/orch-eval/results/results-<stamp>.jsonl --out docs/evals/feat088-strict-vs-lean.md
```

The run itself also writes `profile-report-<stamp>.md` beside the results file. The comparison is only meaningful
once the lean behaviour (#472, #473, #474) is on the branch being measured; before that, both profiles run the same
code and should differ only by noise.
