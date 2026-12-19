# BUG-127: Codex-only hook logs move to .codex/logs/, implementation plan

**Goal:** in a Codex-only install every hook-written log (the hook log, the fence marker, the flow log with its
`.tmp` and lock) lives in `.codex/logs/`, a folder Codex's sandbox keeps read-only for the agent, found from each
hook file's own location; no link planted at `.codex/logs`, at one of its files, or named `.codex` or `.conductor`
in a subfolder receives a write.

**Architecture:** render rules only, in `lib/installer/codex-runtime.mjs` (`CODEX_PATH_RULES`, `SH_LINKED`), plus
one installer helper that creates `.codex/logs/` without following a link. No shipped source under
`project-template/` is edited, so a Claude Code install stays byte for byte. Tests in
`tests/installer/codex-runtime.test.js`, `tests/installer/codex-hook-links.test.js`,
`tests/installer/codex-only-install.test.js` and `tests/installer/codex-layout-parity.test.js`; the wiki page
`.github/wiki/pages/Harness-Support.md`.

**Tech stack:** Node ESM, bash, vitest. Test command: `npm test`.

**Spec:** `docs/superpowers/specs/2026-12-18-bug127-codex-only-hook-log-writes-follow-a-symlink-design.md`
(approved by independent review, round 1; sha256 `09d3307df0a3a08baa7b3244e2ab7fa45c85933e25a87caff96c8e044c96feae`).
Its Owner decisions 1 to 10 are binding and are not repeated here.

## Global constraints

- Records are not touched: `VERSION`, the `package.json` and `package-lock.json` versions, `CHANGELOG.md`, the
  backlog, `.claude/memory/**`, and the README "Known limits" lines.
- No new dependency, no network, no workflow change. The FEAT-092 live row is stated in the spec and listed as
  pending in the wiki; the live suite's workflow is not touched.
- Protected surfaces touched: the installer (`lib/installer/codex-runtime.mjs`) and, through it, the rendered Codex
  hooks. `project-template/.claude/**`, `project-template/.codex/**` and `project-template/.agents/**` are not
  edited (spec AC5). The installer is never run in this repository.
- Functions stay at 30 lines or fewer, flat with early returns; comments say why. Installer warnings keep the
  existing `code-conductor: skipping <rel> — <why>` shape of `writeNoFollow`.
- Write `.mjs` and `.js` edits with the Edit tool, never a `cat` heredoc.
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*`, so `git add -f`; every
  other path in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan.

1. **The shell hook's log folder** comes from `${BASH_SOURCE[0]}`, with both separators, as the hook already finds
   `profile.mjs` (`verbosity-remind.sh:163-166`). A new constant in `codex-runtime.mjs`, written as joined
   single-quoted lines like `SH_LINKED` (a template literal would interpolate `${BASH_SOURCE[0]}`):

   ```js
   // The log folder comes from the hook's own path, never from CC_PROJECT_ROOT or the working directory, where the
   // agent can plant a link named .codex (BUG-127). The adapter runs the hook by a path with a separator.
   const SH_LOGDIR = [
     'case "${BASH_SOURCE[0]}" in',
     '    */*|*\\\\*) _logdir="${BASH_SOURCE[0]%[/\\\\]*}/../logs" ;;',
     '    *)        _logdir="../logs" ;;',
     'esac',
   ].join('\n');
   ```

   Probed while planning: run as `bash .codex/hooks/t.sh` from the project it gives `.codex/hooks/../logs`; by an
   absolute path, `<abs>/.codex/hooks/../logs`; from `.codex/hooks/` as `bash t.sh`, `../logs`; from a subfolder
   holding a link named `.codex`, `../.codex/hooks/../logs`, which never passes through the link. `[ -L ]` on
   `.codex/hooks/../logs` tests the last component, `logs`.
2. **`SH_LINKED`** checks the three log paths and no longer `.conductor`:
   `for _p in "$_logdir" "$_logfile" "$_logdir/.verbosity-fence-warned"; do`. Its comment says why the check stays:
   a cloned repository can ship a link there, and the sandboxed agent cannot swap one in afterwards.
   `SH_LINKED_MEMORY` and the turn counter rules are not touched (spec, Out of Scope).
3. **The rule table** (`CODEX_PATH_RULES`). Changed in place:
   - line 61, the hook's message: `not logging through a link in .conductor/` becomes
     `not logging through a link in .codex/logs/`;
   - line 68, the guard's flow log: the replacement becomes
     `"const path = join(dirname(fileURLToPath(import.meta.url)), '..', 'logs', '.flow-events.jsonl'); " + JS_LINKED_FLOW`
     (`dirname` is already imported by the guard, `pre-tool-use.mjs:8`). `JS_LINKED_FLOW` is unchanged: its
     `dirname(path)` is now `.codex/logs`, since `join` normalizes the `..`;
   - line 72, `$HOME/.claude/logs` renders to `$_logdir` (the fence block's `mkdir -p`, `find` and `touch`,
     `verbosity-remind.sh:126-130`; no other rendered file names `$HOME/.claude/logs`, searched);
   - line 91, `at('\.claude/\.flow-events')` renders to `.codex/logs/.flow-events` (Guard 4's message
     `FLOW_EVENTS_DENIAL` and the `cc-flow` skill);
   - line 109, Guard 4's matcher: the replacement becomes
     `(dir === '.conductor' || (dir === 'logs' && parts.at(-3)?.toLowerCase() === '.codex')) && (file === '.flow-events`,
     so `.codex/logs/<file>` and the old `.conductor/<file>` are both denied, and a `logs/.flow-events.jsonl`
     elsewhere is not.

   Removed: line 94, `'.claude', '.flow-events.jsonl'` to `'.conductor', ...`. After line 68 changes, its only
   match left is `flow-status.mjs:12` (searched over `project-template/` and `scripts/`), which gets its own rule.

   Added, as one group right after line 68 and before the "Shell forms" group (so before line 72 and line 91),
   under the comment `// BUG-127: the hook logs live in .codex/logs/, which the sandboxed agent cannot write, found
   from each file's own place.`:
   - `[/^_logdir="\$HOME\/\.claude\/logs"$/gm, literal(SH_LOGDIR)]`;
   - `[/^import \{ posix, join, resolve, dirname, relative, isAbsolute, sep \} from 'node:path';$/gm, (line) => `${line}\nimport { fileURLToPath } from 'node:url';`]`
     (the guard's import line; no other rendered file has it, searched; the guard imports nothing from `node:url`
     today);
   - `[/^import \{ join, resolve \} from 'node:path';$/gm, literal("import { dirname, join, resolve } from 'node:path';")]`
     (`flow-status.mjs:8`; the only other file with this line, `.opencode/plugin/conductor-context.js`, is never
     passed through `toCodexPaths`, which only the Codex-only deploy calls);
   - `[/const EVENTS_REL = \['\.claude', '\.flow-events\.jsonl'\];/g, literal("const EVENTS_REL = ['logs', '.flow-events.jsonl'];")]`;
   - `[/join\(workingDir\(session\), \.\.\.EVENTS_REL\)/g, literal('join(dirname(fileURLToPath(import.meta.url)), ...EVENTS_REL)')]`
     (`flow-status.mjs` already imports `fileURLToPath`; `workingDir` stays defined and unused in the render);
   - `[/^\.claude\/\.flow-events\.\*(\r?)$/gm, (_, cr) => `.codex/logs/${cr}`]`: the managed `.gitignore` block's
     flow-log line becomes `.codex/logs/` (spec: `.codex/` is otherwise committed). `mergeGitignoreText` adds a
     missing managed entry to an existing block (`merge-md.mjs:209-212`), so a re-run over an earlier Codex-only
     install gains the line; its old `.conductor/.flow-events.*` line stays, harmless.
4. **The comment above `RUN_SURFACE`** (`codex-runtime.mjs:18-21`) drops "the flow log and the hook log" from what
   lives under `.conductor/`, since it no longer does.
5. **The installer creates the folder** with a new function in `codex-runtime.mjs`, under `writeNoFollow`, called
   at the end of `deployCodexRuntime`:

   ```js
   // The hooks' logs (BUG-127). .codex/ is read-only to the sandboxed agent, so a link here can only come with the
   // repository; nothing is created through one.
   function makeCodexLogDir(cwd, warn) {
     const link = linkedSegment(cwd, '.codex/logs');
     if (link) {
       warn(`code-conductor: skipping .codex/logs — ${link} is a symlink; nothing was written through it`);
       return;
     }
     const target = join(cwd, '.codex', 'logs');
     if (lstatOrNull(target) && !lstatOrNull(target).isDirectory()) {
       warn('code-conductor: skipping .codex/logs — it is not a directory');
       return;
     }
     mkdirSync(target, { recursive: true });
   }
   ```

   `deploy.mjs` is not edited: `deployCodexRuntime` is already called by the Codex-only deploy only.
6. **The test helpers** in `codex-hook-links.test.js`: `run` gains a third parameter `cwd = project`, used for both
   the payload's `cwd` and the spawn's `cwd`; a `snapshot(dir)` helper returns every entry under a folder as
   `[rel, bytes or null for a folder, mtimeMs]`, sorted, so a write, a truncation, a touch or a new entry all show;
   `sentinel(dir)` writes `sentinel.txt` (`MINE\n`) and sets it and the folder to an mtime of 2020-01-01 with
   `utimesSync`. Imports gain `statSync` and `utimesSync`.
7. **Test names that `tools/skip-baseline.json` lists are kept.** Only one test in these files is in it:
   `... append to and truncate no file that the hook log links to` (skipped on `ci-windows-node24`, because Git
   Bash resolves `/etc` inside its own folder). Its name and skip stay; its paths move and it gains the mtime
   check. Every new test runs on every leg (no new `skipIf` beyond the file's existing `describe.skipIf(!BASH)` and
   `CAN_SYMLINK`, which hold on every leg today), so the baseline does not change (spec AC6).

## AC to test map

| AC | Test (task) |
|---|---|
| AC1 | `codex-runtime.test.js` rendered-text tests N1 to N3 and the rule rows (Task 1); `codex-hook-links.test.js` E1 asserts nothing lands in `.conductor/logs` or `.conductor/.flow-events.jsonl` |
| AC2 | `codex-hook-links.test.js` E2 (`.codex/logs` row), E3 (hook log), E4 (fence marker, flow log, `.tmp`, lock) |
| AC3 | `codex-hook-links.test.js` E1, E2, E4 moved to the new paths |
| AC4 | `codex-hook-links.test.js` N5 (guard from a subfolder), N6 (`flow-status.mjs` from it) |
| AC5 | existing `codex-only-install.test.js` "Claude Code installs stay byte for byte" tests, unchanged |
| AC6 | E1, E2, E4, N5 to N7 run on the Windows leg; baseline unchanged (Decision 7) |
| AC7 | Task 4 |
| AC8 | `codex-only-install.test.js` I1 to I5 |
| AC9 | `codex-hook-links.test.js` N7 (Guard 4); `codex-runtime.test.js` N4 (skill) |
| AC10 | Task 3 |

## Test predictions

Written before any run. Red runs are whole-file runs on local Linux after Task 1 (tests in, renderer unchanged);
each lists the tests expected to fail, and every other test in the file is expected to pass (or skip as it does
today). Each red command exits 1.

`npx vitest run tests/installer/codex-runtime.test.js`, expected to FAIL:

| Test | Why it fails today |
|---|---|
| `renders .claude/.flow-events.jsonl` | renders to `.conductor/.flow-events.jsonl` |
| `renders const path = join(payload.cwd, '.claude', '.flow-events.jsonl');` | renders the `payload.cwd` path |
| `renders dir === '.claude' && (file === '.flow-events.jsonl'` | renders the `.conductor`-only matcher |
| `renders _logdir="$HOME/.claude/logs"` | renders `${CC_PROJECT_ROOT:-.}/.conductor/logs` |
| `renders     mkdir -p "$HOME/.claude/logs" 2>/dev/null` | renders the `.conductor/logs` folder |
| `renders find "$HOME/.claude/logs/.verbosity-fence-warned" -mmin -60` | same |
| `renders if [ -e "$_logdir" ] && [ ! -d "$_logdir" ]; then` | message names `.conductor/` |
| `renders const EVENTS_REL = ['.claude', '.flow-events.jsonl'];` | renders `'.conductor'` |
| `renders readTail(join(workingDir(session), ...EVENTS_REL))` | left unchanged today |
| `renders import { join, resolve } from 'node:path';` | left unchanged today |
| `renders import { posix, join, resolve, dirname, relative, isAbsolute, sep } from 'node:path';` | no `node:url` line today |
| `renders .claude/.flow-events.*` | renders `.conductor/.flow-events.*` |
| `re-includes .conductor/memory/ in the managed .gitignore block, keeping the line ending` | tail is `.conductor/.flow-events.*` |
| `renders the shipped gitignore so turn-count stays ignored and project.md does not` | no `.codex/logs/` line |
| N1 `the rendered guard keeps its flow log beside itself, never under payload.cwd (BUG-127)` | `payload.cwd` path |
| N2 `the rendered verbosity-remind.sh takes its log folder from its own path (BUG-127)` | `CC_PROJECT_ROOT` path |
| N3 `the rendered flow-status.mjs reads the flow log beside itself (BUG-127)` | working-directory path |
| N4 `the rendered cc-flow skill names .codex/logs/.flow-events.jsonl (BUG-127)` | names `.conductor/` |

`npx vitest run tests/installer/codex-hook-links.test.js`, expected to FAIL:

| Test | Why it fails today |
|---|---|
| E1 `still keep the counter, the fence marker and the flow log where nothing is linked` | the logs land in `.conductor/` |
| E3 `append to and truncate no file that the hook log links to` | its fixture check reads `.codex/logs/verbosity-hook.log`, which is not written |
| N5 `a link named .codex or .conductor in the working folder receives no flow event (BUG-127)` | the event does not land in `.codex/logs/` |
| N6 `flow-status.mjs run from that folder reads the real log (BUG-127)` | reads `sub/.conductor/`, the planted log |
| N7a `Guard 4 denies a Read of the flow log in .codex/logs/ and its .tmp, naming the folder (BUG-127)` | not matched today |

Expected to PASS today, and why: E2 (all three rows: today's `SH_LINKED` catches a linked `.conductor`, and
nothing writes to `.codex/logs`), E4 (all six rows: nothing writes to `.codex/logs` today, and the
`.conductor/memory` rows are unchanged), N7b `Guard 4 still denies a Read of the old .conductor/.flow-events.jsonl
(BUG-127)`, N7c `Guard 4 does not take a logs/.flow-events.jsonl outside .codex/ for the flow log (BUG-127)`.

`npx vitest run tests/installer/codex-only-install.test.js`, expected to FAIL: I1 `creates no .claude/ and puts code
in .codex/ and memory in .conductor/memory/` (no `.codex/logs/`), I2 `renders the .gitignore block so project
memory is committable` (no `.codex/logs/` line), the four rows of I3 `keeps the local-only memory files out of git
and the shared ones in: %s` (`.codex/logs/...` not ignored), I4 `creates nothing through a link at .codex/logs and
says so (BUG-127)` (no warning). Expected to PASS: I5 `leaves the logs of an earlier install in .conductor/ where
they are (BUG-127)`.

`tests/installer/codex-layout-parity.test.js` is not run red: its row moves with the implementation (Task 2).

After Task 2, local Linux: the four files pass whole, E3 included; `tools/skip-baseline.json` unchanged.
After Task 3: `npm test` exits 0.

Per CI leg (keys in `tools/skip-baseline.json` unchanged):

- **`ci-node20`, `ci-node24` (Linux):** as local.
- **`ci-windows-node24`:** all new and moved tests pass, E3 skipped as today. The hook runs under Git Bash with
  `BASH_SOURCE` `.codex/hooks/verbosity-remind.sh`; links are junctions for folders and file symlinks, as the
  existing tests already use there.

---

### Task 0: the plan

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Modify `.gitignore`: add the leaf
    `!/docs/superpowers/plans/2026-12-18-bug127-codex-only-hook-log-writes-follow-a-symlink.md` to the
    tracked-surface block in sorted position, after
    `!/docs/superpowers/plans/2026-12-18-bug126-guard-4-does-not-recognise-windows-8-3-short.md` and before
    `!/docs/superpowers/plans/2026-12-18-feat086-codex-support-docs.md`. Depends on nothing.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-18-bug127-codex-only-hook-log-writes-follow-a-symlink.md`,
    then `git add -u .gitignore`. Depends on T-000-A.
  - [X] [T-000-C] Commit (runner): `docs: plan for Codex-only hook logs in .codex/logs [BUG-127]`. Depends on
    T-000-B.

### Task 1: the tests first, and the predicted red run

**Files:**
- Test: `tests/installer/codex-runtime.test.js`
- Test: `tests/installer/codex-hook-links.test.js`
- Test: `tests/installer/codex-only-install.test.js`

- [X] [T-001] Task 1: the BUG-127 tests
  - [X] [T-001-A] Modify `tests/installer/codex-runtime.test.js`, in `describe('toCodexPaths: the rule table')`.
    Change the rows (spec AC1, AC9):
    - `['.claude/.flow-events.jsonl', '.conductor/.flow-events.jsonl']` expects `.codex/logs/.flow-events.jsonl`;
    - the `join(payload.cwd, ...)` row becomes source `"const path = join(payload.cwd, '.claude', '.flow-events.jsonl');"`
      and expects `"const path = join(dirname(fileURLToPath(import.meta.url)), '..', 'logs', '.flow-events.jsonl'); "`
      followed by the `JS_LINKED_FLOW` text (`codex-runtime.mjs:46`) written out literally;
    - the matcher row expects
      `"(dir === '.conductor' || (dir === 'logs' && parts.at(-3)?.toLowerCase() === '.codex')) && (file === '.flow-events.jsonl'"`;
    - the `_logdir="$HOME/.claude/logs"` row expects the four `SH_LOGDIR` lines of Decision 1, joined by `\n`.

    Add the rows, each with the rendering of Decision 3: `'    mkdir -p "$HOME/.claude/logs" 2>/dev/null'` to
    `'    _linked || mkdir -p "$_logdir" 2>/dev/null'`; `'find "$HOME/.claude/logs/.verbosity-fence-warned" -mmin -60'`
    to `'find "$_logdir/.verbosity-fence-warned" -mmin -60'`; `'if [ -e "$_logdir" ] && [ ! -d "$_logdir" ]; then'`
    to `'if _linked; then\n    echo "[verbosity-remind] not logging through a link in .codex/logs/" >&2\nelif [ -e "$_logdir" ] && [ ! -d "$_logdir" ]; then'`;
    the `EVENTS_REL` line; `readTail(join(workingDir(session), ...EVENTS_REL))`; the two import lines; and
    `'.claude/.flow-events.*'` to `'.codex/logs/'`. Depends on nothing.
  - [X] [T-001-B] Same file: the `re-includes .conductor/memory/ ...` test expects the LF tail `.codex/logs/\n` in
    place of `.conductor/.flow-events.*\n`; `renders the shipped gitignore ...` adds
    `expect(lines).toContain('.codex/logs/')`. Depends on T-001-A.
  - [X] [T-001-C] Same file: append `describe('the Codex-only logs live in .codex/logs/ (BUG-127)')` with N1 to N4,
    using the file's `render(rel)` helper:
    - N1, `render('project-template/.claude/hooks/pre-tool-use.mjs')`: contains
      `import { fileURLToPath } from 'node:url';` and the Decision 3 path line; does not contain `payload.cwd, '.`,
      `.conductor/logs`, `.conductor/.flow-events` or `'.conductor', '.flow-events`; contains
      `Guard 4: .codex/logs/.flow-events.jsonl is the hook`.
    - N2, `render('project-template/.claude/hooks/verbosity-remind.sh')`: contains the `SH_LOGDIR` block and
      `for _p in "$_logdir" "$_logfile" "$_logdir/.verbosity-fence-warned"; do`; every line matching `/_logdir="/`
      is one of the `SH_LOGDIR` lines; contains neither `.conductor/logs` nor `CC_PROJECT_ROOT:-.}/.conductor"`;
      contains `"$_logdir/.verbosity-fence-warned"` at least twice (the `find` and the `touch`).
    - N3, `render('project-template/.claude/flow-status.mjs')`: contains
      `import { dirname, join, resolve } from 'node:path';`, `const EVENTS_REL = ['logs', '.flow-events.jsonl'];`
      and `readTail(join(dirname(fileURLToPath(import.meta.url)), ...EVENTS_REL))`; contains neither
      `join(workingDir(session)` nor `.conductor`.
    - N4, `render('project-template/.agents/skills/cc-flow/SKILL.md')`: contains
      `.codex/logs/.flow-events.jsonl` and not `.conductor/.flow-events`.

    Depends on T-001-B.
  - [X] [T-001-D] Modify `tests/installer/codex-hook-links.test.js`: the helpers of Decision 6; a
    `logs = (...parts) => join(project, '.codex', 'logs', ...parts)` helper; the header comment says the logs are in
    `.codex/logs/` and the turn counter is still in `.conductor/memory/`. Depends on nothing.
  - [X] [T-001-E] Same file, the existing describe:
    - E1: the fence marker and the flow log are read from `logs(...)`; add
      `expect(existsSync(conductor('logs'))).toBe(false)` and
      `expect(existsSync(conductor('.flow-events.jsonl'))).toBe(false)`.
    - E2: rows `['.conductor'], ['.codex/logs'], ['.conductor/memory']`; the `if` skips the memory set-up for
      `.codex/logs`; after the memory set-up, `sentinel(outside)`, then `before = snapshot(outside)`, and the end
      compares `snapshot(outside)` to it.
    - E3 (name unchanged): the fixture check and the link read `logs('verbosity-hook.log')`; after each
      `writeFileSync(victim, content)`, `utimesSync(victim, OLD, OLD)`; the assertion adds that
      `statSync(victim).mtimeMs` is unchanged.
    - E4: rows become project-relative, `.conductor/memory/turn-count.txt.tmp`, `.conductor/memory/turn-count.txt`,
      `.codex/logs/.verbosity-fence-warned`, `.codex/logs/.flow-events.jsonl`, `.codex/logs/.flow-events.jsonl.tmp`,
      `.codex/logs/.flow-events.lock`; the oversize flow log is written to `logs('.flow-events.jsonl')` for the
      `.tmp` and `.lock` rows; `sentinel(outside)` first, then the dangling run must leave `snapshot(outside)` as it
      was, then `victim.txt` is written (`MINE\n`, mtime `OLD`) and the second run must leave `snapshot(outside)`
      as it was.

    Depends on T-001-D.
  - [X] [T-001-F] Same file: append `describe('Codex-only logs found from the hook files (BUG-127)')`, with no
    `skipIf` (no bash needed):
    - N5: make `sub/` in the project, two outside folders each with `sentinel` and a planted
      `logs/.flow-events.jsonl` (`a`) and `.flow-events.jsonl` (`b`) holding one event whose target is
      `PLANTED`; `linkDir(a, sub/.codex)`, `linkDir(b, sub/.conductor)`; snapshot both; run the guard's Bash
      `git status` call with `cwd` `sub`; both snapshots are unchanged and `logs('.flow-events.jsonl')` contains
      `"tool":"Bash"`.
    - N6: the same set-up, plus one event with target `REAL` written to `logs('.flow-events.jsonl')`; spawn
      `node <project>/.codex/flow-status.mjs --detail` with `cwd` `sub` and `CC_FLOW_OFF: ''`; stdout contains
      `"REAL"` and not `PLANTED`; both snapshots are unchanged.
    - N7a/b/c: run the guard's `Read` with `file_path` set to `.codex/logs/.flow-events.jsonl` and
      `.codex/logs/.flow-events.jsonl.tmp` (each denied, reason contains `.codex/logs/.flow-events.jsonl is the
      hook's own flow log`), to `.conductor/.flow-events.jsonl` (denied, reason contains `own flow log`), and to
      `docs/logs/.flow-events.jsonl` (reason, if any, does not contain `flow log`). The reason is read as
      `JSON.parse(stdout).hookSpecificOutput?.permissionDecisionReason`, empty stdout meaning allowed.

    Depends on T-001-E.
  - [X] [T-001-G] Modify `tests/installer/codex-only-install.test.js`:
    - I1: add `expect(lstatSync(join(project, '.codex', 'logs')).isDirectory()).toBe(true)`.
    - I2: add `expect(lines).toContain('.codex/logs/')`, and after `git init` that `.codex/logs/verbosity-hook.log`
      is ignored and `.codex/hooks/pre-tool-use.mjs` is not.
    - I3: the `rel` loop adds `.codex/logs/verbosity-hook.log` and `.codex/logs/.flow-events.jsonl`.
    - I4, new, in the first describe: an outside folder from `tempDir` with `sentinel.txt`; `mkdirSync(.codex)`,
      `symlinkSync(outside, .codex/logs, 'junction')`; deploy with `codex: true`; `tree(outside)` unchanged and
      `out.warned` contains `code-conductor: skipping .codex/logs — .codex/logs is a symlink; nothing was written
      through it`.
    - I5, new: deploy with `codex: true`; write `.conductor/logs/verbosity-hook.log` (`OLD\n`) and
      `.conductor/.flow-events.jsonl` (`{"old":1}\n`); deploy again; both files keep their bytes.

    Depends on nothing.
  - [X] [T-001-H] Red run: the three commands of "Test predictions"; each exits 1 with exactly the predicted
    failures. A mismatch stops the build. Depends on T-001-C, T-001-F, T-001-G.
  - [X] [T-001-I] `git add -u tests/installer/codex-runtime.test.js tests/installer/codex-hook-links.test.js
    tests/installer/codex-only-install.test.js docs/superpowers/plans/2026-12-18-bug127-codex-only-hook-log-writes-follow-a-symlink.md`.
    Depends on T-001-H.
  - [X] [T-001-J] Commit (runner): `test: pin Codex-only hook logs in .codex/logs [BUG-127]`. Depends on T-001-I.

### Task 2: the renderer and the installer

**Files:**
- Modify: `lib/installer/codex-runtime.mjs`
- Test: `tests/installer/codex-layout-parity.test.js`

- [X] [T-002] Task 2: render the logs to .codex/logs/
  - [X] [T-002-A] Modify `lib/installer/codex-runtime.mjs`: the `RUN_SURFACE` comment (Decision 4), `SH_LINKED`
    and its comment (Decision 2), the `SH_LOGDIR` constant after `JS_LINKED_FLOW` (Decision 1). Depends on Task 1.
  - [X] [T-002-B] Same file: the rule table changes of Decision 3, in the stated order. Depends on T-002-A.
  - [X] [T-002-C] Same file: `makeCodexLogDir` under `writeNoFollow`, and the call
    `makeCodexLogDir(cwd, warn);` as the last line of `deployCodexRuntime` (Decision 5). Depends on T-002-B.
  - [X] [T-002-D] Modify `tests/installer/codex-layout-parity.test.js:27`: the row becomes
    `['.claude/.flow-events.jsonl', '.codex/logs/.flow-events.jsonl']`. `.codex/**` is control plane in the Codex
    render and `.codex/logs/` is git-ignored as `.claude/.flow-events.*` is, so the three comparisons keep their
    shape. Depends on T-002-C.
  - [X] [T-002-E] Dependency check: `grep -rn "conductor/logs\|conductor/\.flow-events\|'\.conductor', '\.flow-events" lib tests`
    lists only the old-log lines kept on purpose (I3, I5, E1's absence checks, N7b, the `OLD_BLOCK` text and the
    Guard 6 `hook.log` row at `codex-only-install.test.js:611`). Depends on T-002-D.
  - [X] [T-002-F] Green run: `npx vitest run tests/installer/codex-runtime.test.js tests/installer/codex-hook-links.test.js
    tests/installer/codex-only-install.test.js tests/installer/codex-layout-parity.test.js` exits 0, E3 passing on
    Linux. Depends on T-002-E.
  - [X] [T-002-G] `git add -u lib/installer/codex-runtime.mjs tests/installer/codex-layout-parity.test.js
    docs/superpowers/plans/2026-12-18-bug127-codex-only-hook-log-writes-follow-a-symlink.md`. Depends on T-002-F.
  - [X] [T-002-H] Commit (runner): `fix: keep Codex-only hook logs in .codex/logs, found from the hook files [BUG-127]`.
    Depends on T-002-G.

### Task 3: the wiki

**Files:**
- Modify: `.github/wiki/pages/Harness-Support.md`

- [X] [T-003] Task 3: document the log folder and its limit
  - [X] [T-003-A] Modify `.github/wiki/pages/Harness-Support.md` (spec AC10):
    - "Where the files live" table, after the "Project memory, run files" row:
      ``| Hook logs (the hook log, the flow log) | `.codex/logs/` | `~/.claude/logs/`, `.claude/.flow-events.jsonl` |``;
    - the paragraph under the table: the installer's `.gitignore` block also keeps `.codex/logs/` out of git;
    - "Known limits on Codex", after the `--claude` guard bullet: **The hook logs rely on Codex's sandbox.** On a
      Codex-only install the hooks run outside the sandbox and write their logs in `.codex/logs/`, which the
      sandbox keeps read-only for the agent (`[BUG-127]`). With the sandbox turned off (`danger-full-access`, or a
      command approved to run unsandboxed) the agent can write anywhere, `.codex/` included, and this protection
      does not apply. Logs of an earlier install stay in `.conductor/`; remove them yourself;
    - the "Not run in a live Codex session yet" bullet adds: a sandboxed agent trying to write in, move or replace
      with a link `.codex/logs/`, on Linux and on Windows, and whether the hooks' log writes make Codex ask to trust
      them again.

    Depends on Task 2.
  - [X] [T-003-B] `git add -u .github/wiki/pages/Harness-Support.md
    docs/superpowers/plans/2026-12-18-bug127-codex-only-hook-log-writes-follow-a-symlink.md`. Depends on T-003-A.
  - [X] [T-003-C] Commit (runner): `docs: Codex-only hook logs and their sandbox limit in the wiki [BUG-127]`.
    Depends on T-003-B.

### Task 4: closeout

- [X] [T-004] Task 4: full suite and closeout
  - [X] [T-004-A] `npm test` exits 0; `git diff --stat origin/main -- tools/skip-baseline.json project-template`
    is empty (AC5, AC6). Depends on Task 3.
  - [X] [T-004-B] `git add -u docs/superpowers/plans/2026-12-18-bug127-codex-only-hook-log-writes-follow-a-symlink.md`.
    Depends on T-004-A.
  - [X] [T-004-C] Commit (runner): `docs: tick the BUG-127 plan's closeout [BUG-127]`. Depends on T-004-B.

## Test list

- [X] [T-101] `tests/installer/codex-runtime.test.js` (Task 1): the changed and new rule rows, the `.gitignore`
  block tail, N1 to N4.
- [X] [T-102] `tests/installer/codex-hook-links.test.js` (Task 1): E1 to E4 at the new paths with sentinels and
  mtimes, N5 and N6 (subfolder links), N7a to N7c (Guard 4).
- [X] [T-103] `tests/installer/codex-only-install.test.js` (Task 1): I1 to I5.
- [X] [T-104] `tests/installer/codex-layout-parity.test.js` (Task 2): the flow log's protected row.

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (runner, this session).
2. Task 1: the tests, red as predicted.
3. Task 2: the renderer, the installer helper and the parity row, green.
4. Task 3: the wiki.
5. Task 4: the closeout ticks.

In a single-commit build the runner folds groups 2 to 5 into one commit; the order of the steps is unchanged.

## Identified risks

- **A rule fires in a file it was not meant for.** Each new regex was searched over `project-template/` and
  `scripts/`; N1 to N3 pin the three rendered files whole, and the existing `writes the guard and scripts as
  renders` and "places that name .conductor" tests catch a stray change elsewhere.
- **Rule order.** The `_logdir=` rule must run before the generic `$HOME/.claude/logs` rule, and the `.gitignore`
  rule before the generic `.claude/.flow-events` rule; the rows for both pin the result, so a misordering fails
  Task 2's green run.
- **Shell escaping of `SH_LOGDIR`.** Written as single-quoted JS lines with `\\\\` for each backslash; the
  `_logdir` row compares the exact rendered text, and E1 runs it under real bash on Linux and Git Bash on Windows.
- **Codex's hook trust and writes under `.codex/`.** Not measurable here; it is the pending live check (spec,
  "Live check"), listed in the wiki.
- **Windows legs.** Folder links are junctions and file links symlinks, as the existing tests already make there;
  `CAN_SYMLINK` and bash hold on that leg today (no test of this file is in its skipped set besides E3).
- **An old block's stale line.** A re-run keeps `.conductor/.flow-events.*` and adds `.codex/logs/`; I3's second
  round asserts the re-install changes nothing more.
