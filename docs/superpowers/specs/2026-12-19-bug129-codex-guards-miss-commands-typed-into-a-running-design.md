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
own mask (`g3Scan('mask', …, shell)`), so literal quoted text and heredoc bodies are never
mistaken for commands, in either shell, while a command substitution the shell still runs inside
double quotes or an unquoted-delimiter heredoc is checked as a command of its own (D8).
Redirections are recognised as such in every position, so they are never read as a command word,
an option or a script (D9). The deny names what to do instead. The wiki's Harness-Support and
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
- **D8. Substitutions inside expanding text are checked, not declared a limit.** The mask turns
  every double-quoted string and every heredoc body into `x`, but the shell still runs a `$(…)`
  or a backtick substitution inside double quotes and inside a heredoc whose delimiter is
  unquoted, and PowerShell runs a `$(…)` inside a double-quoted string. Declaring that a limit
  would leave a bypass exactly as cheap as the gap this item narrows (`: "$(sh)"` beside a denied
  `x=$(sh)`), so the check reads those substitutions from the step-1 string, as
  `flowCommandWord` already reads `"$(…)"` from the original rather than from the mask, and judges
  each body as a command of its own (step 2b). Text the shell does not expand (single quotes,
  `$'…'`, a quoted heredoc delimiter, an escaped `\$(`, PowerShell's `'…'` and `@'…'@`) stays
  literal and is never judged.
- **D9. Redirections are their own kind of word, in every position.** A redirection is never the
  command word, never an option and never a script operand, wherever it sits: before the command
  word (`2>/dev/null bash`), between wrappers, among the options, or after them (`bash 2>&1`,
  `python >log`). Reading a redirection as a script would allow every interactive shell with an
  output redirect, and reading it as the command word would allow every one with a leading
  redirect; both are one-word bypasses. Only an input redirect on descriptor 0 can give the
  interpreter input of its own (step 5).
- **D10. When in doubt, allow.** Where the check cannot tell whether a word is a command, the call
  passes. A false block of an ordinary command costs every user; a missed form only leaves a known
  limit as open as today.

## Maintainer decisions

The maintainer decided the points this spec left open:

- **The deny's posture (D1, D4) stands as written.** The deny is not softened by the `lean` profile
  or by `CC_GUARD3_WARN`, and the operator's Guard 3 allowlist does not exempt it.
- **Scope is closed.** This check narrows the gap; it is not a boundary. The forms this spec denies
  are the final list. A further way to open an interpreter, found later, is added to the known
  limits here and on the wiki's Harness-Support page; it is not a reason to widen the check.
- **When in doubt, allow** (D10): if the check cannot tell whether a word is a command, the call
  passes.
- **Info options print and exit, so they are allowed:** `deno --version`, `-V`, `--help`, `-h`;
  `php -m`, `-i`, `--ini`; `python -VV`; `perl -V` and `-V:name`; `irb -v`, `--version`, `--help`;
  `py -0`, `-0p`, `--list`, `--list-paths` (table in step 5).
- **Inline code for `perl`, `ruby` and `lua`:** `-e` also counts when its code is glued to it
  (`perl -MJSON::PP -e1`) or when it sits inside a short cluster (`perl -ne`) (step 5).
- **Words that are not commands:** a case pattern, the words of an array and the name of a
  function definition (step 2c). A command substitution inside an array is still judged.
- **New rows:** `deno --version`, `php -m`, `python3 -VV`, `perl -MJSON::PP -e1`,
  `case "$x" in bash) echo a;; zsh) echo b;; esac`, `shells=(bash)` and
  `python() { python3 "$@"; }` are allowed; `(cd app && bash)` and `x=($(sh))` are denied.

Decided by the maintainer's delegate:

- **Wrapper words are normalized like the command word.** Step 3 tests a word as a wrapper name
  only after step 4's normalization, so a wrapper given by path, in quotes or escaped
  (`/usr/bin/env bash`, `"env" bash`, `\exec sh`, `/usr/bin/nohup python`) is still read as a
  wrapper followed by an interpreter. Without it, the wrapper itself became the command word, its
  base name is not an interpreter, and the call passed: a one-word bypass of the kind D8 and D9
  refuse, and a contradiction of this spec's own denial of `env FOO=1 bash` and `exec sh`.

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
   Under `powershell` a newline escaped by a backtick is a continuation and does not split. A `&`
   or `|` that belongs to a redirection operator (`2>&1`, `>&`, `<&`, `&>`, `&>>`, `>|`, and under
   `powershell` `2>&1`, `*>&1`) is part of that operator and does not split. Drop
   leading reserved words
   (`if`, `then`, `elif`, `else`, `while`, `until`, `do`, `!`, `time`) and, under
   `powershell`, a leading call operator `&` or `.`.

   **2a. Redirections (D9).** In each simple command, a redirection starts at every unquoted,
   unescaped redirection operator of the mask, even one glued to the word before it, since the
   shell splits words there (`bash>log` is `bash` and `>log`; `sh<&0` is `sh` and `<&0`). Its
   descriptor counts only when it starts a word (`2>&1`, but `x2>y` is `x2` and `>y`). It is an
   optional descriptor and an operator:
   - under `posix`: an optional descriptor (digits, or `{NAME}`), then `<`, `>`, `>>`, `>|`, `>&`,
     `<&`, `<>`, `<<`, `<<-` or `<<<`; or `&>` or `&>>` with no descriptor;
   - under `powershell`: an optional descriptor (a digit or `*`), then `>`, `>>` or `>&1`; a `<`
     word is a redirection too (PowerShell rejects it as reserved, step 5).

   When the operator is the whole word (`> out.log`, `2> err`, `< /dev/tty`), the next word is its
   target and belongs to it; otherwise the target is the rest of the word (`>out.log`,
   `2>/dev/null`, `2>&1`). A heredoc's target is its delimiter word. Every redirection, with its
   target, is set aside before steps 3 to 5 read the words, in any position: it is never the
   command word, never a wrapper's or an interpreter's option or option value, and never a script
   operand. Step 5 alone reads the set-aside input redirects.

   **2b. Substitutions in expanding text (D8).** Walk the step-1 string with Guard 3's scanner
   states. Under `posix`, inside a double-quoted string (`"…"`, `$"…"`) and inside the body of a
   heredoc whose delimiter word holds no quote and no `\`, every `$(` and every backtick not
   escaped by `\` opens a command substitution. Under `powershell`, every `$(` inside a
   double-quoted string (an expandable here-string `@"…"@` included) opens one. The body is read
   from the step-1 string: for `$(`, up to its matching `)`, where a parenthesis inside quotes,
   escaped, or inside a nested substitution's body does not count; for a backtick, up to the next
   backtick not escaped by `\`. Each body is checked as a command of its own, through steps 2 to 6
   in the call's shell, so a substitution nested in it is found too. An opener with no end is
   skipped: the shell rejects that command before running anything. Unquoted `$(` and backticks
   need no such walk: step 2 already splits at them.

   **2c. Words that are not commands (D10).** These hold no command word and are never judged:
   - a case pattern: a segment closed by a `)` that no `(` opened (`bash` and `zsh` in
     `case "$x" in bash) echo a;; zsh) echo b;; esac`); a `(` written before a pattern, which the
     shell allows right after a `case` command's `in` or after a `;;`, `;&` or `;;&` inside it,
     opens that pattern, not a subshell (`case "$x" in (bash) echo a;; esac`);
   - the words of an array, from a `(` glued to a `NAME=` or `NAME+=` word to its matching `)`
     (`shells=(bash)`, `list+=(sh zsh)`); a `$(…)` or a backtick inside the array still splits and
     its body is still judged, so `x=($(sh))` is denied;
   - the name in a function definition: a word followed by `(` and `)` with only blanks between
     (`python() { python3 "$@"; }`); the function's body is judged as usual.
3. In each simple command, skip leading `NAME=value` words and the wrappers below, each with its
   options; an option listed with a value takes the next word (or its glued `=value` or attached
   value). The next word is the command word. A word is tested as a wrapper name only after the
   normalization of step 4 (text from the step-1 string, quotes and the call's own shell escape
   removed, last path segment cut at `/` and `\`, lower-cased, a trailing `.exe` removed): steps 3
   and 4 use that one rule, so `/usr/bin/env bash`, `"env" bash`, `\exec sh` and
   `/usr/bin/nohup python` are read as a wrapper followed by an interpreter.

   | Wrapper | Options that take a value | Other words it consumes |
   |---|---|---|
   | `env` | `-u`, `--unset`, `-C`, `--chdir` | its `NAME=value` words; `-S`/`--split-string`: the value, after quote removal, is split at blanks and its words stand in front of the remaining ones, so `env -S 'bash -i'` reads `bash -i` |
   | `exec` | `-a` | none |
   | `command` | none | with `-v` or `-V` it only prints, so the simple command has no command word and passes (`command -v bash` is allowed) |
   | `builtin`, `nohup` | none | none |
   | `time` | none (`-p` is a flag) | none |
   | `nice` | `-n`, `--adjustment` | a `-N` word (`nice -10 bash`) |
   | `timeout` | `-s`, `--signal`, `-k`, `--kill-after` | the duration operand |
   | `sudo` | `-u`, `--user`, `-g`, `--group`, `-C`, `--close-from`, `-D`, `--chdir`, `-R`, `--chroot`, `-T`, `--command-timeout`, `-U`, `--other-user`, `-p`, `--prompt`, `-r`, `--role`, `-t`, `--type` | none (`-h` is read as a flag, so `sudo -h bash` still reaches `bash`) |

   Wrappers stack (`sudo -u x env FOO=1 nice -n 5 bash`), and the set-aside redirections of step
   2a never count as their words.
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
   unquoted input redirect that gives it one. Under `posix` an input redirect is a step-2a
   redirection whose operator is `<`, `<>`, `<<`, `<<-` or `<<<` and whose descriptor is absent or
   `0` (`bash 3<file` gives descriptor 3, not stdin, and is denied; a `<(` process substitution
   alone is not one), and it gives the command input of its own unless it hands the inherited
   input back:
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
| Python | `python`, `python2`, `python3`, `python3.N`, `py`, `pypy`, `pypy3`, `ipython` | `-c`, `-m` (also glued: `-mpytest`), `-V`, `-VV`, `--version`, `-h`, `--help`; for `py` also `-0`, `-0p`, `--list`, `--list-paths` | `-i` | `-W`, `-X`, `--check-hash-based-pycs` |
| JavaScript | `node`, `nodejs` | `-e`, `--eval`, `-p`, `--print`, `--test`, `--run`, `-v`, `--version`, `-h`, `--help` | `-i`, `--interactive` | `-r`, `--require`, `--import`, `--loader`, `--experimental-loader`, `--env-file` |
| Deno | `deno` | any subcommand operand but `repl`; `--version`, `-V`, `--help`, `-h` | the operand `repl` | none |
| Bun | `bun` | anything but the operand `repl`, including no operand (bare `bun` prints its help and exits; it opens no REPL) | the operand `repl` | none |
| Perl, Ruby, Lua | `perl`, `ruby`, `lua` | inline code (below): `-e` for all three, also `-E` for `perl`; `-v`, `--version`, `-h`, `--help`; for `perl` also `-V` and `-V:name` | `lua -i` | none |
| PHP | `php` | `-r`, `-m`, `-i`, `--ini`, `-v`, `--version`, `-h`, `--help` | `-a` | none |
| irb | `irb` | `-v`, `--version`, `--help` | every other form | none |
| PowerShell | `pwsh`, `powershell` | `-Command`, `-File`, `-EncodedCommand` (case-insensitive, by unambiguous prefix: `-c`, `-f`, `-e`, `-ec`), a bare first operand (run as a file), `-Version`, `-Help`, `-?`, `/?` | `-NoExit` (`-noe`); a `-Command -` or `-File -` (stdin) | `-ExecutionPolicy` (`-ep`), `-WorkingDirectory` (`-wd`), `-WindowStyle`, `-InputFormat`, `-OutputFormat`, `-ConfigurationName`, `-ConfigurationFile`, `-SettingsFile`, `-CustomPipeName` |
| cmd | `cmd` | `/c` (also glued: `/c"dir"`), `/?`, case-insensitive (`/C dir` is allowed) | `/k`, case-insensitive (`/K`) | none |

Options are read up to `--` (after it every word is an operand). The words read here are those
left after step 2a set the redirections aside, so `2>&1`, `>out.log` or `&>log` is never an
option nor a script. A script operand is the first
word that does not start with `-` (or `+`, for the POSIX shells; or `/`, for `cmd`) and is not
the value of an option in the last column. An option not in the table is a flag without a value.
For the POSIX shells a short cluster whose last letter is `o` or `O` (`-eo`, `-euo`, `+eO`)
takes the next word as its value, as `-o` does, so `bash -eo pipefail` opens an interactive
shell; a cluster holding `c` is a command option wherever the `c` sits.

For `perl`, `ruby` and `lua`, a word is inline code when it starts with a single `-` and its
letters, read left to right, reach `e` (or `E`, for `perl`) before any letter that takes the rest
of the word as its value: `perl`'s `0`, `C`, `d`, `D`, `i`, `I`, `m`, `M`, `V`, `x` and `ruby`'s
`0`, `C`, `E`, `F`, `i`, `I`, `K`, `r`, `T`, `W`, `x`. So `-e`, `-e1` (code glued to it), `-ne`,
`-lne` and `-pe` are inline code, and `perl -MJSON::PP -e1` is allowed; `-pie` is not (`-i` takes
`e` as its backup suffix), nor is `-Mfeature`, which names a module. The words after inline code
are its arguments, never a script.

### Alternative paths

- **Allowed, as the entry requires:** `bash build.sh`, `bash -c 'make test'`, `sh -ec "…"`,
  `node app.js`, `node --test`, `python -m pytest`, `python3 -c 'print(1)'`,
  `pwsh -NoProfile -Command Get-Date`, `cmd /c dir`, `cmd /C dir`, `python --version`,
  `deno run x.ts`, `bun`, `bun test`.
- **Info options and inline code:** `deno --version`, `php -m`, `python3 -VV`, `perl -V`,
  `py --list`, `irb --version`, `perl -MJSON::PP -e1` and `perl -ne 'print' file.txt` are
  allowed.
- **Not commands (step 2c):** `case "$x" in bash) echo a;; zsh) echo b;; esac`, `shells=(bash)`
  and `python() { python3 "$@"; }` are allowed; `x=($(sh))` is denied.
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
- **Chains and groups:** `cd app && bash`, `(cd app && bash)`, `true; python`, `(sh)`,
  `{ bash; }`, `x=$(sh)` and
  `if true; then node; fi` are denied; `bash -c 'sh'` is allowed here (the inner text is a quoted
  inline command, judged as `bash -c`).
- **Wrappers:** `env FOO=1 bash`, `exec sh`, `nohup python &`, `timeout 60 node`,
  `timeout -s KILL 60 node`, `sudo -u x bash`, `nice -n 5 sh`, `env -u HOME bash` and
  `env -S 'bash -i'` are denied, and so are the same wrappers given by path, in quotes or escaped:
  `/usr/bin/env bash`, `"exec" sh`, `\exec sh` and `/usr/bin/nohup python`; `env FOO=1 bash x.sh`
  and `command -v bash` are allowed.
- **Known limit, wrappers outside step 3's table:** `setsid sh`, `stdbuf -o0 bash`, `busybox sh`,
  `doas bash` and `xargs` before an interpreter are allowed, as are `sudo -s` and `sudo -i` with no
  command (no command word follows): each opens a shell that reads later input. The documentation
  lists them (AC12).
- **Redirections, in any position (D9):** `bash 2>&1`, `sh > out.log`, `python >log`,
  `node &>log`, `2>/dev/null sh`, `>x sh`, `bash 3<file` are denied; `bash build.sh 2>&1`,
  `< script.sh sh` and `sh 0< script.sh` are allowed. Under `powershell`, `pwsh 2>&1` and
  `pwsh *> log` are denied; `pwsh -File x.ps1 2>&1` is allowed.
- **Substitutions inside expanding text (D8):** `x="$(bash)"`, `: "$(sh)"`, `` echo "`python`" ``,
  `echo "${X:-$(sh)}"` and `cat <<EOF` with a body line `$(bash)` are denied; under `powershell`,
  `"$(pwsh)"` is denied.
- **Literal text** never counts as a command: `cat <<EOF` with a body line `bash`, `cat <<'EOF'`
  with a body line `$(bash)`, `echo "python"`, `echo '$(sh)'`, `echo "\$(sh)"`,
  `echo "$(date)"` and, under `powershell`, `'$(pwsh)'` are allowed.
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
  glob, `sh < "$TTY"`): not resolved; the check passes it. Documented as a limit. The body of
  such a substitution is still judged (step 2b), so `"$(which bash)"` passes only because `which`
  is not an interpreter.
- **A substitution opener with no end inside expanding text** (`echo "$(sh"`): skipped, since the
  shell rejects the command before running anything.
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
  `C:\Tools\node.exe app.js`, `bun`, and every row in Alternative paths' "Allowed", "Info options
  and inline code" and "Input in the same command" lists and the allowed rows of "Not commands"
  (at least `deno --version`, `php -m`, `python3 -VV`, `perl -MJSON::PP -e1`,
  `case "$x" in bash) echo a;; zsh) echo b;; esac`, `shells=(bash)` and
  `python() { python3 "$@"; }`), reach Guard 3's scan and get the verdict they get today.
- [ ] AC4. Chains, groups, substitutions and wrappers listed in Alternative paths are denied, and
  every row of "Literal text" is allowed. Every row of "Input handed back from the terminal" is
  denied; every row of the pipe-source known limit is allowed, pinning the limit the
  documentation states. Every row of "Redirections, in any position" and of "Substitutions inside
  expanding text" gets the verdict listed there, in its shell: at least `bash 2>&1`,
  `2>/dev/null sh`, `python >log`, `bash 3<file`, `pwsh 2>&1`, `x="$(bash)"`, `: "$(sh)"`,
  `` echo "`python`" `` and the unquoted-delimiter heredoc with `$(bash)` denied; `bash build.sh 2>&1`,
  `< script.sh sh`, `pwsh -File x.ps1 2>&1` and the quoted-delimiter heredoc with `$(bash)`
  allowed. Wrappers given by path, in quotes or escaped are denied: at least `/usr/bin/env bash`,
  `"exec" sh`, `\exec sh` and `/usr/bin/nohup python`. `(cd app && bash)` and `x=($(sh))` are
  denied. Every row of the wrappers-outside-the-table known limit is allowed, pinning the limit
  the documentation states.
- [ ] AC5. Each option in the table's last column, and each wrapper option with a value in step
  3's table, has a row showing its value is not taken for a script or a command word
  (`bash -o posix` denied, `python -W ignore` denied, `sudo -u x bash` denied,
  `timeout -k 5 60 node` denied, `env -C /tmp sh` denied), and so does a POSIX cluster ending in
  `o` or `O` (`bash -eo pipefail` and `sh -euo posix` denied; `bash -eo pipefail build.sh`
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
  of `tests/fixtures/codex-payloads.js`, each with every field the table's consumers read: a
  unique `id` and a `title` (`rows.mjs:40` builds the live title from both), a `setup`
  (`codex-guard.test.js:581` calls `row.setup(dir)` unconditionally; the existing
  `writeShellFiles` serves), its `shell` (`posix` or `powershell`) and
  `expect: 'INTERACTIVE_SHELL'`. That table holds only denials (`codex-guard.test.js` runs each as
  "is denied naming its text"). The shared test also asserts each row's read alternative
  (`Select-String`, `ls ` or `sed -n`, `codex-guard.test.js:586-587`), which an
  `INTERACTIVE_SHELL` deny does not carry: that assertion applies to the existing rows only, and an
  `INTERACTIVE_SHELL` row instead asserts the deny's remedy text (`Pass a script or an inline
  command`). `liveRows` (`tests/live/codex/rows.mjs:48-59`) already imports
  it and keeps each row on the leg its `shell` names, so the live Codex suite runs them with
  `rows.mjs` unchanged. The allowed rows stay in the adapter test's own describe block, never in
  the live table, so the live suite does not run them for real. No workflow file changes.
- [ ] AC12. The wiki's Harness-Support page: the Guard 3 row of "What works" says an interactive
  shell or interpreter is blocked on Codex; the `write_stdin` known limit says the gap is narrowed,
  not closed, and that programs with their own way to run commands (`psql`, `vim`, a debugger,
  `ssh`, `su`, `script`, `tmux`), a pipe or substitution whose source passes on later input
  (`cat | sh`), a wrapper outside the check's table (`setsid`, `stdbuf`, `busybox`, `doas`,
  `xargs`), `sudo -s` and `sudo -i` with no command, and a command word or redirect target built
  from an expansion still accept later input. Guards-Reference gains an "On Codex" line for the check with its reason code.
- [ ] AC13. `npm test` passes.

## Out of Scope

- `write_stdin` itself: Codex sends it to no hook, and nothing in this repository can see it.
- Programs with their own command language (`psql`, `mysql`, `sqlite3`, `vim`, `gdb`, `ssh`,
  `su`, `script`, `tmux`, `docker exec -it`), interpreters not in the table, wrappers not in step
  3's table, and `sudo -s` or `sudo -i` with no command: they stay allowed, and the documentation
  says so.
- Any further way to open an interpreter found later: the forms denied here are the final list,
  and such a form is added to the known limits (this spec and the wiki), not to the check.
- Resolving a command word or redirect target that comes from an expansion or an alias.
- Judging the source of a pipe or a process substitution (`cat | sh`): a documented limit.
- Any change on Claude Code, OpenCode or Antigravity, to Guard 3's pattern list, its frozen
  authority or its corpus, and to `.github/workflows/`.
- Measuring Windows or later Codex versions live; the live suite runs whatever the workflow runs.
- Records (`VERSION`, `CHANGELOG.md`, the backlog, memory, README Known limits): written at release.

## System Impact

- `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs`
  (protected surface: hooks): the new check, its `DISPATCH.Bash` slot after Guard 7 and its
  `GUARD_NUMBER` entry, with the redirection reading of step 2a and the substitution walk of
  step 2b. Reuses `conductorShell`, `g3JoinContinuations`, `g3Scan` and `deny`.
- `project-template/.codex/hooks/conductor-guard.mjs`: unchanged; it already sends
  `conductor_shell` and turns a deny into Codex's shape.
- `tests/hooks/codex-guard.test.js`: a new describe block for AC1 to AC10, through the adapter;
  the shared `SHELL_ROWS` test keeps its read-alternative assertion for the existing rows and
  asserts the remedy text for `INTERACTIVE_SHELL` rows (AC11).
- `tests/fixtures/codex-payloads.js`: the denied rows appended to `SHELL_ROWS` (AC11).
  `tests/live/codex/rows.mjs` is unchanged: it already reads `SHELL_ROWS` by `shell`, and
  `tests/unit/codex-live-harness.test.js` counts the rows from the tables, so it needs no edit.
- `tests/hooks/opencode-guard.test.js` and `tests/hooks/antigravity-guard.test.js`: rows for AC6.
- `.github/wiki/pages/Harness-Support.md`, `.github/wiki/pages/Guards-Reference.md` (AC12).
- Not touched: `tools/skip-baseline.json` (no new skip), Guard 3's corpus and reference,
  `flow-status.mjs`.

### Files Requiring Full Read (deferred to /cc-plan)

- `.claude/hooks/pre-tool-use.mjs`: `g3Scan`'s mask output and states (length preservation,
  heredoc state, the delimiter quoting it records and ignores, which step 2b must read),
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
