# BUG-113: PowerShell hook entries fail on every prompt where powershell is not installed

**Status:** Approved 2026-12-07 by independent review (round 1)

**Item:** `[BUG-113]` (intake of issue #442). Pillar 5: infrastructure, ecosystem and QA.

## Problem

`project-template/.claude/settings.json` registers the bash implementation and the
PowerShell implementation of two hooks side by side, for the same event, on every platform:

| Event | Commands registered today |
|---|---|
| `UserPromptSubmit` | `bash -c '…verbosity-remind.sh…'`, `bash -c '…context-guard.sh…'`, `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ".claude/hooks/context-guard.ps1"` |
| `PostCompact` | `bash -c '…post-compact.sh…'`, `powershell … -File ".claude/hooks/post-compact.ps1"` |

Claude Code runs every command registered for an event. Where `powershell` is not on the
PATH (macOS and Linux by default), the PowerShell command fails on every prompt with
`UserPromptSubmit hook error` / `/bin/sh: powershell: command not found` (reproduced on macOS
with `1.62.2`). `PostCompact` has the same shape. The bash commands guard against a missing
*script* (they exit 0 when it is not found) but nothing guards against a missing
*interpreter*.

The same design has a second, quieter defect: on a Windows host where both `bash` (Git for
Windows) and `powershell` resolve, both implementations of the context guard run on one
prompt, and both write `.claude/memory/turn-count.txt` (the `.ps1` and `.sh` read the same
memory directory through `CC_PROJECT_ROOT`). The entry's acceptance criterion "each platform
still runs exactly one implementation" covers it, so this spec fixes it too, with the same
change.

The issue sets two constraints, both kept here:

1. `settings.json` is committed and shared by teams on mixed operating systems, so the
   installer must not choose entries by its own OS at install time.
2. `PreToolUse` already avoids the problem with one `node` command, and one cross-platform
   launcher per hook that chooses bash or PowerShell **at run time**, or exits 0 when
   neither applies, follows that pattern.

## Solution

Ship one launcher, `project-template/.claude/hooks/shell-hook.mjs`, and register every
template shell hook through it with a `node` command shaped like the `PreToolUse` one
(BUG-061: resolved against `CLAUDE_PROJECT_DIR || '.'`, no shell expansion syntax, so it runs
the same under `/bin/sh`, Git Bash, cmd or PowerShell). The command names the bash script,
for example `…shell-hook.mjs… post-compact.sh`; the launcher derives the `.ps1` sibling from
it. At run time the launcher walks an ordered candidate list for the current platform, skips a
candidate whose script file is missing, spawns the first one whose interpreter starts, and
exits with that child's exit code. A candidate whose interpreter is not installed (spawn error
`ENOENT`) is skipped; when no candidate is left it exits 0 silently. `node` is the one
interpreter a code-conductor project is guaranteed to have: the installer runs on it and the
`PreToolUse` guard already requires it.

The registered entries become:

| Event | Commands after the fix |
|---|---|
| `UserPromptSubmit` | launcher `verbosity-remind.sh`, launcher `context-guard.sh` (same order as today, one entry, `matcher: ""` kept) |
| `PostCompact` | launcher `post-compact.sh` (one command) |

The `.sh` and `.ps1` scripts themselves do not change.

### Decisions this spec takes

- **D1. Run-time choice by platform, not by probing PATH first.** Candidates, in order:
  - `win32`: `powershell` + `<name>.ps1`, then `pwsh` + `<name>.ps1`, then `bash` + `<name>.sh`;
  - every other platform: `bash` + `<name>.sh`.

  Why PowerShell first on Windows: it is the implementation written for that platform, and a
  `bash` on a Windows PATH may be WSL's `System32\bash.exe`, which runs the script inside a
  Linux distribution with different paths. Why bash only elsewhere: the `.ps1` scripts were
  written and tested for Windows, and running them through `pwsh` on macOS or Linux is a new
  surface nobody asked for. The Windows bash fallback keeps `verbosity-remind`, which has no
  `.ps1`, running on Windows exactly where it runs today.
- **D2. Interpreter absence is detected by spawning, not by a `which` probe.** `spawnSync`
  returns `error.code === 'ENOENT'` when the program is not on the PATH; only that moves to the
  next candidate. A candidate that started and exited non-zero is final: its exit code is
  returned and no other implementation runs, which is what keeps "exactly one".
- **D3. `verbosity-remind` moves to the launcher too.** The entry's regression test asks that
  no template hook command depends on an interpreter that may be absent without a guard; a bare
  `bash -c` would need an exemption for the one interpreter a native Windows host may lack.
  Routing all three hooks through one launcher removes the exemption and the two inline bash
  traversal one-liners.
- **D4. The command passes the `.sh` filename.** This keeps the existing
  `PROJECT_SETTINGS_FINGERPRINTS` (`post-compact.sh`, `verbosity-remind.sh`) matching the new
  entries, so on an existing install the settings merge (`upsertEntry`) replaces the old entry
  in place, PowerShell command included, with no `legacyCommands` table and no fingerprint
  change. The forward/backward fingerprint-coverage tests in `templates.test.js` keep holding.
- **D5. Root resolution.** The bootstrap resolves the launcher at
  `CLAUDE_PROJECT_DIR || '.'`, exactly as `PreToolUse` resolves its hook, and exits 0 when the
  launcher file is absent (the same quiet exit the bash entries give a missing script). The
  launcher runs the script from `<root>/.claude/hooks/` and sets `CC_PROJECT_ROOT=<root>` for
  the child, which the context guard and post-compact scripts (`.sh` and `.ps1`) already read;
  today the bash context-guard entry sets it and the PowerShell entries do not, so on Windows
  the guard now uses the same root as everywhere else. The child keeps the session's cwd,
  stdin, stdout and stderr (`stdio: 'inherit'`), so the hook payload on stdin and the hook's
  output reach the same places as today.
- **D6. Name.** `shell-hook.mjs`: says what it launches, no generic suffix.

## Behavior

### Main path

1. The user submits a prompt; Claude Code runs the two `UserPromptSubmit` commands in order.
2. Each `node` bootstrap resolves `<root>/.claude/hooks/shell-hook.mjs` and imports it with the
   `.sh` name as its argument.
3. The launcher builds the platform's candidate list (D1), skips candidates whose script file
   is absent, and spawns the first one with the absolute script path, `CC_PROJECT_ROOT=<root>`
   and inherited stdio. PowerShell is invoked with
   `-NoProfile -NonInteractive -ExecutionPolicy Bypass -File <script>`, the flags used today.
4. The launcher exits with the child's exit code. On macOS and Linux only `context-guard.sh`
   runs; on Windows with PowerShell only `context-guard.ps1` runs. No hook error is printed.
5. `PostCompact` works the same way with `post-compact.sh` / `post-compact.ps1`.

### Alternative paths

- **macOS or Linux, no PowerShell installed (the reported case):** only bash candidates exist;
  no command references `powershell`, so nothing fails.
- **Windows with both Git Bash and PowerShell:** PowerShell runs the context guard and
  post-compact hook; bash runs only `verbosity-remind.sh` (no `.ps1` exists). The turn counter
  advances once per prompt instead of twice.
- **Windows without `powershell` on PATH but with `pwsh`:** `pwsh` runs the `.ps1`.
- **Windows with neither PowerShell:** bash runs the `.sh` if present; otherwise exit 0.
- **Existing install upgraded with `--project`:** the merge replaces the entries carrying
  `post-compact.sh` and `verbosity-remind.sh` in place; the old PowerShell commands live in
  those same entries and go with them. The installer copies the new `shell-hook.mjs` like any
  other template hook file.
- **A host that hand-edited its own extra hook entries:** untouched; they match no fingerprint.
- **`CLAUDE_PROJECT_DIR` unset and the cwd is not the project root:** the bootstrap finds no
  launcher and exits 0, as the `PreToolUse` guard's bootstrap already does in that case. The
  old bash commands walked up from `$PWD`; that walk is dropped, because Claude Code sets
  `CLAUDE_PROJECT_DIR` for every hook it runs and BUG-061 already made the stronger guard
  depend on it.
- **`CC_VERBOSITY_SKIP` and other variables the scripts read:** inherited unchanged.

### Error cases

- **Launcher file missing** (partial install, hand deletion): bootstrap exits 0, nothing
  printed, as the bash entries do for a missing script today.
- **No script for the hook on this platform, or no interpreter installed:** exit 0, nothing
  printed.
- **The chosen interpreter exits non-zero, or exits 2 to block the prompt:** that code is
  returned unchanged; no second implementation runs.
- **Spawn fails for a reason other than `ENOENT`** (for example `EACCES`): treated as final,
  exit 0 with one line on stderr naming the interpreter and the error code, so a broken
  install is visible in debug output but does not block the prompt. The context guard and the
  post-compact hook are advisory (they inject reminders and reset a counter); none of them
  gates a tool call, so failing open here matches how the bash entries treat a missing script.
- **Child killed by a signal** (`status === null`): exit 0.

## Acceptance Criteria

- [ ] AC1 (entry criterion 1, no errors): no command in
  `project-template/.claude/settings.json` names `powershell`, `pwsh` or `bash` as the program
  it starts; every hook command starts with `node`. On a host with no PowerShell, running each
  registered `UserPromptSubmit` and `PostCompact` command through a shell exits 0 with empty
  stderr (test).
- [ ] AC2 (entry criterion 1, exactly one implementation): a unit test of the launcher's
  candidate selection asserts, for `win32` and for `darwin`/`linux`, which interpreter and
  which script are chosen for `context-guard.sh`, `post-compact.sh` and `verbosity-remind.sh`,
  including the fallbacks of D1 (`powershell` missing → `pwsh` → `bash`; script missing →
  next candidate) and that a started candidate that exits non-zero stops the walk.
- [ ] AC3 (exactly one implementation, observed): on the test host, running the registered
  `UserPromptSubmit` commands once in a fixture project advances `turn-count.txt` by exactly
  one, and the `PostCompact` command resets it to 0.
- [ ] AC4 (entry criterion 2, regression test): a test reads every hook command in
  `project-template/.claude/settings.json` and fails when one starts any program other than
  `node`, naming the event and command. It runs on every CI leg without a skip.
- [ ] AC5: the launcher exits 0 silently when the launcher file, the script, or every
  interpreter is absent, and propagates the child's exit code otherwise (tests).
- [ ] AC6: `PROJECT_SETTINGS_FINGERPRINTS` is unchanged, the fingerprint-coverage tests in
  `tests/installer/templates.test.js` pass, and a settings-merge test shows an existing
  `settings.json` carrying today's entries (PowerShell commands included) comes out with
  exactly the new entries and no `powershell` command.
- [ ] AC7: `CC_PROJECT_ROOT` reaches the child as the resolved root, and the hook's stdin
  payload reaches the script (the existing BUG-056 session-id behavior holds through the
  launcher).
- [ ] AC8: `npm test` passes; any change to the skipped-test set on a CI leg is reflected in
  `tools/skip-baseline.json` in the same change (CONTRIBUTING, per-environment predictions).

## Out of Scope

- The `.sh` and `.ps1` hook bodies: unchanged.
- This repository's own `.claude/settings.json`, which carries the same `PostCompact`
  PowerShell command: it is the maintainers' working configuration, not what an install ships,
  and the entry's components name only the template. Reported here so a follow-up can mint it.
- The global verbosity hook that the installer writes into `~/.claude/settings.json`
  (`bash <home>/.claude/hooks/verbosity-remind.sh`, `lib/installer/settings.mjs`): a
  different file and merger; same class of risk on a Windows host without bash, not reported
  in the issue.
- The Codex, OpenCode and Antigravity hook files, which are already `node` commands.
- Running the `.ps1` scripts through `pwsh` on macOS or Linux (D1).
- Wiki prose: `Guards-Reference.md` still reads correctly ("ships for Unix and Windows"); a
  sentence on the launcher can go with the release's documentation pass.

## System Impact

- `project-template/.claude/settings.json`: `UserPromptSubmit` and `PostCompact` entries
  rewritten (protected surface: settings).
- `project-template/.claude/hooks/shell-hook.mjs`: new (protected surface: hooks). Keep the
  candidate selection a small exported pure function so it is unit-testable per platform
  without spawning PowerShell.
- `lib/installer/host-owned.mjs`: fingerprints unchanged; the comment above
  `PROJECT_SETTINGS_FINGERPRINTS` ("carries three commands") updated to two.
- Tests: new launcher tests and the AC4 regression test (a `tests/hooks/` file);
  `tests/installer/settings-merge.test.js` (upgrade case); existing assertions that look for
  `verbosity-remind.sh` in `UserPromptSubmit` (`smoke.test.js:58`, `cli.test.js:38,331`) keep
  passing because the name stays in the command. `context-guard.test.js` keeps testing the
  scripts directly; its byte-identity check between `.claude/hooks/` and the template covers
  only the three scripts it names, so the new template-only launcher does not trip it.
- `tools/skip-baseline.json`: only if a new test skips on a CI leg; the plan predicts each leg.
- Installer copy and the published package: `project-template/` is already in `files`, and the
  hook directory is copied as a whole, so the new file ships with no installer change.

### Files Requiring Full Read (deferred to /cc-plan)

- `lib/installer/deploy.mjs` (how `project-template/.claude/hooks/` is copied on a re-run:
  confirm a new hook file is added to an existing install).
- `tests/hooks/context-guard.test.js` (fixture helpers to reuse for AC3 and AC7).
- `tests/installer/settings-merge.test.js` (fixture shape for AC6).
- `tests/helpers/bash.js` (how the suite locates bash on each leg).

## Complexity Estimate

M: one small new launcher plus a settings rewrite, but on two protected surfaces with
per-platform behavior, an upgrade path through the settings merge, and CI skip-baseline
predictions to keep exact.
