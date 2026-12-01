# BUG-107: run the frontend skills npx with an empty --prefix, implementation plan

**Goal:** the frontend skills install never lets the project's `.npmrc` or `node_modules` decide what runs under the
pinned names, while the CLIs still install into the project.

**Architecture:** `spawnSkill` makes an empty `prefix` folder inside its existing temp dir and passes
`--prefix <it>` before the pinned argv. `installArgs` and the manual command line do not change.

**Tech stack:** Node ESM, `node:` builtins only, vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-bug107-frontend-skills-install-resolves-npx-design.md`.

## Global constraints

- Records are not touched: `VERSION`, `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency. Protected surface touched: the installer (`lib/installer/frontend-skills.mjs`), exercised only
  through its tests.
- Never bare `git add -u`; every staging step names its paths.
- Affected suites only, locally: `tests/installer/frontend-skills.test.js`, `tests/installer/cli.test.js` and
  `tests/unit/gitignore-block-parity.test.js`. The full suite runs in CI.

## Decisions this plan takes

1. **`spawnArgs` is exported** so the test pins the argv shape against the same helper; the Windows line is a module
   constant function `spawnLine(skill, prefix)`, not exported.
2. **The fake spawn records the prefix's state at call time** (`existsSync` and `readdirSync`), since the folder is
   gone once the offer returns.
3. **`skillOf` in the test handles the Windows call,** where `args` is the options object: it reads the skill from the
   command string instead.

---

- [X] [T-000] Task 0: commit the spec and the plan
  - [X] [T-000-A] Add the two leaves (`!/docs/superpowers/plans/2026-12-01-bug107-frontend-skills-install-resolves-npx.md`, `!/docs/superpowers/specs/2026-12-01-bug107-frontend-skills-install-resolves-npx-design.md`) to the `.gitignore` tracked-surface block, each after the last `2026-11-30` leaf of its folder.
  - [X] [T-000-B] `git add -f` both files, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: add the BUG-107 npx prefix spec and plan [BUG-107]"`

### Task 1: the empty prefix in the spawn

**Files:**
- Modify: `lib/installer/frontend-skills.mjs` (`installArgs` neighbourhood, 26-30; `spawnSkill`, 145-161)
- Test: `tests/installer/frontend-skills.test.js` (imports; `skillOf`, `fakeSpawn`, 43-58; F5, 111-128; a new describe)

- [X] [T-001] Tests, then the spawn
  - [X] [T-001-A] Modify `tests/installer/frontend-skills.test.js`: import `spawnArgs`, `existsSync`, `readdirSync` and `isAbsolute`; make `skillOf` take the command too and match `IMPECCABLE_PACKAGE` or `--skill <name>` in the command string when `args` is not an array; make `fakeSpawn` record `prefix: { path, existed, entries }` for the value after `--prefix` (argv, or the quoted path in the Windows line). F5: `calls[i].args` equals `spawnArgs(skill, calls[i].prefix.path)`. New describe `the npx prefix (BUG-107)` with (A) `spawns with an empty prefix outside the project, first in the argv`: every call's prefix is absolute, does not start with `cwd`, existed with no entries, `args.slice(2)` equals `installArgs(skill)`, and `options.cwd` is `cwd`; (B) `quotes the prefix in the Windows command line`: `platform: 'win32'`, every `command` equals `npx --prefix "<path>" ${installArgs(skill).join(' ')}` and `options.shell` is `true`; (C) `removes the prefix after the offer`: no recorded prefix exists afterwards.
  - [X] [T-001-B] Run `npx vitest run tests/installer/frontend-skills.test.js`. Expected red: FAIL F5, (A), (B) and (C), since `spawnArgs` does not exist and no `--prefix` is passed; PASS every other test of the file. Any other result halts the task.
  - [X] [T-001-C] Modify `lib/installer/frontend-skills.mjs`: add `export const spawnArgs = (skill, prefix) => ['--prefix', prefix, ...installArgs(skill)];` and `const spawnLine = (skill, prefix) => \`npx --prefix "${prefix}" ${installArgs(skill).join(' ')}\`;` under `commandLine`, with the comment why (npm takes its local prefix, and so the project's `.npmrc` and `node_modules`, from `cwd`, unless `--prefix` is set on the command line; BUG-107). In `spawnSkill`, `const prefix = join(dir, 'prefix'); mkdirSync(prefix);` before the spawn, and spawn with `spawnLine(skill, prefix)` on win32 and `spawnArgs(skill, prefix)` otherwise.
  - [X] [T-001-D] Run `npx vitest run tests/installer/frontend-skills.test.js tests/installer/cli.test.js`. Expected: all green.
  - [X] [T-001-E] `git add -u lib/installer/frontend-skills.mjs tests/installer/frontend-skills.test.js docs/superpowers/plans/2026-12-01-bug107-frontend-skills-install-resolves-npx.md`
  - [X] [T-001-F] `git commit -m "fix: run the frontend skills npx with an empty --prefix so the project cannot pick the package [BUG-107]"`

### Task 2: closeout

- [X] [T-002] Verify and open the PR
  - [X] [T-002-A] Run `npx vitest run tests/unit/gitignore-block-parity.test.js`. Expected: green.
  - [X] [T-002-B] Capture the before and after screenshots (the planted-bin demo on `main` and on the branch, and the test runs) as PNGs in the scratchpad; never committed.
  - [X] [T-002-C] `git add -u` the plan, `git commit -m "docs: tick the BUG-107 plan [BUG-107]"`, push, and open the PR with `Closes #375` and the screenshots attached.

## Test list

- [X] [T-001] `tests/installer/frontend-skills.test.js` (Task 1): prefix first in the argv, absolute, outside the project, empty; Windows line quoted with `shell: true`; prefix removed afterwards.

## Commit order

1. Task 0: spec, plan and the two `.gitignore` leaves.
2. Task 1: tests and spawn change in one commit.
3. Task 2: plan ticks.

## Identified risks

- A CLI that resolves the project from `npm_config_local_prefix` instead of its cwd would install into the temp dir.
  Measured against the real `impeccable@4.11.1` and `skills@1.9.0` (spec choice 1): both install into the cwd.
- A space in the temp path on Windows. Covered by the quoting and case (B).
