# BUG-123: single quotes in the PowerShell read allowance

**Status:** Approved 2026-12-18 (pre-approved by the contributor's user)

**Item:** `[BUG-123]` (issue #519), from an automated security review. Pillar 3: multi-agent
software factory. Stacked on `[BUG-122]` (PR #527), which handles bare numbers and changes the same
grammar.

**Owner's decisions (2026-12-18, PR #533):** approved (1) the extra limits for roles: `type` only without
options and with `\`, `=` only inside double quotes, no `~` followed by a digit; and (2) fixing here the side
effect of PR #527 described below.

## Problem

On Codex a conductor role may make one plain read of one project file (FEAT-089). Guard 7 takes the
file name from the command text and checks that file. If the shell opens another file, the real-path
check, the 150-line limit and the `node_modules` rule are all spent on the wrong one. Issue #519: under the
`powershell` shell the grammar accepts a single-quoted name, and `cmd.exe` does not treat `'` as a
quote.

## Measurements

Windows 11, Windows PowerShell 5.1.26100 and `cmd.exe`, real files in a temporary directory.
The report is true for `cmd.exe`, and two more forms differ.

| Command | `cmd.exe` opens | PowerShell opens |
|---|---|---|
| `type 'x\..\f b'` (with a directory `'x`) | `f` and `b'` | `f b` |
| `type a=b.txt` | `a` and `b.txt` | `a=b.txt` |
| `type f -TotalCount 5` | `f` whole, `-TotalCount`, `5` | 5 lines of `f` |
| `type -Encoding utf8 f` | `utf8`, `f` | `f` |
| `type sub/big.txt` | nothing (syntax error) | `sub/big.txt` |
| `type "sub/big.txt"` | `big.txt` in the current directory | `sub/big.txt` |
| `type "sub\deep/x.txt"` | `sub\x.txt` | `sub\deep\x.txt` |
| `NODE_M~1\x\index.js` | `node_modules\x\index.js` | `node_modules\x\index.js` |
| `type a+b.txt`, `type 0x10`, `type sub\b.txt` | the same file | the same file |
| `"f b"`, `"it's.txt"`, `"a=b.txt"` in double quotes | the same file | the same file |

Which shell Codex uses: on one Windows 11 machine with codex-cli 0.178.0 and the unelevated sandbox,
Codex ran `powershell.exe -Command "..."` (5.1) and told the model its shell was `powershell`. That
covers one machine and the default shell only; whether a setup can select `cmd.exe` is untested. So
the `cmd.exe` cases are a precaution, not an observed bypass.

Double-quoted names with a space, `'` or `=` also open the right file through
`powershell.exe -Command`, so every denial below has a usable alternative.

## Solution

All in the Guard 7 read allowance, `powershell` shell only. Posix is unchanged.

1. A `'` outside double quotes is denied: `cmd.exe` does not treat it as a quote; use double quotes.
   Inside double quotes it is an ordinary letter to both shells, so `"it's.txt"` still works.
2. An `=` outside double quotes is denied, since `cmd.exe` reads it as a space.
3. `type` takes a file and nothing else. With options, the denial names `Get-Content`, which
   `cmd.exe` does not have. `Get-Content`, `gc` and `cat` keep their options.
4. `type` with a `/` in its path is denied, quoted or not; the reason says to write `\`. The other readers
   keep `/`.
5. A `~` followed by a digit is denied, since it may be an 8.3 short name and Guard 4 compares names. The
   check reads the text, so it also holds, and is tested, on a disk without short names. Cost: a file whose
   real name holds `~1` cannot be read by a role.
6. Advice a role receives must be commands it may run. Today it is not: `Get-Content 'C:\...'` holds
   a single quote and a drive colon, and the piped form, `Select-String` and `Test-Path` are never
   allowed to a role. For a role's read, Guard 1 now names `Get-Content "<file>" -TotalCount 150` and
   `-Tail 150`, with the file as the role wrote it (it has already passed every check), and Guard 4
   names no command. The main session keeps today's single-quoted text: it may run those commands,
   and single quotes stop PowerShell expanding `$`.

The text for a command that is not a read says to quote with double quotes only, and BUG-122's clause
about number-shaped names in it says the same. A single-quoted number, which BUG-122 accepts, is
now denied with the double-quote reason.

### `conductor-guard.mjs`: bare numbers are reads again

The adapter's `shellRead` **restricts**: a command it recognises gets an extra `Read` check (Guards 1
and 4), and one it does not recognise gets Guard 3 alone. Refusing a single quote there would drop
that check for the main session, which may use single quotes. For a role, the adapter sends the Bash
call to Guard 7 first, so the denial holds end to end.

PR #527 made `shellRead` return nothing for a bare number, so the main session's `gc 2026` skipped Guards 1
and 4. The file returns to its text before that PR: the command is a read of the literally named file. On
Windows PowerShell 5.1, `Get-Content`, `type` and `-LiteralPath` with `0x10`, `1e3`, `1kb`, `010`, `1.0`,
`1.50d` and `1dkb` all opened the literal name, with the file named by the value (`16`, `1000`, ...) also
present. PowerShell 7 was not measured. The role's allowance keeps its denial, and the grammar parity test lists
this as the one PowerShell difference.

## Acceptance Criteria

- [ ] AC1: a role read with `'` outside double quotes is denied, naming double quotes.
- [ ] AC2: a bare `=`, and `type` with any option, are denied with a reason that says what to use.
- [ ] AC3: double-quoted names holding a space, `'`, `=` or a number are allowed.
- [ ] AC3b: `type` with `/`, and a name holding `~` and a digit, are denied; the `\` form is allowed.
- [ ] AC4: every command in a role's Guard 1 denial is itself allowed for that role.
- [ ] AC5: posix verdicts and the main session's texts do not change.
- [ ] AC6: for the main session `gc 2026`, `-Path 2026` and `-LiteralPath 2026` are judged by Guards 1 and 4;
      a limit of 150 or fewer, or a short file, is allowed. A role is still told to quote the name.

## Out of Scope

- The role's denial of bare numbers (BUG-122), kept as it is.
- Under `cmd.exe`, `cat`, `gc` and `Get-Content` are not built in, so it would look for a program of
  that name, the current directory first. A repository holding `cat.bat` could then run code. This
  follows from `cmd.exe` running the command at all, not from one token, and needs its own decision.
- Release records (`CHANGELOG.md`, `VERSION`, the backlog).

## Complexity Estimate

S: one block in one file (and its copy), plus corpus rows and one test block.
