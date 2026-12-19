# BUG-129: on Codex, a shell left open takes commands no guard sees

**Status:** Proposed 2026-12-19 by an outside contributor; approval is the owner's review of the PR.

**Item:** `[BUG-129]` (issue #554). Pillar 3: multi-agent software factory.

## Problem

Codex sends text to a running command with its `write_stdin` tool, and that tool never reaches a hook. An agent can
start `sh`, which the guard allows, and type commands into it that no guard reads. The hook cannot see the text, so
the only place left to act is the call that starts the shell.

## Solution

The Codex adapter, `project-template/.codex/hooks/conductor-guard.mjs`, denies a call that would leave a shell or an
interpreter waiting for commands. It reads the command line, finds each simple command in it, and asks one question
of the known programs: does this call carry its own script, command or input?

The two questions the issue leaves open:

1. **Does the payload show that a call asked for a terminal? No.** `tool_input` holds only `command`, also when the
   call sets `tty: true`. The live row `B1` sends that argument. So the rule reads the command, not the terminal.
2. **A deny or a warning? A deny.** Codex cannot ask, so a question would be a block anyway. The text says what to run
   instead.

### What counts as waiting

| Program | Waits | Carries its work |
|---|---|---|
| `sh`, `bash`, `dash`, `zsh`, `ksh`, `ash`, `fish`, `$SHELL`, `$BASH` | no operand, `-i`, `-s`, `-` | a script, `-c`, `--version` |
| `python`, `python3`, `py` | no operand, `-`, `-i` (also with a script) | a script, `-c`, `-m`, `-V` |
| `node` | no operand, `-`, `-i` | a script, `-e`, `-p`, `--test`, `--run`, `-v` |
| `pwsh`, `powershell` | no command, `-Command -`, `-NoExit` | `-Command`, `-File`, `-EncodedCommand` |
| `cmd` | no command, `/k` | `/c` |

- Input in the same line counts as work: a pipe, `< file`, a heredoc or a here-string. `cat | sh` does not, because
  `cat` with no file passes on what is typed into it, and neither does `< /dev/tty`.
- The name is found behind a keyword, an assignment or a command that runs another (`env`, `exec`, `timeout`, `sudo`,
  `nice` and similar), in a quoted or escaped form, and inside `bash -c '…'`, `pwsh -Command '…'` and `cmd /c …`.
- Quoted text, comments and heredoc bodies are not commands.

### Choices

- **In the adapter, not in the shared hook.** Claude Code, OpenCode and Antigravity have no `write_stdin`, and the
  issue asks that nothing changes there.
- **In the one adapter file.** It stays self-contained, so the installer needs no new file entry.
- **A conductor role is not checked here.** Guard 7 already holds it to its recorded commands and answers with its own
  text. The main session and the host's own subagents are checked.
- **What the reader does not understand is allowed**, and Guard 3 still judges the text as before.

## Acceptance Criteria

- [x] AC 1. `sh`, `bash`, `bash -i`, `python`, `node`, `pwsh` and `cmd` with no script and no command are denied, and
  the reason names the program and a form that works.
- [x] AC 2. An interpreter with a script or an inline command is allowed: `bash build.sh`, `bash -c '…'`,
  `node app.js`, `python -m pytest`.
- [x] AC 3. One that reads from a pipe, a file or a heredoc in the same command is allowed.
- [x] AC 4. No command of the Guard 3 corpus changes its verdict through the adapter.
- [x] AC 5. `.claude/hooks/pre-tool-use.mjs` and the OpenCode and Antigravity adapters are unchanged.
- [x] AC 6. The wiki's Known limits still say that the gap is narrowed, not closed.

## Out of Scope

- Programs with their own way to run commands: `psql`, `vim`, a debugger, `ssh`, `irb`.
- A shell started from inside a script file, from a variable the line sets, or by `find -exec` or `xargs`.
- A command that is not a shell but passes its input to one later in the session.

## System Impact

- `project-template/.codex/hooks/conductor-guard.mjs`: the check, called from `shellCall`. No hooks file changes, so
  an installed project does not have to trust its hooks again.
- `tests/fixtures/waiting-shells.js` (new), `tests/fixtures/codex-payloads.js`, `tests/hooks/codex-guard.test.js`,
  `tests/live/codex/rows.mjs`, `tests/unit/codex-live-harness.test.js`.
- `.github/wiki/pages/Harness-Support.md`.
- The README line under Known limits is a record and is left to the owner.
