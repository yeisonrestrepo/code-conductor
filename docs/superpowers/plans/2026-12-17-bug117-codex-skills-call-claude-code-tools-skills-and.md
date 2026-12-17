# BUG-117: Codex skills stop calling Claude Code tools, skills and agents, implementation plan

**Goal:** no rendered Codex skill says it was written for Claude Code or names a skill, agent or environment
variable the Codex install does not provide; `cc-orchestrate` and `cc-metrics` no longer ship on Codex, and an
unchanged earlier copy of either is removed on re-install; `critical-review` and `code-simplifier` ship to
`.agents/skills/` as `conductor-*`; the wiki's Codex table says so.

**Architecture:** `lib/installer/harness-commands.mjs` gains `CODEX_PREAMBLE`, `CODEX_SUBSTITUTIONS` (a fixed,
per-command list of exact-text pairs, each of which must match exactly once), `renderCodexSkill`,
`renderBundledSkill`, the Codex exclusions in `renderAll` and the `conductor-*` skill directories in
`staleRenders`. `renderCommand` keeps its `workflow` and `opencode` outputs byte for byte; its `skill` output becomes
`renderCodexSkill`. `lib/installer/deploy.mjs` changes the Codex report line and removes an unchanged earlier
`cc-orchestrate` or `cc-metrics` render. The committed renders under `project-template/.agents/skills/` are
regenerated with `node lib/installer/harness-commands.mjs --write`, never edited by hand.

**Tech stack:** Node ESM, vitest, `node:` builtins only.

**Spec:** `docs/superpowers/specs/2026-12-17-bug117-codex-skills-call-claude-code-tools-skills-and-design.md`
(approved; sha256 `e59662759e492a82b31e2ff17418b74981e88980f5c6daeafe2adf0a6714f06b`).

## Global constraints

- Records are not touched: `VERSION`, `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency, no network, no hook, settings or workflow change. The installer (`lib/installer/`) is protected
  surface: it is exercised only through its tests, never run on this repository.
- AC7: the Claude Code sources (`project-template/.claude/commands/`, `global/commands/`, `skills/`), the
  Antigravity renders (`project-template/.agents/workflows/`, `project-template/.agents/plugins/`) and the OpenCode
  renders (`project-template/.opencode/`) are not edited, and the regeneration must leave them byte-identical.
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new and its directory is ignored until its leaf lands, so `git add -f`; the
  two new `project-template/.agents/skills/conductor-*/SKILL.md` files are new and not ignored, so plain `git add`;
  every other path in this plan is tracked, so `git add -u` (which also stages the deletion of
  `project-template/.agents/skills/cc-orchestrate/` and `cc-metrics/`).
- The runner makes the commits; the commit steps below record the grouping it follows.

## Decisions this plan takes

1. **Substitutions run over the whole normalized source, frontmatter included.** `cc-resume`'s "Claude Code" is in
   its `description` (Behavior step 4, last bullet), which the body alone never reaches. `renderCodexSkill`
   normalizes the text (BOM, CRLF) with the same rule as `splitSource`, applies `CODEX_SUBSTITUTIONS[name]` in list
   order, then splits. "Exactly once" is counted on that normalized text. The BOM/CRLF rule moves into a
   `normalizeSource(text)` helper that `splitSource` also calls, so the two never drift.
2. **Shape of the table.** `CODEX_SUBSTITUTIONS` is a plain object `{ 'cc-x': [[from, to], …] }` exported from
   `harness-commands.mjs`. A `from` is the exact LF source text, copied from the source file, never retyped; `to`
   is the text below, verbatim. `applyCodexSubstitutions(name, text)` counts with `text.split(from).length - 1` and
   throws `` `${name}: Codex substitution ${n} matched ${count} times, expected 1` `` with `n` 1-based, before
   replacing with `text.replace(from, () => to)` (a function, so a `$` in `to` is never a replacement pattern).
3. **The 17 substitutions.** Line numbers are those of the source today; the `from` runs from the first quoted text
   through the last, inclusive, with every line between. `project-template/.claude/commands/` is `PT`.

   | # | Command | `from` | `to` |
   |---|---|---|---|
   | 1 | `cc-debug` | `PT/cc-debug.md` lines 7-14: `Before doing anything else, invoke both skills in order:` … `End with` `` `[VALIDATION]`. `` | T1 |
   | 1 | `cc-docs` | `PT/cc-docs.md` lines 17-21: `` 2. Install the envelope: `` … `This command never commits, stages or reverts anything.` | T2 |
   | 1 | `cc-plan` | `PT/cc-plan.md` Phase 0, lines 44-51: `Before doing anything else, invoke both skills in order:` … `Do not generate steps until both have completed.` | T3 |
   | 2 | `cc-plan` | `PT/cc-plan.md` lines 137-151: `` With it, the `plan` role agent writes the file `` (with its leading space) … `as a plan written in this session would.` | T4 |
   | 1 | `cc-refactor` | `PT/cc-refactor.md` lines 7-14: `Invoke both skills before doing anything else:` … `keeping the main context clean.` | T5 |
   | 1 | `cc-release` | `PT/cc-release.md` lines 26-30: `` 2. `node "$S/orchestrate.mjs" envelope release `` … `This command never commits, stages or reverts anything.` | T6 |
   | 1 | `cc-resume` | `in a fresh Claude Code session` (frontmatter `description`, line 2) | `in a fresh session` |
   | 1 | `cc-review` | `PT/cc-review.md` lines 33-47: `` `/cc-review --spec <path> --plan <path> [target]` hands the review `` … `Do not run Phase 0 or the three-layer review below.` | T7 |
   | 2 | `cc-review` | `PT/cc-review.md` lines 53-60: `Before doing anything else, invoke both skills in order:` … `` section at the end. `` | T8 |
   | 1 | `cc-spec` | `PT/cc-spec.md` lines 44-51: `Before doing anything else, invoke both skills in order:` … `Do not write the spec until both have completed.` | T9 |
   | 2 | `cc-spec` | `PT/cc-spec.md` lines 85-88: `` 1. Run `node "$S/orchestrate.mjs" envelope analyst `` (with its three leading spaces) … `passing the path in single quotes.` | T10 |
   | 3 | `cc-spec` | `PT/cc-spec.md` lines 90-93: `` 1. Run `node "$S/orchestrate.mjs" envelope ux `` (three leading spaces) … `` `audit` reviews the code against them. `` | T11 |
   | 4 | `cc-spec` | `PT/cc-spec.md` lines 148-162: `` With it, the `spec` role agent writes the file `` (leading space) … `as a spec written in this session would.` | T12 |
   | 1 | `cc-stack` | `global/commands/cc-stack.md` line 74: ` /cc-orchestrate start halts ORCH_DOC_LOCATION_INVALID until then.` (leading space) | empty string |
   | 1 | `cc-test` | `PT/cc-test.md` lines 7-22: `` The final suite run belongs to the `qa` role agent `` … `leave the file alone: a run now owns it.` | T13 |
   | 2 | `cc-test` | `PT/cc-test.md` lines 28-34: `` Before doing anything else, invoke the `subagent-driven-development` Superpowers skill: `` … `final file paths only.` | T14 |
   | 3 | `cc-test` | `PT/cc-test.md` line 71: `` After `installed:` in the role dispatch above, the run is qa's: dispatch it as **Dispatch** says, instead of running the suite here. `` (leading space) | empty string |

   Headings (`## Phase 0 — Skill activation`, `## Role dispatch - qa (FEAT-061)`, `## Delegated writing …`, the
   `**The Analyst (--analyst).**` and `**The UX agent (--ux).**` lines, `cc-docs` and `cc-release` step 1) stay, as
   Behavior step 4 says. `cc-test` #3 is not named in the spec's bullet list: without it the rendered "Run tests
   after writing them" step would send the model to the **Dispatch** paragraph that #1 removes. It is a removal of a
   qa-dispatch sentence, inside the spec's "`cc-test`, role dispatch" bullet. `cc-spec` step 1 (the requirements
   check) and `cc-docs`/`cc-release` step 1 (the digests, which only read) are unchanged (spec, Behavior step 4).

   The `to` texts (each a single line; `—` is U+2014, as in the sources):

   - **T1:** ``Before doing anything else, investigate in a sub-agent, if your harness offers one, or in this session, with grep and git log and no inline file reads. Then load the `conductor-critical-review` skill: its Phase 2 RESILIENCE check runs on the proposed fix before it is applied — confirm the fix doesn't introduce a silent failure or new boundary condition. The fix must pass Phase 3 self-correction before being committed. End with `[VALIDATION]`.``
   - **T2:** ``2. Print `docs not dispatched: band agents are not installed for Codex` and stop: never write the documentation in this session.``
   - **T3:** ``Before doing anything else, structure the plan's format and sequencing strategy in this session. Then load the `conductor-critical-review` skill: its Phase 1 runs the Pre-Flight Analysis on the implementation approach — surface failure points and boundary conditions before committing to an ordered step list. Do not generate steps until both have completed.``
   - **T4:** `` With it, print `plan not dispatched: band agents are not installed for Codex` and write the plan in this session, as above. `--delegate` is a flag, not part of the spec name. Then check the plan's task ids as Task ID Requirements says; the plan goes through the approval and the Phase exit branch gate, as a plan written in this session would.`` (leading space)
   - **T5:** ``Before doing anything else, load the `conductor-code-simplifier` skill: it defines the refactoring rules to apply. Make each change as its own step, one change at a time, in a sub-agent, if your harness offers one, or in this session, keeping the main context clean.``
   - **T6:** ``2. Print `release not dispatched: band agents are not installed for Codex` and stop: never edit the release files in this session.``
   - **T7:** ``With `--spec <path>` and `--plan <path>`, print `audit not dispatched: band agents are not installed for Codex` and run the classic review below, against that spec and plan. Without both flags, run the classic review below.``
   - **T8:** ``Before doing anything else, review each layer (Critical / Important / Suggestions) in a sub-agent, if your harness offers one, or in this session — each returns findings, the main context aggregates only. Then load the `conductor-critical-review` skill: it runs Phases 2–4: Adversarial Review (RESILIENCE / EFFICIENCY / FRICTION checks), Self-Correction Loop for any weakness found, and the mandatory `[VALIDATION]` section at the end.``
   - **T9:** ``Before doing anything else, explore the problem space and surface unknowns in this session. Then load the `conductor-critical-review` skill: its Phase 1 runs the Pre-Flight Analysis (Happy Path / Failure Points / Boundary Conditions) on the proposed solution before the spec is written. Do not write the spec until both have completed.``
   - **T10:** ``   1. Print `analyst not dispatched: band agents are not installed for Codex` and continue without it.`` (three leading spaces, so it stays a sub-step of step 2)
   - **T11:** ``   1. Print `ux not dispatched: band agents are not installed for Codex` and continue without it.`` (three leading spaces)
   - **T12:** `` With it, print `spec not dispatched: band agents are not installed for Codex` and write the spec in this session, as above. `--delegate` is a flag, not part of the topic: leave it out of the topic and of the codebase search. The written spec then goes through the approval wait below, as a spec written in this session would.`` (leading space)
   - **T13:** ``Print `qa not dispatched: band agents are not installed for Codex` and continue with the flow below, running the suite in this session.``
   - **T14:** ``Before doing anything else, run the coverage analysis in a sub-agent, if your harness offers one, or in this session. Write each test file in a separate sub-agent, if your harness offers one, or in this session. The main context receives summaries and final file paths only.``

   No `to` contains a token AC1 or AC2 forbids, and every `` the `<name>` skill `` phrase in them names
   `conductor-critical-review` or `conductor-code-simplifier`.
4. **`CODEX_PREAMBLE`**, verbatim:
   ``> code-conductor: in this skill, Read, Grep and Glob mean reading and searching files with your shell; Edit and Write mean your file-editing tool; Bash means your shell. `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the skill. Band agents are not installed for Codex: a step that would need one says what to do instead.``
   `PREAMBLE` stays exported and unchanged: the Antigravity and OpenCode preambles are built from it (AC7), and
   `deploy.mjs` uses it to recognize an earlier render (Decision 7). `git log -L13,13:lib/installer/harness-commands.mjs`
   shows one commit (`dfae110`, FEAT-048) on that line, so every earlier Codex render carried it.
5. **Render shapes.** `renderCodexSkill(name, text)` returns
   `` `---\nname: ${name}\ndescription: ${JSON.stringify(skillDescription)}\n---\n\n${CODEX_PREAMBLE}\n\n${body}` ``,
   the same frame as today with the preamble swapped, so a source without a table entry differs from today's render
   only in that line. `renderBundledSkill(file, text)` (with `file` the repository-relative source path, used in
   its errors) returns
   `` `---\nname: ${AGENT_NAME_PREFIX}${readField(file, fm, 'name')}\ndescription: ${JSON.stringify(readField(file, fm, 'description'))}\n---\n\n${body.replace(/^\n+/, '')}` ``,
   which drops `type: skill` (D2). A missing source file throws Node's `ENOENT` error, which names the path.
6. **Exports and constants.** `CODEX_EXCLUDED = ['cc-orchestrate', 'cc-metrics']`,
   `CODEX_BUNDLED_SKILLS = ['critical-review', 'code-simplifier']` and `BUNDLED_SKILL_DIR = 'skills'`, all exported
   so the tests derive their expectations from them. `renderAll` skips the `skill` output for a name in
   `CODEX_EXCLUDED` and adds `.agents/skills/conductor-<name>/SKILL.md` for each bundled skill.
   `staleRenders`' skills loop takes directories starting with `cc-` or `AGENT_NAME_PREFIX`; with the two exclusions
   that loop already reports `cc-orchestrate` and `cc-metrics` once `renderAll` stops producing them, so
   `writeAll` deletes their committed copies.
7. **Upgrade cleanup in `deploy.mjs`.** `RETIRED_CODEX_SKILLS` is `CODEX_EXCLUDED`, imported with `PREAMBLE` from
   `./harness-commands.mjs` (a module with no side effects when imported). `removeRetiredCodexSkills(cwd, warn,
   report)` runs right after `copyRendered` for `.agents/skills`, only with `codex`. For each name, with
   `dir = <cwd>/.agents/skills/<name>`: no `lstat` entry → nothing; `isUnchangedCodexRender(dir)` → `rmSync(dir,
   { recursive: true, force: true })` and `report` the removed line; otherwise `warn` the left-in-place line (both
   texts verbatim from the spec, Alternative paths). `isUnchangedCodexRender` is true only when `lstat(dir)` is a
   directory (a symlink is not), `readdirSync(dir)` is exactly `['SKILL.md']`, `lstat` of that file is a regular
   file, and its text split on `/\r?\n/` has a line equal to `PREAMBLE` (a checkout with CRLF endings still
   matches). Each function stays under 30 lines with early returns.
8. **Report line.** `copyRendered(…, '.agents/skills', 'the cc-* commands and the conductor-* skills as Codex skills',
   report)`, which prints Behavior step 5's line.
9. **Wiki text** (`.github/wiki/pages/Harness-Support.md`, Codex table; rows replaced or added in place):
   - `` `cc-*` commands `` row: ``Installed as skills in `.agents/skills/cc-*/`, 16 of the 18 commands; ask Codex to use `cc-spec`, `cc-plan` and so on (Codex has no project-level slash commands). `cc-orchestrate` and `cc-metrics` are not installed: a run needs the `CLAUDE_CODE_SESSION_ID` session id, which Codex never sets, and `cc-metrics` reads Claude Code's session logs, which a Codex session does not write. Re-installing removes an unchanged copy of either left by an earlier install and leaves an edited one in place with a warning. Rendered from the Claude Code commands with a Codex preamble; a step that needs a skill or agent the Codex install lacks is rendered as its in-session fallback``
   - new row after it, `` Bundled skills ``: ``Installed as `.agents/skills/conductor-critical-review/` and `.agents/skills/conductor-code-simplifier/`, the two bundled skills the `cc-*` skills load; the prefix leaves a skill of your own named `critical-review` or `code-simplifier` untouched. The superpowers skills are not installed for Codex: each `cc-*` skill does that step in the session``
   - Band agents row: ``Not installed for Codex (out of scope per `[FEAT-048]`'s design). A step that would dispatch one prints `<role> not dispatched: band agents are not installed for Codex` and continues in the session; `cc-release <version>` and `cc-docs --release` stop there instead. No `AGENTS.md` ships either, so Codex does not load the `CLAUDE.md` rules block``
   `Getting-Started.md` line 98-99 (`# with --codex: skills/`) stays accurate: `--codex` still writes `skills/`
   only, so it is not edited (AC9 asks it to stay accurate, not to change).

## Test predictions

- Today (`main` @ `bb65936d`, measured in this session): `npx vitest run tests/installer/harness-commands.test.js
  tests/installer/commands-parity.test.js tests/installer/deploy.test.js` → 3 files, 442 tests, all pass.
- T-001-B (red): the new tests import `CODEX_PREAMBLE`, `CODEX_SUBSTITUTIONS`, `CODEX_EXCLUDED`,
  `CODEX_BUNDLED_SKILLS`, `BUNDLED_SKILL_DIR`, `renderCodexSkill` and `renderBundledSkill`, which do not exist, so
  `tests/installer/harness-commands.test.js` fails to load (a missing-export `SyntaxError`) and reports no test.
- T-001-H (after the regeneration): the same file passes whole; `commands-parity.test.js` passes with the Codex
  copies dropped (T-001-G); `deploy.test.js` still passes, because its fixture carries its own `cc-spec` skill.
- T-002-B (red): in `deployProject: cc-* commands for Antigravity and Codex (FEAT-048)`, the updated
  `installs only the skills with codex` row and the new rows that expect a removal or a warning FAIL (old report
  line; nothing removed or warned); `no earlier render: nothing removed or reported`, `leaves a host's own
  critical-review skill alone` and every other row in the file PASS.
- Full suite: no new skip (no test in this plan depends on the platform), so `tools/skip-baseline.json` does not
  change.

---

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Add the leaf `!/docs/superpowers/plans/2026-12-17-bug117-codex-skills-call-claude-code-tools-skills-and.md` to the `.gitignore` tracked-surface block, after `!/docs/superpowers/plans/2026-12-17-bug116-post-compact-hook-writes-through-a-symlinked.md`.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-17-bug117-codex-skills-call-claude-code-tools-skills-and.md`, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: plan for Codex skills that stop calling Claude Code tools, skills and agents [BUG-117]"`

### Task 1: the Codex render, its tests and the regenerated skills

**Files:**
- Modify: `lib/installer/harness-commands.mjs`
- Delete: `project-template/.agents/skills/cc-orchestrate/`, `project-template/.agents/skills/cc-metrics/` (by `--write`)
- Modify: `project-template/.agents/skills/cc-*/SKILL.md` (16 files, by `--write`)
- Create: `project-template/.agents/skills/conductor-critical-review/SKILL.md`, `project-template/.agents/skills/conductor-code-simplifier/SKILL.md` (by `--write`)
- Test: `tests/installer/harness-commands.test.js`
- Test: `tests/installer/commands-parity.test.js`

- [X] [T-001] Tests first, then the renderer, then the renders
  - [X] [T-001-A] Modify `tests/installer/harness-commands.test.js`: import the seven new exports (Test predictions); in `renderCommand`, the row `adds the preamble once and keeps the source body unchanged` checks `workflow` against `PREAMBLE` and `skill` against `CODEX_PREAMBLE` (each split into 2 parts, each ending `\nSay hi to $ARGUMENTS.\n`). Add a describe `renderCodexSkill (BUG-117)`:
    - frontmatter is today's (`name`, `description` with the "Use when" sentence); `CODEX_PREAMBLE` appears once and `PREAMBLE` not at all; a name with no table entry keeps the body unchanged;
    - a CRLF or BOM source renders like its LF form;
    - `renderCodexSkill('cc-resume', <real source>)`'s frontmatter says `in a fresh session` and not `Claude Code` (Decision 1);
    - AC6: for every `[name, list]` of `CODEX_SUBSTITUTIONS`, the source (found under `SOURCE_DIRS`) exists, `name` is not in `CODEX_EXCLUDED`, and each `from` occurs exactly once in the normalized source;
    - AC6: the real `cc-stack` source with substitution 1's `from` removed throws `cc-stack: Codex substitution 1 matched 0 times, expected 1`; the same `from` doubled throws `… matched 2 times, expected 1`;
    - `CODEX_PREAMBLE` contains none of `Claude Code`, `written for`, `Skill(`, `Agent(`.
  - [X] [T-001-B] Same file: add a describe `renderBundledSkill (BUG-117)`: `name: conductor-critical-review` and the source description in the frontmatter, no `type:` line, body after one blank line equal to the source body without its leading newlines; a source without `name` throws `skills/x/SKILL.md: missing frontmatter name`; one without `description` throws `… missing frontmatter description`.
  - [X] [T-001-C] Same file: add a describe `staleRenders: Codex skills (BUG-117)` on a `mkdtempSync` repo root (removed in `afterEach`) whose `project-template/.agents/skills/` holds `cc-orchestrate/`, `conductor-old/`, `conductor-critical-review/` and `mine/`; with a `rendered` map that has only `.agents/skills/conductor-critical-review/SKILL.md`, `staleRenders` returns `['.agents/skills/cc-orchestrate', '.agents/skills/conductor-old']` (sorted) and never `mine` (AC3).
  - [X] [T-001-D] Same file, describe `rendered files stay in sync with the sources (drift)`: the count row expects `sources.length * 2 + (sources.length - CODEX_EXCLUDED.length) + CODEX_BUNDLED_SKILLS.length + agents.length * 2`, and the rendered `.agents/skills/` keys, sorted, equal the `cc-*` sources minus `CODEX_EXCLUDED` plus `conductor-<bundled>` (AC3). A new row reads `readdirSync(project-template/.agents/skills)` and expects the same directory list (AC3, committed side). Then a describe `committed Codex skills (BUG-117)` over every `project-template/.agents/skills/*/SKILL.md`, one `it.each` row per file:
    - AC1/AC5: contains none of `Claude Code`, `written for`, `cc-orchestrate`, `cc-metrics`;
    - AC2: contains none of `Skill(`, `Agent(`, `subagent_type`, `CLAUDE_CODE_`, `` `Explore` ``, `~/.claude/skills`, `brainstorming`, `writing-plans`, `subagent-driven-development`, `Superpowers skill`, `orchestrate.mjs" envelope`, `orchestrate.mjs" start`; and every match of ``/the `([^`]+)` skill/g`` names a directory under `project-template/.agents/skills/`.
    - AC4, one row per role, `[role, skill, fallback]`: `analyst`/`cc-spec`/`and continue without it.`; `ux`/`cc-spec`/`and continue without it.`; `spec`/`cc-spec`/`and write the spec in this session, as above.`; `plan`/`cc-plan`/`and write the plan in this session, as above.`; `audit`/`cc-review`/`and run the classic review below, against that spec and plan.`; `qa`/`cc-test`/`and continue with the flow below, running the suite in this session.`; `docs`/`cc-docs`/`and stop: never write the documentation in this session.`; `release`/`cc-release`/`and stop: never edit the release files in this session.` Each asserts the committed skill contains `` `${role} not dispatched: band agents are not installed for Codex` ${fallback} ``.
  - [X] [T-001-E] Run `npx vitest run tests/installer/harness-commands.test.js`. Expected red: the file fails to load on the missing exports (Test predictions). Any other result halts the task.
  - [X] [T-001-F] Modify `lib/installer/harness-commands.mjs`: header comment says the Codex skill has its own preamble and substitutions (BUG-117); add `normalizeSource` and use it in `splitSource` (Decision 1); add `CODEX_PREAMBLE` (Decision 4), `CODEX_EXCLUDED`, `CODEX_BUNDLED_SKILLS`, `BUNDLED_SKILL_DIR` (Decision 6), `CODEX_SUBSTITUTIONS` (Decision 3; each `from` copied from the source file by line range, each `to` verbatim from Decision 3), `applyCodexSubstitutions` (Decision 2), `renderCodexSkill` and `renderBundledSkill` (Decision 5); `renderCommand`'s `skill` becomes `renderCodexSkill(name, text)`, its `workflow` and `opencode` unchanged; `renderAll` and `staleRenders` as Decision 6. A one-line comment above `CODEX_SUBSTITUTIONS` says why (each entry replaces a step the Codex install cannot run, and a miss throws so a source edit cannot ship it).
  - [X] [T-001-G] Modify `tests/installer/commands-parity.test.js` (AC10): drop `project-template/.agents/skills/cc-spec/SKILL.md` from `SPEC_COPIES` (line 134); drop `project-template/.agents/skills/cc-orchestrate/SKILL.md` from both `HARNESS_MIRRORS` (lines 448, 455) and from the BUG-099 `it.each` list (line 538); drop `project-template/.agents/skills/cc-release/SKILL.md` from the BUG-090 AC10 `it.each` list (line 733). The FEAT-062 list (line 747) keeps its Codex copy: its phrases are in the Handoff section, which no substitution touches. Each list keeps its Claude Code, Antigravity and OpenCode copies.
  - [X] [T-001-H] Run `node lib/installer/harness-commands.mjs --write`. Expected: `rendered <n> files`, with `n` the drift row's count; `git status --short project-template` shows the 16 `cc-*` skills modified, `cc-orchestrate/SKILL.md` and `cc-metrics/SKILL.md` deleted, the two `conductor-*` directories new, and nothing else.
  - [X] [T-001-I] Run `git diff --stat origin/main -- project-template/.claude/commands global/commands skills project-template/.agents/workflows project-template/.agents/plugins project-template/.opencode`. Expected: empty (AC7).
  - [X] [T-001-J] Run `npx vitest run tests/installer/harness-commands.test.js tests/installer/commands-parity.test.js`. Expected: both files pass whole, no skip.
  - [X] [T-001-K] `git add -u lib/installer/harness-commands.mjs project-template/.agents/skills tests/installer/harness-commands.test.js tests/installer/commands-parity.test.js docs/superpowers/plans/2026-12-17-bug117-codex-skills-call-claude-code-tools-skills-and.md`, then `git add project-template/.agents/skills/conductor-critical-review/SKILL.md project-template/.agents/skills/conductor-code-simplifier/SKILL.md`.
  - [X] [T-001-L] `git commit -m "fix: render Codex skills with their own preamble and in-session fallbacks, and ship the bundled skills they load [BUG-117]"`

### Task 2: the installer's Codex path

**Files:**
- Modify: `lib/installer/deploy.mjs` (imports; the Codex `copyRendered` call at line 402; the new cleanup next to it)
- Test: `tests/installer/deploy.test.js` (describe `deployProject: cc-* commands for Antigravity and Codex (FEAT-048)`, line 1087)

- [X] [T-002] Tests first, then the cleanup
  - [X] [T-002-A] Modify `tests/installer/deploy.test.js`: import `PREAMBLE` from `../../lib/installer/harness-commands.mjs`; in the describe at line 1087, the row `installs only the skills with codex` expects `code-conductor: installed the cc-* commands and the conductor-* skills as Codex skills in .agents/skills/`. Add rows (AC8), each writing into `home/.agents/skills/` before `deployProject(asset, home, { ...out.opts, codex: true })`:
    - `removes an unchanged earlier cc-orchestrate render (BUG-117)`: `cc-orchestrate/SKILL.md` = `---\nname: cc-orchestrate\n---\n\n${PREAMBLE}\n\nbody\n`; the directory is gone; `said` contains `code-conductor: removed the cc-orchestrate Codex skill, which cannot run on Codex`;
    - `removes an unchanged earlier cc-metrics render with CRLF endings (BUG-117)`: the same with `cc-metrics` and `\r\n`; gone, reported;
    - `leaves an edited earlier render in place with a warning (BUG-117)`: `cc-metrics/SKILL.md` with the `PREAMBLE` line plus `cc-metrics/notes.md`; both files remain; `warned` contains `code-conductor: left .agents/skills/cc-metrics/ in place: it is not an unchanged code-conductor render, and cc-metrics cannot run on Codex`;
    - `leaves a render without the old preamble in place with a warning (BUG-117)`: `cc-orchestrate/SKILL.md` = `my own\n`; remains, warned with the `cc-orchestrate` line;
    - `no earlier render: nothing removed or reported (BUG-117)`: no `said` or `warned` line contains `removed the` or `left .agents/skills/`;
    - `leaves a host's own critical-review skill alone (BUG-117)`: `critical-review/SKILL.md` = `host`; it still reads `host`;
    - `removes nothing without the codex option (BUG-117)`: an unchanged `cc-orchestrate` render, `deployProject` with `antigravity: true` only; the file remains.
  - [X] [T-002-B] Run `npx vitest run tests/installer/deploy.test.js`. Expected red, as Test predictions says: the report-line row and the two removal rows and the two warning rows FAIL; the other three new rows and every existing row PASS. Any other result halts the task.
  - [X] [T-002-C] Modify `lib/installer/deploy.mjs`: import `CODEX_EXCLUDED` and `PREAMBLE` from `./harness-commands.mjs`; add `isUnchangedCodexRender(dir)` and `removeRetiredCodexSkills(cwd, warn, report)` above `deployProject`, with a one-line comment saying why (an earlier install shipped these two, and they cannot run on Codex); line 402 passes the Decision 8 label; after it, `if (codex) removeRetiredCodexSkills(cwd, emit, report);` (Decision 7).
  - [X] [T-002-D] Run `npx vitest run tests/installer/deploy.test.js tests/installer/cli.test.js`. Expected: both files pass whole.
  - [X] [T-002-E] `git add -u lib/installer/deploy.mjs tests/installer/deploy.test.js docs/superpowers/plans/2026-12-17-bug117-codex-skills-call-claude-code-tools-skills-and.md`
  - [X] [T-002-F] `git commit -m "fix: the Codex install names the conductor-* skills and removes an unchanged cc-orchestrate or cc-metrics skill [BUG-117]"`

### Task 3: the wiki's Codex table

**Files:**
- Modify: `.github/wiki/pages/Harness-Support.md` (Codex table, lines 55-56)

- [X] [T-003] Wiki, then the full suite
  - [X] [T-003-A] Modify `.github/wiki/pages/Harness-Support.md`: replace the `` `cc-*` commands `` and Band agents rows and add the Bundled skills row between them, with the Decision 9 text (AC9).
  - [X] [T-003-B] Check `.github/wiki/pages/Getting-Started.md` lines 98-99 still read `# with --codex: skills/` and that `--codex` writes only `skills/` under `.agents/` (Decision 9); no edit.
  - [X] [T-003-C] Run `npm test`. Expected: exit 0, no failure, no new skip (Test predictions).
  - [X] [T-003-D] Run the AC7 diff of T-001-I again. Expected: empty.
  - [X] [T-003-E] `git add -u .github/wiki/pages/Harness-Support.md docs/superpowers/plans/2026-12-17-bug117-codex-skills-call-claude-code-tools-skills-and.md`
  - [X] [T-003-F] `git commit -m "docs: the Harness Support page lists the Codex skills that ship and what a band step does there [BUG-117]"`

### Task 4: closeout

- [X] [T-004] Plan ticks
  - [X] [T-004-A] `git add -u docs/superpowers/plans/2026-12-17-bug117-codex-skills-call-claude-code-tools-skills-and.md`, `git commit -m "docs: tick the BUG-117 plan [BUG-117]"`.

## Test list

- [X] [T-101] `tests/installer/harness-commands.test.js` (Task 1): the Codex render's frontmatter, preamble, CRLF/BOM forms and the `cc-resume` description; every substitution matches its source once and a missing or doubled one throws the Error-cases message (AC6); the bundled render's frontmatter and errors; `staleRenders` reports a leftover `cc-orchestrate` and an unknown `conductor-*` skill and never a host's own (AC3); the drift count and the committed `.agents/skills/` list (AC3); every committed Codex skill free of the AC1, AC2 and AC5 tokens, with every `` the `<name>` skill `` resolving (AC1, AC2, AC5); the eight `<role> not dispatched` lines with their fallbacks (AC4).
- [X] [T-102] `tests/installer/commands-parity.test.js` (Task 1): the Codex copies dropped from the `cc-spec` hand-back, `cc-orchestrate` and `cc-release` BUG-090 lists; the other copies kept (AC10).
- [X] [T-103] `tests/installer/deploy.test.js` (Task 2): the new report line; an unchanged earlier `cc-orchestrate` or `cc-metrics` render removed (LF and CRLF); an edited one or one without the old preamble left with the warning; no line when there is none; a host's `critical-review` skill untouched; nothing removed without `codex` (AC8).

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (the spec is already committed).
2. Task 1: the renderer, its tests, the parity lists and the regenerated `.agents/skills/`.
3. Task 2: the installer's Codex path and its tests.
4. Task 3: the wiki page.
5. Task 4: plan ticks.

## Identified risks

- **A `from` retyped instead of copied** (an em dash, a curly quote, a trailing space) matches zero times: the render
  throws the Error-cases message naming the command and the entry, in T-001-H and in the AC6 row, so it cannot ship
  silently. Copy each `from` from the source file by line range.
- **Two sources edited later**: a substitution that stops matching fails `writeAll` and the drift test with the
  command's name, which is the intended guard (spec, Error cases).
- **A Codex render still naming something the install lacks** (a phrase this plan did not foresee): the AC1/AC2 rows
  run over every committed skill, so it fails in T-001-J; the fix is a further substitution in the same table, not
  a weaker test.
- **AC7 drift**: `--write` re-renders every harness; T-001-I and T-003-D diff the Claude Code, Antigravity and
  OpenCode paths against `origin/main`, so a change to `renderCommand`'s other outputs or to `splitSource` shows
  there.
- **Removing a user's directory**: the cleanup removes only a directory holding exactly a regular `SKILL.md` with the
  old preamble line, never follows a symlink, and only under `--codex`; every other case warns and keeps it (T-002
  rows).
- **The drift count**: the arithmetic happens to equal today's (two skills out, two in), so the count row alone would
  not catch a wrong exclusion; the sorted key list and the committed-directory rows (T-001-D) do.
