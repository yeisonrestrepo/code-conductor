# BUG-117: Codex skills call Claude Code tools, skills and agents that Codex does not provide

**Status:** Approved 2026-12-17 by independent review (round 2)

**Item:** `[BUG-117]` (intake of issue #486, part 3 of 3). Pillar 5: infrastructure, ecosystem and QA.

## Problem

`npx @yeison.restrepo.r/code-conductor --project --codex` copies the 18 rendered skills from
`project-template/.agents/skills/cc-*/SKILL.md` into the project's `.agents/skills/`, where
Codex reads them. `renderCommand` in `lib/installer/harness-commands.mjs` builds each one as the
generic `PREAMBLE` plus the unchanged Claude Code source body, while the Antigravity workflow
and the OpenCode command each get a preamble of their own. So, on Codex:

1. Every skill opens with "this command was written for Claude Code" and asks the model to
   translate Claude Code tools as it goes.
2. `Skill({ skill: "critical-review" })` (`cc-spec`, `cc-plan`, `cc-review`, `cc-debug`) and
   `Skill({ skill: "code-simplifier", … })` (`cc-refactor`) name skills the installer puts in
   `~/.claude/skills/`, which Codex does not read.
3. `brainstorming` (`cc-spec`), `writing-plans` (`cc-plan`) and `subagent-driven-development`
   (`cc-debug`, `cc-refactor`, `cc-review`, `cc-test`) are superpowers plugin skills; the
   installer handles that plugin only for Claude Code.
4. `Agent({ subagent_type: "<role>", … })` dispatches band agents that are not installed for
   Codex: `analyst`, `ux` and `spec` (`cc-spec`), `plan` (`cc-plan`), `audit` (`cc-review`),
   `qa` (`cc-test`), `docs` (`cc-docs --release`), `release` (`cc-release <version>`).
   `cc-review` and `cc-test` also name Claude Code's built-in `Explore` sub-agent.
5. `cc-orchestrate` runs `orchestrate.mjs start`, which halts `ORCH_NO_SESSION_ID` without
   `CLAUDE_CODE_SESSION_ID`, a variable Codex never sets. `cc-metrics` reads Claude Code's
   session logs, which a Codex session does not write.
6. `cc-resume`'s description says "in a fresh Claude Code session".

The wiki's Harness Support page says a band dispatch does not resolve on Codex and states the
session id limit for OpenCode and Antigravity, but not for Codex; the skills say neither. A
Codex user who asks for `cc-spec`, `cc-plan`, `cc-review`, `cc-debug`, `cc-refactor`,
`cc-test`, `cc-docs`, `cc-release` or `cc-orchestrate` gets steps that cannot be followed as
written.

## Solution

Give the Codex render its own rendering, the way OpenCode and Antigravity have theirs, and
leave the Claude Code sources, the Antigravity workflows and plugin agents and the OpenCode
commands and agents byte-for-byte unchanged. A new `renderCodexSkill(name, text)` in
`lib/installer/harness-commands.mjs` builds each Codex skill from the same source as today,
with a Codex preamble that does not mention Claude Code, and applies a fixed, per-command list
of exact-text substitutions (`CODEX_SUBSTITUTIONS`), each of which must match its source exactly
once or the render throws. The substitutions replace every step that needs something the Codex
install lacks with the step's own in-session fallback. The two bundled skills those steps use,
`critical-review` and `code-simplifier`, are rendered into `.agents/skills/` as
`conductor-critical-review` and `conductor-code-simplifier`, so Codex can load them. `cc-orchestrate` and `cc-metrics`
are not rendered for Codex, and a re-install removes the copies an earlier `--codex` install
left. A test over the committed renders pins the acceptance criteria, and the wiki's Codex table
is updated to match.

## Decisions

The entry leaves four questions to the spec. Each is decided here, with the reason.

- **D1. `cc-orchestrate` and `cc-metrics` do not ship on Codex.** `cc-orchestrate` cannot start,
  resume or approve a run without `CLAUDE_CODE_SESSION_ID` (`scripts/orchestrate.mjs`, the
  `ORCH_NO_SESSION_ID` refusals), and Guards 5, 6 and 7, which a run depends on, are not
  available on Codex (wiki, Harness Support). `cc-metrics` reads Claude Code's session logs and
  has nothing to read in a Codex session. A skill whose only possible outcome is a refusal
  still costs every Codex session its description in context. Making either work on Codex is a
  feature, not this fix. Three sources name `cc-orchestrate`: `cc-stack`'s step for a
  `CLAUDE.md` that records only one of `- Specs:` and `- Plans:` (`/cc-orchestrate start halts
  ORCH_DOC_LOCATION_INVALID until then.`), and the `--delegate` sections of `cc-spec` and
  `cc-plan` (`continue with \`/cc-orchestrate\`, or end the run`). Behavior step 4 removes each
  of those mentions from the Codex render, so no rendered Codex skill names either command,
  which the AC5 test checks. No source names `cc-metrics` outside its own file.
- **D2. The bundled skills go to the project's `.agents/skills/`, renamed with the `conductor-`
  prefix.** That folder is where the cc-* skills already go, and it is the only folder the
  `--codex` path writes skills to: writing to a user-level Codex folder would be a new location
  outside the project. The prefix is `AGENT_NAME_PREFIX`, already used for the band agents on
  OpenCode and Antigravity for the same reason: a user's own `critical-review` skill in that
  folder keeps its name and is never overwritten, because the installer overwrites only the
  `cc-*` and `conductor-*` names it owns. Only the two skills a Codex render names are rendered;
  `verbosity`, `memory-first` and `agent-delegation` are named by none.
  The rendered skill keeps the source body unchanged (neither source names a Claude Code tool,
  skill or agent: `grep -n -i 'claude\|Skill(\|Agent(\|subagent\|Explore'` over both returns
  nothing) and gets frontmatter with only `name` and `description`, dropping the source's
  `type: skill`, which Codex does not define.
- **D3. `cc-spec` and `cc-plan` (and `cc-debug`, `cc-refactor`, `cc-review`, `cc-test`) carry
  an inline fallback for the superpowers skills instead of stopping.** Each source already says
  in one sentence what its superpowers skill contributes ("explores the problem space and
  surfaces unknowns", "structures the format and sequencing strategy", "delegates
  investigation"). The Codex render states that sentence as the step to do in the session.
  Stopping would make the main spec-first workflow unusable on Codex for a step the rest of the
  command does not depend on.
- **D4. Band agents for Codex are out of scope.** `[FEAT-048]`'s design left them out, and
  Guards 5, 6 and 7, which give a band role its tool mask and scope, are not available on Codex,
  so a Codex band agent would run without the checks that define it. Instead, each step that
  would dispatch one prints `<role> not dispatched: band agents are not installed for Codex`
  and follows the fallback the source already gives for a dispatch that cannot happen: continue
  in this session (`analyst`, `ux`, `spec`, `plan`, `audit`, `qa`) or stop (`docs`, `release`),
  as the Claude Code source does when its envelope is refused. `cc-release --init` and
  `--handoff` and the inline part of `cc-docs` need no agent and ship unchanged.

## Behavior

### Main path

1. `node lib/installer/harness-commands.mjs --write` (the existing `writeAll` entry point; without
   `--write` it prints its usage and exits 2) re-renders
   `project-template/`. For each `cc-*` source except `cc-orchestrate` and `cc-metrics`, it
   writes `.agents/skills/<name>/SKILL.md` from `renderCodexSkill(name, text)`:
   - frontmatter `name: <name>` and the description as today
     (`<source description>. Use when the user asks for /<name> or <name>.`);
   - one blank line, then `CODEX_PREAMBLE`, one blank line, then the source body after
     `CODEX_SUBSTITUTIONS[name]`, applied in list order.
2. It also writes `.agents/skills/conductor-critical-review/SKILL.md` and
   `.agents/skills/conductor-code-simplifier/SKILL.md` from `skills/critical-review/SKILL.md`
   and `skills/code-simplifier/SKILL.md` (D2), with frontmatter `name: conductor-<source name>`
   and the source description, then the source body.
3. `CODEX_PREAMBLE` says, without naming Claude Code: Read, Grep and Glob mean reading and
   searching files with your shell; Edit and Write mean your file-editing tool; Bash means your
   shell; `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the skill;
   band agents are not installed for Codex, and a step that would need one says what to do
   instead.
4. `CODEX_SUBSTITUTIONS` replaces, per command:
   - **`cc-spec`, `cc-plan`, `cc-debug`, `cc-refactor`, `cc-review`, `cc-test`, Phase 0:** the
     `Skill(...)` block and the paragraph after it become one paragraph that names the
     in-session step from D3 and the `conductor-critical-review` or `conductor-code-simplifier`
     skill where the source invokes `critical-review` or `code-simplifier`, keeping the phase
     numbers the source names (for example "Phase 1 runs the Pre-Flight Analysis"). A source
     sentence that names `Explore` or "the `subagent-driven-development` Superpowers skill"
     becomes "a sub-agent, if your harness offers one, or in this session".
   - **`cc-spec` analyst and UX intake (steps 2 and 3):** with `--analyst` or `--ux`, print
     `analyst not dispatched: band agents are not installed for Codex` (or `ux …`) and
     continue without it. Step 1, the requirements document check, is unchanged.
   - **`cc-spec` and `cc-plan`, `--delegate`:** one substitution per command replaces the whole
     section body after its first sentence ("Without `--delegate` in `$ARGUMENTS`, skip this
     section: this session writes the spec, as above.", or "the plan"): the "With it, …"
     paragraph and steps 1 to 6, including the envelope install, the `is live in this session`
     case that sends the user to `/cc-orchestrate`, the `Agent(...)` dispatch and the envelope
     clear. The replacement says: with `--delegate`, print `spec not dispatched: band agents are
     not installed for Codex` (or `plan not dispatched: …`) and write the document in this
     session, as above, as the source does when the envelope is refused; the written spec then
     goes through the approval wait below (for `cc-plan`: check the task ids as Task ID
     Requirements says, then the approval and the Phase exit branch gate). The `is live in this
     session` case is dropped rather than rewritten, because it needs a live orchestrated run,
     which cannot start on Codex (D1). The section heading and its first sentence stay.
   - **`cc-stack`, step 4 of the spec/plan folder step ("Exactly one line present"):** the
     sentence ` /cc-orchestrate start halts ORCH_DOC_LOCATION_INVALID until then.` is removed from
     the announced text, which then ends at `re-run /cc-stack.`. The rest of the step, and of
     `cc-stack`, is unchanged.
   - **`cc-review --spec --plan`:** print `audit not dispatched: …` and run the classic review
     below.
   - **`cc-test`, role dispatch:** print `qa not dispatched: …` and run the suite in this
     session, which is the source's own branch for a refused envelope.
   - **`cc-docs --release`:** print `docs not dispatched: …` and stop, writing no
     documentation, as the source does when the envelope is refused.
   - **`cc-release <version>`, steps 2 to 6:** after step 1 (the digest, which only reads),
     print `release not dispatched: …` and stop, editing no release file, as the source does
     when the envelope is refused.
   - **`cc-resume`'s description:** "in a fresh Claude Code session" becomes "in a fresh
     session".
5. `--project --codex` copies `.agents/skills/` as today, so the 16 cc-* skills and the two
   `conductor-*` skills reach the project. The report line names both:
   `code-conductor: installed the cc-* commands and the conductor-* skills as Codex skills in .agents/skills/`.

### Alternative paths

- **Upgrade from an install that has `cc-orchestrate` or `cc-metrics` in `.agents/skills/`.**
  With `--codex`, for each of the two names, when `.agents/skills/<name>/` holds only
  `SKILL.md` and that file contains the exact `PREAMBLE` line every earlier render carried, the
  installer removes the directory and reports
  `code-conductor: removed the <name> Codex skill, which cannot run on Codex`.
- **That directory was edited by hand** (other files in it, or no `PREAMBLE` line): it is left
  in place, and the installer warns
  `code-conductor: left .agents/skills/<name>/ in place: it is not an unchanged code-conductor render, and <name> cannot run on Codex`.
- **No such directory:** nothing is removed or reported.
- **A user's own skill named `critical-review` or `code-simplifier` in `.agents/skills/`:**
  untouched, since code-conductor's copies carry the `conductor-` prefix (D2).
- **Install without `--codex`:** nothing changes; `.agents/skills/` is not written, as today.

### Error cases

- **A substitution does not match its source exactly once** (the source was edited): the
  render throws `<name>: Codex substitution <n> matched <count> times, expected 1`, so
  `writeAll` and the drift test fail and name the command, instead of shipping a skill with the
  Claude Code step left in.
- **A command has no entry in `CODEX_SUBSTITUTIONS`:** it renders with no substitution; the
  AC2 test still fails it if its body names anything the Codex install lacks.
- **A bundled skill source is missing or has no `name` or `description`:** the render throws
  naming the file, like `readField` does for a cc-* source today.

## Acceptance Criteria

- [ ] **AC1.** No committed Codex skill (`project-template/.agents/skills/*/SKILL.md`) contains
  `Claude Code` or `written for`. Pinned by a test over the committed files.
- [ ] **AC2.** No committed Codex skill contains `Skill(`, `Agent(`, `subagent_type`,
  `CLAUDE_CODE_`, `` `Explore` ``, `~/.claude/skills`, `brainstorming`, `writing-plans`,
  `subagent-driven-development`, `Superpowers skill`, `orchestrate.mjs" envelope` or
  `orchestrate.mjs" start`; and every name in a `` the `<name>` skill `` phrase in any of
  them is a directory under `project-template/.agents/skills/`. Pinned by the same test.
- [ ] **AC3.** The committed `.agents/skills/` holds exactly one directory per `cc-*` source
  except `cc-orchestrate` and `cc-metrics`, plus `conductor-critical-review` and
  `conductor-code-simplifier`, and `renderAll` produces each of them byte for byte (the drift
  test, extended to the two `conductor-*` skills, and `staleRenders` treating a leftover
  `cc-orchestrate` or `cc-metrics` skill directory as stale).
- [ ] **AC4.** Each band-dispatch step listed in Behavior step 4 prints
  `<role> not dispatched: band agents are not installed for Codex` in its Codex render, for the
  eight roles `analyst`, `ux`, `spec`, `plan`, `audit`, `qa`, `docs`, `release`, followed by
  the fallback that Behavior step 4 names. Pinned per role by a test.
- [ ] **AC5.** No committed Codex skill names `cc-orchestrate` or `cc-metrics`, including the
  rendered `cc-stack`, `cc-spec` and `cc-plan`, whose sources do (D1). Pinned by the AC1 test.
- [ ] **AC6.** Each entry of `CODEX_SUBSTITUTIONS` matches its source exactly once; a unit test
  feeds `renderCodexSkill` a source missing one entry's text and gets the throw from Error
  cases.
- [ ] **AC7.** The Claude Code sources (`project-template/.claude/commands/`,
  `global/commands/`, `skills/`), the Antigravity renders (`project-template/.agents/workflows/`,
  `project-template/.agents/plugins/`) and the OpenCode renders (`project-template/.opencode/`)
  are unchanged: `git diff origin/main -- <those paths>` is empty at the end of the build.
- [ ] **AC8.** `deployProject` with `codex: true` removes an unchanged earlier `cc-orchestrate`
  or `cc-metrics` render, leaves an edited one in place with the warning, and reports the
  installed line from Behavior step 5. Pinned by tests in `tests/installer/deploy.test.js`.
- [ ] **AC9.** The wiki's Codex table (`.github/wiki/pages/Harness-Support.md`) matches what
  ships: the `cc-*` row says the 16 skills and that `cc-orchestrate` and `cc-metrics` are not
  installed and why (the session id and the session logs), a row names the two `conductor-*`
  skills, and the band agents row says a step that would dispatch one prints
  `<role> not dispatched: …`, with `cc-release <version>` and `cc-docs --release` stopping
  there. The `Getting-Started.md` tree comment for `--codex` stays accurate.
- [ ] **AC10.** `npm test` passes. The parity tests in
  `tests/installer/commands-parity.test.js` that list a Codex copy whose asserted text the
  substitutions replace (`cc-spec`'s analyst hand-back validation, `cc-release`'s prepare-step
  phrases) or that no longer ships (`cc-orchestrate`) drop that copy from their lists; the
  Claude Code, Antigravity and OpenCode copies stay in them.

## Out of Scope

- Band agents for Codex, and making `cc-orchestrate` or `cc-metrics` work on Codex (D1, D4).
- The instructions file for Codex (`AGENTS.md`): `[BUG-118]`.
- The `.claude/` folder a Codex-only project gets, and paths under it or under `~/.claude/`
  that a skill reads (for example `cc-resume`'s `~/.claude/memory/conductor-version.md`), and
  scripts a skill runs from `.claude/scripts/` or `scripts/` (for example `cc-spec`'s step 1,
  `requirements.mjs check`, which Behavior step 4 leaves unchanged and which a Codex-only
  project may not have): `[FEAT-085]`. AC2 covers skills, agents and environment variables, as the entry does.
- Installing the superpowers plugin for Codex.
- How well Codex follows the rendered skills in a live session; the entry does not verify it,
  and this fix is checked against the rendered text.
- `README.md`'s Known limits line for `[BUG-117]`, `CHANGELOG.md`, `VERSION` and the backlog:
  the release writes them.

## System Impact

- `lib/installer/harness-commands.mjs`: `CODEX_PREAMBLE`, `CODEX_SUBSTITUTIONS`,
  `renderCodexSkill`, the bundled-skill render, the Codex exclusions in `renderAll`, and
  `staleRenders` for the `conductor-*` skill directories. `renderCommand` keeps returning the
  workflow and the OpenCode command unchanged; its `skill` output is replaced by the Codex
  render (callers: `renderAll` and `tests/installer/harness-commands.test.js`).
- `lib/installer/deploy.mjs`: the Codex report line and the removal of the two old renders,
  next to `copyRendered` (line 402).
- `project-template/.agents/skills/`: 16 regenerated `cc-*` skills, two new `conductor-*`
  skills, `cc-orchestrate/` and `cc-metrics/` deleted.
- `tests/installer/harness-commands.test.js`: the preamble test for the skill, the drift count,
  the new AC1, AC2, AC4, AC5 and AC6 tests.
- `tests/installer/commands-parity.test.js`: the Codex copies dropped per AC10.
- `tests/installer/deploy.test.js`: the report line at line 1112 and the AC8 tests.
- `.github/wiki/pages/Harness-Support.md` (Codex table) and, if needed,
  `.github/wiki/pages/Getting-Started.md` line 98.
- No new dependency, no network, no hook or settings change, no workflow change.

### Files Requiring Full Read (deferred to /cc-plan)

- `lib/installer/harness-commands.mjs` (183 lines): `splitSource`, `readField`, `writeAll` and
  the BOM and CRLF handling, past the 30-line cap.
- `lib/installer/deploy.mjs`: `copyRendered`, `installCodexHook` and `deployProject` around
  lines 320 to 410, for where the removal goes and how `report` and `warn` are called.
- `tests/installer/harness-commands.test.js` and the Codex cases of
  `tests/installer/deploy.test.js` near line 1112.
- The six Phase 0 sections, the eight band-dispatch sections (with the whole `--delegate`
  sections of `cc-spec` and `cc-plan`) and `cc-stack`'s spec/plan folder step, in
  `project-template/.claude/commands/` and `global/commands/`, for the exact text each
  substitution matches.

## Complexity Estimate

M: one renderer, a fixed table of about 16 substitutions, two bundled renders, an installer
cleanup and their tests, all in code paths that already exist; no new surface beyond two
skill files in a folder the installer already writes.
