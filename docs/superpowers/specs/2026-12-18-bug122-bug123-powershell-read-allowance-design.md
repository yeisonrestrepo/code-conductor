# BUG-122, BUG-123: the PowerShell read allowance and the file the shell really opens

**Status:** Approved 2026-12-18 (pre-approved by the contributor's user)

**Items:** `[BUG-122]` (issue #521) and `[BUG-123]` (issue #519), both from automated security
reviews. Pillar 3: multi-agent software factory.

## Problem

On Codex a conductor role may make one plain read of one project file (FEAT-089). Guard 7 takes the
file name from the command text and checks that file. If the shell opens another file, the real-path
check, the 150-line limit and the `node_modules` rule are all spent on the wrong one. Two reports
say this can happen under the `powershell` shell: a single-quoted name run by `cmd.exe` (#519), and
a bare number that PowerShell converts (#521).

## Measurements

Windows 11, Windows PowerShell 5.1.26100 and `cmd.exe`, real files in a temporary directory.
PowerShell 7 is not installed on this machine, so it is **not measured**.

### #521: the claim does not hold on Windows PowerShell 5.1

Each form ran as `Get-Content N`, `-Path N`, `-LiteralPath N`, `gc N -TotalCount 5`, and quoted.
Every one opened the file with the **literal** name. PowerShell does parse the token as a number
(`(Write-Output 0x10).GetType()` is `Int32`), but it keeps the token's text when it binds it to a
string parameter.

| Form | Parsed as | File opened |
|---|---|---|
| `0x10`, `0X1F`, `010`, `1kb`, `2mb`, `1gb`, `0x1kb`, `16` | Int32 | literal name |
| `1tb`, `1pb`, `1l`, `1lkb`, `0xfffffffff` | Int64 | literal name |
| `1e3`, `1.5e3`, `1e+3`, `1e-3`, `1.0`, `.5`, `1.`, `1.5kb` | Double | literal name |
| `1d`, `1.50d`, `1dkb` | Decimal | literal name |
| `0b101`, `1u`, `1ul`, `1y`, `1uy`, `1s`, `1us`, `1n`, `+16`, `+0x10`, `1e400` | String | literal name |
| `2026-notes.md`, `1e3.txt`, `.\0x10` | String | literal name |

The guard still denies these forms. The binary, `u`, `y`, `s` and `n` forms are numbers only in newer
versions, which were not measured, and quoting costs the role nothing.

### #519: true for `cmd.exe`, and two more forms differ

| Command | `cmd.exe` opens | PowerShell opens |
|---|---|---|
| `type 'x\..\f b'` (with a directory `'x`) | `f` and `b'` | `f b` |
| `type a=b.txt` | `a` and `b.txt` | `a=b.txt` |
| `type f -TotalCount 5` | `f` whole, `-TotalCount`, `5` | 5 lines of `f` |
| `type -Encoding utf8 f` | `utf8`, `f` | `f` |
| `type sub/b.txt` | nothing (syntax error) | `sub/b.txt` |
| `type a+b.txt`, `type 0x10`, `type sub\b.txt` | the same file | the same file |
| `"f b"`, `"it's.txt"`, `"a=b.txt"` in double quotes | the same file | the same file |

Which shell Codex uses: on one Windows 11 machine with codex-cli 0.178.0 and the unelevated sandbox,
Codex ran `powershell.exe -Command "..."` (5.1) and told the model its shell was `powershell`. That
covers one machine and the default shell only; whether a setup can select `cmd.exe` is untested. So
the `cmd.exe` cases are a precaution, not an observed bypass.

Double-quoted names with a space, `'`, `=` or a numeric name also open the right file through
`powershell.exe -Command`, so every denial below has a usable alternative.

## Solution

All in the Guard 7 read allowance, `powershell` shell only. Posix is unchanged.

1. A `'` outside double quotes is denied: `cmd.exe` does not treat it as a quote; use double quotes.
   Inside double quotes it is an ordinary letter to both shells, so `"it's.txt"` still works.
2. An `=` outside double quotes is denied, since `cmd.exe` reads it as a space.
3. `type` takes a file and nothing else. With options, the denial names `Get-Content`, which
   `cmd.exe` does not have. `Get-Content`, `gc` and `cat` keep their options.
4. A bare operand shaped like a number is denied, positional or after `-Path` / `-LiteralPath`. The
   value of `-TotalCount` and the other limits, or of `-Encoding`, is not an operand. A name with a
   leading `-` was already not a read.
5. Advice a role receives must be commands it may run. Today it is not: `Get-Content 'C:\...'` holds
   a single quote and a drive colon, and the piped form, `Select-String` and `Test-Path` are never
   allowed to a role. For a role's read, Guard 1 now names `Get-Content "<file>" -TotalCount 150` and
   `-Tail 150`, with the file as the role wrote it (it has already passed every check), and Guard 4
   names no command. The main session keeps today's single-quoted text: it may run those commands,
   and single quotes stop PowerShell expanding `$`.

### `conductor-guard.mjs` stays as it is

BUG-122's criterion says "denied by the read allowance in both copies". The adapter's `shellRead` is
not an allowance: it **restricts**. A command it recognises gets an extra `Read` check (Guards 1 and
4); one it does not recognise gets Guard 3 alone. Returning "not a read" for a number there would
drop a check for the main session. For a role, the adapter sends the Bash call to Guard 7 first, so
the bare number is denied end to end through both files, which the tests run. The measurement also
shows the literal name is the right file to check.

## Acceptance Criteria

- [ ] AC1: a role read with `'` outside double quotes is denied, naming double quotes.
- [ ] AC2: a bare `=`, and `type` with any option, are denied with a reason that says what to use.
- [ ] AC3: every numeric form in the table is denied bare, in each operand position; quoted numbers,
      `2026-notes.md`, `1e3.txt` and `.\0x10` are allowed.
- [ ] AC4: every command in a role's Guard 1 denial is itself allowed for that role.
- [ ] AC5: posix verdicts and the main session's texts do not change.

## Out of Scope

- Under `cmd.exe`, `cat`, `gc` and `Get-Content` are not built in, so it would look for a program of
  that name, the current directory first. A repository holding `cat.bat` could then run code. This
  follows from `cmd.exe` running the command at all, not from one token, and needs its own decision.
- Release records (`CHANGELOG.md`, `VERSION`, the backlog).

## Complexity Estimate

S: one block in one file (and its copy), plus corpus rows and one test block.
