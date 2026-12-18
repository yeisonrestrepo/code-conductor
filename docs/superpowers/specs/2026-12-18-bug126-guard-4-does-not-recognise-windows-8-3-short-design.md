# BUG-126: Guard 4 does not recognise Windows 8.3 short names of node_modules

**Status:** Approved 2026-12-18 by independent review (round 2)

**Item:** `[BUG-126]` (issue #536). Pillar 5: infrastructure, ecosystem and quality assurance.

## Problem

Guard 4 (`guard4BlockedRead` in `.claude/hooks/pre-tool-use.mjs` and its byte-identical copy in
`project-template/.claude/hooks/pre-tool-use.mjs`) denies a read when one component of the given
path, lower-cased, is `node_modules`. The decision is made on the text alone.

On Windows volumes that create 8.3 names, every long name also has a short alias such as
`NODE_M~1` (the number may be `~2` or higher when names collide). The alias opens the same folder,
but its text is not `node_modules`, so:

- `Read` of `C:\p\node_modules\a.js` is denied, while `Read` of `C:\p\NODE_M~1\a.js` is allowed
  (reproduced by the reporter on Windows 11 with this repository's hook);
- in the main session on Codex, a shell read such as `gc NODE_M~1\x\index.js` is allowed. The
  Codex adapter (`project-template/.codex/hooks/conductor-guard.mjs`, `shellCall`) turns a shell
  read into a `Read` payload with an absolute `file_path` and hands it to the same
  `guard4BlockedRead`, so this is the same gap.

PR #533 (BUG-123) already denies any `~` followed by a digit, but only in the one-file read
allowance of Codex roles without a shell (`READ_CHAR_RULES`). The main session and the Claude Code
`Read` tool are not covered.

## Solution

Guard 4 keeps its lexical check and adds a second look at the real path, only when the given path
could hold a short name. When no component is `node_modules` but at least one component matches
`/~[0-9]/` (the same text test #533 uses), the guard resolves the path with
`realpathSync.native` and repeats the component check on the result. On Windows the native
realpath goes through `GetFinalPathNameByHandleW`, which returns the long name of every
component, so `NODE_M~1` comes back as `node_modules` and the read is denied. If resolution fails
for any reason, the lexical verdict stands, which is today's behaviour.

Choices the entry leaves open, and the ones taken:

1. **Resolve the real path rather than deny every `~<digit>`.** The entry rules out a blanket
   text denial because it blocks files really named that way. The real path is the only signal that
   tells an alias from a real name.
2. **`realpathSync.native`, not `realpathSync`.** The JavaScript `realpathSync` walks components
   with `lstat` and only expands links; it returns the short name unchanged. The native one asks the
   OS for the final path. The entry marks the expansion "unconfirmed"; AC4's Windows test is the
   confirmation. It picks its branch from whether the alias exists, never from what the native call
   returns, so on a volume with the alias it fails if the expansion does not happen. See the known
   risk under System Impact for a CI volume with no 8.3 names.
3. **Only when a component matches `/~[0-9]/`.** Every other path is decided exactly as today,
   with no filesystem access, so Guard 4 stays free for the common case and row 8 of its record
   (`node_modules/../src/main.js` allowed, a lexical rule) is untouched.
4. **On every platform, not only `win32`.** 8.3 names exist only on Windows, but resolving on POSIX
   is harmless (it expands links) and lets the Linux CI legs exercise the new branch through a link
   named like an alias.
5. **Never resolve a network path; resolve a local one behind a long-path prefix.** On Windows a
   path that starts with `\\?\` or `\\.\` (or `//?/`, `//./`) followed by a drive letter and a
   separator (`\\?\C:\p\NODE_M~1\a.js`) is a local path: Windows and Node open it like
   `C:\p\NODE_M~1\a.js`. The guard drops that prefix and resolves the rest, so the prefix is no
   way around the check. Every other path that starts with `\\` or `//` is not resolved: a UNC path
   (`\\server\share\…`), its long form (`\\?\UNC\server\share\…`, `\\.\UNC\…`) and any other
   device path (`\\?\Volume{…}\…`, `\\.\pipe\…`). So the hook opens no network connection that
   the tool call would not have opened (the same caution `lexicalTarget` applies), and such a path is
   judged on its text, as today. The prefix is dropped only when the hook runs on `win32`, the only
   platform that gives it this meaning; elsewhere `\\?\C:\…` is not a local path and stays
   unresolved.
6. **A relative path** is resolved against the payload's `cwd` when it is an absolute string, else
   against the hook's working directory (the session's directory, where the host spawns the hook).
   Claude Code's `Read` sends absolute paths, and the Codex adapter resolves before it hands over,
   so this is a fallback.
7. **The denial text is unchanged.** It quotes the path as given, so the existence hint
   (`Test-Path NODE_M~1\a.js`, or Glob) names what the agent wrote. The flow-event code stays
   `NODE_MODULES`.

## Behavior

### Main path

1. A `Read` call (or a Codex main-session shell read mapped to `Read`) names
   `C:\p\NODE_M~1\a.js`.
2. The lexical check finds no `node_modules` component. `NODE_M~1` matches `/~[0-9]/`, and the
   path is not a network path. (Given as `\\?\C:\p\NODE_M~1\a.js`, the long-path prefix is dropped
   first and the same steps follow.)
3. The guard resolves it with `realpathSync.native` and gets `C:\p\node_modules\a.js`.
4. The resolved path has a `node_modules` component: Guard 4 denies with its usual message and
   flow code `NODE_MODULES`.

### Alternative paths

- **A real name with `~1` outside `node_modules`** (`C:\p\docs~1\a.js` is a real folder): the real
  path keeps `docs~1`, has no `node_modules` component, and the read is allowed (Guard 1 then
  applies as today).
- **A short name of some other folder** (`C:\p\DOCUME~1\a.js` for `documents`): resolves to a path
  without `node_modules`; allowed.
- **The alias number differs** (`NODE_M~2`): same as the main path; the number is irrelevant
  because the OS, not the guard, maps the alias.
- **A path already naming `node_modules`**: denied by the lexical check, with no resolution, as
  today.
- **A link whose name matches `/~[0-9]/` and leads into `node_modules`** (any OS): denied, since the
  real path holds `node_modules`. A link without `~<digit>` in its name is outside this item (see
  Out of Scope).
- **A Codex role's one-file read**: still denied earlier by #533's text rule; unchanged.

### Error cases

- **The path does not exist** (`C:\p\NODE_M~1\missing.js`, or a volume with no alias):
  `realpathSync.native` throws, the lexical verdict (allow) stands, and the tool reports the missing
  file as today.
- **Any other resolution error** (`EACCES`, `ELOOP`, a too-long path): the lexical verdict stands.
  The tool would meet the same error opening the file.
- **A network path containing `~1`** (`\\server\share\NODE_M~1\a.js`, `\\?\UNC\server\share\NODE_M~1\a.js`):
  not resolved, allowed on its text as today.

## Acceptance Criteria

- [ ] AC1. A `Read` whose path goes through a link named `NODE_M~1` that leads to a
  `node_modules` folder is denied with Guard 4's message, on every CI leg (the link is created as a
  junction, which needs no privilege on Windows and is a plain symlink elsewhere). The link and its
  target sit in different directories (`<tmp>/link/NODE_M~1` -> `<tmp>/real/node_modules`), so on
  a volume with 8.3 names the link never collides with the target's own `NODE_M~1` alias.
- [ ] AC2. A Codex main-session shell read through the same alias is denied by Guard 4 in both
  shells on every CI leg: `cat NODE_M~1/a.js` with the POSIX shell and `gc NODE_M~1\a.js` with
  PowerShell. The test forces the shell, as the adapter's existing shell rows do; the adapter
  tokenizes by the forced shell and resolves the path on the host, so both cases run on every leg.
- [ ] AC3. A file in a real folder named `docs~1`, outside `node_modules`, can still be read: Guard
  4 allows it, from `Read` and from a Codex main-session shell read.
- [ ] AC4. The test creates a temp directory holding only a `node_modules` folder and picks its
  branch from whether `<tmp>\NODE_M~1` exists (`existsSync`), never from what
  `realpathSync.native` returns. When the alias exists, a `Read` of `<tmp>\NODE_M~1\a.js` must be
  denied, whatever the native call gives back. When the alias does not exist (a volume with no 8.3
  names), the same test asserts that the path, which then does not exist, is allowed as today. The
  test runs on every leg and never skips (off Windows the alias never exists, so it takes the second
  branch), so `tools/skip-baseline.json` does not change.
- [ ] AC5. A path with `~1` that does not exist is allowed, as today, and a network path with `~1`
  (`\\server\share\NODE_M~1\a.js` and `\\?\UNC\server\share\NODE_M~1\a.js`) is allowed without
  being resolved.
- [ ] AC5b. On Windows a `Read` of the AC1 link given with the long-path prefix
  (`\\?\<tmp>\link\NODE_M~1\a.js` and `//?/<tmp>/link/NODE_M~1/a.js`) is denied with Guard 4's
  message. The case runs on every leg; off Windows the same row asserts the prefixed path is allowed
  unresolved, since the prefix there names no local path.
- [ ] AC6. The 19 recorded rows of `tests/hooks/guard4.test.js` keep their verdicts, and the two
  hook copies stay byte-identical.

## Out of Scope

- A link into `node_modules` whose name has no `~<digit>` (for example `deps -> node_modules`) is
  still allowed for the main session's `Read`. Closing it means resolving every path, which changes
  Guard 4's cost and its lexical record (row 8). It is a separate defect for its own issue.
- Short names on non-Windows mounts of FAT or NTFS volumes.
- Grep, Glob and other tools that Guard 4 does not see; only `Read` is in its dispatch.
- The #533 role read rule (`READ_CHAR_RULES`) and `readGuards`: unchanged.
- The Codex adapter (`conductor-guard.mjs`): it already forwards the shell read to Guard 4 and
  needs no change.
- Records (`VERSION`, `CHANGELOG.md`, backlog, README Known limits).

## System Impact

- `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs`
  (protected surface, both copies identical): `guard4BlockedRead` gains the resolved-path check,
  in a small helper so the function stays short; `realpathSync` is already imported.
- `tests/hooks/guard4.test.js`: new rows for AC1, AC3, AC4, AC5, AC5b, built in temp directories.
- `tests/hooks/codex-guard.test.js`: new cases for AC2 and AC3 through the Codex adapter.
- Known risk: if the Windows CI runner's work volume creates no 8.3 names, AC4 always takes its
  "no alias" branch, so CI never exercises a real short name and the native expansion stays
  confirmed only by the reporter's machine and the documented behaviour of
  `GetFinalPathNameByHandleW`. AC1 and AC2 still exercise the new branch on every leg, and AC5b on the
  Windows leg, through a link named like an alias. Turning on 8.3 names on the runner would need a workflow change, which
  this item does not make.
- No new dependency, no network, no workflow change. Callers of `guard4BlockedRead`: `DISPATCH.Read`,
  `readGuards` and `GUARD_NUMBER`; none changes.

### Files Requiring Full Read (deferred to /cc-plan)

- `.claude/hooks/pre-tool-use.mjs` around `guard4BlockedRead` (lines 94-120) and `lexicalTarget`
  (lines 644-655), seen here through Grep only.
- `tests/hooks/guard4.test.js` (row layout and `runRead`) and the fixture helpers of
  `tests/hooks/codex-guard.test.js`, to place the new cases.

## Complexity Estimate

S: one guarded branch in one function, mirrored in two identical files, plus temp-directory tests.
