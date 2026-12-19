# BUG-127: Codex-only hook log writes follow a symlink swapped in after the link check

**Status:** Draft (pending independent review)

**Item:** `[BUG-127]` (issue #550). Pillar 5: infrastructure, ecosystem and quality assurance.

## Problem

In the Codex-only layout (FEAT-085) the hooks run outside Codex's sandbox, while their logs live under
`.conductor/`, which the sandboxed agent can write:

- the rendered `.codex/hooks/verbosity-remind.sh` keeps its hook log at `.conductor/logs/verbosity-hook.log`
  (rule `$HOME/.claude/logs` → `${CC_PROJECT_ROOT:-.}/.conductor/logs` in `CODEX_PATH_RULES`) and its fence marker
  at `.conductor/logs/.verbosity-fence-warned`;
- the rendered `.codex/hooks/pre-tool-use.mjs` appends every guard decision to `.conductor/.flow-events.jsonl`
  and, past its size cap, rotates it through `.flow-events.jsonl.tmp` and the lock `.flow-events.lock`.

FEAT-085 added link checks to the renders: `SH_LINKED` (`_linked`, a `[ -L ]` loop over `.conductor`, the log
folder, the log file and the fence marker) and `JS_LINKED_FLOW` (an `lstat` of the folder, the file and its
`.tmp`). Both test first and then open by path: `mkdir -p`, `true > "$_logfile"`, `>> "$_logfile"`, `touch`,
`statSync`, `readFileSync`, `writeFileSync(tmp)` and `openSync(path, 'a')` all follow a link that is there at the
moment of the open. An agent that keeps swapping one of those paths, or `.conductor` or `.conductor/logs` itself,
for a symlink can win the window between the check and the open. The hook then truncates or appends to a
user-owned file outside the workspace, creates a folder or a file there, or (in the flow log's rotation) reads a
file outside the workspace and writes its last JSON lines back into `.conductor/`, where the agent can read them.
FEAT-085's own spec names this window as uncovered.

The issue's limits hold: the hook log's content is a fixed line, and the agent does not choose when a hook runs.
The flow log's line carries a target the agent chose, so it is not fully fixed.

## Solution

The two Codex-only log writers stop deciding by path. Every write, truncation, rotation and folder creation for
the hook log, the fence marker and the flow log goes through one small Node module shipped only to the Codex-only
layout, at `.codex/hooks/` (read-only to the agent, like the guard). The module never trusts a path twice:

1. It resolves the project root once (`realpathSync`): the root and its ancestors are outside what the agent can
   write.
2. It walks from the root into `.conductor/` (and `logs/` for the hook log) with `process.chdir`, one component at
   a time, and after each step compares `process.cwd()` with the expected real path. On POSIX the working
   directory is an inode, not a string: once the check passes, a later swap of `.conductor` for a link changes
   nothing for this process, and a link followed by the `chdir` shows up as a different `process.cwd()`.
3. Inside the pinned folder it opens the file by its bare name with `O_NOFOLLOW` (`fs.constants.O_NOFOLLOW`), so
   a link at the last component makes the open fail instead of being followed. Sizes come from `fstatSync` on
   that descriptor, the rotation reads through it, the temporary file is opened with `O_CREAT | O_EXCL |
   O_NOFOLLOW`, and the rename stays inside the pinned folder (a rename replaces a link, it never follows one).
4. It restores the previous working directory before it returns, so the guard's behavior after the flow event is
   unchanged.

There is no separate check before the open any more: the open is the check, so "a link swapped in after the check"
and "a link present at the open" are the same case, and a test can pin it deterministically.

The rendered `verbosity-remind.sh` calls the module through `node` for its three log operations (append a line,
rotate past the cap, refresh the fence marker), as it already calls `node` for the profile. The rendered guard
imports it for the flow event. `SH_LINKED`, `JS_LINKED_FLOW` and the rules that splice them in are removed; the
`$HOME/.claude/logs` → `.conductor/logs` path rule stays, because the logs keep their place.

**Choice the entry leaves open: write without following links, not move the logs.** The entry accepts either
"the logs live outside the workspace" or "are written without following links". This spec takes the second:
FEAT-085's approved layout (decisions 8 and 9) has a Codex-only install write nothing to the home folder and puts
the hook log in `.conductor/logs/`; moving the logs out of the workspace reopens that layout decision, which the
issue itself names as the reason it was deferred. The no-follow write keeps every path, reader (`/cc-flow`,
`flow-status.mjs`) and Guard 4 rule as they are.

**Windows.** Node offers no `O_NOFOLLOW` there (`fs.constants.O_NOFOLLOW` is undefined), and a Windows working
directory is a string, so relative opens are not pinned to the folder the `chdir` reached. Neither step closes the
window on Windows, and a junction needs no privilege. The module therefore writes nothing where
`fs.constants.O_NOFOLLOW` is undefined: on Windows a Codex-only install keeps no hook log, no fence marker (the
unclosed-fence warning is printed on every run instead of once an hour) and no flow log (`/cc-flow` reports no
events). This is the only option that meets the acceptance criterion there; it is listed as an open question
for the maintainer, because the alternative (keep the current check-then-open on Windows as a documented residual)
trades the criterion for the feature.

## Behavior

### Main path

1. The guard decides a call in a Codex-only project and emits its decision.
2. `recordFlowEvent` hands the event line to the module with the project root (`payload.cwd`).
3. The module pins `<root>/.conductor` by `chdir` and a `process.cwd()` comparison, opens `.flow-events.jsonl`
   with `O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW`, rotates first if `fstat` reports more than the cap, writes
   the line in one `writeSync`, closes, and restores the working directory.
4. `verbosity-remind.sh` needs to log: it runs `node .codex/hooks/<module> append <root> <line>`; the module pins
   `.conductor`, creates `logs/` there if absent (relative `mkdirSync`, so the folder is created in the pinned
   inode), pins `logs/`, truncates first when the file is past the hook's existing cap, and appends the line.
5. The fence marker is refreshed the same way (open with `O_CREAT | O_NOFOLLOW`, `futimesSync` on the descriptor);
   its freshness test (`find … -mmin -60`) stays, since `find` without `-L` does not follow the starting point.

### Alternative paths

- `.conductor` absent: the flow writer writes nothing (as today: it never creates the state folder), and the hook
  log is not kept.
- `.conductor/logs` absent: the module creates it inside the pinned `.conductor`.
- The rotation lock is held, or stale: unchanged behavior (`openSync(lock, 'wx')`, which never follows a link).
- `node` is missing when `verbosity-remind.sh` runs: no log line is written; the reminder itself is unaffected.
- The project root reached through a symlink the user made (for example macOS `/var` → `/private/var`): the
  expected paths come from the root's real path, so the comparison still matches.
- Windows: the module writes nothing (see Solution).

### Error cases

- A link at `.conductor`, at `.conductor/logs`, at the log file, at the marker, at `.flow-events.jsonl` or at
  `.flow-events.jsonl.tmp`, present before the hook runs or swapped in at any moment: nothing is opened, created,
  truncated, read or written outside the workspace. The hook log writer prints one line to stderr
  (`[verbosity-remind] not logging through a link in .conductor/`, as today); the flow writer stays silent, as its
  catch does today.
- A non-directory at `.conductor` or `.conductor/logs`, or a directory at the file's name: the write is skipped
  (the open or `chdir` fails and the error is swallowed, as today).
- Any other error in the module: swallowed by the caller, as today; the guard's decision is never delayed, changed
  or suppressed, and the working directory is restored in a `finally`.

## Acceptance Criteria

- [ ] AC1 (entry): no hook in the Codex-only layout writes, truncates, creates or reads a log through a path the
      sandboxed agent can swap for a symlink: the hook log, the fence marker and the flow log (with its `.tmp`
      and its lock) are only opened by bare name inside a folder pinned by `chdir` and checked by
      `process.cwd()`, with `O_NOFOLLOW` on the last component.
- [ ] AC2 (entry, "a test pins the case"): a test calls the module directly, with no check before it, and plants
      a link at each of `.conductor`, `.conductor/logs`, `verbosity-hook.log`, `.verbosity-fence-warned`,
      `.flow-events.jsonl` and `.flow-events.jsonl.tmp` (the last with a flow log past the rotation cap); for each,
      a sentinel file and folder outside the workspace keep their bytes and mtime and gain no entry.
- [ ] AC3: the existing hook-level tests in `tests/installer/codex-hook-links.test.js` still pass on POSIX: a
      planted link gets no write through it, and the counter, fence marker and flow log are kept where nothing
      is linked.
- [ ] AC4: the rendered `.codex/hooks/verbosity-remind.sh` and `.codex/hooks/pre-tool-use.mjs` contain no
      path-based log write (no `>> "$_logfile"`, `true > "$_logfile"`, `touch` of the marker, `mkdir -p` of the
      log folder, or `openSync`/`writeFileSync`/`readFileSync`/`statSync` on the flow log path); `SH_LINKED` and
      `JS_LINKED_FLOW` are gone. A test pins the rendered text.
- [ ] AC5: every module an installed file loads is installed (the FEAT-085 test covers the new module), and the
      module is installed only in the Codex-only layout: a Claude Code install is byte-identical to before.
- [ ] AC6: where `fs.constants.O_NOFOLLOW` is undefined the module writes nothing; the Codex-only tests that
      expect a kept log or flow line on Windows expect none, and any change in skipped tests is reflected in
      `tools/skip-baseline.json`.
- [ ] AC7: `npm test` passes.

## Out of Scope

- Moving the Codex-only logs out of the workspace (the other option the entry allows; see Solution).
- The turn counter (`.conductor/memory/turn-count.txt`) written by `context-guard.sh` and `post-compact.sh`: it is
  state, not a log, its file is already written by `mktemp` and `mv -f` (a rename, which never follows the last
  component); a link swapped in at `.conductor` or `.conductor/memory` between their check and the rename is the
  same class of race and is reported as a separate issue rather than fixed here (CONTRIBUTING, "Do not expand
  scope").
- Reads that are not log writes (`verbosity.md`, `project.md`, the Guard 3 allowlist).
- The Claude Code layout: its hooks keep their logs in `~/.claude/logs/` and `.claude/`, unchanged.
- A Windows no-follow primitive (Node has none).

## System Impact

- `lib/installer/codex-runtime.mjs`: remove `SH_LINKED`, `SH_LINKED`'s splice rules and `JS_LINKED_FLOW`; add
  render rules that send the hook log writes and the flow event through the module; add the module to the files
  `codexRuntimeFiles` deploys (Codex-only). `SH_LINKED_MEMORY` (turn counter) is untouched.
- New module (source path chosen in the plan; installed as `.codex/hooks/<name>.mjs`, zero dependencies).
- Shipped sources `project-template/.claude/hooks/pre-tool-use.mjs` and `verbosity-remind.sh` are not edited, so
  the Claude Code install stays byte for byte; the root `.claude/hooks/pre-tool-use.mjs` copy is unaffected.
- Tests: `tests/installer/codex-hook-links.test.js` (Windows expectations, new direct cases),
  `tests/installer/codex-runtime.test.js` (rendered text), a new unit test for the module, possibly
  `tests/hooks/flow-events.test.js` / `tests/installer/flow-status.test.js` where they run the Codex render on
  Windows; `tools/skip-baseline.json` if a CI leg's skipped set changes.
- Protected surfaces: the installer and the rendered hooks. No new dependency, no network, no workflow change.

### Files Requiring Full Read (deferred to /cc-plan)

- `lib/installer/codex-runtime.mjs` (348 lines; the rule table and `codexRuntimeFiles`).
- `project-template/.claude/hooks/pre-tool-use.mjs`, from `takeFlowLock` to `recordFlowEvent` (the render rules
  must match it).
- `project-template/.claude/hooks/verbosity-remind.sh` (lines 25–60 and the fence block at 120–135).
- `tests/installer/codex-hook-links.test.js` and `tests/installer/codex-runtime.test.js`.
- `lib/installer/deploy.mjs`, the Codex-only deploy path, and the test that checks installed modules are complete.

## Complexity Estimate

M: one new zero-dependency module and a handful of render rules, but on a protected surface (installer and
rendered hooks), with cross-platform behavior and a deterministic race test to get right.
