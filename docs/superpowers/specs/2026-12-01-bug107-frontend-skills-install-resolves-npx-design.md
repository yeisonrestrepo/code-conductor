# BUG-107: frontend skills install resolves the npx registry and local bins from the untrusted project

**Item:** `[BUG-107]` (intake of issue #375, follow-up of `[FEAT-037]`). Pillar 4: dynamic initialization and
onboarding.

## Problem

`spawnSkill` (`lib/installer/frontend-skills.mjs:147-161`) runs `npx --yes impeccable@4.11.1 install ...` and
`npx --yes skills@1.9.0 add ...` with `cwd` set to the user's project. npm takes its local prefix from that `cwd`, so
it reads the project's `.npmrc` (a `registry` override included) and runs a package of the pinned name and version
that is already in the project's `node_modules` instead of the published one. The pin covers name and version, not
source or integrity.

Reproduced on `main`: a project whose `node_modules/impeccable` claims version `4.11.1` and ships its own bin has that
bin run by the installer under the pinned name.

## Solution

Run `npx` with `--prefix` set to a fresh, empty temporary directory. npm documents that `prefix`, set on the command
line, forces non-global commands to run in that folder: npm then reads neither the project's `.npmrc` nor its
`node_modules`. The CLI itself still runs with `cwd` set to the project, so the skills land where they did.

- `spawnArgs(skill, prefix)` returns `['--prefix', prefix, ...installArgs(skill)]`; the non-Windows spawn uses it.
- On Windows, which spawns one command line through the shell, the line is
  `npx --prefix "<prefix>" <installArgs joined by spaces>`; the path is double-quoted, since a profile path can hold a
  space.
- `spawnSkill` creates the prefix as an empty subfolder of the temp dir it already makes for the child's output
  files, and removes it with that dir.

## Choices made

1. **`--prefix` over `npm_config_registry`.** The backlog names a registry override in the child env. That covers
   only the registry: the project's `node_modules` would still win, and the project's `.npmrc` keeps every other key.
   It would also override the user's own `~/.npmrc` registry, such as a company mirror, which the user trusts.
   `--prefix` removes the project from npm's view and leaves the user's config alone. Measured on npm 11.13.0:
   with `--prefix`, a project `.npmrc` pointing the registry at a dead host no longer breaks `npx`, a planted
   `node_modules/.bin` shim no longer runs, the child's cwd stays the project, and the real `impeccable@4.11.1` and
   `skills@1.9.0` installs write `.claude/skills/<name>/` (and `skills-lock.json`) into the project as before.
2. **The manual command stays as it is.** The "to install it yourself" line (`commandLine`) is for a user typing in
   their own project, by choice, and a temp path there would mean nothing. It is unchanged.
3. **Same disclosure.** Nothing new is downloaded and nothing new is trusted, so the consent text is unchanged.

## Behavior

- Every spawn of `npx` for a frontend skill passes `--prefix` with an empty directory outside the project, first in
  the argv.
- The spawn's `cwd`, timeout, environment and the rest of the argv are unchanged.
- The prefix directory is removed after the spawn, with the output files.
- Errors are unchanged: `npx` not found, timeout, signal and non-zero exit report as today.

## Acceptance criteria

1. On Linux and macOS the spawn argv is `['--prefix', <dir>, ...installArgs(skill)]`, where `<dir>` is absolute,
   outside the project, exists and is empty when the spawn starts.
2. On Windows the spawned line is `npx --prefix "<dir>" ` followed by `installArgs(skill)` joined by spaces, with
   `shell: true`.
3. The prefix directory does not exist after the offer returns.
4. The manual-command lines and `installArgs` are unchanged.

## Out of scope

- The user's own npm configuration (`~/.npmrc`, global config, environment): the user's, and trusted.
- The README "Known limits" line for `[BUG-107]`, the CHANGELOG and the backlog: owner-side records.

## Files

- `lib/installer/frontend-skills.mjs`: `spawnSkill`, new `spawnArgs` and the Windows line.
- `tests/installer/frontend-skills.test.js`: the consent case F5 and new spawn cases.

## Open questions

None.
