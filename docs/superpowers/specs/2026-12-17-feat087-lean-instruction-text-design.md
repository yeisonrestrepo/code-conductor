# FEAT-087: Lean instruction text

**Status:** Approved 2026-12-17 (pre-approved by the user for the lean-profile epic #471)

**Item:** `[FEAT-087]` (issue #474, part of epic #471). Pillar 3: multi-agent software factory.

## Problem

Most of code-conductor's process rules exist only as written instructions, so no code can switch them off: the
mandatory spec, plan, implement gate for every change, the requirement to delegate any lookup over 3+ files, a
confirmation between steps, and emphatic markers ("No exceptions", MUST, NEVER). The
[unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) article measures these patterns as
costing tokens without improving accuracy on current models.

## Solution

Lean variants of the affected text ship as separate source files in a top-level `lean/` folder that mirrors the
strict source paths:

| Strict source | Lean source |
|---|---|
| `global/CLAUDE.md` | `lean/global/CLAUDE.md` |
| `project-template/CLAUDE.md` | `lean/project-template/CLAUDE.md` |
| `skills/<name>/SKILL.md` for memory-first, agent-delegation, verbosity | `lean/skills/<name>/SKILL.md` |

The folder sits outside `global/`, `skills/` and `project-template/` on purpose: the installer copies those three
trees whole, so a `lean/` folder inside any of them would land in every strict install. `package.json` `files` gains
`lean/` so the folder ships.

Each lean CLAUDE.md is a complete template with the same sentinels and the same `##` headings as its strict
counterpart. The installer passes the lean file instead of the strict one to the existing `mergeClaudeMdText`, which
refreshes the sentinel interior in place, so a re-run never duplicates a section and switching profiles in either
direction replaces the block. Sections that the guidance does not touch stay byte-identical to strict, and a test
enforces that. For the skills, the installer copies the strict tree as today and then overwrites the three
`SKILL.md` files with their lean variants.

The profile comes from `resolveProfile(cwd, env)` in `project-template/.claude/hooks/profile.mjs` (the shared
contract of the epic): `CC_PROFILE`, then `.claude/conductor.json`, then `strict`. `deployGlobal` and
`deployProject` take a `profile` option that defaults to `strict`. Once #472's `--profile` flag merges, the CLI
should pass the parsed flag ahead of `resolveProfile` at the single call site in `bin/code-conductor.mjs`.

### Lean text rules

- Spec and plan are required for a change that alters behaviour or touches several files, with the reason; small
  fixes and changes the user spelled out skip them. Human approval of the spec stays.
- Delegation says when it pays off instead of requiring it.
- Verify once at the end against the done criteria, with at most two retries.
- No uppercase boosters (MUST, NEVER, IMPORTANT, ALWAYS) and no "No exceptions"; each rule says when and why.
- The destructive-command and secrets rules keep their strict wording.

## Done when

- A strict install (no profile, or `strict`) writes byte-identical CLAUDE.md and skill files to today, and installs
  no `lean` path.
- A lean install writes the lean sections; re-running it changes nothing and leaves one managed block.
- The lean text keeps spec approval, the destructive-command rule and the secrets rule, and has no boosters.
