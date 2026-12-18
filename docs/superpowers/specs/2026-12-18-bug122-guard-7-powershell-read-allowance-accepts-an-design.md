# BUG-122: Guard 7 PowerShell read allowance accepts an unquoted numeric-literal operand as a file name

**Status:** Approved 2026-12-18 by independent review (round 1)

**Item:** `[BUG-122]` (intake of issue #521, reported by the automated security review of the
`1.66.0` release candidate, #520). Pillar 5: infrastructure, ecosystem and QA.

## Problem

On Codex, a conductor role without a shell may make one plain read of one project file through a
shell call (FEAT-089). `.claude/hooks/pre-tool-use.mjs` recognises the read with a small grammar
(the block between `// ── Read allowance grammar (FEAT-089)` and `// ── end of the read allowance
grammar ──`), then checks the named file: lexical and real path inside the project, regular file,
Guard 4 (blocked reads) and Guard 1 (the 150-line limit) (`allowanceRead`, `:636`). The Codex
adapter, `project-template/.codex/hooks/conductor-guard.mjs`, carries a copy of the same grammar
(`shellRead`, `:265`) and maps a recognised read to a `Read` payload on the named file.

On PowerShell, the grammar takes any operand that does not start with `-` as the file name
(`arPsStep`, `pre-tool-use.mjs:523`; `psStep`, `conductor-guard.mjs:244`; the issue's `:213` is
from an older line count). The tokenizer (`AR_TOKEN`/`arTokens`, `:458`/`:461`; `TOKEN`/
`shellTokens`, `:178`/`:182`) strips quotes, so the grammar cannot tell `gc '0x10'` from `gc 0x10`.
But PowerShell's argument mode reads an unquoted token shaped like a number literal as a number:
`Get-Content 0x10` opens the file `16`, `1e3` opens `1000`, `1kb` opens `1024`, `0123` opens
`123`. The guard checks the file literally named `0x10`, PowerShell reads another one.

Who is affected: a shell-less role on Codex on Windows, steered by repository content. It can
skip the symlink-escape check (a symlink named `0x10` inside the project, pointing outside, with
git symlinks enabled, makes the check pass on that link while PowerShell reads `16`; or the
reverse) or the 150-line limit (a short `0x10` and a long `16`). Limits the issue states: Windows
and PowerShell only, both files in a project directory, not confirmed in a live PowerShell
session. This spec does not confirm it at runtime either; it closes the gap by the grammar's own
rule that every doubtful case is a miss.

## Solution

Both copies of the grammar deny a PowerShell file operand that was written **unquoted** and whose
whole text is a PowerShell number literal. "Deny" here means what the grammar does with every form
it does not recognise: it returns `null` (a miss). The tokenizer keeps, for each token, whether it
was written in quotes, and the PowerShell step consults that flag only for the file operand
(positional, or the value of `-Path`/`-LiteralPath`). A quoted operand, any operand that is not a
number literal, and every POSIX read are judged exactly as today.

### Decisions this spec takes (the entry leaves them open)

1. **Reject numeric unquoted operands, not every unquoted operand.** The issue offers both. Requiring
   quotes for every PowerShell operand would turn `gc big.txt`, the form the deny text teaches and
   the existing tests pin, into a miss, and the entry's criterion says a non-numeric operand is
   judged as today. So only the number-shaped ones go.
2. **"Would parse as a number" is a fixed, case-insensitive pattern over the whole token**, named
   `AR_PS_NUMBER` in the guard and `PS_NUMBER` in the adapter, the union of the literal forms of
   Windows PowerShell 5.1 and PowerShell 7:

   ```
   ^[+-]?(?:0x[0-9a-f]+|0b[01]+|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?)(?:[dlnsuy]|u[lsy]|lu)?(?:[kmgtp]b)?$
   ```

   That is: an optional sign; a hexadecimal (`0x`), binary (`0b`, PowerShell 7) or decimal integer
   or real, with an optional exponent; an optional type suffix (`d`, `l`, `n`, `s`, `u`, `y`, `ul`,
   `us`, `uy`, `lu`); an optional multiplier (`kb`, `mb`, `gb`, `tb`, `pb`). Where the two versions
   differ (binary, the newer suffixes), the form is included: a needless miss costs a pair of
   quotes, a missing form costs the check. A plain decimal like `123` is denied too, though it
   opens `123`: the criterion names any operand PowerShell parses as a number, and `0123` (which
   opens `123`) shows that the round trip is not safe to reason about case by case. A leading `-`
   is already a miss (an unknown parameter), so the sign only matters for `+`.
3. **Quotedness comes from the tokenizer, not from re-scanning the command.** The token regex
   already tells which alternative matched (the third capture is the unquoted word); the tokenizer
   returns that flag next to each token. The POSIX path ignores it, so POSIX reads are unchanged.
   The guard's block stays self-contained (the test that loads it alone keeps passing).
4. **The limit values are left alone.** `-TotalCount 5` is a number on purpose, and the limit
   pattern (`^[1-9][0-9]*$`) already refuses `0x10`, `1e3` and `1kb`; `-Encoding`'s value names an
   encoding, not a file.
5. **The deny text teaches the fix.** `READ_FORMS.powershell` (`pre-tool-use.mjs:556`) gains one
   clause: a file name PowerShell reads as a number, such as `0x10` or `1kb`, goes in quotes. A
   denied role then knows how to read the file it meant.
6. **Three files, two grammars.** `project-template/.claude/hooks/pre-tool-use.mjs` is a
   byte-identical copy of `.claude/hooks/pre-tool-use.mjs` (pinned by an existing test); it gets
   the same bytes. No other copy of the PowerShell grammar exists (the OpenCode and Antigravity
   adapters have none).

## Behavior

### Main path

A shell-less role on Codex with PowerShell calls `gc 0x10` (or `Get-Content -Path 1kb`,
`type 1e3 -TotalCount 5`, `cat +12`). The guard's grammar returns `null`, so `allowanceRead` gives
`NOT_A_READ` and the role keeps today's answer, `ROLE_SHELL_DENIED`, whose text lists the read
forms and now says to quote a numeric file name. The adapter's `shellRead` returns `null` too, so
it sends only the `Bash` payload, with no `Read` mapped to the wrong file.

### Alternative paths

- `gc '0x10'` or `gc "0x10"`: the token was quoted, PowerShell passes the string `0x10`; judged as
  today (a read of the file `0x10`, all checks on it).
- `gc 0x10.txt`, `gc 1kb.md`, `gc 10.txt`, `gc 0xg`, `gc 1e`, `gc big.txt`: not a whole number
  literal; judged as today.
- `gc big.txt -TotalCount 5`: the numeric token is a limit value, not the file; unchanged.
- POSIX shells: `cat 0x10` is a read of the file `0x10`, as today (a Unix shell does no such
  conversion).
- A role with a shell on Codex, or the main session: the adapter maps no `Read` for `gc 0x10`, so
  the call is judged by Guard 7's recorded-command check or Guard 3 alone, the same fall-back any
  unrecognised command gets.

### Error cases

- Every token that matches the pattern but is not a number in a given PowerShell version (for
  example a type suffix older versions lack) is a miss: fail closed, and quoting reads it.
- No new error path: the change only turns some current reads into misses.

## Acceptance Criteria

1. **AC1 (entry: denied in both copies).** For each of `0x10`, `0X1F`, `0b101`, `1e3`, `1.5`,
   `.5`, `1kb`, `2MB`, `10l`, `5d`, `7uy`, `+12`, `123`, `0123`, the commands `gc <n>`,
   `Get-Content -Path <n>`, `Get-Content -LiteralPath <n>` and `type <n> -TotalCount 5` are `null`
   from the guard's grammar (loaded alone) and from the adapter's `shellRead`.
2. **AC2 (entry: quoted is judged as today).** `gc '0x10'`, `gc "1kb"` and
   `Get-Content -LiteralPath '1e3'` are reads of the tokens `0x10`, `1kb`, `1e3` in both copies.
3. **AC3 (entry: non-numeric is judged as today).** `gc 0x10.txt`, `gc 1kb.md`, `gc 10.txt`,
   `gc 0xg`, `gc 1e`, `gc 0x`, and every existing PowerShell read row, give the same result as
   before in both copies; `big.txt -TotalCount 5` still has limit 5.
4. **AC4 (POSIX unchanged).** `cat 0x10`, `head -n 5 1kb` and `sed -n '1,5p' 1e3` stay reads of
   those tokens in both copies.
5. **AC5 (end to end).** A shell-less role on Codex with `conductor_shell: 'powershell'` calling
   `gc 0x10` in a project that holds both `0x10` and `16` is denied with `ROLE_SHELL_DENIED`; the
   same role calling `gc '0x10'` is judged on the file `0x10`.
6. **AC6 (parity).** The grammar parity suite's corpus gains the AC1 and AC2 commands and still
   finds no mismatch; `project-template/.claude/hooks/pre-tool-use.mjs` stays byte-identical.
7. **AC7 (deny text).** The PowerShell `ROLE_SHELL_DENIED` text tells the role to quote a file name
   PowerShell reads as a number.
8. **AC8.** `npm test` is green.

## Out of Scope

- Confirming the behavior in a live PowerShell session (no Windows host here; the fix does not
  depend on it).
- Other PowerShell argument-mode conversions of a bare word (none is known that turns a non-numeric
  bare word into another path that the existing character rules do not already refuse: `$`, `@`,
  `:`, `,`, `%`, backtick and the smart quotes are already denied).
- Guard 3's own PowerShell rules for roles with a shell and the main session.
- Records (`VERSION`, `CHANGELOG.md`, backlog, memory): the release writes them.

## System Impact

- Protected surface: the pre-tool-use hook (both copies) and the Codex adapter. The change only
  narrows what the read allowance accepts; nothing is newly allowed.
- No dependency, network, settings or workflow change.

### Files Requiring Full Read (deferred to /cc-plan)

- `.claude/hooks/pre-tool-use.mjs`, the grammar block (`:455`-`:550`) and `READ_FORMS` (`:556`).
- `project-template/.codex/hooks/conductor-guard.mjs`, the shell-read block (`:170`-`:270`).
- `tests/hooks/codex-guard.test.js`, the adapter read rows (`:640`-`:680`) and the grammar parity
  suite (`:936`-`:995`), plus the allowance rows it builds on.

## Complexity Estimate

Small: one pattern, one flag through the tokenizer and one check in the PowerShell step, in two
grammars (three files with the byte copy), one clause of deny text, and table-driven tests.
