# BUG-123: Read allowance for the powershell shell accepts single-quoted tokens that cmd.exe does not treat as quotes

**Status:** Approved 2026-12-18 by independent review (round 1)

**Item:** `[BUG-123]` (intake of issue #519, reported by the automated security review of #518).
Pillar 5: infrastructure, ecosystem and QA.

## Problem

On Codex, a conductor role without a shell may make one plain read of one project file through a
shell call (FEAT-089). `.claude/hooks/pre-tool-use.mjs` recognises the read with a small grammar
(the block between `// ── Read allowance grammar (FEAT-089)` and `// ── end of the read allowance
grammar ──`, `:456`-`:561`), then `allowanceRead` (`:647`) refuses some characters
(`READ_CHAR_RULES`, `:576`) and checks the named file: lexical and real path inside the project,
regular file, Guard 4 (blocked reads) and Guard 1 (the 150-line limit).

The Codex adapter picks the grammar's shell with `shellOf` (`project-template/.codex/hooks/conductor-guard.mjs:174`):
Windows is `powershell`, everything else `posix`. Whether Codex on Windows really runs the command
through PowerShell, or through `cmd.exe`, has not been confirmed. The guard already allows for
`cmd.exe` in one place: it refuses `%`, `^` and `!` because `cmd.exe` may expand or strip them
(`:591`-`:592`).

It does not allow for `cmd.exe`'s quoting. The tokenizer (`AR_TOKEN`, `:458`) takes `'...'` as a
quoted word, which is right for PowerShell. `cmd.exe` has no single quotes: `type 'x\..\f b'` is,
to the guard, a read of the one file `x\..\f b`; to `cmd.exe` it is `type` of the two files `'x\..\f`
(that is, the file `f` beside it, since the path is normalised) and `b'`. The files actually read
skip the real-path check, Guard 1 and Guard 4, and a link in the repository that points outside the
project is followed.

The same divergence has a second door that the issue does not name. `type` is the only one of the
four reader names (`AR_PS_READERS`, `:519`: `get-content`, `gc`, `cat`, `type`) that `cmd.exe` also
runs, as its own built-in, and that built-in reads **every** word as a file: `type big.txt
-TotalCount 5` is, to the guard, the first 5 lines of `big.txt`; to `cmd.exe` it is the whole of
`big.txt`, then the files `-TotalCount` and `5`. `type a.txt -Encoding b.txt` reads `b.txt`
unchecked. `cmd.exe` also splits a word on `=`, which the PowerShell character rules let through.

Who is affected: a shell-less role on Codex on Windows, steered by repository content, if Codex uses
`cmd.exe`. Not confirmed by the issue, nor here: there is no Windows host to measure on. The fix
does not depend on it; it follows the grammar's own rule that every doubtful case is a miss or a
denial.

## Solution

Under the `powershell` shell, the read allowance accepts only commands that PowerShell and
`cmd.exe` would both read as the same one file. Two changes, in `.claude/hooks/pre-tool-use.mjs`
and its byte-identical copy `project-template/.claude/hooks/pre-tool-use.mjs`:

1. **A single quote is refused.** `READ_CHAR_RULES.powershell` gains a rule for `'`, denied with
   `ROLE_SHELL_READ_DENIED` and the reason that `cmd.exe` does not read it as a quote. A file name
   with a space goes in double quotes, which both shells read as quotes.
2. **`type` is no longer a reader name for the read allowance.** `AR_PS_READERS` keeps
   `get-content`, `gc` and `cat`. A `type` command is then not a read (`NOT_A_READ`) and keeps the
   answer it has today without the allowance, `ROLE_SHELL_DENIED`.

`READ_FORMS.powershell` (`:569`), the deny text that teaches the read forms, follows both: it drops
`type` from the reader names and says a numeric file name goes in **double** quotes.

### Decisions this spec takes (the entry leaves them open)

1. **Refuse `'`; do not try to settle the shell.** The issue offers both. Settling it needs a
   measurement on a Windows host with Codex, which this change cannot make, and a setting that
   declares the shell would be new public surface. So the shell stays unsettled and the guard reads
   the command the way both candidates would. The entry's "unless the shell is settled as
   PowerShell" is then the condition under which a later item may lift the rule; nothing here
   settles it.
2. **The rule is a character rule, over the whole command.** It sits beside the `cmd.exe` rule for
   `%`, `^` and `!`, outside the grammar block, so the grammar's tokens and the parity suite against
   the adapter are unchanged by it. It therefore also refuses a `'` inside double quotes
   (`gc "it's.txt"`), which `cmd.exe` would read correctly: a needless denial costs a rename or a
   different reader, a missed one costs the checks. The refusal names the character and the reason,
   so the role knows to use double quotes.
3. **Drop `type` rather than narrow it.** Keeping `type <file>` with no parameter would also need
   `=` refused and an answer on how `cmd.exe`'s `type` treats `/` (a switch character for its
   built-ins), neither of which can be measured here. `gc`, `cat` and `Get-Content` are not
   `cmd.exe` commands, so under `cmd.exe` they read nothing, whatever follows them. The role loses
   one alias of `Get-Content` and keeps three.
4. **`=` is not refused.** With `type` gone, no reader left is a `cmd.exe` built-in, and `=` splits
   words only for those. The entry's criterion that the guard never checks a different path from the
   one the shell opens is met by decision 3 for this case.
5. **A program on `PATH` named `cat`** (for example from a Unix tools bundle) is not `cmd.exe`'s and
   parses its own arguments; the `'` rule covers the quoting difference the entry names. Its option
   parsing is out of scope (see below).
6. **Only the guard changes, not the adapter.** The adapter's own copy of the grammar
   (`shellRead`, `conductor-guard.mjs:265`) maps a recognised read to an extra `Read` payload for
   Guards 1 and 4 (FEAT-090). For a caller with a shell that payload is added to a call Guard 3
   already judges; it grants nothing. The read allowance is the permission, and it is where the
   entry points. The grammar parity suite requires only that what the guard's grammar accepts the
   adapter accepts the same way, which narrowing the guard keeps true.
7. **Two files, one grammar.** `project-template/.claude/hooks/pre-tool-use.mjs` gets the same
   bytes (an existing test pins the copy).

## Behavior

### Main path

A shell-less role on Codex with the `powershell` shell calls `gc 'x\..\f b'`. The grammar
recognises a read, `allowanceRead` then finds `'` and denies with `ROLE_SHELL_READ_DENIED`: the
command holds `'`, which `cmd.exe` does not read as a quote. No file is checked or read.

The same role calls `type 'x\..\f b'` or `type big.txt -TotalCount 5`. The grammar does not
recognise `type`, so the role gets `ROLE_SHELL_DENIED`, whose text lists the read forms without
`type`.

### Alternative paths

- `gc "my file.txt"`, `Get-Content -LiteralPath "1e3"`: double quotes, judged as today.
- `gc big.txt`, `gc big.txt -TotalCount 5`, `cat .\a\b.txt`: no quote, judged as today.
- `gc "it's.txt"`: refused (decision 2).
- POSIX shells: `cat 'my file.txt'` and `sed -n '1,5p' a.txt` are unchanged; the rule is the
  PowerShell one only.
- A role with a shell, or the main session: not judged by the read allowance; unchanged.

### Error cases

- No new error path: the change only turns some current reads into denials or misses, each with the
  answer an existing path already gives.

## Acceptance Criteria

1. **AC1 (entry: the single-quoted token is denied).** Under the `powershell` shell, a shell-less
   role on Codex calling `gc 'x\..\f b'`, `Get-Content -Path 'a.txt'`, `gc '0x10'` or
   `gc "it's.txt"` is denied with `ROLE_SHELL_READ_DENIED` and a reason naming `'` and `cmd.exe`,
   in a project where the named files exist; the test with the issue's command builds `x/`, `f` and
   `b'` so that each reading has a file to open.
2. **AC2 (entry: never a different path).** Under the `powershell` shell, `type a.txt`,
   `type 'x\..\f b'`, `type big.txt -TotalCount 5` and `type a.txt -Encoding b.txt` are not reads to
   the guard's grammar (loaded alone) and a shell-less role calling them gets `ROLE_SHELL_DENIED`.
3. **AC3 (double quotes are judged as today).** `gc "my file.txt"` and `gc "0x10"` are reads of
   `my file.txt` and `0x10`; the BUG-122 end-to-end row is moved from `gc '0x10'` to `gc "0x10"`
   and still judges the file `0x10`.
4. **AC4 (the rest is unchanged).** Every existing PowerShell row that uses neither `'` nor `type`
   gives the same result as before; the rows that use `type` to reach the `%`, `^`, `!` rule move to
   `gc` and keep their reason; every POSIX row, single quotes included, is unchanged.
5. **AC5 (deny text).** The PowerShell `ROLE_SHELL_DENIED` text lists `gc` and `cat` as the other
   names of `Get-Content`, not `type`, and says a numeric file name goes in double quotes.
6. **AC6 (parity).** The grammar parity suite still finds no read the guard's grammar accepts
   differently from the adapter; its list of commands only the adapter recognises gains the
   corpus's `type` commands; `project-template/.claude/hooks/pre-tool-use.mjs` stays byte-identical.
7. **AC7.** `npm test` is green.

## Out of Scope

- Settling which shell Codex uses on Windows, and any setting to declare it (decision 1).
- The adapter's `shellRead` and its extra `Read` payload for callers with a shell (decision 6). The
  same `cmd.exe` reading would make that payload check a different file than `type` or a
  single-quoted word opens; it is worth its own issue.
- How a third-party `cat` program on `PATH` parses options (decision 5).
- Guard 3's PowerShell rules for roles with a shell and the main session.
- Confirming the behavior in a live `cmd.exe` session (no Windows host here; the fix does not depend
  on it).
- Records (`VERSION`, `CHANGELOG.md`, backlog, memory): the release writes them.

## System Impact

- Protected surface: the pre-tool-use hook, both copies. The change only narrows what the read
  allowance accepts; nothing is newly allowed.
- Tests: `tests/hooks/codex-guard.test.js` (the BUG-122 end-to-end and deny-text rows, the parity
  suite) and `tests/fixtures/codex-payloads.js` (the `cmd.exe` rows that use `type`, new rows).
- No dependency, network, settings or workflow change.

### Files Requiring Full Read (deferred to /cc-plan)

- `.claude/hooks/pre-tool-use.mjs`, the grammar block (`:456`-`:561`), `READ_FORMS` (`:567`) and
  `READ_CHAR_RULES` with `readCharDenial` (`:576`-`:602`).
- `tests/hooks/codex-guard.test.js`, the adversarial corpus and grammar parity suite
  (`:928`-`:1000`) and the BUG-122 suite (`:1002`-`:1041`).
- `tests/fixtures/codex-payloads.js`, `ALLOWANCE_ROWS` (`:212`-`:270`).

## Complexity Estimate

Small: one character rule, one reader name removed, one deny text, in one file and its byte copy,
plus table rows.
