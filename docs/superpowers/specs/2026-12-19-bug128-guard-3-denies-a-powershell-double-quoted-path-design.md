# BUG-128: Guard 3 reads PowerShell quotes with bash rules

**Status:** Approved 2026-12-19 by independent review (round 1)

**Item:** `[BUG-128]` (issue #555), related to `[FEAT-090]` (#504). Pillar 5: infrastructure,
ecosystem and QA.

## Problem

On Codex under Windows the adapter sends `conductor_shell: "powershell"`, and Guard 3 denies any
command holding a double-quoted path that ends in a backslash. The reason given is
`Malformed shell syntax (unclosed quote)`, but the quote is closed: in PowerShell `\` is not an
escape character, so `"src\"` is an ordinary folder. The agent is told about a quoting mistake
that is not there and can spend several turns rewriting a correct command.

The cause is `g3Scan` in `.claude/hooks/pre-tool-use.mjs`. `guard3BashScan` runs it in `strip`
mode for the unclosed-quote check and in `mask` mode to build the text the patterns read. Both
runs use bash rules for every shell: `\` escapes the next character, unquoted and inside double
quotes, so `\"` never closes a string. The PowerShell checks PS1 to PS4 that `[FEAT-090]` added
run after this scan and read its output, and the FEAT-090 spec left the scan as it was.

## Measurements

Measured on this branch (`origin/main` 310e0439) by running the hook directly on Linux, not in a
live Codex session on Windows. "Today" is the hook as it is; "prototype" is the hook with the
change in Solution applied to a scratch copy, so the numbers below predict the fix.

| Command | Field | Today | Prototype |
|---|---|---|---|
| `Get-ChildItem "src\" -Name` | powershell | deny, malformed | allow |
| `Test-Path "dist\"` | powershell | deny, malformed | allow |
| `Set-Location "C:\Users\me\app\"; git status` | powershell | deny, malformed | allow |
| `Get-ChildItem "src` | powershell | deny, malformed | deny, malformed |
| ``Write-Output "a`"b"`` | powershell | deny, malformed | allow |
| ``Write-Output `"x`` | powershell | deny, malformed | allow |
| ``Write-Output "x` `` (backtick before the end) | powershell | deny, malformed | deny, malformed |
| `Write-Output "a""b"` | powershell | allow | allow |
| `Get-ChildItem "src\"; Get-Content *.log` | powershell | deny, malformed | deny, PS1 |
| `Get-ChildItem "src\"` newline `Get-Content *.log` | powershell | deny, malformed | deny, PS1 |
| `cat "src\" *.md` | powershell | deny, malformed | deny, P4 PS1 |
| `powershell -Command "Get-ChildItem 'src\'; gc *.log"` | powershell | deny, PS4 | deny, PS4 |
| the first three rows | absent or posix | deny, malformed | deny, malformed |

The whole Unix corpus (`CORPUS` and `DIALECT` in `tests/fixtures/guard3-corpus.js`) and the
`POWERSHELL` corpus were run through both hooks with no field, with `posix` and with
`powershell`. With no field and with `posix` no verdict changes. With `powershell` every
`POWERSHELL` row keeps its verdict, and two Unix rows change from allow to deny, malformed:

- `grep 'can'\''t' file`. The `'\''` idiom is bash. In PowerShell `\` is a literal, the next
  `''` is an empty string, and the `'` before ` file` opens a string that never closes.
- ``grep -n "Components Affected:\*\* \`.claude/hooks/pre-tool-use.mjs\`" "AGENT-READABLE BACKLOG.md"``.
  In PowerShell the backtick in `` \` `` escapes the next character, so the second `` \` `` escapes
  the closing `"`, and the last string on the line never closes.

Both commands really are unclosed in PowerShell, so the new verdict is the one acceptance
criterion 2 asks for. They join the PowerShell flip table (AC 6).

## Solution

`g3Scan` takes the call's shell and, for `powershell` only, reads quotes the way PowerShell does.
`guard3BashScan` passes `conductorShell(payload)` to both of its scans (`strip` and `mask`), so
the unclosed-quote check and the masked text the Unix and PowerShell checks read agree on where
every string ends. `g3PsNested` (PS4), which runs only under `powershell`, scans its inner command
with the same rules. With no field or with `posix` the scanner runs exactly as today, so nothing
changes for the Unix shells on any harness.

The PowerShell reading changes three things and nothing else:

1. The escape character is the backtick, not `\`, both unquoted and inside double quotes. A
   backtick and the character after it are taken as a pair, as bash takes `\` and its next
   character today. `\` is an ordinary character everywhere.
2. `$'` and `$"` open no special state. PowerShell has no ANSI-C or locale strings, so `$` is an
   ordinary character and the quote after it opens a normal single- or double-quoted string.
3. Single-quoted strings are read as today: no escape, any `'` ends them. PowerShell's doubled
   `''` inside single quotes and `""` inside double quotes are read as a close and a reopen,
   which gives the same balance as PowerShell's reading, so they need no rule of their own.

Choices this spec makes, where the entry leaves them open:

- **The shell travels as a parameter of `g3Scan`**, defaulting to today's bash reading, rather
  than as a second scanner. The heredoc, comment and glob logic stay shared, so the two readings
  cannot drift apart in the parts that are meant to be the same.
- **The `mask` run changes with the `strip` run.** If only the unclosed-quote check changed,
  `Get-ChildItem "src\"; Get-Content *.log` would pass that check and then be masked with bash
  rules, where everything after `"src\"` is quoted text. PS1 would never see `Get-Content *.log`
  and a real dump would be allowed. AC 4 is this case.
- **The `glob` run in the P4 and P7 walks keeps bash rules.** It reads the masked text, where
  every quoted character is already an `x`, so no backslash or backtick inside quotes is left for
  it to misread.
- **The Guard 3 authority, `tests/fixtures/guard3-reference.sh`, is not touched.** Its sanctioned
  exception 7 already says it covers the Unix dialect only and that the authority for what runs
  under `conductor_shell: "powershell"` is the `POWERSHELL` corpus. The new rows go there. No
  ruling and no header amendment are needed, because the Unix verdicts it judges do not change.
- **The deny message stays the same.** `Malformed shell syntax (unclosed quote)` is still true
  under PowerShell for the commands that keep getting it.

Both copies of the hook, `.claude/hooks/pre-tool-use.mjs` and
`project-template/.claude/hooks/pre-tool-use.mjs`, are byte-identical today and stay so.

## Behavior

### Main path

1. A call arrives with `conductor_shell: "powershell"` and a command such as
   `Get-ChildItem "src\" -Name`.
2. The `strip` scan reads `"src\"` as a closed string, because `\` does not escape the `"`. The
   scan ends unquoted and the command is not malformed.
3. The `mask` scan blanks the same quoted characters, so the Unix checks P1 to P13 and the
   PowerShell checks PS1 to PS4 read `Get-ChildItem "xxxx" -Name`.
4. No check fires and the command is allowed.

### Alternative paths

- **A dump follows the path.** `Get-ChildItem "src\"; Get-Content *.log` is masked as
  `Get-ChildItem "xxxx"; Get-Content *.log`, PS1 sees the reader with a wildcard, and the
  command is denied by PS1 instead of as malformed. The same holds when a newline separates the
  two commands.
- **A backtick escapes a quote.** ``"a`"b"`` is one closed string, unquoted ``Write-Output `"x``
  is an escaped quote and opens nothing, and both are allowed when no check fires.
- **PowerShell inside PowerShell.** PS4 scans its inner command with PowerShell rules, so
  `powershell -Command "Get-ChildItem 'src\'; gc *.log"` is still denied by PS4.
- **No field, or `posix`.** The scanner reads bash rules as today. `Get-ChildItem "src\" -Name`
  is still denied as malformed there, which is correct for a Unix shell.
- **An unknown `conductor_shell` value** is treated as absent by `conductorShell`, as today, and
  so gets bash rules.

### Error cases

- **A string really unclosed in PowerShell** (`Get-ChildItem "src`, ``Write-Output "x` ``, a
  bash `'\''` idiom) ends the scan inside a quote and is denied as malformed, as today.
- **A command over the maximum scan length** is denied by the length check before the scan, as
  today.

## Acceptance Criteria

- [ ] AC 1. With `conductor_shell: "powershell"`, `Get-ChildItem "src\" -Name`,
  `Test-Path "dist\"` and `Set-Location "C:\Users\me\app\"; git status` are allowed. They are rows
  with verdict allow in the `POWERSHELL` corpus.
- [ ] AC 2. With `conductor_shell: "powershell"`, `Get-ChildItem "src` and ``Write-Output "x` ``
  are denied with the malformed (unclosed quote) reason, asserted on the reason text.
- [ ] AC 3. With `conductor_shell: "powershell"`, a backtick escapes a quote: ``Write-Output "a`"b"``
  and ``Write-Output `"x`` are allowed, and `Write-Output "a""b"` stays allowed.
- [ ] AC 4. With `conductor_shell: "powershell"`, `Get-ChildItem "src\"; Get-Content *.log` and
  the same two commands split by a newline are denied with PS1 in the pattern ids, and
  `powershell -Command "Get-ChildItem 'src\'; gc *.log"` is denied with PS4.
- [ ] AC 5. With no field and with `conductor_shell: "posix"`, every `CORPUS` and `DIALECT` row
  keeps its verdict (the existing suites stay green unchanged), and the three commands of AC 1
  are still denied as malformed.
- [ ] AC 6. With `conductor_shell: "powershell"`, the two Unix rows named in Measurements are
  listed in `POWERSHELL_FLIPS` as turning deny with the malformed reason, the flip test accepts a
  malformed flip as well as a pattern-id flip, and every other Unix row keeps its verdict.
- [ ] AC 7. `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs`
  stay byte-identical, `tests/fixtures/guard3-reference.sh` is unchanged, and `npm test` passes.

## Out of Scope

- **Line continuation under PowerShell.** `g3JoinContinuations` joins a line that ends in an odd
  number of backslashes to the next one, which is bash's rule. PowerShell continues a line with a
  backtick instead. Measured today and with the prototype alike: `Get-ChildItem src\` newline
  `Get-Content *.log` is allowed under `powershell`, because the join puts `Get-Content` out of
  command position, while the same two lines without the trailing `\` are denied by PS1. That is
  a separate defect, a dump that passes rather than a safe command that is blocked, and it is
  not part of this entry's acceptance criteria. It is reported for its own backlog entry.
- **PowerShell here-strings** (`@"` … `"@`), `<# #>` block comments, `$( )` subexpressions that
  hold quotes inside a double-quoted string, and the typographic quotes PowerShell also accepts.
  The scanner reads none of them today under any shell, and the entry does not ask for them.
- **The heredoc and `#` comment handling** stay as they are under both readings.
- **The flow log's command word** (`flowCommandWord`) keeps bash rules. For a PowerShell command
  it cannot read it records nothing, which is its safe default.
- The Guard 3 authority `tests/fixtures/guard3-reference.sh`, and Guards 1, 4 and 7.

## System Impact

- `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs`:
  `g3Scan` (shell parameter, escape character, `$'` and `$"` under PowerShell),
  `guard3BashScan` (passes the shell to both scans), `g3PsNested` (scans with PowerShell rules).
  The hooks are a protected surface; this change does not touch the frozen reference.
- `tests/fixtures/guard3-corpus.js`: new `POWERSHELL` rows for AC 1 to AC 4, and the two
  malformed entries in `POWERSHELL_FLIPS`.
- `tests/hooks/guard3-powershell.test.js`: a malformed assertion for corpus rows that ask for it,
  the flip test accepting a malformed flip, and the AC 5 rows with no field and with `posix`.
- Other callers of `g3Scan` are unchanged: the P4 and P7 glob walks and `flowCommandWord`.

### Files Requiring Full Read (deferred to /cc-plan)

_None._ The scanner (`g3Scan`), its two Guard 3 callers and PS4, the PowerShell corpus and its
test were read for this spec.

## Complexity Estimate

S: one parameter through one scanner and three call sites, mirrored in the template copy, plus
corpus rows and two small test changes.
