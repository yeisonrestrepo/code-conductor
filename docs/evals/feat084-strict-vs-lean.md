# FEAT-084: strict vs lean profile eval

> **Scope: tooling only.** This file ships the eval tooling and an empty table.
> Issue #475 stays open until a billed run fills the table below and the decision is posted in the epic (#471).

**Status:** not yet run. The table below is the template; it is filled from a real run's results file.

**Item:** `[FEAT-084]` (issue #475), part of the lean-profile epic (#471). Built on the FEAT-080 orchestration eval
harness (`tools/orch-eval.mjs`, issue #437).

## Rule

The default profile may change from strict to lean only if lean matches strict's pass rate (a higher lean pass rate counts as matching) at lower cost (mean tokens per run), with a token figure for every lean run. Otherwise strict stays the default.

Each mean covers only the runs that reported the figure, shown as n = measured/runs; a run without usage (a timeout or a failed dispatch) is left out, never counted as zero. A lean run with no token figure could hide cost, so lean is eligible only when every lean run reported one.

The decision, whichever way it goes, is recorded in the epic (#471).

## Results

| Profile | Runs | Pass rate | Mean tokens per run (n) | Mean wall time (s) (n) | Guard denials | Guard asks | Blocked (deny + ask) |
|---|---|---|---|---|---|---|---|
| strict | pending | pending | pending | pending | pending | pending | pending |
| lean | pending | pending | pending | pending | pending | pending | pending |

Verdict: **pending**.

## Definitions

- **Pass rate:** runs that completed with no recorded error and passed every layer-1 check, over all runs of the
  profile.
- **Tokens:** the sum of every `usage` field (`input_tokens`, `output_tokens`, `cache_creation_input_tokens`,
  `cache_read_input_tokens`) that `claude -p --output-format json` reports for the task session. The judge call is not
  counted, since it is the same for both profiles. Error results that carry `usage` (such as `error_max_turns`)
  count. A run with no usage figure is excluded from the mean, never counted as zero, and the n beside the mean shows
  it.
- **Wall time:** the time from dispatching the task session to its return.
- **Guard denials and asks:** `deny` and `ask` verdicts in the scratch workspace's `.claude/.flow-events.jsonl` after
  the session, counted apart. Lean turns some denials (Guard 1, Guard 3) into asks, and in a headless `claude -p`
  session an ask still blocks the tool, so **Blocked** is their sum and is the figure to compare across profiles.

## How to run

Each real run bills the runner's own Claude account. First print the plan and the cost estimate (dispatches nothing):

```sh
node tools/orch-eval.mjs --profiles strict,lean --arms on --reps 3
```

Then run it, and turn the results file into this report:

```sh
node tools/orch-eval.mjs --profiles strict,lean --arms on --reps 3 --yes
node tools/orch-eval/profile-report.mjs tools/orch-eval/results/results-<stamp>.jsonl --out docs/evals/feat084-strict-vs-lean.md
```

The run itself also writes `profile-report-<stamp>.md` beside the results file. The comparison is only meaningful
once the lean behaviour (#472, #473, #474) is on the branch being measured; before that, both profiles run the same
code and should differ only by noise.
