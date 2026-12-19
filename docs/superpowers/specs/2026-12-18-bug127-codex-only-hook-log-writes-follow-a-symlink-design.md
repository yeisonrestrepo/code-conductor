# BUG-127: Codex-only hook log writes follow a symlink swapped in after the link check

**Status:** Approved 2026-12-18 by independent review (round 1)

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

A second path, besides the race, leads to the same writes: the flow log's folder comes from `payload.cwd`, the
working directory of the call. The agent can create a folder `sub/`, put a link named `.conductor` in it and run
a command from `sub/`; the guard then appends to `sub/.conductor/.flow-events.jsonl`, wherever the link points.
`JS_LINKED_FLOW` checks `dirname(path)`, so it catches the link only when it is still there at the open.

## Solution

**The logs move to `.codex/logs/`, a folder the sandboxed agent cannot write.** On every platform, a Codex-only
install keeps every hook-written log in `.codex/logs/`, inside the project: the hook log
(`verbosity-hook.log`), the fence marker (`.verbosity-fence-warned`), and the flow log
(`.flow-events.jsonl`) with its `.flow-events.jsonl.tmp` and its lock `.flow-events.lock`. Codex's sandbox keeps
`.codex/` read-only for the agent ([openai/codex#19846](https://github.com/openai/codex/pull/19846)), and the
Codex-only guard already relies on that: it is installed there for the same reason. The protection is the
sandbox's, not a guard's.

This meets the entry's first option ("the logs live outside the workspace") in the sense the issue gives
"workspace": the area the sandboxed agent can write. With no path in that area left on the write's route, there
is no window between a check and an open to win, so the race is gone rather than narrowed.

**The folder comes from the hook file's own location.** Every reader and writer of these logs resolves
`.codex/logs/` from where its own file is installed, never from `payload.cwd`, `CC_PROJECT_ROOT` or the working
directory, so a link named `.codex` or `.conductor` planted in a subfolder is never on the route:

- the rendered guard `.codex/hooks/pre-tool-use.mjs`: `join(dirname(fileURLToPath(import.meta.url)), '..',
  'logs')`. `fileURLToPath` is used rather than `import.meta.dirname` because the package supports Node 20.0, and
  `import.meta.dirname` arrived in 20.11. Node resolves an imported module to its real path, so the result names
  the real `.codex/` even when the adapter reached the guard through a link;
- the rendered `.codex/flow-status.mjs` (the `/cc-flow` reader): `join(dirname(fileURLToPath(import.meta.url)),
  'logs', '.flow-events.jsonl')`, instead of the session's working directory;
- the rendered `.codex/hooks/verbosity-remind.sh`: the folder of `${BASH_SOURCE[0]}` (the same expression the
  hook already uses to find `profile.mjs`, with both separators), then `../logs`. The Codex adapter
  `conductor-context.mjs` runs the hook by its path relative to a project root it derived from its own
  `import.meta.url`, with that root as the working directory, so this path does not depend on where the agent
  ran a command.

**Link checks stay, pointed at the new paths.** `SH_LINKED` and `JS_LINKED_FLOW` are kept: a cloned repository
can ship `.codex/logs` or one of its files as a link, and a check is sound for that case, because the sandboxed
agent cannot swap the path after the check. `SH_LINKED` checks `.codex/logs`, the hook log and the fence marker;
`JS_LINKED_FLOW` checks `.codex/logs`, the flow log and its `.tmp`. The lock is opened with `'wx'`
(`O_CREAT | O_EXCL`), which fails on any existing entry, a link included, so it needs no check.

**The installer creates the folder, never through a link.** A Codex-only install creates `.codex/logs/` with the
same no-follow handling it gives every other entry it writes: when `.codex/logs` (or `.codex`) is a link, the
folder is not created, nothing is written through it, and the installer warns, as it does for the files it skips
today. The flow writer keeps its rule of never creating a folder; the shell hook keeps its `mkdir -p`, now of
`.codex/logs`, behind `SH_LINKED`.

**What else follows the move** (all render rules or rendered copies; no shipped Claude Code source changes):

- Guard 4's rule and message in the Codex render name `.codex/logs/.flow-events.jsonl` (and its `.tmp`): a Read
  of them is denied and the message points at `cc-flow`. The rule matches the last three path parts
  (`.codex`, `logs`, the file name), so a `logs/.flow-events.jsonl` elsewhere is not mistaken for it. The old
  `.conductor/.flow-events.jsonl` stays matched too: it is left in place (see below) and still holds the old
  events, which FEAT-044 D8 keeps out of the agent's context.
- The `cc-flow` skill text in `.agents/skills/` names `.codex/logs/.flow-events.jsonl`.
- The managed `.gitignore` block of a Codex-only install gains `.codex/logs/`, since `.codex/` is otherwise
  committed (the wiki tells teams to commit it).
- The wiki: Harness-Support's file table gains the logs row, and its limits list gains the known limit below and
  the pending live check.

**Old logs are left where they are.** A re-run over an earlier Codex-only install does not move, copy or delete
`.conductor/logs/` or `.conductor/.flow-events.jsonl`; nothing writes there any more.

**Windows keeps its logs.** The move needs no platform primitive, so the hook log, the fence marker and the flow
log are kept on Windows exactly as on Linux and macOS.

**Known limit.** The protection is Codex's sandbox. With the sandbox turned off (`danger-full-access`, or
approvals that run a command unsandboxed), the agent can write anywhere, `.codex/` included, so neither this
change nor the guard's own location protects anything. The wiki says so.

## Behavior

### Main path

1. The guard decides a call in a Codex-only project and emits its decision.
2. `recordFlowEvent` builds the flow log's path from the guard file's own location:
   `<real .codex>/logs/.flow-events.jsonl`. `payload.cwd` is not used for the path.
3. `JS_LINKED_FLOW` finds no link at `.codex/logs`, the file or its `.tmp`; the size check, rotation (through
   the lock and the `.tmp`) and the append run as today, on that path.
4. `verbosity-remind.sh` needs to log: its log folder is `<folder of BASH_SOURCE[0]>/../logs`, i.e.
   `.codex/logs`; `SH_LINKED` finds no link; it creates the folder if absent, truncates past the cap, and appends
   the line. The fence marker is refreshed in the same folder.
5. `cc-flow` runs `.codex/flow-status.mjs`, which reads the tail of `.codex/logs/.flow-events.jsonl` resolved from
   its own location, whatever the session's working directory.

### Alternative paths

- `.codex/logs` absent (deleted by the user): the flow writer writes nothing (it never creates a folder, as
  today) until the hook log writer or a re-run of the installer recreates it.
- The agent runs a command from a subfolder that holds a link named `.codex` or `.conductor`: the guard, the
  shell hook and `flow-status.mjs` do not look there; the link receives nothing.
- An earlier Codex-only install with logs in `.conductor/`: they stay, untouched; new lines go to `.codex/logs/`.
  `cc-flow` shows only the new log's events.
- Windows: the same as the main path.
- The rotation lock is held, or stale: unchanged behavior.

### Error cases

- A link at `.codex/logs`, at `verbosity-hook.log`, at `.verbosity-fence-warned`, at `.flow-events.jsonl` or at
  `.flow-events.jsonl.tmp` (for example shipped by a cloned repository): nothing is written through it. The hook
  log writer prints its existing line to stderr, reworded for the folder (`[verbosity-remind] not logging
  through a link in .codex/logs/`); the flow writer stays silent, as its catch does today.
- A link at `.codex/logs` or `.codex` when the installer runs: the folder is not created through it and the
  installer warns.
- A non-directory at `.codex/logs`: the write is skipped, as today for `.conductor/logs`.
- Any other error in the flow writer: swallowed, as today; the guard's decision is never delayed, changed or
  suppressed.

## Acceptance Criteria

- [ ] AC1 (owner, replaces entry AC "no write through a swappable path"): no Codex-only hook writes or reads a
      log outside `.codex/logs/`: the hook log, the fence marker and the flow log with its `.tmp` and lock are
      written there, and the rendered guard, `verbosity-remind.sh` and `flow-status.mjs` contain no
      `.conductor/logs` or `.conductor/.flow-events` path and derive the folder from their own file's location
      (no `payload.cwd`, `CC_PROJECT_ROOT` or working directory in the log path). A test pins the rendered text.
- [ ] AC2 (owner; the entry's "a test pins the case"): a link planted at `.codex/logs` or at any of its files
      gets no write through it: for each, a sentinel file and folder outside the project keep their bytes and
      mtime and gain no entry, through the guard's flow event and through `verbosity-remind.sh` run by the Codex
      adapter.
- [ ] AC3: the existing hook-level tests in `tests/installer/codex-hook-links.test.js`, moved to the new paths,
      still pass: the counter, fence marker and flow log are kept where nothing is linked.
- [ ] AC4 (owner): a link named `.codex` or `.conductor` in a subfolder receives nothing when a command runs
      there: a test runs the guard with `payload.cwd` set to that subfolder, and runs `flow-status.mjs` from it,
      and the link's target gains no entry while the event lands in the real `.codex/logs/`.
- [ ] AC5: a Claude Code install is byte-identical to before; the shipped sources under
      `project-template/.claude/` are not edited.
- [ ] AC6 (owner): the logs are kept on Windows: the Codex-only tests that expect a kept log, fence marker or
      flow line expect them on every platform, and any change in skipped tests is reflected in
      `tools/skip-baseline.json`.
- [ ] AC7: `npm test` passes.
- [ ] AC8: a Codex-only install creates `.codex/logs/`; with a link at `.codex/logs` it creates nothing through
      it and warns. The managed `.gitignore` block of a Codex-only install contains `.codex/logs/`. A re-run
      over an install with logs in `.conductor/` leaves them in place.
- [ ] AC9: in the Codex render, Guard 4 denies a Read of `.codex/logs/.flow-events.jsonl` and its `.tmp` (and
      still of `.conductor/.flow-events.jsonl`), with a message that names `.codex/logs/`; the rendered `cc-flow`
      skill names `.codex/logs/.flow-events.jsonl`.
- [ ] AC10: the wiki's Harness-Support page lists `.codex/logs/` in its file table, states the known limit with
      the sandbox turned off, and lists the live check below as not run yet.

## Live check (for FEAT-092)

Owner decision: the live Codex suite gains a row, on Linux and on Windows, in which a sandboxed agent tries to
write a file in `.codex/logs/`, move the folder, and replace it with a link; each attempt must fail, and the log
writes during the session must not make Codex ask to trust the hooks again. That row belongs to FEAT-092's live
suite and does not run in this change (the live suite runs in a workflow this item does not touch). The backlog
entry is a record, so this change does not edit it; the row is stated here for FEAT-092 to take up, and the wiki
lists it as pending (AC10).

## Out of Scope

- The turn counter (`.conductor/memory/turn-count.txt`) written by `context-guard.sh` and `post-compact.sh`: it
  is state, not a log, its file is already written by `mktemp` and `mv -f`, and a link swapped in at `.conductor`
  or `.conductor/memory` between their check and the rename is the same class of race. Owner decision: it is
  filed as its own item; `SH_LINKED_MEMORY` is untouched here.
- Moving, copying or deleting old logs in `.conductor/`.
- Any write to the home folder (FEAT-085 decision 8 stands).
- Reads that are not logs (`verbosity.md`, `project.md`, the Guard 3 allowlist).
- The Claude Code layout: its hooks keep their logs in `~/.claude/logs/` and `.claude/`, unchanged.
- How the Codex adapters find the project (`.codex/hooks.json` walk from the working directory).

## Owner decisions

Decided by the maintainer on 2026-12-19, in answer to this spec's open question (it had offered a no-follow
module with a Windows branch, or keeping the check-then-open on Windows as a residual):

1. Option (d), none of those offered: on every platform, a Codex-only install keeps its hook-written logs in
   `.codex/logs/`, inside the project. Codex's sandbox keeps `.codex/` read-only for the agent, and the guard
   already relies on that.
2. This amends FEAT-085 decision 9: the hook log, the fence marker and the flow log, with its `.tmp` and lock,
   move from `.conductor/` to `.codex/logs/`. Nothing is written to the home folder, so decision 8 stands.
3. The folder is resolved from the hook file's own location, never from `payload.cwd`, `CC_PROJECT_ROOT` or the
   working directory, because the agent can create a link named `.codex` in a subfolder and run a command there.
   JavaScript uses `fileURLToPath(import.meta.url)`, since the package supports Node 20.0.
4. `SH_LINKED` and `JS_LINKED_FLOW` are kept, pointed at the new paths, because a cloned repository can ship
   `.codex/logs` as a link; the check is sound there, since the sandboxed agent cannot swap the path afterwards.
   The installer creates the folder, and never through a link.
5. Removed from this spec: the new Node module, the `chdir` pinning, the `O_NOFOLLOW` logic and the Windows
   branch. Windows keeps its logs.
6. Also updated: `flow-status.mjs`, Guard 4's rule and message for the flow log, the `cc-flow` skill text, the
   managed `.gitignore` block (`.codex/logs/`), and the wiki. Old logs in `.conductor/` are left where they are.
7. Acceptance criteria AC1, AC2, AC4 and AC6 are replaced by the four the maintainer stated (no log outside
   `.codex/logs/`; no write through a link at `.codex/logs` or its files; nothing through a `.codex` or
   `.conductor` link in a subfolder; logs kept on Windows).
8. Live check: a row is added to FEAT-092 (see "Live check").
9. Known limit: with the sandbox turned off the agent can write anywhere, so this protection does not apply; the
   wiki says so.
10. The turn counter stays out of scope and is filed as its own item.

The decision answers the open question only; this spec still goes through its independent review.

## System Impact

- `lib/installer/codex-runtime.mjs`: the `$HOME/.claude/logs` rule renders to a folder derived from
  `${BASH_SOURCE[0]}`; `SH_LINKED` and its message name `.codex/logs`; the flow-log rule (line 68) and
  `JS_LINKED_FLOW` build the path from the guard's own location (adding the `fileURLToPath` and `dirname` imports
  the render needs); the `.claude/.flow-events` and `'.claude', '.flow-events.jsonl'` rules render to
  `.codex/logs/`; `flow-status.mjs`'s path renders to its own folder's `logs/`; the Guard 4 rules (matcher and
  message) render to the new path; the managed `.gitignore` render gains `.codex/logs/`; the Codex-only deploy
  creates `.codex/logs/` through its no-follow path.
- Possibly `lib/installer/deploy.mjs`, where the Codex-only deploy creates folders (chosen in the plan).
- Shipped sources under `project-template/.claude/` and `project-template/.agents/` are not edited; the Codex
  copies change through the render only.
- `.github/wiki/pages/Harness-Support.md` (file table, limits).
- Tests: `tests/installer/codex-hook-links.test.js` (new paths, planted links at the new paths, subfolder links,
  Windows expectations), `tests/installer/codex-runtime.test.js` (rendered text),
  `tests/installer/codex-only-install.test.js` (folder creation, link at install, `.gitignore` line, old logs
  kept), `tests/installer/codex-layout-parity.test.js` (paths), and the flow-status and Guard 4 tests that run the
  Codex render; `tools/skip-baseline.json` if a CI leg's skipped set changes.
- Protected surfaces: the installer and the rendered hooks. No new dependency, no network, no workflow change.

### Files Requiring Full Read (deferred to /cc-plan)

- `lib/installer/codex-runtime.mjs` (348 lines; the rule table, `codexRuntimeFiles`, the no-follow writer and the
  `.gitignore` handling).
- `project-template/.claude/hooks/pre-tool-use.mjs`: imports, Guard 4 (`FLOW_EVENTS_DENIAL`, `isFlowEventsPath`)
  and `takeFlowLock` to `recordFlowEvent` (the render rules must match them).
- `project-template/.claude/hooks/verbosity-remind.sh` (lines 25–60, the fence block at 120–135, the
  `BASH_SOURCE` resolver at 160–166).
- `project-template/.claude/flow-status.mjs` (`EVENTS_REL`, `workingDir`, `render`).
- `project-template/.codex/hooks/conductor-context.mjs` (how the shell hooks are spawned).
- `tests/installer/codex-hook-links.test.js`, `tests/installer/codex-runtime.test.js`,
  `tests/installer/codex-only-install.test.js`.

## Complexity Estimate

M: a handful of render-rule changes and one installer folder, on a protected surface (installer and rendered
hooks), with tests moved to the new paths and new link and subfolder cases on every platform.
