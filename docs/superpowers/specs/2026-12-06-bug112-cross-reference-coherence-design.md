# BUG-112: Stale and contradictory cross-references across CLAUDE.md, agents, commands and template mirrors

**Item:** `[BUG-112]` (intake of issue #431). Pillar 3: multi-agent software factory.

## Problem

A coherence audit of the markdown flow (issue #431, lines from `main` @ `2639b35`) found cross-references that
contradict each other or point at things that do not exist. An agent following one instruction layer violates
another, runs a setup command that does not exist, or looks for a command, skill or file that is not there.

## Solution

Each finding is either corrected or documented as intended where it sits, per the item's acceptance criteria.
Finding by finding:

1. **Dead setup command** (`CLAUDE.md:16`). Corrected to the real install:
   `npx @yeison.restrepo.r/code-conductor@latest --project`.
2. **Wrong command name** (`CLAUDE.md:28`). `/stack` corrected to `/cc-stack`.
3. **Dispatchers the tracked root command set does not carry** (`.claude/agents/audit.md`, `qa.md`, `docs.md`
   name `/cc-review`, `/cc-test`, `/cc-docs --release`). Documented as intended: the root repository tracks only
   the eight commands its own flow uses; the full fourteen ship from `project-template/.claude/commands/`, and the
   installed working copies at the root are deliberately untracked. The root `CLAUDE.md` operational-philosophy
   note now says so, so the agent docstrings read against it instead of against the tracked tree.
4. **Commands that live only in `global/commands/`** (`/cc-checkpoint`, `/cc-compact`, `/cc-stack`, `/cc-lang`)
   and **`cc-flow.md` living only in the template**. Documented by the same note.
5. **Proxy agent missing from the Sub-Agent Delegation table** (`CLAUDE.md:70-79`). Corrected: a
   "Request intake (front door)" row names the proxy agent and FEAT-009.
6. **Externally fetched frontend skills** (`impeccable`, `emil-design-eng`, `design-taste-frontend` have no
   SKILL.md in the repo). Documented: a line under the table names `lib/installer/frontend-skills.mjs` as the
   fetcher.
7. **Explore summary budget** ("≤150 words" in `CLAUDE.md:61` and `project-template/CLAUDE.md:73` versus
   "≤200-word" in `global/CLAUDE.md:28-29`). Corrected to one budget, **≤200 words**, in all three layers —
   200 is what the global layer and the agent-delegation skill already state.
8. **Project-level `personal.md` missing from README** (`global/CLAUDE.md` defines `.claude/memory/personal.md`,
   written by `/cc-checkpoint`, read by `/cc-resume`, winning on any clash; README's memory tree, `/cc-checkpoint`
   row, line 112 and the memory-first chain named only `~/.claude/memory/personal.md`). Corrected: README now
   shows both copies with the global layer's semantics.
9. **Template pattern-list pointer** (`project-template/CLAUDE.md:40` said "See README.md for the pattern list",
   which resolves to the host project's README downstream). Corrected: the template points at the wiki,
   `https://github.com/yeisonrestrepo/code-conductor/wiki/Guards-Reference`, which carries the pattern table.
   The root `CLAUDE.md` copy keeps pointing at README.md, which in this repository has the list (FEAT-079 moves
   it and updates the pointer with it).
10. **Codex sees no agent layer and no rules block** (bare `subagent_type` dispatches in the rendered skills, no
    `AGENTS.md` in the template). Documented as intended: FEAT-048's design marks the Codex agent layer out of
    scope, and README's Codex table already says "Band agents | Not installed for Codex". That row now also says
    the band dispatches inside the skills therefore do not resolve on Codex, and that with no `AGENTS.md` shipped
    the `CLAUDE.md` rules block is not loaded there.
11. **Generated SKILL.md descriptions missing a period** (`lib/installer/harness-commands.mjs:118` concatenates
    `"<description> Use when…"`). Corrected in the generator: a period is appended to the source description when
    it does not end with one. Rendered copies regenerated with `node lib/installer/harness-commands.mjs --write`.
12. **README says OpenCode "loads `.claude/skills`"** with no such directory in the template. Corrected: the
    sentence now says the template ships none and the installer puts the conductor skills at `~/.claude/skills/`.
13. **README file map names a nonexistent `merges` module**. Corrected to the actual `lib/installer` module list.
14. **`conductor-guard.js` reported missing from the template.** Checked and fine: the file exists and is tracked
    at `project-template/.opencode/plugin/conductor-guard.js`; the file map row stands. No change.

## Choices made

1. **Document, don't track, the root command gap (finding 3).** Adding `cc-review.md`, `cc-test.md`, `cc-docs.md`
   and the rest to the tracked root set would widen the tracked surface and duplicate the template copies the
   installer already maintains; the agents' docstrings are accurate at runtime because the installed copies carry
   the dispatch sections. One sentence in root `CLAUDE.md` closes the contradiction.
2. **≤200 words wins (finding 7)** because two of the three statements of the budget (global `CLAUDE.md` and the
   always-active `agent-delegation` skill) already say 200; moving the two 150s touches the fewest layers.
3. **The Codex gap stays out of scope (finding 10)**, as `[FEAT-048]`'s design records; this item documents it
   where the reader hits it instead of silently leaving the dispatches unresolvable on paper.
4. **The generator gets the period, not the sources**, so an author never has to remember the convention and
   every harness render stays consistent; a source that already ends with a period is left alone.

## Acceptance criteria

- Each inconsistency issue #431 lists is corrected, or documented as intended where it sits (findings 3, 4, 10).
- The three layers state one Explore summary budget (≤200 words).
- `renderCommand` emits `<description>. Use when…` for a source description with no trailing period, and does not
  double a period that is there; pinned by a unit test.
- Rendered template copies match the generator (`tests/installer/harness-commands.test.js` drift suite green).
- `tests/tools/repo-invariants.test.js` and the full suite stay green.
