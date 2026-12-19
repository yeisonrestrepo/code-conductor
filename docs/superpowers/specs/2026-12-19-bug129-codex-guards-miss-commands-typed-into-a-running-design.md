# BUG-129: Codex guards miss commands typed into a running shell through write_stdin

**Status:** Draft (pending independent review)

**Item:** `[BUG-129]` (issue #554), completing the Codex guard coverage of #503, #504 and #505.
Pillar 5: infrastructure, ecosystem and QA.

## Problem

On Codex, text sent to a command that is already running goes through the `write_stdin` tool,
and that tool never reaches the `PreToolUse` hook. Measured with Codex CLI 0.178.0 on Linux, a
logging hook and a scripted model: `exec_command` with `sh` and `tty: true` reached the hook as
`Bash` with the command `sh`, which every guard allows; `write_stdin` with `touch <file>` into
that shell did not reach the hook, and the file was created. An agent could write only to a
session it had started itself, not to its parent's. Windows and later Codex versions were not
measured.

So the main session on Codex can start an interactive shell or interpreter (`sh`, `bash`,
`python`, `node`, `pwsh`, `cmd`) and run, through it, commands that no guard checks: Guard 3's
dump patterns, Guard 4's `node_modules` reads and the read checks of Guards 1 and 4 all see
only the interpreter's name. Roles with a shell are exposed to a lesser degree (Guard 7 limits
them to their recorded commands); roles without a shell are not (Guard 7 allows them only plain
reads of one file). The wiki's Harness-Support page lists the gap as a known limit; this item
narrows it.

## Solution

Add one Codex-only check to the shared guard, `.claude/hooks/pre-tool-use.mjs` (and its
byte-identical copy in `project-template/.claude/hooks/`), that denies a `Bash` call whose command
opens an interactive shell or interpreter: one that would take its commands from later input,
because it has no script, no inline command and no input of its own in the same command (a
pipe, a file or a heredoc; a redirect from the terminal or from the inherited stdin is not one). The
check runs only when the payload carries `conductor_shell`, which the Codex adapter alone adds
and always overwrites (`project-template/.codex/hooks/conductor-guard.mjs:301-303`), so Claude
Code, OpenCode and Antigravity are unchanged by construction. It reads the command on Guard 3's
own mask (`g3Scan('mask', …, shell)`), so quoted text and heredoc bodies are never mistaken for
commands, in either shell. The deny names what to do instead. The wiki's Harness-Support and
Guards-Reference pages say what is now blocked and keep saying that programs with their own way
to run commands still accept later input.

## Decisions

Each choice the entry or the issue leaves open, with the reason for the one taken.

- **D1. Deny, not a warning.** The issue asks which. Codex can only run or block a call; the
  adapter already answers every `ask` as a deny (BUG-120), and a warning passes the call, which
  leaves the gap exactly as open as today. The entry's criterion is "does not let", so the check
  denies, on every profile (`strict` and `lean`), and `CC_GUARD3_WARN` does not soften it: under
  either, the result on Codex would be a block anyway, and a softened form would only differ in
  its text.
- **D2. The command alone decides; no terminal flag is read.** The issue asks whether the payload
  shows that a call asked for a terminal. It does not: the call measured with `tty: true` reached
  the hook with `tool_input` holding only `command`, and the live rows measure the same for the
  other arguments beside the command (`tests/live/codex/rows.mjs:29-31`: `workdir` becomes the
  payload's `cwd`, `timeout_ms` is dropped). The check therefore ignores every key of
  `tool_input` but `command`. Denying a no-terminal `python` costs nothing real, since it would
  read end of input and exit, or wait on input that only `write_stdin` could send.
- **D3. In the shared guard, gated on `conductor_shell`, not in the adapter.** The adapter's own
  tokenizer (`shellTokens`) reads only plain commands and refuses every separator, so it cannot
  find `cd app && bash` and would need its own quote and heredoc reader; Guard 3's mask already
  is one, for both shells (BUG-047, BUG-128), and the flow log's command word is read the same
  way (`flowCommandWord`). The gate is `conductorShell(payload)`, the same test every other
  Codex-only guard behavior uses.
- **D4. It is part of Guard 3, as a separate function.** A new function, mapped to Guard 3 in
  `GUARD_NUMBER`, so the flow log and `flow-status.mjs` need no new lane (Guard 7 already maps two
  functions to one number). It is not added inside `guard3BashScan`, whose pattern list is pinned
  to the frozen authority `tests/fixtures/guard3-reference.sh`; that file and the Guard 3 corpus
  are untouched. The reason code is `INTERACTIVE_SHELL`. The operator's Guard 3 allowlist
  (`.claude/memory/bash-scan-allowlist.txt`) does not exempt it, and the deny does not carry the
  allowlist sentence: that allowlist lifts only a pattern denial (`g3AllowlistCovers` runs at the
  end of `guard3BashScan`, after the length and malformed denials it cannot lift either), an
  exemption for `bash` would reopen exactly the gap this item narrows, and the remedy the deny
  names, a script or an inline command, is always available.
- **D5. Order.** On `Bash` the check runs after Guard 7 and before `guard3BashScan`: a role's
  shell deny stays the first answer a role gets, and this deny is never outranked by Guard 3's
  `ask` under `CC_GUARD3_WARN`.
- **D6. Every caller on Codex.** The entry names the main session; the check applies to every
  Codex caller, roles included. A role's recorded commands are test and build commands, which
  carry a script or a subcommand, so nothing a role is meant to run changes, and a role with a
  shell loses the same gap.
- **D7. A closed list of interpreters and a fixed grammar per family** (Behavior below). An
  unlisted program is allowed, which is the documented limit the entry asks to keep.

## Behavior

### Main path

The check runs for `tool_name` `Bash` when `conductor_shell` is `posix` or `powershell`.

1. Under `posix` only, join line continuations (`g3JoinContinuations`: a line ending in an odd
   number of `\`); under `powershell` the command is not joined, since `\` is a literal there and
   `C:\dir\` at a line's end must not swallow the next line. Then mask the result with Guard 3's
   scanner in the call's shell. Every later step works on this one string, the scanner's input,
   and on its mask at the same offsets, never on the unjoined original.
2. Split the masked command into simple commands at every unquoted, unescaped `;`, `&`, `&&`,
   `||`, `|`, `|&`, newline, `(`, `)`, `$(`, backtick (under `posix`) and the words `{` and `}`.
   Under `powershell` a newline escaped by a backtick is a continuation and does not split. Drop
   leading reserved words
   (`if`, `then`, `elif`, `else`, `while`, `until`, `do`, `!`, `time`) and, under
   `powershell`, a leading call operator `&` or `.`.
3. In each simple command, skip leading `NAME=value` words and the wrappers `env` (with its
   `NAME=value` words and options), `exec`, `command`, `builtin`, `nohup`, `time`, `nice` (with
   `-n N`), `timeout` (with its options and the duration) and `sudo` (with its options). The next
   word is the command word.
4. The command word's text is taken from the step-1 string at the same offsets, with quotes and
   the call's own shell escape removed: `\` under `posix`, the backtick under `powershell`, where
   `\` stays a literal. So `"bash"`, `'py'thon` and `\bash` are recognised under `posix`, and
   `` `bash `` and `C:\Tools\node.exe` under `powershell`. Its last path segment is taken,
   cutting at both `/` and `\` (`/bin/sh`, `C:\Python\python.exe`, `C:\Tools\node.exe`),
   lower-cased, and a trailing `.exe` is removed.
5. If that name is in the list below, its arguments are read with its family's grammar. The
   simple command **opens an interactive interpreter** when:
   - a stay-interactive option is present, or
   - no command option, no info option and no script operand is present, or the script operand
     is `-`;
   and it has no input of its own: it is not the receiving end of a `|` or `|&`, and holds no
   unquoted input redirect that gives it one. Under `posix` an input redirect is `<`, `0<`,
   `<>`, `<<`, `<<-` or `<<<` (a `<(` process substitution alone is not one), and it gives the
   command input of its own unless it hands the inherited input back:
   - a target of `/dev/tty`, `/dev/stdin`, `/dev/fd/0`, `/proc/self/fd/0` or any `/dev/pts/…`
     (after the step-4 quote removal) is not input of its own, so `sh < /dev/tty`,
     `bash < /dev/stdin` and `sh 0</dev/fd/0` are denied;
   - a duplication (`<&N`, `0<&N`, for any descriptor `N`) is not input of its own, so `bash <&0`
     is denied; `<&-`, which closes stdin, is.
   Under `powershell` only a pipe counts: PowerShell reserves `<` and rejects it as a parse error,
   so a `<` there is never input of its own.
6. The first simple command that opens one denies the call with
   `Guard 3: INTERACTIVE_SHELL: <name> would read its commands from later input, which no guard
   sees on Codex. Pass a script or an inline command (for example bash script.sh, bash -c '…',
   python -m pytest), or give it its input in the same command with a pipe, a file or a heredoc.`
   Otherwise the check passes and Guard 3's scan runs as before.

| Family | Names | Command or info options (allow) | Stay-interactive (deny) | Options that take a value |
|---|---|---|---|---|
| POSIX shells | `sh`, `bash`, `dash`, `zsh`, `ksh`, `mksh`, `ash`, `fish`, `csh`, `tcsh` | a short cluster holding `c` (`-c`, `-lc`, `-ec`), `--command`, `--version`, `--help` | a short cluster holding `i` or `s`, `--interactive`, fish's `-C`/`--init-command`, each only without a command option (`bash -ic 'make'` runs the command and exits, so it is allowed) | `-o`, `+o`, `-O`, `+O`, `--rcfile`, `--init-file` |
| Python | `python`, `python2`, `python3`, `python3.N`, `py`, `pypy`, `pypy3`, `ipython` | `-c`, `-m` (also glued: `-mpytest`), `-V`, `--version`, `-h`, `--help` | `-i` | `-W`, `-X`, `--check-hash-based-pycs` |
| JavaScript | `node`, `nodejs` | `-e`, `--eval`, `-p`, `--print`, `--test`, `--run`, `-v`, `--version`, `-h`, `--help` | `-i`, `--interactive` | `-r`, `--require`, `--import`, `--loader`, `--experimental-loader`, `--env-file` |
| Deno | `deno` | any subcommand operand but `repl` | the operand `repl` | none |
| Bun | `bun` | anything but the operand `repl`, including no operand (bare `bun` prints its help and exits; it opens no REPL) | the operand `repl` | none |
| Other interpreters | `ruby` (`-e`), `perl` (`-e`, `-E`), `php` (`-r`), `lua` (`-e`), with `-v`, `--version`, `-h`, `--help` | as listed | `irb` always, `php -a`, `lua -i` | none |
| PowerShell | `pwsh`, `powershell` | `-Command`, `-File`, `-EncodedCommand` (case-insensitive, by unambiguous prefix: `-c`, `-f`, `-e`, `-ec`), a bare first operand (run as a file), `-Version`, `-Help`, `-?`, `/?` | `-NoExit` (`-noe`); a `-Command -` or `-File -` (stdin) | `-ExecutionPolicy` (`-ep`), `-WorkingDirectory` (`-wd`), `-WindowStyle`, `-InputFormat`, `-OutputFormat`, `-ConfigurationName`, `-ConfigurationFile`, `-SettingsFile`, `-CustomPipeName` |
| cmd | `cmd` | `/c` (also glued: `/c"dir"`), `/?`, case-insensitive (`/C dir` is allowed) | `/k`, case-insensitive (`/K`) | none |

Options are read up to `--` (after it every word is an operand). A script operand is the first
word that does not start with `-` (or `+`, for the POSIX shells; or `/`, for `cmd`) and is not
the value of an option in the last column. An option not in the table is a flag without a value.
For the POSIX shells a short cluster whose last letter is `o` or `O` (`-eo`, `-euo`, `+eO`)
takes the next word as its value, as `-o` does, so `bash -eo pipefail` opens an interactive
shell; a cluster holding `c` is a command option wherever the `c` sits.

### Alternative paths

- **Allowed, as the entry requires:** `bash build.sh`, `bash -c 'make test'`, `sh -ec "…"`,
  `node app.js`, `node --test`, `python -m pytest`, `python3 -c 'print(1)'`,
  `pwsh -NoProfile -Command Get-Date`, `cmd /c dir`, `cmd /C dir`, `python --version`,
  `deno run x.ts`, `bun`, `bun test`.
- **Input in the same command:** `echo ls | sh`, `sh < script.sh`, `python - <<'EOF' … EOF`,
  `bash <<< 'echo hi'`, `bash <&-`, `'1+1' | pwsh -Command -` are allowed: the interpreter's
  input is fixed by the command itself, as text the guard sees or a file it names.
- **Input handed back from the terminal:** `sh < /dev/tty`, `bash < /dev/stdin`,
  `sh 0</dev/fd/0`, `python - < /dev/pts/0` and `bash <&0` are denied: each reads what
  `write_stdin` sends later.
- **Known limit, a pipe or substitution whose source reads later input:** `cat | sh`,
  `cat - | python -`, `sh < <(cat)` and `tee /dev/null | bash` are allowed, though the source
  passes on what `write_stdin` sends later. Telling such a source from one with fixed output
  would need a judgment of every program on the left of a pipe; the check does not make it, and
  the documentation lists this beside the programs with their own way to run commands.
- **Chains and groups:** `cd app && bash`, `true; python`, `(sh)`, `{ bash; }`, `x=$(sh)` and
  `if true; then node; fi` are denied; `bash -c 'sh'` is allowed here (the inner text is a quoted
  inline command, judged as `bash -c`).
- **Wrappers:** `env FOO=1 bash`, `exec sh`, `nohup python &`, `timeout 60 node`,
  `sudo -u x bash` are denied; `env FOO=1 bash x.sh` is allowed.
- **Heredoc bodies and quoted text** never count as commands: `cat <<EOF` with a body line `bash`,
  and `echo "python"`, are allowed.
- **PowerShell on Windows:** `pwsh`, `powershell -NoLogo`, `cmd`, `cmd /K dir`, `& python`,
  `python.exe`, `C:\Tools\node.exe` and `& 'C:\Program Files\nodejs\node.exe'` are denied;
  `pwsh -File x.ps1`, `cmd /c ver`, `cmd /C ver` and `C:\Tools\node.exe app.js` are allowed. A
  path ending in `\` on one line does not join the next: `dir C:\x\` with `bash` on the next line
  is two commands, and the `bash` is denied rather than read as an argument of `dir`.
- **Other harnesses:** a payload without `conductor_shell` (Claude Code, OpenCode, Antigravity)
  never runs the check; `sh` there is allowed exactly as today.

### Error cases

- **Unclosed quote or a command over Guard 3's length limit:** the check passes and leaves the
  call to `guard3BashScan`, which already denies both (`Malformed shell syntax`, `MAX_LENGTH`).
- **A command word or redirect target built from an expansion** (`$SHELL`, `"$(which bash)"`, a
  glob, `sh < "$TTY"`): not resolved; the check passes it. Documented as a limit.
- **`tool_input.command` absent or not a string:** the check passes; the guard's existing handling
  of a malformed `Bash` payload applies unchanged.
- **A throw inside the check:** the guard process exits non-zero and the adapter denies the call
  (`conductor-guard.mjs:316`), as for every guard.

## Acceptance Criteria

- [ ] AC1. On Codex (`conductor_shell` `posix`), `sh`, `bash`, `bash -i`, `bash -l`, `zsh`,
  `python`, `python3`, `python -i script.py`, `node`, `node -i`, `irb`, `deno`, `deno repl`,
  `bun repl` are denied with reason code `INTERACTIVE_SHELL`, through the real adapter.
- [ ] AC2. On Codex (`conductor_shell` `powershell`), `pwsh`, `powershell -NoLogo`,
  `pwsh -NoExit -Command x`, `cmd`, `cmd /k dir`, `cmd /K dir`, `& python`, `python.exe`,
  `C:\Tools\node.exe` and `& 'C:\Program Files\nodejs\node.exe'` are denied with
  `INTERACTIVE_SHELL`; `dir C:\x\` followed by a line `bash` is denied too (no `\` joining under
  `powershell`).
- [ ] AC3. `bash build.sh`, `bash -c '…'`, `node app.js`, `python -m pytest`, `cmd /C dir`,
  `C:\Tools\node.exe app.js`, `bun`, and every row in Alternative paths' "Allowed" and "Input in
  the same command" lists, reach Guard 3's scan and get the verdict they get today.
- [ ] AC4. Chains, groups, substitutions and wrappers listed in Alternative paths are denied, and a
  heredoc body or quoted text naming an interpreter is not. Every row of "Input handed back from
  the terminal" is denied; every row of the pipe-source known limit is allowed, pinning the limit
  the documentation states.
- [ ] AC5. Each option in the table's last column has a row showing its value is not taken for a
  script (`bash -o posix` denied, `python -W ignore` denied), and so does a POSIX cluster ending
  in `o` or `O` (`bash -eo pipefail` and `sh -euo posix` denied; `bash -eo pipefail build.sh`
  allowed).
- [ ] AC6. The same commands with no `conductor_shell`, and through the OpenCode and Antigravity
  adapters, get exactly today's verdicts (`sh` allowed).
- [ ] AC7. On Codex the deny holds under the `lean` profile and under `CC_GUARD3_WARN`.
- [ ] AC8. A conductor role on Codex is still answered by Guard 7 first: a role without a shell
  calling `sh` gets `ROLE_SHELL_DENIED`, not `INTERACTIVE_SHELL`.
- [ ] AC9. The flow log records the deny as Guard 3; `flow-status` and its parity test are
  unchanged.
- [ ] AC10. `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs`
  stay byte-identical; `tests/fixtures/guard3-reference.sh` and the Guard 3 corpus are unchanged.
- [ ] AC11. The denied rows of AC1, AC2 and AC4 are appended to the existing `SHELL_ROWS` table
  of `tests/fixtures/codex-payloads.js`, each with its `shell` (`posix` or `powershell`) and
  `expect: 'INTERACTIVE_SHELL'`. That table holds only denials (`codex-guard.test.js` runs each as
  "is denied naming its text"), and `liveRows` (`tests/live/codex/rows.mjs:48-59`) already imports
  it and keeps each row on the leg its `shell` names, so the live Codex suite runs them with
  `rows.mjs` unchanged. The allowed rows stay in the adapter test's own describe block, never in
  the live table, so the live suite does not run them for real. No workflow file changes.
- [ ] AC12. The wiki's Harness-Support page: the Guard 3 row of "What works" says an interactive
  shell or interpreter is blocked on Codex; the `write_stdin` known limit says the gap is narrowed,
  not closed, and that programs with their own way to run commands (`psql`, `vim`, a debugger,
  `ssh`, `su`, `script`, `tmux`), a pipe or substitution whose source passes on later input
  (`cat | sh`), and a command word or redirect target built from an expansion still accept later
  input. Guards-Reference gains an "On Codex" line for the check with its reason code.
- [ ] AC13. `npm test` passes.

## Out of Scope

- `write_stdin` itself: Codex sends it to no hook, and nothing in this repository can see it.
- Programs with their own command language (`psql`, `mysql`, `sqlite3`, `vim`, `gdb`, `ssh`,
  `su`, `sudo -i`, `script`, `tmux`, `docker exec -it`), and interpreters not in the table: they
  stay allowed, and the documentation says so.
- Resolving a command word or redirect target that comes from an expansion or an alias.
- Judging the source of a pipe or a process substitution (`cat | sh`): a documented limit.
- Any change on Claude Code, OpenCode or Antigravity, to Guard 3's pattern list, its frozen
  authority or its corpus, and to `.github/workflows/`.
- Measuring Windows or later Codex versions live; the live suite runs whatever the workflow runs.
- Records (`VERSION`, `CHANGELOG.md`, the backlog, memory, README Known limits): written at release.

## System Impact

- `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs`
  (protected surface: hooks): the new check, its `DISPATCH.Bash` slot after Guard 7 and its
  `GUARD_NUMBER` entry. Reuses `conductorShell`, `g3JoinContinuations`, `g3Scan` and `deny`.
- `project-template/.codex/hooks/conductor-guard.mjs`: unchanged; it already sends
  `conductor_shell` and turns a deny into Codex's shape.
- `tests/hooks/codex-guard.test.js`: a new describe block for AC1 to AC10, through the adapter.
- `tests/fixtures/codex-payloads.js`: the denied rows appended to `SHELL_ROWS` (AC11).
  `tests/live/codex/rows.mjs` is unchanged: it already reads `SHELL_ROWS` by `shell`, and
  `tests/unit/codex-live-harness.test.js` counts the rows from the tables, so it needs no edit.
- `tests/hooks/opencode-guard.test.js` and `tests/hooks/antigravity-guard.test.js`: rows for AC6.
- `.github/wiki/pages/Harness-Support.md`, `.github/wiki/pages/Guards-Reference.md` (AC12).
- Not touched: `tools/skip-baseline.json` (no new skip), Guard 3's corpus and reference,
  `flow-status.mjs`.

### Files Requiring Full Read (deferred to /cc-plan)

- `.claude/hooks/pre-tool-use.mjs`: `g3Scan`'s mask output (length preservation, heredoc state),
  `flowCommandWord` (the word-finding precedent), `guardsFor` and `DISPATCH`, the profile-driven
  `deny`/`ask` helper.
- `project-template/.codex/hooks/conductor-guard.mjs`: `outputFor`, `judge`, `blockedAnswer`.
- `tests/hooks/codex-guard.test.js` and `tests/fixtures/codex-payloads.js`: the helpers and the
  row tables to extend.
- `tests/live/codex/rows.mjs`: how the live suite picks its tables.

## Complexity Estimate

M — one self-contained check on an existing scanner and a closed table, but in a protected hook
shared by four harnesses, with a grammar for seven interpreter families and two shells to pin in
tests.
