# FEAT-080 slice 1: the end-to-end orchestration eval harness and its proxy A/B comparison

- **Item:** `[FEAT-080]` End-to-End Orchestration Quality Eval and Evidence-Gated Folding of Define-Band Seats, issue [#437](https://github.com/yeisonrestrepo/code-conductor/issues/437).
- **Status:** DRAFT, awaiting owner approval.
- **Slice boundary, set by the owner on #437:** this first PR delivers ONLY the eval harness and its A/B comparison capability. No seat is folded here. The fold candidates named in the backlog entry (the proxy front door, `analyst`/`ux`, the Define band's `spec` → `plan` sequence) are evaluated by later slices, each gated on this instrument's measurements.

## Problem

The repository's tests pin the orchestration **protocol** — SNAP grammar, guards, envelopes, route tables — but nothing measures orchestration **outcomes**. The backlog entry adopts the standard of Anthropic's "Building agents: when to fold subagents into your main agent loop" (2026-10-22): a subagent split earns its costs (lossy summary hand-offs, roughly 2x latency per nested loop, coordination sprawl, fragmented evals) only when it buys parallel independent trajectories, a fresh discardable context, or black-box verification. Deciding whether a Define-band seat or the proxy front door earns its split requires an outcome measurement that does not exist. The first deliverable is therefore the measuring instrument itself: a reference corpus, repeated runs, two-layer scoring, route-accuracy tracking, and an A/B comparison of the one seat whose on/off toggle already ships (`- Proxy: off` in the project `CLAUDE.md`, FEAT-009 slice 2).

A second constraint shapes everything below: **runs bill the runner's own Claude account**, because the harness exercises real sessions through `claude -p`. The instrument must be impossible to trigger by accident and must price a run before dispatching anything.

## Solution

### 1. A repository-local instrument under `tools/`

The harness lives beside `id-ceiling.mjs` as repo-only infrastructure:

- `tools/orch-eval.mjs` — the runner CLI.
- `tools/orch-eval/corpus/` — one JSON file per reference item (see §2).
- `tools/orch-eval/judge-prompt.md` — the pinned LLM-as-judge rubric prompt (see §4).

Like every file in `tools/`, nothing here ships: `tools/` is absent from `package.json` `files` and untouched by `lib/installer/deploy.mjs`, both pinned by `tests/tools/tools-not-shipped.test.js`. The harness is a new instrument **kind** in the `tools/README.md` registry table — `eval` (a paid measurement), beside `query` and `invariant` — with its "Run by" cell reading: *a person, by hand, opt-in only; never CI, never the installer, never a hook — each run bills the runner's own Claude account via `claude -p`*. Per the registry's standing rule, the instrument carries the test that pins its semantics (`tests/tools/orch-eval.test.js`), and the five retired-instrument failure modes in `tools/README.md` were read before writing this sixth: the harness never reads its own predicted output back as evidence (every score comes from run artifacts the dispatched session produced), carries no default that can outlive a release (no hardcoded model prices without a stated date, no frozen targets), and a missing artifact is a named failure, never a silent pass.

**Explicitly opt-in, enforced:** no file under `.github/workflows/`, `lib/installer/`, `.claude/hooks/`, `project-template/`, and no `package.json` script, references `orch-eval`. A test pins this absence the same way `tools-not-shipped.test.js` pins the manifest, with a discriminator proving the assertion can fail.

### 2. The reference corpus

Each corpus item is one JSON file declaring:

- `id` — stable item name (e.g. `c01-bugfix-named-file`).
- `request` — the free-text developer request the session receives, verbatim.
- `workspace` — the scratch fixture: files to seed into a fresh workspace before the run (paths and contents, or a named fixture directory under `tools/orch-eval/corpus/fixtures/`).
- `expected_route` — the route the proxy should emit for this request, one of the ten `PROXY_ROUTES` of `scripts/proxy-intent.mjs` (`answer`, `/cc-spec`, …, `/cc-orchestrate`). Used for route-accuracy tracking (§5).
- `checks` — the deterministic layer-1 checks (§4): each one of a small closed vocabulary (`file_exists`, `file_absent`, `file_contains`, `transcript_contains`, `transcript_absent`, `exit_code`), with its argument.
- `rubric_focus` — one sentence handed to the judge naming what "good" means for this item.

The corpus targets about 10 items, per the backlog entry, spanning the routes: at least one pure lookup (`answer`), one defect, one new-behavior request, one refactor, one docs request. The corpus is data; adding an item never changes the runner.

### 3. The run model and the cost gate

One **run** = one corpus item × one arm × one repetition:

1. The runner creates a fresh scratch workspace in a temp directory outside the repository (`git init`, seed the item's `workspace` fixture, install conductor into it from the working tree through the installer). The repository itself is never written.
2. **Arm A (proxy-on):** the installed project `CLAUDE.md` is left as deployed, so the Proxy-First rule routes the request through the `proxy` agent. **Arm B (proxy-off):** the runner appends the line `- Proxy: off` to the same file, the FEAT-009 toggle, before the session starts. Nothing else differs between arms.
3. The runner dispatches `claude -p` in that workspace with the item's `request`, capturing the transcript, exit code, and the workspace's post-run file tree (including `.conductor/proxy/intent.txt` when present) into a per-run artifact directory.
4. Both scoring layers (§4) run over those artifacts.

**Each item runs more than once.** Repetitions default to 3 and the runner refuses `--reps 1` with `ORCH_EVAL_REPS_INVALID`; variance across repetitions is part of the report, because a single sample of a stochastic system is not a measurement.

**The cost gate.** Before dispatching anything, the runner prints the full plan: items selected, arms, repetitions, total `claude -p` dispatches (task runs **plus** judge calls), and an estimated cost for that total, computed from a committed assumptions table in `tools/orch-eval/cost-model.json` (per-run token assumptions and per-model prices, each entry carrying the date it was recorded, never a bare number — the frozen-literal lesson of registry entry 3). The printout labels the figure an estimate and states that the runner's own Claude account is billed.

- **Without `--yes`, the runner is a dry run:** it prints the plan and estimate, dispatches nothing, and exits 0.
- **With `--yes`, it prints the same plan and estimate first**, then dispatches.

There is no path that reaches `claude -p` before the estimate has printed.

Selection flags: `--items <id,…>` (subset of the corpus), `--arms on|off|both` (default `both`), `--reps <n>` (default 3, minimum 2), `--out <dir>` (default `tools/orch-eval/results/`, which is gitignored).

### 4. Two-layer scoring

**Layer 1 — deterministic, from artifacts and logs.** Each item's `checks` run against the per-run artifacts: files the task should have produced exist with the named content, files it must not touch are absent, the transcript holds (or omits) named strings, the exit code matches. Every check result is recorded pass/fail with its evidence path. A run whose artifacts are missing scores every check failed with the reason `artifacts missing`, never skipped — an instrument that returns the same answer whether or not its subject is present is not measuring its subject (registry entry 5).

**Layer 2 — LLM-as-judge, pinned prompt.** The judge receives `tools/orch-eval/judge-prompt.md` verbatim, the item's `request` and `rubric_focus`, and the run's artifacts, and returns a verdict in a fixed grammar (a `SCORE: <0-10>` line plus a `REASON:` line, each exactly once). The prompt file is pinned: the runner records the file's sha256 in every result row, so two reports are comparable only when their judge hashes agree, and a prompt edit is visible in the data rather than silently shifting scores. An unparseable verdict is the named error `ORCH_EVAL_JUDGE_INVALID` recorded against that run — never coerced to a zero, never retried silently (the FEAT-056 unparseable-verdict rule, applied here). The judge is dispatched through `claude -p` too, so judge calls are counted in the cost gate.

**The report.** Results are written as one JSON row per run plus a summary per item per arm: layer-1 pass rate, layer-2 score mean and spread across repetitions, and the A/B delta per item and overall. The runner prints the summary table and exits; interpretation (fold or keep) is a later slice's owner decision, not this instrument's output. The standing rule from the backlog entry is recorded in the report header: **a split is kept whenever the integrated version scores worse.**

### 5. Route-accuracy tracking

For every proxy-on run, the runner reads `.conductor/proxy/intent.txt` from the workspace, parses its `ROUTE:` with the same grammar `proxy-intent.mjs check` pins, and records one of: `match` (equals `expected_route`), `mismatch` (names both), `missing` (no intent file: the Proxy-First rule was skipped or failed), or `invalid` (file present, unparseable). The summary reports route accuracy as matches over total proxy-on runs, with the mismatches itemized. Proxy-off runs record `n/a`. This is the "route-accuracy tracking while the proxy exists" the backlog entry requires before any fold decision about the front door.

### 6. Documentation

- **Wiki:** a new page `.github/wiki/pages/Orchestration-Eval.md` — what the harness measures, the billing warning, the dry-run-by-default contract, how to read a report — plus its `_Sidebar.md` entry.
- **README:** one pointer in the existing `tools/` section (the "Five checks live in `tools/`" passage, which becomes six instruments), naming the harness, its opt-in-only contract and the billing warning, linking the wiki page.
- **`tools/README.md`:** the registry row described in §1.

## Behavior

### Main path

1. `node tools/orch-eval.mjs` with no flags: validates the corpus, prints the full-corpus, both-arms, 3-reps plan and cost estimate, dispatches nothing, and exits 0 — the dry run is the default.
2. `node tools/orch-eval.mjs --yes`: validates the corpus, prints the same plan and estimate first, then for each planned run creates the scratch workspace, dispatches `claude -p`, captures the artifacts (§3), scores both layers (§4), and records route accuracy for proxy-on runs (§5).
3. The runner writes one JSON result row per run, prints the summary table (§4), and exits 0 when every planned run completed and was scored. Scores themselves never gate the exit code — this is a measurement, not an invariant.

### Alternative paths

- Selection flags narrow the plan — `--items`, `--arms`, `--reps`, `--out` (§3) — and the printed plan and estimate always describe the narrowed selection, never the full corpus.
- A dispatched session that exits nonzero or times out: recorded as that run's outcome and scored over whatever artifacts exist (layer 1 will show the failures); not a harness error.
- Interrupting the runner leaves at most one scratch workspace behind in the temp directory and never a partial write inside the repository; result rows already written remain valid JSON (one row per line).

### Error cases

- `claude` CLI not found on PATH: `ORCH_EVAL_NO_CLAUDE`, before any workspace is created, exit 1.
- A corpus file that fails schema validation (unknown check kind, `expected_route` not in `PROXY_ROUTES`, missing field): `ORCH_EVAL_CORPUS_INVALID` naming the file and field, before the cost gate, exit 1 — a bad corpus never gets priced, let alone dispatched.
- An empty selection — the corpus directory holds no items, or the flags resolve to zero planned runs: `ORCH_EVAL_EMPTY`, exit 2, before the cost gate; a plan of zero runs is a usage error, never a silent success.
- `--reps` below 2: `ORCH_EVAL_REPS_INVALID`, exit 2 (bad usage), matching the `proxy-intent.mjs` exit convention (0 ok, 1 refusal, 2 usage).
- `--items` naming an unknown id: `ORCH_EVAL_ITEM_UNKNOWN`, exit 2.
- Workspace setup failure (installer error, temp dir not writable): `ORCH_EVAL_WORKSPACE` recorded against that run; the runner continues the remaining runs and exits 1 at the end because a planned run did not complete.
- `ORCH_EVAL_JUDGE_INVALID`: recorded against the run as in §4; the runner continues and exits 1 at the end.
- Exit code summary: 0 when every planned run completed and was scored; 1 when any run or scoring step failed; 2 on bad usage.

## Acceptance criteria

- **AC1:** `node tools/orch-eval.mjs` without `--yes` prints items, arms, repetitions, total dispatch count (task runs plus judge calls) and an estimated cost from the committed, dated `cost-model.json`, dispatches nothing, and exits 0. With `--yes` the identical plan and estimate print before the first dispatch. Pinned by a test that stubs the dispatch seam and asserts zero dispatches without `--yes` and estimate-before-dispatch ordering with it.
- **AC2:** no file under `.github/workflows/`, `lib/installer/`, `.claude/hooks/`, `project-template/`, and no `package.json` script, references `orch-eval`; `tools/orch-eval*` is absent from `package.json` `files` and never deployed. Pinned by a test with a discriminator proving it can fail.
- **AC3:** arm B differs from arm A only by the appended `- Proxy: off` line in the scratch workspace's `CLAUDE.md`; a `--arms both` run executes the same corpus items and repetition count in both arms and reports the per-item and overall A/B delta.
- **AC4:** layer-1 checks score from run artifacts only; a run with missing artifacts scores every check failed with the reason recorded, never skipped.
- **AC5:** the judge prompt is a committed file whose sha256 appears in every result row; an unparseable verdict records `ORCH_EVAL_JUDGE_INVALID` against the run and is never coerced to a score; the verdict grammar is pinned by a test.
- **AC6:** `--reps` defaults to 3 and refuses values below 2 with `ORCH_EVAL_REPS_INVALID`.
- **AC7:** every proxy-on run records route accuracy as `match`/`mismatch`/`missing`/`invalid` against the item's `expected_route`, parsed with the `proxy-intent.mjs` grammar, and the summary reports the accuracy figure with mismatches itemized.
- **AC8:** each named error case above produces its named code and documented exit code, pinned by `tests/tools/orch-eval.test.js` with the dispatch seam stubbed — the test suite itself never invokes `claude -p` and never bills anyone.
- **AC9:** `.github/wiki/pages/Orchestration-Eval.md` exists with the billing warning and dry-run contract, `_Sidebar.md` links it, the README `tools/` section names the harness, and the `tools/README.md` registry carries its row.
- **AC10:** no change to any agent profile, `/cc-orchestrate`, guards, SNAP, settings, the installer, dependencies, or the version.

## Out of scope

- Folding any seat — the proxy front door, `analyst`/`ux`, or `spec`/`plan` — or any edit to `.claude/agents/*`, their mirrors, or `/cc-orchestrate`. Each fold is its own later slice, gated on this instrument's measurements, one seat at a time.
- The Verify-band seats (`audit`, `security`, `qa`), the test-writer/code split, and the review loop: excluded by the backlog entry as black-box verification.
- Running the harness in CI, at install, or from any hook, in any form.
- Version bumps and owner records (backlog state flips, CHANGELOG), which the owner rules at landing.
- Scoring the proxy's outbound wrap mode; this slice measures the inbound A/B (see open question 6).
- Any change to the two human approval gates or document hashes — they are untouched because nothing in the Define band changes here.

## System Impact

Everything new lives under `tools/` and `tests/tools/`, outside every shipped surface; the shipped codebase is touched only by documentation pointers. No agent profile, command, guard, SNAP script, hook, installer file, setting, dependency or version changes (AC10), and the absence of any wiring into CI, the installer, hooks or `package.json` scripts is itself an acceptance criterion (AC2).

Files affected:

- `tools/orch-eval.mjs` (new), `tools/orch-eval/corpus/*.json` and `tools/orch-eval/corpus/fixtures/` (new), `tools/orch-eval/judge-prompt.md` (new), `tools/orch-eval/cost-model.json` (new)
- `tests/tools/orch-eval.test.js` (new)
- `tools/README.md` (registry row, kind `eval`)
- `.gitignore` (`tools/orch-eval/results/`)
- `.github/wiki/pages/Orchestration-Eval.md` (new), `.github/wiki/pages/_Sidebar.md`
- `README.md` (pointer in the `tools/` section, around lines 290–300)

Read but unchanged: `scripts/proxy-intent.mjs` (route grammar), `project-template/CLAUDE.md` (Proxy-First toggle), `lib/installer/deploy.mjs` (workspace install path), `tests/tools/tools-not-shipped.test.js` (the manifest pin the new absence test mirrors), `docs/superpowers/specs/2026-11-30-feat009-proxy-front-door-design.md`.

### Files Requiring Full Read (deferred to /cc-plan)

_None. Every file this spec relies on was read within budget; the plan phase needs no deferred full reads._

## Complexity Estimate

**M** — several new files, but all of them isolated, repo-only instrument code behind a stubbed dispatch seam, with zero edits to protected or shipped surfaces; the risk is concentrated in the runner's cost-gate ordering and artifact handling, both pinned by `tests/tools/orch-eval.test.js`.

## Open questions (for the owner at the approval boundary)

1. **Cost model source.** The codebase has no precedent for pricing a `claude -p` run. Is a committed, dated assumptions table (`cost-model.json`, overridable by flag) the right mechanism, and what per-run token assumption should seed it?
2. **Judge model.** Which model judges — the fast model (cheaper, FEAT-009 precedent for bounded jobs) or the core model (better judgment, higher bill)? The estimate covers judge calls either way.
3. **Where evidence lives.** Results are gitignored here, but the later fold slices need durable evidence for the "scores no worse than the split" rule. Are summary reports committed (where?), attached to the tracking issue, or recorded by the owner?
4. **Corpus depth.** Are the ~10 reference items single-command tasks in a scratch workspace (cheap, bounded, what this spec assumes), or full `/cc-orchestrate` runs of replayed backlog items (far costlier per repetition)? The backlog entry says "reference backlog items"; the cost gate makes either honest, but the corpus fixtures differ substantially.
5. **Corpus size at first landing.** Is "about 10" binding for this PR, or may it land with a smaller smoke corpus plus the schema, growing by data-only follow-ups?
6. **Wrap-mode scoring.** Should the A/B also measure the outbound wrap (reply quality under `wrap-check`), or is inbound routing plus final-result quality the whole first measurement, as assumed here?
7. **Judge prompt pinning strength.** Is recording the prompt's sha256 in each result row sufficient, or should the runner refuse to compare reports across differing hashes outright?
