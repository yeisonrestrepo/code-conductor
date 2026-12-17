# FEAT-084: profile setting (`.claude/conductor.json`, `CC_PROFILE`, installer `--profile`)

**Status:** Approved 2026-12-17 by the contributor (pre-approved for the lean-profile epic #471)

**Item:** `[FEAT-084]` (issue #472, part of epic #471). Pillar 5: infrastructure, ecosystem and quality assurance.

## Problem

There is no single place to choose how code-conductor behaves: each option is its own environment variable, and
`lib/installer/config.mjs` writes only the verbosity and version files. The lean-profile work (#473, #474) needs one
resolved value that every consumer reads the same way.

## Solution

- A resolver, `project-template/.claude/hooks/profile.mjs`, with a byte-identical copy at `.claude/hooks/profile.mjs`.
  It exports `PROFILES = ['strict', 'lean']` and `resolveProfile(cwd, env)`.
- Resolution order: `CC_PROFILE`, then the `profile` field of `<cwd>/.claude/conductor.json`, then `strict`. A missing
  file, bad JSON or an unknown value resolves to `strict`.
- Installer flag `--profile strict|lean` in `bin/code-conductor.mjs`, parsed like `--verbosity`: space-separated or
  inline `=` form, a following token that starts with `-` is never consumed, last-wins on repeats.
- `writeProfile(cwd, requested, flagGiven)` in `lib/installer/config.mjs` writes `.claude/conductor.json` only when
  the flag was given with `--project`. The value is trimmed and lower-cased; an invalid or missing value writes
  `strict` and warns, as `--verbosity` falls back to `MIN`. Other keys already in the file are kept.
- `conductor.json` joins `PROJECT_HOST_OWNED` as `skip`: the template never ships it, so a re-run without the flag
  leaves the operator's choice in place.
- `--profile` without `--project` warns and writes nothing, like `--opencode`.

## Acceptance Criteria

1. An install with no `--profile` writes no `conductor.json` and otherwise the same file set as before; the one new
   shipped file is `profile.mjs`, which has to ship regardless so the consumers can import it.
2. `--project --profile lean` and `--project --profile=lean` write `{ "profile": "lean" }`.
3. `resolveProfile` honours env, then file, then `strict`, and falls back to `strict` on a missing file, bad JSON or
   an unknown value.
4. The two `profile.mjs` copies are byte-identical.

## Out of Scope

Any change to a guard or hook behaviour; #473 and #474 consume the resolved value.

## System Impact

`bin/code-conductor.mjs` (parser, usage, run), `lib/installer/config.mjs`, `lib/installer/host-owned.mjs`, the two
hook copies, `.gitignore` tracked-surface leaves.
