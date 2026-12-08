# FEAT-083: multi-harness scope in the public project descriptions, implementation plan

**Goal:** every repository-side one-line description of the project (npm `description`, root `CLAUDE.md` Project
Identity, README opening, wiki Home opening, wiki FAQ answer) states the same scope: built for Claude Code, also
installs for OpenCode, Antigravity CLI and Codex CLI, with coverage that differs by harness. The npm keywords become
the one list the GitHub topics also carry.

**Architecture:** prose and manifest edits only. `package.json` takes V1 and V2 from the spec; root `CLAUDE.md` line 7
takes V1; the wiki `Home.md` opening and `FAQ.md` answer gain the README's scope sentence. In
`tests/tools/repo-invariants.test.js` the FEAT-038 test pins V1 and V2, and one new test pins the scope on every
repository surface, the `CLAUDE.md` / `package.json` equality, and the three installer flags.

**Tech stack:** Node ESM, vitest. No runtime code changes.

**Spec:** `docs/superpowers/specs/2026-12-08-feat083-multi-harness-scope-in-the-public-project-design.md`
(approved; sha256 `d0282e690d16281e7efb77f7ebbb1d55609de5e0f0c4ea6a031459b13360e9c4` at approval; the owner appended an "Amendments (2026-12-08)" section afterwards for the `[FEAT-081]` documentation site, which this plan's tasks do not cover).

## Global constraints

- Records are not touched: `VERSION`, the `package.json` / `package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines. In `package.json` only `description` and `keywords` change.
- No new dependency. No protected surface changes: `bin/code-conductor.mjs` is only read by the new test.
- Out of scope, per the spec: the README and wiki taglines, the README introduction (already carries the scope since
  PR #458), `docs/launch/SHOW-HN-DRAFT.md`, the other wiki pages, the social preview card, publishing to npm.
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git check-ignore` and
  `git ls-files`: this plan file is new and ignored by `/docs/superpowers/plans/*` (`.gitignore:80`) until its leaf
  lands, so `git add -f`; every other file in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Exact values (copied from the spec, do not compose)

**V1** (npm `description`; root `CLAUDE.md` after `- Description: `; GitHub About):

```
A governance layer built for Claude Code that also installs for OpenCode, Antigravity CLI and Codex CLI, with coverage that differs by harness: hooks that check an agent's commands before they run, a spec-first workflow, and project memory the next session reads.
```

Measured with `node` on this branch: 263 characters, and `/[.!?](\s|$)/g` matches `['.']` only.

**V2** (npm `keywords`, in this order; GitHub topics as a set):

```
agent-skills, agentic-development, ai-agents, ai-governance, antigravity-cli, claude, claude-code, claude-code-hooks, claudecode, cli, codex-cli, developer-tools, guardrails, opencode, skills, spec-driven-development, token-efficiency
```

**Home paragraph** (new, after `Home.md` line 5):

```
It is built for Claude Code, and its guards and commands also install for OpenCode, Antigravity CLI and Codex CLI. Coverage differs by harness: see [Harness Support](Harness-Support).
```

**FAQ answer** (replaces `FAQ.md` line 7):

```
A governance layer built for Claude Code that installs slash commands, hooks, guardrails, and a persistent memory system. It enforces a spec-first workflow and cuts token usage. Its guards and commands also install for OpenCode, Antigravity CLI and Codex CLI, and coverage differs by harness: see [Harness Support](Harness-Support).
```

## Decisions this plan takes

1. **The new test reports by surface.** It builds `{ surface: missingNeedles[] }` for the five surfaces, keeps only
   surfaces with a missing needle, and asserts the result equals `{}`. A failure then names the surface and the
   needle, which is what the spec's error case asks ("the new test fails and names the surface").
2. **Slices, as the spec defines them, with CRLF normalized first.** `opening(text)` is the text before the first
   `\n---\n` and throws when there is none (so a removed rule fails loudly rather than widening the slice to the whole
   file). The FAQ slice runs from `\n### What is code-conductor?\n` to the next `\n### `, throwing when the heading is
   missing. The `CLAUDE.md` line is the capture of `/^- Description: (.*)$/m`. `\r\n` → `\n` before slicing, so a
   Windows checkout with CRLF conversion reads the same text.
3. **Needles:** `Claude Code`, `OpenCode`, `Antigravity CLI`, `Codex CLI` as exact substrings; `differs by harness`
   matched case-insensitively, because the README and Home say "Coverage differs by harness" and V1 says "coverage
   that differs by harness".
4. **The flag check is a substring check for `'--opencode'`, `'--antigravity'`, `'--codex'`** in
   `bin/code-conductor.mjs` (today at lines 41, 43, 45), as the spec states; it does not import the CLI, which runs on
   import.
5. **The `- Description:` line in `project-template/CLAUDE.md` is not touched**: it is blank by design and filled per
   project by the installer (spec, System Impact); `tests/scripts/init-wizard.test.js` and the installer-fill tests pin
   that blank line.
6. **Other readers checked, none pins a changed text:** `tests/scripts/docs-sync.test.js` uses fixture wiki pages;
   `commands-parity`, `role-profiles` and `proxy-profile` read `Architecture-Overview.md`, `Band-Roles-and-Agents.md`,
   `Commands-Reference.md`, `Guards-Reference.md` and `Orchestrator-Guide.md` only; `staging-convention.test.js:87` and
   `repo-invariants.test.js:79,157` read root `CLAUDE.md` for unrelated sections or needles that V1 does not contain.
   The wiki link form `[Harness Support](Harness-Support)` is the one `Home.md:14` already uses.

## Test predictions

- **Red step (T-001-C):** `npx vitest run tests/tools/repo-invariants.test.js` runs the whole file (the filter is a
  file path). Expected: `describes itself with the one sentence and keyword list both listings carry` FAILS (old
  description); `states the same harness scope on every repository description surface` FAILS (`package.json`,
  `CLAUDE.md`, `Home.md` and `FAQ.md` miss needles; the README opening already passes its part); every other test in
  the file PASSES.
- **Green step (T-001-I):** every test in the file passes.
- **`npm test` locally and on `ci-node20`, `ci-node24`, `ci-windows-node24`:** no new skip (the new test is not
  gated), so `tools/skip-baseline.json` is unchanged.

---

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Add the leaf `!/docs/superpowers/plans/2026-12-08-feat083-multi-harness-scope-in-the-public-project.md` to the `.gitignore` tracked-surface block, after `!/docs/superpowers/plans/2026-12-07-bug113-powershell-hook-entries-fail-on-every-prompt.md` and before `!/docs/superpowers/plans/pillar-3/2026-12-07-feat080-orchestration-eval-harness.md`.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-08-feat083-multi-harness-scope-in-the-public-project.md`, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: plan for multi-harness scope in the public project descriptions [FEAT-083]"`

### Task 1: pin the scope, then state it

**Files:**
- Modify: `package.json` (`description`, `keywords` only)
- Modify: `CLAUDE.md` (line 7, Project Identity `- Description:`)
- Modify: `.github/wiki/pages/Home.md` (new paragraph after line 5)
- Modify: `.github/wiki/pages/FAQ.md` (line 7)
- Test: `tests/tools/repo-invariants.test.js` (FEAT-038 test updated; one new test in the same `describe`)

- [X] [T-001] Tests first, then the descriptions
  - [X] [T-001-A] Modify `tests/tools/repo-invariants.test.js`, test `describes itself with the one sentence and keyword list both listings carry` (lines 96-111): the `toBe` string becomes V1 exactly; the `keywords` `toEqual` array becomes V2 in V2's order; the ASCII and one-sentence assertions stay unchanged. Its comment gains one line: the same sentence is the root `CLAUDE.md` Project Identity description (FEAT-083), and the keyword list is again identical to the topic list.
  - [X] [T-001-B] Modify `tests/tools/repo-invariants.test.js`: add the test `states the same harness scope on every repository description surface [FEAT-083]` right after the FEAT-038 test, inside the same `describe`, per Decisions 1 to 4. A comment says why: coverage differs by harness, so every opening must name the four and carry the qualifier, and the list must not outlive an installer flag. Body, ≤30 lines: a local `norm = (t) => t.replace(/\r\n/g, '\n')`; `opening(text)` and `faqAnswer(text)` slicers that throw when their boundary is missing; `surfaces = { 'package.json description': pkg.description, 'README.md opening': opening(read('README.md')), 'Home.md opening': opening(read('.github/wiki/pages/Home.md')), 'FAQ.md What is code-conductor?': faqAnswer(read('.github/wiki/pages/FAQ.md')), 'CLAUDE.md Description': claudeLine }`; for each, the missing names among `['Claude Code', 'OpenCode', 'Antigravity CLI', 'Codex CLI']` plus `'differs by harness'` when `/differs by harness/i` does not match; expect the map of non-empty entries `toEqual({})`; expect `claudeLine` `toBe(pkg.description)`; expect `read('bin/code-conductor.mjs')` to contain each of `'--opencode'`, `'--antigravity'`, `'--codex'` (quotes included).
  - [X] [T-001-C] Run `npx vitest run tests/tools/repo-invariants.test.js`. Expected red, the file's full match set: the FEAT-038 test and the new FEAT-083 test FAIL; every other test in the file PASSES (Test predictions). Any other result halts the task.
  - [X] [T-001-D] Modify `package.json`: `description` becomes V1; `keywords` becomes V2 in V2's order. No other field changes; two-space JSON with a trailing newline, as today.
  - [X] [T-001-E] Modify `CLAUDE.md` line 7: `- Description: ` followed by V1. No other line changes.
  - [X] [T-001-F] Modify `.github/wiki/pages/Home.md`: insert a blank line and the Home paragraph (Exact values) after line 5, so it sits before the `---` rule at today's line 7. Lines 1-5 do not change.
  - [X] [T-001-G] Modify `.github/wiki/pages/FAQ.md` line 7: replace it with the FAQ answer (Exact values). The heading at line 5 and the next `### ` question do not change.
  - [X] [T-001-H] Check the record files did not move: `git diff --stat -- VERSION CHANGELOG.md "AGENT-READABLE BACKLOG.md" package-lock.json .claude/memory` prints nothing, and `git diff package.json` shows only the `description` and `keywords` hunks.
  - [X] [T-001-I] Run `npx vitest run tests/tools/repo-invariants.test.js`. Expected: every test in the file passes.
  - [X] [T-001-J] `git add -u package.json CLAUDE.md .github/wiki/pages/Home.md .github/wiki/pages/FAQ.md tests/tools/repo-invariants.test.js docs/superpowers/plans/2026-12-08-feat083-multi-harness-scope-in-the-public-project.md`
  - [X] [T-001-K] `git commit -m "docs: state the multi-harness scope in every public project description [FEAT-083]"`

### Task 2: closeout

- [X] [T-002] Full suite
  - [X] [T-002-A] Run `npm test`. Expected: exit 0, no failure, no new skip (Test predictions); `tools/skip-baseline.json` is not edited.
  - [X] [T-002-B] `git add -u docs/superpowers/plans/2026-12-08-feat083-multi-harness-scope-in-the-public-project.md`, `git commit -m "docs: tick the FEAT-083 plan [FEAT-083]"`.

## Test list

- [X] [T-101] `tests/tools/repo-invariants.test.js` (Task 1): the FEAT-038 test pins V1 and V2 (ASCII and one-sentence rules unchanged); the new FEAT-083 test asserts the `package.json` description, the README opening, the wiki Home opening, the wiki FAQ "What is code-conductor?" answer and the root `CLAUDE.md` description each name Claude Code, OpenCode, Antigravity CLI and Codex CLI and carry "differs by harness"; that the `CLAUDE.md` description equals the `package.json` one; and that `bin/code-conductor.mjs` parses `--opencode`, `--antigravity` and `--codex`.

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (made by the runner at the end of the plan session).
2. Task 1: `package.json`, `CLAUDE.md`, `Home.md`, `FAQ.md`, the test file and the plan ticks, in one commit.
3. Task 2: the closing ticks.

In the build session the runner folds Tasks 1 and 2 into one commit; the grouping above is the order the edits are
made in.

## After the merge (owner, not part of the build)

The spec's owner checklist sets the GitHub About line to V1 and adds the topics `opencode`, `antigravity-cli`,
`codex-cli`, then verifies read-only with `gh repo view yeisonrestrepo/code-conductor --json
description,repositoryTopics`. npm shows V1 and V2 at the next publish, which the release cuts. No step of this plan
touches GitHub settings or npm.

## Identified risks

- **A paste brings a curly apostrophe or a dash into V1** ("agent's"): the ASCII assertion fails at T-001-I. Copy V1
  from this plan's code block, which is ASCII.
- **The `package.json` rewrite reorders or reformats other fields** (an editor or `JSON.stringify` with another
  indent): T-001-H shows extra hunks. Edit the two values in place.
- **The Home paragraph lands after the `---` rule**: the opening slice misses it and the new test fails on
  `Home.md opening`. T-001-F places it before line 7's rule.
- **A slice boundary disappears in a later edit** (README or Home loses its first `---`, FAQ renames the question):
  the slicers throw with the missing boundary, rather than silently testing the whole file.
- **CRLF on a Windows checkout** would make the `\n---\n` and `### ` boundaries miss: `norm` runs before every slice.
- **The GitHub half lags the merge**: npm and the repository say V1 while the About line does not; the acceptance
  criterion for GitHub is met only after the owner's checklist and its read-only check (spec, Alternative paths).
