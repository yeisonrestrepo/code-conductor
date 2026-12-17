# FEAT-084: profile setting, implementation plan

**Goal:** one resolved profile (`strict` or `lean`) that the installer can record and every consumer reads the same way.

**Spec:** `docs/superpowers/specs/2026-12-17-feat084-profile-setting-design.md` (approved).

**Tech stack:** Node ESM, vitest. No new dependency.

## Global constraints

- A strict install with no flag behaves exactly as today; no guard or hook behaviour changes.
- `project-template/.claude/hooks/profile.mjs` and `.claude/hooks/profile.mjs` stay byte-identical, with the content
  fixed by the epic brief so parallel branches merge cleanly.
- New tracked files under `/.claude/` and `/docs/` get their `.gitignore` leaf in sorted position.

## Tasks

1. **Tests first.** `tests/hooks/profile.test.js`: env wins over file, file wins over default, invalid env or file
   value, bad JSON and missing file give `strict`, the two copies are byte-identical. `tests/installer/config.test.js`:
   `writeProfile` writes nothing without the flag, writes a valid value, falls back to `strict` with a warning, keeps
   other keys. `tests/installer/cli.test.js`: no flag writes no file, both flag forms write `lean`, last-wins, a
   following flag is not consumed, `--profile` without `--project` warns, the usage text names the flag, the file
   lists match with and without the flag apart from `conductor.json`.
2. **Resolver.** Add both `profile.mjs` copies and the `.gitignore` leaf `!/.claude/hooks/profile.mjs`.
3. **Installer.** `writeProfile` in `config.mjs`; `--profile` parsing, usage text and the call after `deployProject`
   in `bin/code-conductor.mjs`; `conductor.json` as `skip` in `PROJECT_HOST_OWNED`.
4. **Verify.** Run the touched suites plus `host-owned`, `templates`, `gitignore-block-parity` and
   `host-owned-ignore-xor`.

## Commit order

One commit: the `.gitignore` block names the docs and the hook leaf together, and the parity test needs every
named file in the index.

## Identified risks

- Sibling branches add the same `profile.mjs` and `.gitignore` leaf; identical content keeps the merge clean.
