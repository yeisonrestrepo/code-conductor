# BUG-116: Post-compact hook writes through a symlinked turn-count temp file

**Status:** Approved 2026-12-17 by independent review (round 1)

**Item:** `[BUG-116]` (intake of issue #482). Pillar 5: infrastructure, ecosystem and QA.

## Problem

`.claude/hooks/post-compact.sh` (and its byte-identical copy
`project-template/.claude/hooks/post-compact.sh`) resets the context turn counter after every
compaction:

```sh
_mem="${CC_PROJECT_ROOT:-.}/.claude/memory"
if [ -e "$_mem" ] && [ ! -d "$_mem" ]; then exit 0; fi
mkdir -p "$_mem" 2>/dev/null || exit 0

_target="${_mem}/turn-count.txt"
_tmp="${_mem}/turn-count.txt.tmp"
printf '0\n' > "$_tmp" && mv -f "$_tmp" "$_target" \
  || { rm -f "$_tmp" 2>/dev/null; exit 0; }
```

Two paths in a project the hook runs in decide where that write lands, and the hook follows a
symlink at either:

1. **A symlinked temp file.** The temp name is fixed. If `.claude/memory/turn-count.txt.tmp`
   is a symlink, `printf '0\n' > "$_tmp"` follows it and truncates its target to `0`, for any
   file the user can write. The following `mv -f` then renames the symlink itself onto
   `turn-count.txt`.
2. **A symlinked memory directory.** If `.claude/memory` is a symlink to a directory, the guard
   does not stop it, because `[ ! -d ]` follows symlinks, and the hook creates and renames files
   inside the linked directory.

Reproduced on this branch (`main` @ `90ea026`) in a temp project, with `CC_PROJECT_ROOT`
pointing at it:

| Setup | Observed after one run of the hook |
|---|---|
| `.claude/memory/turn-count.txt.tmp` → an outside file containing `secret` | the outside file contains `0`; `turn-count.txt` is now a symlink to it |
| `.claude/memory` → an outside directory holding `turn-count.txt` = `9` | the outside `turn-count.txt` contains `0` |

Impact is low, as the entry says: planting either link needs control of the project, and such a
project can already run commands through its own `.claude/settings.json` hooks. This is a
hardening of a hook that runs on every compaction.

## Solution

Change both copies of `post-compact.sh` the same way. The hook exits 0 without touching
anything under `.claude/memory` when `.claude/memory` is a symlink. The fixed temp name
`turn-count.txt.tmp` is replaced by a fresh file that `mktemp` creates inside the memory
directory, and that file is the only one the hook writes. `mv -f` then renames it onto
`turn-count.txt`. A rename replaces a directory entry and never writes through a symlink, so a
symlinked `turn-count.txt.tmp` is never opened and a symlinked `turn-count.txt` is replaced,
not followed. Regression tests in `tests/hooks/context-guard.test.js`, next to the existing
post-compact row, pin both cases from the acceptance criteria, and a parity row pins the
template copy to the live one.

### Decisions this spec takes

- **The guard checks `-L` first.** A new line `if [ -L "$_mem" ]; then exit 0; fi` comes before
  the existing `-e`/`-d` line. It also covers a dangling symlink, where `[ -e ]` is false and
  `mkdir -p` would otherwise be asked to create through the link. The rest of the hook (the
  banner, the checkpoint line, the `.conductor` sweep) is skipped too, the same as the existing
  "memory is not a directory" exit. The entry asks that a symlinked memory directory be left
  untouched, and exiting at the guard is the smallest change that does that. The issue
  suggests the same line.
- **`mktemp` with a template inside the memory directory**, as the issue suggests:
  `_tmp=$(mktemp "${_mem}/turn-count.XXXXXX" 2>/dev/null) || exit 0`. `mktemp` creates the file
  with `O_EXCL`, so it refuses any name that already exists, a symlink included. The temp file
  stays in the same directory as the target so that `mv -f` is a same-filesystem rename. The
  form `mktemp <template>` with trailing `X`s works the same in GNU coreutils, BSD/macOS and Git
  for Windows' bash, which are the hosts the `.sh` hook runs on.
- **File mode.** `mktemp` creates the file `0600`, so after a reset `turn-count.txt` is `0600`
  instead of following the umask. The counter is per-user session state that only the hooks
  read, so this is accepted rather than adding a `chmod` step.
- **A failure leaves no temp file.** If the write or the rename fails, the hook removes the
  `mktemp` file and exits 0, the same fail-open as today.
- **Symlink rows skip on Windows.** Creating a symlink on Windows needs a privilege the CI
  runner and most hosts do not grant, and Git Bash's view of one is not a POSIX symlink. The new
  symlink rows use `it.skipIf(WIN32)`, as the file's existing `unreadable threshold file` row
  does, and their names are added to the `ci-windows-node24` list in `tools/skip-baseline.json`
  in the same change. The parity row does not skip.

## Behavior

### Main path

1. Compaction fires the `PostCompact` hook; `post-compact.sh` runs with `CC_PROJECT_ROOT` (or `.`).
2. `.claude/memory` is a real directory (or absent, and `mkdir -p` creates it).
3. `mktemp` creates `turn-count.XXXXXX` in it; the hook writes `0\n` to that file and renames
   it onto `turn-count.txt`.
4. The banner, the checkpoint line and the `.conductor` sweep run as today; exit 0.

The output and the counter value are identical to today's for every project without symlinks.

### Alternative paths

- **`.claude/memory` is a symlink** (to a directory, to a file, or dangling): the hook exits 0
  at the guard with no output, and the link's target is unchanged. The counter is not reset in
  that project; `context-guard.sh` keeps counting there (see Out of Scope).
- **`.claude/memory/turn-count.txt.tmp` is a symlink**: the hook never opens that name. Its
  target is unchanged, the link is left where it is, and the reset proceeds through the
  `mktemp` file.
- **`.claude/memory/turn-count.txt` is a symlink**: `mv -f` replaces the link with the new
  regular file; the link's former target is unchanged.
- **`.claude/memory` exists and is a regular file**: unchanged, the hook exits 0 at the guard.

### Error cases

- **`mktemp` fails** (read-only directory, missing `mktemp`): exit 0, nothing written.
- **The write or the rename fails**: the `mktemp` file is removed and the hook exits 0.
- **The hook is killed between `mktemp` and `mv`**: a `turn-count.XXXXXX` file can remain in
  the memory directory. It is inert: no hook or script reads that name.

## Acceptance Criteria

- [ ] AC1 — With `.claude/memory` a symlink to an outside directory holding `turn-count.txt`
  with a nonzero count, running `post-compact.sh` exits 0 and leaves that file's content
  unchanged and no new file in the outside directory. A test in
  `tests/hooks/context-guard.test.js` pins it.
- [ ] AC2 — With `.claude/memory/turn-count.txt.tmp` a symlink to an outside file, running
  `post-compact.sh` exits 0, leaves the outside file's content unchanged, and leaves
  `turn-count.txt` a regular file containing `0`. A test pins it.
- [ ] AC3 — With `.claude/memory/turn-count.txt` a symlink to an outside file, running
  `post-compact.sh` leaves the outside file unchanged and `turn-count.txt` a regular file
  containing `0`. A test pins it.
- [ ] AC4 — After a normal run, `.claude/memory` contains no `turn-count.*` file other than
  `turn-count.txt`, and the existing row `post-compact.sh resets turn-count.txt to 0` still
  passes.
- [ ] AC5 — `project-template/.claude/hooks/post-compact.sh` is byte-identical to
  `.claude/hooks/post-compact.sh`, pinned by adding `post-compact.sh` to the
  `context-guard template copies (BUG-056)` parity row.
- [ ] AC6 — The new symlink rows are listed under `ci-windows-node24` in
  `tools/skip-baseline.json`, and `npm test` passes.

## Out of Scope

- **`context-guard.sh`** writes `turn-count.txt` through the same fixed `turn-count.txt.tmp`
  name and the same `-e`/`-d` guard. The issue notes the pattern may recur in other hooks; the
  entry's Components name only `post-compact.sh`, and CONTRIBUTING asks that a second bug be
  reported, not fixed in the same PR. It is reported for its own intake.
- **`post-compact.ps1` and `context-guard.ps1`**, whose `WriteAllText` on the fixed temp name
  also follows a symlink. Not in the entry's Components; reported with the item above.
- **A symlinked `.claude` directory or project root.** The entry names `.claude/memory` and the
  temp file; refusing a linked `.claude` would also change what every other hook does.
- **The `.conductor` sweep** at the end of the hook. It never writes: it removes the hook's own
  names, and `rm -f` on a symlink removes the link, not its target. A symlinked `.conductor`
  directory is the issue's broader "other paths" note and goes with the report above.
- Records: `VERSION`, `CHANGELOG.md`, the backlog and memory are written by the release.

## System Impact

- `.claude/hooks/post-compact.sh` and `project-template/.claude/hooks/post-compact.sh`: the
  guard line and the temp-file lines change. Both are protected hook surfaces and change
  together, byte-identical.
- `tests/hooks/context-guard.test.js`: three symlink rows next to the existing post-compact row,
  a no-leftover assertion, and `post-compact.sh` added to the parity row. Its `fs` import gains
  `symlinkSync` and `lstatSync`.
- `tools/skip-baseline.json`: the new symlink rows' names under `ci-windows-node24`. The
  `ci-node20` and `ci-node24` legs run them, so their lists do not change.
- Unchanged: `settings.json` registrations, `lib/installer/host-owned.mjs` (fingerprints the
  file name `post-compact.sh`, not its content), `tests/hooks/shell-hook.test.js` (dispatches
  the hook by name), and the installer, which copies the template file as is.

### Files Requiring Full Read (deferred to /cc-plan)

- `tests/hooks/context-guard.test.js` — the plan places the new rows and needs the helpers
  (`mkTmp`, `runPC`, the cleanup list) beyond the first 30 lines.

## Complexity Estimate

S — two identical edits of about four lines in one hook, three test rows, one parity entry and
a skip-baseline update.
