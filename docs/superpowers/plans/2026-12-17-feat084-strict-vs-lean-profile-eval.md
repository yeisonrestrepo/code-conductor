# FEAT-084: strict vs lean profile eval, implementation plan

**Goal:** the FEAT-080 harness runs the same items under `strict` and `lean` and produces a per-profile table of pass
rate, tokens, wall time and guard denials and asks, with the default-change rule stated.

**Architecture:** a `--profiles` flag and per-run measurements in `tools/orch-eval.mjs`; the comparison and markdown
rendering in a new `tools/orch-eval/profile-report.mjs`; the committed report template in
`docs/evals/feat084-strict-vs-lean.md`.

**Tech stack:** Node ESM, vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-17-feat084-strict-vs-lean-profile-eval-design.md` (approved).

## Global constraints

- The suite never invokes `claude -p`; every dispatch is a stub, every report is built from fixture rows.
- The harness stays opt-in: nothing in CI, the installer, the hooks or the project template references it (FEAT-080
  absence pin).
- New files under `docs/` get their leaf lines in the `.gitignore` tracked-surface block, in sorted position, and are
  staged with `git add -f` before those lines land.

## Tasks

- [x] **Task 1: tests.** `tests/tools/orch-eval-profiles.test.js`: the `--profiles` flag (plan, dry run, usage
  errors), per-run measurements, `countGuardVerdicts`, `parseSessionOutput`, `summarizeProfiles`, `decideDefault`
  (three verdicts), `renderReport`, the report CLI and the committed template.
- [x] **Task 2: harness.** `tools/orch-eval.mjs`: `--profiles`, the profile loop in `buildPlan`, `CC_PROFILE` and
  `--output-format json` in the default dispatch, `tokens`, `wall_ms`, `guard_denials`, `guard_asks`, `guard_blocked` on each row, the profile
  report beside the results.
- [x] **Task 3: report module.** `tools/orch-eval/profile-report.mjs` with its CLI.
- [x] **Task 4: docs.** `docs/evals/feat084-strict-vs-lean.md`, the `tools/README.md` registry row, the wiki
  `Orchestration-Eval.md` flag line, the `.gitignore` leaves.
- [x] **Task 5: verify.** `npx vitest run tests/tools/orch-eval-profiles.test.js tests/tools/orch-eval.test.js
  tests/unit/gitignore-block-parity.test.js tests/wiki/wiki-gen.test.js`.
