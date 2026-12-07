# BUG-113: one run-time shell hook launcher per template hook, implementation plan

**Goal:** no template hook command starts an interpreter that may be absent, and each platform runs exactly one
implementation of the context guard and of the post-compact hook.

**Architecture:** a new `project-template/.claude/hooks/shell-hook.mjs` exports a pure candidate list
(`hookCandidates`), an injectable walk (`runShellHook`) and `main`. `project-template/.claude/settings.json` registers
`verbosity-remind.sh`, `context-guard.sh` and `post-compact.sh` through one `node` bootstrap each, shaped like the
`PreToolUse` one. The `.sh` and `.ps1` bodies do not change.

**Tech stack:** Node ESM, `node:` builtins only, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-bug113-powershell-hook-entries-fail-on-every-prompt-design.md`
(approved; sha256 `ef79ac2e2e825a65e9f896a8852a4607bc40a3405c6e8cd65dab60d505e067db`).

## Global constraints

- Records are not touched: `VERSION`, `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency. Protected surfaces touched: the hooks (`project-template/.claude/hooks/shell-hook.mjs`, new) and
  the settings (`project-template/.claude/settings.json`), both exercised only through tests. The installer code is
  not changed; `lib/installer/host-owned.mjs` gets a comment edit only.
- This repository's own `.claude/settings.json` and `.claude/hooks/` are not changed (spec, Out of Scope).
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git check-ignore`:
  `project-template/.claude/hooks/shell-hook.mjs` and `tests/hooks/shell-hook.test.js` are new and not ignored, so
  plain `git add`; every other file in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Decisions this plan takes

1. **The bootstrap guards the import with `existsSync`.** Measured on Node 24: the `PreToolUse` shape
   (`import(...)` with no guard) exits 1 with an `ERR_MODULE_NOT_FOUND` trace when the file is missing, so it does not
   give the quiet exit D5 asks for. The command registered for each hook is, with `<name>` the `.sh` file name:

   ```
   node --input-type=commonjs -e "const p=require('path').resolve(process.env.CLAUDE_PROJECT_DIR||'.','.claude/hooks/shell-hook.mjs');require('fs').existsSync(p)&&import(require('url').pathToFileURL(p).href).then(m=>m.main(process.argv[1]))" <name>
   ```

   It carries no `$`, backtick or `!`, so `/bin/sh`, Git Bash, cmd and PowerShell pass it unchanged (BUG-061). Under
   `-e`, `process.argv[1]` is the first trailing argument (measured: `["post-compact.sh"]`). Prototyped under
   `/bin/sh` in a temp root with a space in its path: launcher present → `main` ran with the name and its exit code
   came back; launcher absent → exit 0, nothing printed.
2. **`main` takes the root from `CLAUDE_PROJECT_DIR || '.'`, not from `import.meta.url`.** It is the root the
   bootstrap resolved (D5), and ESM resolves symlinks on import, so a symlinked `.claude/hooks` would make a path
   derived from the module's own URL point outside the project. `hooksDir` is `<root>/.claude/hooks`.
3. **`runShellHook` returns 0 for a name that is not a bare `<word>.sh` file name** (`/^[A-Za-z0-9._-]+\.sh$/`), so the
   launcher never joins a path separator or `..` from its argument into a script path.
4. **The integration tests put the probed bash first on `PATH` on win32.** The Windows CI PATH can resolve `bash` to
   WSL's launcher, which is why `tests/helpers/bash-probe.js` exists (#92). That is the host's PATH, not the launcher's
   behavior, and D1 already runs PowerShell first there; only `verbosity-remind.sh` (no `.ps1`) reaches bash on win32.
   The tests prepend `dirname(BASH)` and `path.delimiter` to the PATH value when `BASH` is an absolute path, and leave
   it alone otherwise. On win32 the inherited key is usually `Path`: the helper finds the existing key
   case-insensitively and rewrites that one, never adding a second `PATH` key beside it.
5. **Integration tests run through `spawnSync(command, { shell: true })`**: `/bin/sh -c` on POSIX, as Claude Code runs
   hooks there, and cmd on win32. They are gated on `HAS_IMPL` (`BASH !== null`, or PowerShell present on win32), which
   holds on all three CI legs, so no new skip is expected (see Test predictions).

## Test predictions

- **Local (`npm test`, Linux, Node 24, bash present, no PowerShell):** all new tests pass; no new skip.
- **`ci-node20`, `ci-node24` (ubuntu):** bash present, no PowerShell: every new test runs; no new skip, so
  `tools/skip-baseline.json` is unchanged for both keys.
- **`ci-windows-node24`:** Git Bash and Windows PowerShell present (the BUG-056 `.ps1` suite runs there today, and the
  baseline holds no `context-guard.sh` describe-level skip): every new test runs, the context guard and post-compact
  hook run through `powershell`; no new skip, baseline unchanged.
- If a leg's skipped set moves anyway, the skip-baseline step fails naming the tests; the fix is an update of that
  key in `tools/skip-baseline.json` in this same change (AC8), never a widened gate.

---

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Add the leaf `!/docs/superpowers/plans/2026-12-07-bug113-powershell-hook-entries-fail-on-every-prompt.md` to the `.gitignore` tracked-surface block, after `!/docs/superpowers/plans/2026-12-06-feat079-readme-slim.md`.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-07-bug113-powershell-hook-entries-fail-on-every-prompt.md`, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: plan for the BUG-113 run-time shell hook launcher [BUG-113]"`

### Task 1: the launcher

**Files:**
- Create: `project-template/.claude/hooks/shell-hook.mjs`
- Test: `tests/hooks/shell-hook.test.js` (new; this task writes the unit describe)

- [ ] [T-001] Unit tests, then the launcher
  - [ ] [T-001-A] Create `tests/hooks/shell-hook.test.js` with the describe `shell-hook.mjs candidate walk (BUG-113)`, importing `hookCandidates` and `runShellHook` from `../../project-template/.claude/hooks/shell-hook.mjs`. A fake `spawn(program, args, opts)` records each call and answers from a table `{ [program]: { status } | { error: { code } } }` (a program missing from the table answers `{ error: { code: 'ENOENT' } }`); a fake `exists(path)` answers from a set of file names under a fixed `hooksDir`. Cases (AC2, AC5):
    - (a) `hookCandidates` for `darwin` and `linux` is `[bash + <name>.sh]` for `context-guard.sh`, `post-compact.sh`, `verbosity-remind.sh`;
    - (b) `hookCandidates` for `win32` is `powershell + .ps1`, `pwsh + .ps1`, `bash + .sh`, in that order, for the same three names;
    - (c) win32, all interpreters and both scripts present: one spawn, `powershell` with `['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File', <hooksDir>/context-guard.ps1]`, returns its status;
    - (d) win32, `powershell` ENOENT: next spawn is `pwsh` with the `.ps1`; (e) `powershell` and `pwsh` ENOENT: `bash` with the `.sh`;
    - (f) win32, `verbosity-remind.sh` with no `.ps1`: the first and only spawn is `bash` with the `.sh` (script missing → next candidate, no spawn for it);
    - (g) linux, `context-guard.sh`: one spawn, `bash` with `[<hooksDir>/context-guard.sh]`; the `.ps1` is never spawned even when present;
    - (h) a started candidate exiting 2 returns 2 and no later candidate is spawned; exiting 1 returns 1;
    - (i) every interpreter ENOENT → 0, no warning; no script present → 0, no spawn;
    - (j) `{ error: { code: 'EACCES' } }` → 0, exactly one warning naming the program and `EACCES`, no later spawn;
    - (k) `{ status: null }` (signal) → 0;
    - (l) the spawn options carry `stdio: 'inherit'` and the `env` passed in, unchanged;
    - (m) names `../x.sh`, `a/b.sh`, `x.ps1`, `''` and `undefined` → 0 with no spawn.
  - [ ] [T-001-B] Run `npx vitest run tests/hooks/shell-hook.test.js`. Expected red: the file FAILS at import (`shell-hook.mjs` does not exist), so vitest reports the file failed and runs none of its cases. Any other result halts the task.
  - [ ] [T-001-C] Create `project-template/.claude/hooks/shell-hook.mjs` (each function ≤30 lines, flat, `node:` builtins only). Header comment says why: `settings.json` is shared across operating systems and Claude Code runs every registered command, so the interpreter is chosen here at run time (BUG-113). Contents:
    - `PS_FLAGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File']`, `HOOK_NAME = /^[A-Za-z0-9._-]+\.sh$/`;
    - `export function hookCandidates(name, platform)`: `[{ program: 'bash', script: name, args: [] }]` off win32; on win32 `powershell` and `pwsh` with the `.ps1` sibling and `PS_FLAGS`, then the bash candidate, with a comment on why PowerShell comes first there (the platform's own implementation; a PATH `bash` may be WSL's);
    - `export function runShellHook(name, { platform, hooksDir, env, exists = existsSync, spawn = spawnSync, warn })`: return 0 unless `HOOK_NAME` matches; for each candidate skip when `exists(join(hooksDir, script))` is false; `spawn(program, [...args, scriptPath], { stdio: 'inherit', env })`; `ENOENT` → next; any other `error` → `warn('shell-hook: <program> did not start (<code>)')`, return 0, with a comment that the three hooks are advisory so a broken interpreter fails open; otherwise return `status ?? 0`; after the loop return 0;
    - `export function main(name)`: `root = resolve(process.env.CLAUDE_PROJECT_DIR || '.')`, `hooksDir = join(root, '.claude', 'hooks')`, sets `process.exitCode` to `runShellHook(name, { platform: process.platform, hooksDir, env: { ...process.env, CC_PROJECT_ROOT: root }, warn: (m) => process.stderr.write(m + '\n') })`.
  - [ ] [T-001-D] Run `npx vitest run tests/hooks/shell-hook.test.js`. Expected: every case of the describe passes.
  - [ ] [T-001-E] `git add project-template/.claude/hooks/shell-hook.mjs tests/hooks/shell-hook.test.js`, then `git add -u docs/superpowers/plans/2026-12-07-bug113-powershell-hook-entries-fail-on-every-prompt.md`.
  - [ ] [T-001-F] `git commit -m "fix: add a run-time shell hook launcher that picks bash or PowerShell per host [BUG-113]"`

### Task 2: register the hooks through the launcher

**Files:**
- Modify: `project-template/.claude/settings.json` (`PostCompact`, `UserPromptSubmit`)
- Modify: `lib/installer/host-owned.mjs` (comment above `PROJECT_SETTINGS_FINGERPRINTS`, lines 62-65)
- Test: `tests/hooks/shell-hook.test.js` (registered-command describes)
- Test: `tests/installer/settings-merge.test.js` (one upgrade case in `mergeSettingsFile: owned entries`)

- [ ] [T-002] Regression and integration tests, then the settings rewrite
  - [ ] [T-002-A] Modify `tests/hooks/shell-hook.test.js`: add the describe `template hook commands (BUG-113)`, no skip (AC4): read `project-template/.claude/settings.json`, collect `{ event, command }` for every `type: 'command'` hook of every event; one `it` asserts the list of commands whose first word is not `node` equals `[]`, each reported as `` `${event}: ${command}` ``; one `it` asserts no command contains `powershell`, `pwsh` or `bash -c` (AC1, static half); one `it` asserts `UserPromptSubmit` is one entry with `matcher: ''` whose commands end in ` verbosity-remind.sh` and ` context-guard.sh` in that order, and `PostCompact` is one entry with one command ending in ` post-compact.sh`.
  - [ ] [T-002-B] Modify `tests/hooks/shell-hook.test.js`: add the describe `registered hooks run through a shell (BUG-113)`, gated `describe.skipIf(!HAS_IMPL)` (Decision 5), with a fixture root under `mkdtempSync(join(tmpdir(), 'cc shell-hook-'))` + `my project` (a space, as BUG-061), holding `.claude/hooks/` copied from every file of `project-template/.claude/hooks/` and `.claude/memory/context-threshold.txt` = `25`. A runner `runRegistered(command, { cwd, projectDir, input, env })` calls `spawnSync(command, { shell: true, cwd, env, input, encoding: 'utf8', timeout: 30000 })` with `CLAUDE_PROJECT_DIR`, `CC_PROJECT_ROOT` and `CC_GUARD_DEBUG` deleted from the inherited env, then `CLAUDE_PROJECT_DIR` set when given, and the win32 PATH of Decision 4. Cases:
    - (a) AC1: each registered `UserPromptSubmit` and `PostCompact` command, cwd and `CLAUDE_PROJECT_DIR` the root, stdin a `UserPromptSubmit` payload: status 0, stderr `''`;
    - (b) AC3: `turn-count.txt` = `s1 3`; run both `UserPromptSubmit` commands once with payload `s1` → `s1 4`; then the `PostCompact` command → `0`;
    - (c) AC7: `turn-count.txt` = `old-id 69`; run the `context-guard.sh` command with cwd a subdirectory `src/deep` and `CLAUDE_PROJECT_DIR` the root → the root's file reads `new-id 1` (stdin payload and `CC_PROJECT_ROOT` both reached the script); nothing is written under `src/deep`;
    - (d) AC5: with `.claude/hooks/shell-hook.mjs` deleted from the fixture, each registered command → status 0, stdout and stderr `''`;
    - (e) AC5: the PATH value (same key rule as Decision 4) set to an empty temp directory, `context-guard.sh` command run with the leading `node` replaced by `"<process.execPath>"` (double-quoted: the Windows path holds a space) → status 0, stderr `''`, `turn-count.txt` unchanged;
    - (f) AC5: a fixture script `.claude/hooks/exit-two.sh` containing `exit 2`, run through the bootstrap with the name `exit-two.sh` → status 2.
  - [ ] [T-002-C] Modify `tests/installer/settings-merge.test.js`: in `mergeSettingsFile: owned entries`, add `[BUG-113] AC6 replaces the bash and PowerShell hook entries with the launcher ones` after the BUG-061 case: write a host `settings.json` holding today's shipped `PostCompact` and `UserPromptSubmit` entries verbatim (both bash commands and both PowerShell commands, copied from the pre-change template) plus `HOST_ENTRY` in `UserPromptSubmit`; merge with the shipped template and `PROJECT_SETTINGS_FINGERPRINTS`; assert `PostCompact` equals the shipped `PostCompact`, `UserPromptSubmit` equals `[HOST_ENTRY, ...shipped.UserPromptSubmit]` in the host's order, and no command in the result contains `powershell`.
  - [ ] [T-002-D] Run `npx vitest run tests/hooks/shell-hook.test.js tests/installer/settings-merge.test.js`. Expected red: in `template hook commands (BUG-113)` the three cases FAIL; in `registered hooks run through a shell (BUG-113)` (a), (b), (c), (d), (f) FAIL (the registered commands are still bash and PowerShell: `powershell` is absent here, and the bash entries ignore the launcher), and (e) FAILS (no `node`-led command to substitute); the BUG-113 AC6 merge case FAILS (the merge yields today's template); every Task 1 case and every other `settings-merge.test.js` case PASS. Any other result halts the task.
  - [ ] [T-002-E] Modify `project-template/.claude/settings.json`: `PostCompact` becomes one entry with one hook, the Decision 1 command for `post-compact.sh`; `UserPromptSubmit` becomes one entry, `matcher: ""`, with two hooks, the Decision 1 command for `verbosity-remind.sh` then for `context-guard.sh`. `PreToolUse` and `permissions` are unchanged; two-space JSON with a trailing newline, as today.
  - [ ] [T-002-F] Modify `lib/installer/host-owned.mjs`: the comment above `PROJECT_SETTINGS_FINGERPRINTS` says the UserPromptSubmit entry carries two commands (was three). The array is unchanged (D4).
  - [ ] [T-002-G] Run `npx vitest run tests/hooks/shell-hook.test.js tests/installer/settings-merge.test.js tests/installer/templates.test.js tests/installer/host-owned.test.js tests/installer/smoke.test.js tests/installer/cli.test.js tests/installer/deploy.test.js tests/hooks/context-guard.test.js tests/hooks/hook-project-root.test.js`. Expected: all green, skips only those already in the local run on `main` (the `context-guard.ps1` describe off win32).
  - [ ] [T-002-H] `git add -u project-template/.claude/settings.json lib/installer/host-owned.mjs tests/hooks/shell-hook.test.js tests/installer/settings-merge.test.js docs/superpowers/plans/2026-12-07-bug113-powershell-hook-entries-fail-on-every-prompt.md`
  - [ ] [T-002-I] `git commit -m "fix: register the template shell hooks through the run-time launcher so no entry needs PowerShell [BUG-113]"`

### Task 3: closeout

- [ ] [T-003] Full suite and baseline
  - [ ] [T-003-A] Run `npm test`. Expected: exit 0, no failure; the new files add their cases and no new skip (Test predictions).
  - [ ] [T-003-B] Compare each CI leg's prediction with `tools/skip-baseline.json`: no new test is gated on anything absent on `ci-node20`, `ci-node24` or `ci-windows-node24`, so the file is not edited. If the CI check later names a test, the fix is that key's entry in the same PR (AC8).
  - [ ] [T-003-C] `git add -u docs/superpowers/plans/2026-12-07-bug113-powershell-hook-entries-fail-on-every-prompt.md`, `git commit -m "docs: tick the BUG-113 plan [BUG-113]"`.

## Test list

- [ ] [T-101] `tests/hooks/shell-hook.test.js` (Task 1): per-platform candidates for the three hooks; win32 fallbacks `powershell` → `pwsh` → `bash`; missing script skipped; a started candidate's exit code is final; ENOENT everywhere → 0; EACCES → 0 plus one warning; signal → 0; inherited stdio and env; unsafe names rejected (AC2, AC5).
- [ ] [T-102] `tests/hooks/shell-hook.test.js` (Task 2): every template hook command starts with `node` and none names `powershell`, `pwsh` or `bash -c` (AC4, AC1 static); entry shapes; registered commands through a shell exit 0 with empty stderr (AC1); one prompt advances the turn count by one and PostCompact resets it (AC3); subdirectory cwd keeps the root's count and the session id (AC7); absent launcher, absent interpreters and a propagated exit 2 (AC5).
- [ ] [T-103] `tests/installer/settings-merge.test.js` (Task 2): an install carrying today's bash and PowerShell entries upgrades to exactly the launcher entries, host entry kept (AC6).

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (the spec is already committed).
2. Task 1: launcher and its unit tests.
3. Task 2: settings rewrite, fingerprint comment, regression, integration and merge tests.
4. Task 3: plan ticks.

## Identified risks

- **WSL `bash` on a Windows PATH** runs `verbosity-remind.sh` inside Linux and fails, for users and on CI. For users this
  is today's behavior (the shipped `bash -c` entry hits the same `bash`), and D1 keeps the context guard and
  post-compact on PowerShell there. On CI, Decision 4 puts the probed Git Bash first on PATH for the integration tests.
- **cmd quoting of the bootstrap on win32**: `&&`, `||` and `>` sit inside the double-quoted `-e` argument, where cmd
  treats them as literal. Caught by Task 2 (a)-(f) on `ci-windows-node24`, which run the registered commands through cmd.
- **`process.argv[1]` under `-e`** changing across Node versions would hand `main` the wrong name. Measured on Node 24;
  `ci-node20` runs the same integration cases, so a difference on 20 is red there.
- **PowerShell writing to stderr** (a profile or policy banner) would fail AC1 (a) on win32. `-NoProfile
  -NonInteractive` is passed as today; the BUG-056 `.ps1` suite already runs these scripts on that leg.
- **Stdin reaching the child**: the bootstrap never reads stdin and the child inherits fd 0, so the payload arrives
  unread. AC7 (c) fails if it does not (with no payload the script keeps the stored id and the count reads `old-id 70`, not `new-id 1`).
- **A host whose `UserPromptSubmit` entry was hand-merged with its own commands**: the fingerprint replaces the whole
  entry, as it does today for any template change (unchanged merge contract, D4).
