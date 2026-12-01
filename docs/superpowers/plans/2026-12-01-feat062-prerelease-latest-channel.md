# FEAT-062 follow-up: refuse channel "latest" and a repeated --tag, implementation plan

**Goal:** no committed prerelease profile can move npm's `latest` dist-tag through its channel or a second `--tag`.

**Architecture:** two checks inside `scripts/release.mjs`'s profile validation; no new verb, code or field.

**Tech stack:** Node ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-feat062-prerelease-latest-channel-design.md`.

## Global constraints

- Records are not touched: `VERSION`, package versions, `CHANGELOG.md`, the backlog, `.claude/memory/**`, the README
  "Known limits" lines.
- No new dependency. `.claude/release-profile.json` is not changed.
- Never bare `git add -u`; every staging step names its paths.
- Affected suites only, locally: `tests/scripts/release.test.js` and `tests/unit/gitignore-block-parity.test.js`. The
  full suite runs in CI.

---

- [X] [T-000] Task 0: commit the spec and the plan
  - [X] [T-000-A] Add the two leaves to the `.gitignore` tracked-surface block in sorted position.
  - [X] [T-000-B] `git add -f` the spec and the plan, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: add the FEAT-062 prerelease latest channel spec and plan [FEAT-062]"`

### Task 1: the two checks

**Files:**
- Modify: `scripts/release.mjs` (`latestRisk`, `checkPrerelease`)
- Test: `tests/scripts/release.test.js` (`INVALID`, `RISKY`, `SAFE` tables)

- [ ] [T-001] Tests, then the driver
  - [X] [T-001-A] Add to `INVALID`: channel `latest` with the channel reason. Add to `RISKY`: `--tag {channel} --tag latest`, `--tag=next --tag=latest` and `--tag next --tag=next`, with the exactly-one reason. Add to `SAFE`: channels `latest2` and `Latest`, as an `it.each` over the channel.
  - [X] [T-001-B] Run `npx vitest run tests/scripts/release.test.js`. Expected red: the four new refusals only.
  - [X] [T-001-C] Implement per the spec in `scripts/release.mjs`.
  - [X] [T-001-D] Run the affected suites. Expected: all green.
  - [X] [T-001-E] `git add -u scripts/release.mjs tests/scripts/release.test.js` and this plan.
  - [ ] [T-001-F] `git commit -m "fix: refuse a prerelease channel of latest and a repeated npm --tag [FEAT-062]"`

### Task 2: closeout

- [ ] [T-002] Verify and open the PR
  - [ ] [T-002-A] Before and after screenshots of the demo and the test runs, in the scratchpad; never committed.
  - [ ] [T-002-B] Tick the plan, commit, push, and open the PR with `Closes #346`.

## Test list

- [ ] [T-001] `tests/scripts/release.test.js` `[E1]` and `[E4]` rows: channel `latest` refused, a repeated `--tag` refused, near-miss channels accepted.

## Identified risks

- A project whose committed prerelease profile already uses channel `latest` or two `--tag`s now fails validation at
  `digest`. That is the intended refusal, and the reason names the field.
