# FEAT-087: lean instruction text, implementation plan

**Goal:** when the resolved profile is `lean`, the installer writes lean CLAUDE.md blocks and lean memory-first,
agent-delegation and verbosity skills; a strict install stays byte-identical.

**Spec:** `docs/superpowers/specs/2026-12-17-feat087-lean-instruction-text-design.md` (approved).

**Tech stack:** Node ESM, vitest.

## Global constraints

- `strict` is the default everywhere; a caller that passes no profile gets today's behaviour.
- `project-template/.claude/hooks/profile.mjs` and `.claude/hooks/profile.mjs` carry the epic's exact resolver
  content, byte-identical.
- Never bare `git add -u`; new files under `docs/` and `.claude/` get `git add -f` until their leaf lands.

## Tasks

- [x] **T1 Tests first:** `tests/installer/lean-profile.test.js` covers strict byte identity against the shipped
  sources, no `lean` path in a strict install, lean install content, idempotent lean re-run, strict to lean to strict
  round trip, unaffected sections identical between lean and strict, kept hard rules, no boosters, and
  `resolveProfile`. `tests/installer/manifest.test.js` expects `lean/` in `package.json` `files`.
- [x] **T2 Lean sources:** `lean/global/CLAUDE.md`, `lean/project-template/CLAUDE.md`,
  `lean/skills/{memory-first,agent-delegation,verbosity}/SKILL.md`.
- [x] **T3 Resolver:** add `profile.mjs` at both hook sites and its `.gitignore` leaf.
- [x] **T4 Installer:** `deployGlobal` and `deployProject` take `profile`; a lean profile swaps the CLAUDE.md
  source and overwrites the three skills after the tree copy. `bin/code-conductor.mjs` resolves the profile once
  from `cwd` and `env` and passes it to both.
- [x] **T5 Verify:** run the new and affected installer suites, and the repo invariant and gitignore parity tests.
