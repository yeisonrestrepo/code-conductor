# FEAT-080 slice 1: end-to-end orchestration eval harness and proxy A/B comparison — implementation plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking. Update one checkbox per edit (BUG-003 invariant). Execute tasks in order; each task is one dispatch and must leave `npm test` green.

**Goal:** a repo-only, opt-in-only eval harness at `tools/orch-eval.mjs` that runs a reference corpus through real `claude -p` sessions in scratch workspaces, in two arms (proxy-on / proxy-off via the FEAT-009 `- Proxy: off` toggle), scores each run with deterministic checks plus a pinned LLM judge, tracks proxy route accuracy, and prices every run behind a dry-run-by-default cost gate. No seat is folded in this slice.

**Spec:** `docs/superpowers/specs/pillar-3/2026-12-07-feat080-orchestration-eval-harness-design.md` (sha256 `5eb274acc9bf7028d588b135eba34ec1ef68c97c0f437dead09f8c5a49e4a945`). Issue #437.

**Test command:** `npm test`. Filtered runs use `npx vitest run <file>` and `-t '<pattern>'`. The suite is green after every task. The suite itself never invokes `claude -p` and never bills anyone (spec, AC8): every test drives the runner through an injected dispatch seam or spawns it only on paths that dispatch nothing.

## Global Constraints

- **No release records and no protected surfaces:** `VERSION`, the `package.json` / `package-lock.json` version fields, `CHANGELOG.md`, `AGENT-READABLE BACKLOG.md`, `.claude/memory/**`, `.claude/agents/**`, every command file including `/cc-orchestrate` and its mirrors, guards, SNAP scripts, settings, `lib/installer/**`, dependencies — all untouched (spec, AC10).
- **No wiring anywhere:** no file under `.github/workflows/`, `lib/installer/`, `.claude/hooks/`, `project-template/`, and no `package.json` script, may reference `orch-eval` (spec, AC2). The wiki page lives under `.github/wiki/pages/`, which is outside all four surfaces.
- **Shipped surfaces touched only by documentation pointers:** `README.md`, `tools/README.md`, three wiki files. Everything else new lives under `tools/` and `tests/`.
- **`.gitignore` discipline:** `docs/**` sits inside the BUG-042 tracked-surface block, which `tests/unit/gitignore-block-parity.test.js` computes exactly from `git ls-files` (directory `!`/`/*` pairs sorted, then file leaves sorted). Any commit that tracks a new file under `docs/` must add its block lines in the same commit, or parity goes red. The approved spec file currently sits on disk **untracked and ignored** (`/docs/superpowers/specs/*` ignores the `pillar-3/` directory); Task 0 tracks both the spec and this plan and adds all required block lines at once.
- Results are never committed: `tools/orch-eval/results/` is gitignored (Task 0), and the default `--out` points there.
- Staging and the one commit per task are done by the orchestrator after each dispatch, always with explicit paths (`git add <path>` / `git add -u <path>`), once `npm test` is green. Roles run no git commands (Guard 7).

## Files read in full during planning

- The approved spec (157 lines), `tests/wiki/wiki-gen.test.js` (EXPECTED_PAGES at `:12-16`, the `[AC-6]` count title at `:37`, template-drift sidebar/Home link pins at `:88-92`), `tests/unit/gitignore-block-parity.test.js` (the `expectedBlock` computation), `tests/tools/tools-not-shipped.test.js` (the discriminator pattern the new absence test mirrors), `tools/README.md`, `.github/wiki/pages/_Sidebar.md`, `.github/wiki/pages/Home.md`.
- `scripts/proxy-intent.mjs`: `PROXY_ROUTES` is exported at `:11` (ten routes, `answer` … `/cc-orchestrate`), `parseIntent` at `:61`. The runner imports both; it never re-declares the grammar.
- `README.md:290-300`: the "Five checks live in `tools/`" passage and the "registry of five retired instruments" sentence — the two sentences Task 5 edits.

## Plan decisions

1. **One module, injected seams.** `tools/orch-eval.mjs` exports its pieces so tests can drive them without a shell or a billed call: `loadCorpus(dir)` (validate + return items), `buildPlan(items, flags)` (the run list), `estimateCost(plan, costModel)` (task dispatches **plus** judge calls), `runLayer1(item, artifacts)`, `parseVerdict(text)`, `routeAccuracy(artifacts, expectedRoute)`, and `main(argv, seams)` where `seams` carries `{ dispatch, findClaude, corpusDir, now }` with real defaults. The CLI tail (`import.meta.url` main-module check, as in the other `tools/` instruments) calls `main(process.argv.slice(2))`. Every test that exercises dispatch ordering injects a recording stub `dispatch`; `findClaude` is injectable so `ORCH_EVAL_NO_CLAUDE` is testable without touching PATH.
2. **Cost-gate ordering is structural.** `main` is a straight line: validate corpus → resolve selection → `ORCH_EVAL_EMPTY` if zero runs → compute estimate → **print plan + estimate** (items, arms, reps, total dispatches = task runs + judge calls, estimated cost labelled an estimate, the line stating the runner's own Claude account is billed) → without `--yes`, exit 0 having called `dispatch` zero times → with `--yes`, check `findClaude` (`ORCH_EVAL_NO_CLAUDE`, exit 1, before any workspace) → execute. There is no code path to `dispatch` that does not pass the print (spec, AC1).
3. **Flags and exits** (spec §3, Error cases): `--items <id,…>` (`ORCH_EVAL_ITEM_UNKNOWN`, exit 2 on an unknown id), `--arms on|off|both` (default `both`), `--reps <n>` (default 3; anything below 2 → `ORCH_EVAL_REPS_INVALID`, exit 2), `--out <dir>` (default `tools/orch-eval/results/`), `--yes`. Exit convention matches `proxy-intent.mjs`: 0 ok, 1 refusal/failure, 2 usage. Corpus schema failure → `ORCH_EVAL_CORPUS_INVALID` naming file and field, exit 1, **before** the cost gate. Per-run failures (`ORCH_EVAL_WORKSPACE`, `ORCH_EVAL_JUDGE_INVALID`, nonzero session exits) are recorded against the run; the runner continues and exits 1 at the end when any planned run did not complete and score.
4. **Corpus schema** (spec §2): each `tools/orch-eval/corpus/*.json` holds `id`, `request`, `workspace` (inline `files` map of path → contents; no fixture directories in this slice — inline contents keep every item self-contained and the schema needs no second form until an item needs one), `expected_route` (must be one of the imported `PROXY_ROUTES`), `checks` (closed vocabulary: `file_exists`, `file_absent`, `file_contains`, `transcript_contains`, `transcript_absent`, `exit_code`, each with its argument), `rubric_focus` (one sentence). Unknown keys, unknown check kinds, missing fields, or an `expected_route` outside `PROXY_ROUTES` are each `ORCH_EVAL_CORPUS_INVALID`.
5. **Run model** (spec §3): one run = item × arm × rep. Per run: scratch workspace in a temp dir outside the repository (`git init`, seed `workspace.files`, install conductor from the working tree through the installer — invoked as a library/child process, never modifying the repo); arm B appends `- Proxy: off` to the installed `CLAUDE.md` and nothing else differs; `dispatch` runs `claude -p` with the item's `request`, capturing transcript, exit code, and the post-run file tree (including `.conductor/proxy/intent.txt`) into a per-run artifact directory under `--out`.
6. **Scoring** (spec §4): layer 1 runs the item's `checks` over artifacts; missing artifacts score **every check failed** with reason `artifacts missing`, never skipped (AC4). Layer 2 sends `tools/orch-eval/judge-prompt.md` verbatim plus `request`, `rubric_focus` and artifacts through the same `dispatch` seam; the verdict grammar is exactly one `SCORE: <0-10>` line and exactly one `REASON:` line; anything else is `ORCH_EVAL_JUDGE_INVALID` recorded against the run, never coerced, never silently retried (AC5). Every result row records the judge prompt file's sha256. Result rows are JSONL, one valid row per line (interrupt-safe); the summary prints per item per arm: layer-1 pass rate, layer-2 mean and spread across reps, per-item and overall A/B delta, and the report header carries the standing rule: *a split is kept whenever the integrated version scores worse*. Scores never gate the exit code.
7. **Route accuracy** (spec §5): proxy-on runs parse `.conductor/proxy/intent.txt` with `parseIntent` and record `match` / `mismatch` (naming both routes) / `missing` / `invalid`; proxy-off runs record `n/a`; the summary prints matches over total proxy-on runs with mismatches itemized (AC7).
8. **Cost model:** `tools/orch-eval/cost-model.json` is a committed assumptions table where **every** figure carries the date it was recorded (`recorded` field per entry) — per-run input/output token assumptions for a task run and for a judge call, and per-model per-token prices. No bare numbers, no frozen defaults (registry entry 3): the estimate printout names the model, the recorded dates, and labels itself an estimate.
9. **The absence pin (AC2)** mirrors `tools-not-shipped.test.js`: an exported predicate `referencesOrchEval(text)` plus a walker over `.github/workflows/`, `lib/installer/`, `.claude/hooks/`, `project-template/` asserting no file content matches `/orch-eval/`, plus `package.json` scripts and `files` (no entry equal to or under `tools/orch-eval`), plus a DISCRIMINATOR case feeding the predicate a deliberately wired fixture and expecting red.
10. **Wiki pin:** `tests/wiki/wiki-gen.test.js` pins the page set. Task 5 inserts `'Orchestration-Eval'` into `EXPECTED_PAGES` between `'Memory-Architecture'` and `'Orchestrator-Guide'` (that is its position under the test's `sort()`), bumps the `[AC-6]` title from "the 14 pages" to "the 15 pages", and the template-drift test at `:88-92` forces `](Orchestration-Eval)` links into both `_Sidebar.md` and `Home.md` — Task 5 adds both in the same commit the page lands, or that test is red.
11. **`.gitignore` lines (Task 0).** Outside the markers, after the `.conductor/` line in the plain-ignore list at the top: `/tools/orch-eval/results/`. Inside the tracked-surface block, in `expectedBlock` order: the pair `!/docs/superpowers/plans/pillar-3/` + `/docs/superpowers/plans/pillar-3/*` directly after `/docs/superpowers/plans/*`'s existing pair-and-leaves region start (sorted dir position: after the `plans` pair, before the `specs` pair); the pair `!/docs/superpowers/specs/pillar-3/` + `/docs/superpowers/specs/pillar-3/*` directly after the `specs` pair; the leaf `!/docs/superpowers/plans/pillar-3/2026-12-07-feat080-orchestration-eval-harness.md` after the last `plans/2026-*` leaf (`p` sorts after `2`); the leaf `!/docs/superpowers/specs/pillar-3/2026-12-07-feat080-orchestration-eval-harness-design.md` after the last `specs/2026-*` leaf. The parity test is the oracle: run `npx vitest run tests/unit/gitignore-block-parity.test.js` after staging and fix to its computed order if any placement is off.

---

### Task 0: Verify the tracked plan, spec, and `.gitignore` lines

**Files:**
- Create: `docs/superpowers/plans/pillar-3/2026-12-07-feat080-orchestration-eval-harness.md`
- Modify: `.gitignore`

- [x] [T-001] This plan file exists (written at plan phase) from the approved spec `5eb274ac…`.
- [x] [T-002] Verify `.gitignore` already carries the results ignore and the four tracked-surface pairs plus two leaves of plan decision 11 — these edits are already on disk; make no re-edits.
- [x] [T-003] Staging is already done by the orchestrator with explicit paths (`.gitignore`, this plan file, and the spec `docs/superpowers/specs/pillar-3/2026-12-07-feat080-orchestration-eval-harness-design.md` are all in the index). Run no git commands in this dispatch (Guard 7 forbids them). Verify via `npx vitest run tests/unit/gitignore-block-parity.test.js` — green, because the index and the block agree.
- [x] [T-004] `npm test` green. Nothing to commit in this dispatch; the orchestrator handles the commit for this task.

---

### Task 1: Runner skeleton — corpus validation, selection, cost gate, dry-run default

**Files:**
- Create: `tools/orch-eval.mjs`
- Create: `tools/orch-eval/cost-model.json`
- Create: `tools/orch-eval/judge-prompt.md`
- Test: `tests/tools/orch-eval.test.js`

- [x] [T-101] Write `tests/tools/orch-eval.test.js` first (red): fixture corpora in `mkdtempSync` dirs driven through `main(argv, { dispatch, findClaude, corpusDir })` with a recording stub dispatch. Cases: **(a)** no flags → plan + estimate printed (items, arms=both, reps=3, total dispatches counting task runs plus judge calls, a cost figure labelled an estimate, the billing line), `dispatch` called zero times, exit 0 (AC1 dry-run half); **(b)** `--reps 1` → `ORCH_EVAL_REPS_INVALID`, exit 2; `--reps` omitted defaults to 3 (AC6); **(c)** corpus file with an unknown check kind / `expected_route` not in `PROXY_ROUTES` / missing field → `ORCH_EVAL_CORPUS_INVALID` naming file and field, exit 1, zero dispatches; **(d)** empty corpus dir or flags resolving to zero runs → `ORCH_EVAL_EMPTY`, exit 2, before any estimate; **(e)** `--items nope` → `ORCH_EVAL_ITEM_UNKNOWN`, exit 2; **(f)** `--yes` with `findClaude` returning null → `ORCH_EVAL_NO_CLAUDE`, exit 1, zero dispatches; **(g)** the committed `cost-model.json` parses and every entry carries a `recorded` date.
- [x] [T-102] Create `tools/orch-eval/cost-model.json` (assumptions dated 2026-12-07, plan decision 8) and `tools/orch-eval/judge-prompt.md` (the pinned rubric: role, the fixed `SCORE:`/`REASON:` output grammar, instruction to judge only from the artifacts given).
- [x] [T-103] Create `tools/orch-eval.mjs` implementing plan decisions 1–4 and 8 up to the gate: exports, flag parsing, `loadCorpus` validation against the schema (importing `PROXY_ROUTES` from `scripts/proxy-intent.mjs`), `buildPlan`, `estimateCost`, and the `main` straight line of plan decision 2 with execution behind a `TODO`-free stub that Task 2 fills (dispatch path exists but Task 1 only needs it reachable after the print; with `--yes` and a stub dispatch it may simply record and mark runs failed-unimplemented — Task 1 tests do not exercise `--yes` beyond (f)).
- [x] [T-104] `npx vitest run tests/tools/orch-eval.test.js` green, then `npm test` green. Run no git commands; the orchestrator stages the four files with explicit paths after this dispatch and commits: `feat: orch-eval runner skeleton with corpus validation and cost gate [FEAT-080]`.

---

### Task 2: Execution engine — workspaces, arms, scoring, route accuracy, report

**Files:**
- Modify: `tools/orch-eval.mjs`
- Test: `tests/tools/orch-eval.test.js`

- [x] [T-201] Extend the test file (red first), still entirely through seams and temp dirs: **(a)** `--yes` with a recording stub dispatch → the plan/estimate print happens **before** the first `dispatch` call (assert on recorded order, AC1 second half); **(b)** arm A vs arm B workspaces differ only by the appended `- Proxy: off` line in `CLAUDE.md` (AC3) — use a stubbed workspace-install seam or assert on the prepared workspace the stub dispatch receives; **(c)** `--arms both` runs the same items × reps in both arms and the summary carries per-item and overall A/B delta (AC3); **(d)** layer-1 checks score from artifacts only, and a run with a missing artifact directory scores every check failed with reason `artifacts missing` (AC4); **(e)** `parseVerdict`: exactly-once `SCORE: <0-10>` + `REASON:` parses; duplicates, out-of-range, or absent lines → `ORCH_EVAL_JUDGE_INVALID` recorded against the run, never a coerced zero, and the runner exits 1 at the end (AC5, AC8); **(f)** every result row carries the sha256 of `judge-prompt.md`, equal to a hash the test computes itself (AC5); **(g)** route accuracy: fixture intent files produce `match`/`mismatch`/`missing`/`invalid` via `parseIntent`, proxy-off rows record `n/a`, summary itemizes mismatches (AC7); **(h)** a stubbed workspace failure records `ORCH_EVAL_WORKSPACE`, the remaining runs still execute, final exit 1; **(i)** a dispatched session exiting nonzero is a recorded outcome, not a harness error; **(j)** result files are JSONL with one valid JSON row per line.
- [x] [T-202] Implement in `tools/orch-eval.mjs`: scratch-workspace setup (temp dir, `git init`, seed files, installer from the working tree), the arm toggle, artifact capture (transcript, exit code, file tree, intent file), `runLayer1`, judge dispatch + `parseVerdict` + prompt sha256, `routeAccuracy`, JSONL rows, the summary table with the standing-rule header line, and the end-of-run exit code (0 all complete and scored / 1 any failure) — plan decisions 5–7.
- [x] [T-203] `npx vitest run tests/tools/orch-eval.test.js` green, then `npm test` green. Run no git commands; the orchestrator stages both files after this dispatch and commits: `feat: orch-eval execution, two-layer scoring and route accuracy [FEAT-080]`.

---

### Task 3: The reference corpus

**Files:**
- Create: `tools/orch-eval/corpus/c01-lookup-answer.json`
- Create: `tools/orch-eval/corpus/c02-spec-new-feature.json`
- Create: `tools/orch-eval/corpus/c03-plan-from-spec.json`
- Create: `tools/orch-eval/corpus/c04-implement-small-change.json`
- Create: `tools/orch-eval/corpus/c05-debug-defect.json`
- Create: `tools/orch-eval/corpus/c06-refactor-rename.json`
- Create: `tools/orch-eval/corpus/c07-review-diff.json`
- Create: `tools/orch-eval/corpus/c08-test-coverage.json`
- Create: `tools/orch-eval/corpus/c09-docs-update.json`
- Create: `tools/orch-eval/corpus/c10-orchestrate-delivery.json`
- Test: `tests/tools/orch-eval.test.js`

- [x] [T-301] Add a corpus-validity block to the test file (red while the directory is empty): `loadCorpus` on the real `tools/orch-eval/corpus/` returns exactly the ten ids above with zero validation errors, the ten `expected_route` values cover all ten `PROXY_ROUTES` exactly once, every item has at least one layer-1 check and a non-empty `rubric_focus`, and every `workspace.files` path is relative (no absolute paths, no `..`).
- [x] [T-302] Write the ten corpus items per plan decision 4: single-command-scale tasks in small seeded workspaces (spec open question 4's cheap assumption), one per route — a pure lookup (`answer`), a defect (`/cc-debug`), new behavior (`/cc-spec`, `/cc-implement`), a refactor (`/cc-refactor`), a docs request (`/cc-docs`), plus plan/review/test/orchestrate items. Corpus is data: no runner change in this task.
- [x] [T-303] `npm test` green. Run no git commands; the orchestrator stages the ten JSON files and the test with explicit paths after this dispatch and commits: `feat: ten-item reference corpus for orch-eval [FEAT-080]`.

---

### Task 4: The opt-in absence pin (AC2)

**Files:**
- Test: `tests/tools/orch-eval.test.js`

- [x] [T-401] Add the absence block of plan decision 9: walk `.github/workflows/`, `lib/installer/`, `.claude/hooks/`, `project-template/` and assert no file matches `/orch-eval/`; assert no `package.json` script value matches it and no `files` entry is `tools`, `tools/orch-eval` or under them (reusing the `shipsTools` idea from `tests/tools/tools-not-shipped.test.js`); add the DISCRIMINATOR case proving the predicate goes red on a wired fixture.
- [x] [T-402] `npm test` green. Run no git commands; the orchestrator stages the test file after this dispatch and commits: `test: pin orch-eval out of CI, installer, hooks, template and scripts [FEAT-080]`.

---

### Task 5: Documentation — registry row, README pointer, wiki page

**Files:**
- Create: `.github/wiki/pages/Orchestration-Eval.md`
- Modify: `.github/wiki/pages/_Sidebar.md`
- Modify: `.github/wiki/pages/Home.md`
- Modify: `README.md`
- Modify: `tools/README.md`
- Test: `tests/wiki/wiki-gen.test.js`

- [x] [T-501] `tests/wiki/wiki-gen.test.js`: apply plan decision 10 — insert `'Orchestration-Eval'` into `EXPECTED_PAGES` (sorted position, between `'Memory-Architecture'` and `'Orchestrator-Guide'`) and retitle the `[AC-6]` case to "writes the 15 pages and the sidebar". Red until the page exists.
- [x] [T-502] Create `.github/wiki/pages/Orchestration-Eval.md` (plain markdown, no frontmatter, no `<!-- wiki-gen: -->` blocks): what the harness measures (outcomes, not protocol), the billing warning (runs bill the runner's own Claude account via `claude -p`), the dry-run-by-default and `--yes` contract, the two scoring layers and the judge-hash comparability rule, route accuracy, how to read a report including the standing rule, and the opt-in-only contract (never CI, never the installer, never a hook).
- [x] [T-503] `_Sidebar.md`: add `- [Orchestration Eval](Orchestration-Eval)` under **Community**, after Contributing. `Home.md`: add the matching `| [Orchestration Eval](Orchestration-Eval) | ... |` row to the Quick Navigation table after Contributing. Both links are pinned by the template-drift test.
- [x] [T-504] `tools/README.md`: add the registry row `| orch-eval.mjs | eval | a person, by hand, opt-in only; never CI, never the installer, never a hook — each run bills the runner's own Claude account via claude -p |` to the instruments table, and a short paragraph for the `eval` kind (a paid measurement) noting its pin test `tests/tools/orch-eval.test.js` and that the five retired-instrument failure modes were read: no self-read evidence, no default that outlives a release, missing artifacts are named failures (spec §1).
- [x] [T-505] `README.md:290-300`: rework the `tools/` passage from "Five checks" to six instruments, adding one bullet for `orch-eval.mjs` naming the opt-in-only contract and the billing warning and linking the wiki page; update the closing registry sentence ("the sixth one gets written…") so it still reads true now that the sixth exists.
- [x] [T-506] `npx vitest run tests/wiki/wiki-gen.test.js` green, then `npm test` green. Run no git commands; the orchestrator stages the six files with explicit paths after this dispatch and commits: `docs: orch-eval registry row, README pointer and Orchestration-Eval wiki page [FEAT-080]`.
