# FEAT-090: Guards 1 and 4 for shell reads on Codex, and Guard 3 for PowerShell

**Status:** Draft (pending independent review)

**Item:** `[FEAT-090]` (intake of issue #504, part of the full Codex support set; it builds on the
adapter of #503, `[BUG-120]`). Pillar 5: infrastructure, ecosystem and QA.

The ruling on Guard 3's authority and on the PowerShell rules is the owner's, per
CONTRIBUTING.md's protected-surface rule. The owner has ruled (Owner decisions, below), and the
spec and the plan need an owner approval, not a delegated one.

## Problem

On Codex every file read goes through the shell. Codex has no read tool, so the adapter
(`project-template/.codex/hooks/conductor-guard.mjs`) forwards a read as `Bash` with
`tool_input.command`, and only Guards 7 and 3 run (`DISPATCH.Bash`, `pre-tool-use.mjs:888`,
`:897`). Guard 4 (`node_modules`, `pre-tool-use.mjs:92`) and Guard 1 (a large read with no limit,
`pre-tool-use.mjs:132`) are registered for `Read` only, so they never see a Codex read.

On Windows, Codex runs PowerShell. Guard 3 knows only Unix shapes (`G3_READERS`,
`pre-tool-use.mjs:415`), so a PowerShell mass read passes unless the model types the Unix form.

Measured in real Codex (`codex-cli` 0.178.0, Linux, strict profile) and, for the PowerShell rows,
through the installed adapter:

| # | Shell | Command | Expected | Measured |
|---|---|---|---|---|
| S1 | Unix | `cat big.txt` (400 lines) | Guard 1 blocks | runs |
| S2 | Unix | `sed -n '1,400p' big.txt` | Guard 1 blocks | runs |
| S3 | Unix | `cat node_modules/x/index.js` | Guard 4 blocks | runs |
| W1 | PowerShell | `Get-Content *.log` | Guard 3 blocks | allowed |
| W2 | PowerShell | `gc *.ts` | Guard 3 blocks | allowed |
| W3 | PowerShell | `type *.log` | Guard 3 blocks | allowed |
| W4 | PowerShell | `Get-ChildItem -Recurse \| Get-Content` | Guard 3 blocks | allowed |
| W5 | PowerShell | `Get-Content (Get-ChildItem -Recurse -Filter *.js)` | Guard 3 blocks | allowed |
| W6 | PowerShell | `powershell -Command "Get-Content *.log"` | Guard 3 blocks | allowed |

`cat *.log` is denied on both shells today. The denials that do fire name Grep, Glob and Read
(`G3_ALTERNATIVES`, `pre-tool-use.mjs:815`; Guard 1's text, `:143`; Guard 4's, `:100`), tools
Codex does not have.

Who is affected: anyone running Codex in a project installed with `--project --codex`. Large and
`node_modules` reads go unguarded on every platform, and on Windows PowerShell mass reads pass
Guard 3.

## Solution

Two pieces, delivered together because they share the adapter's shell handling and the guard's
shell-aware denial text.

1. **Shell reads become `Read` checks on Codex.** The adapter recognises a plain read of one named
   file (Decision 1) and, besides the `Bash` call it forwards today, asks the guard about a `Read`
   payload for that file, with the command's line range as `offset` and `limit`. Guards 4 and 1
   then judge it as they judge Claude Code's `Read`.
2. **Guard 3 learns PowerShell.** Four PowerShell rules (Decision 4) run in Guard 3 when the call
   comes from a PowerShell shell. On Codex the adapter says which shell it is (Decision 3).

Both are switched on by one top-level payload field the Codex adapter adds, `conductor_shell`,
with the value `posix` or `powershell`. Claude Code, OpenCode and Antigravity never send it, and
without it every guard behaves exactly as today. With it, the guard's denials for Guards 1, 3 and
4 name bounded forms that work in that shell instead of Grep, Glob and Read (Decision 5).

## Decisions

The entry leaves three questions to the spec. It also lets the spec split the item and fixes some
constraints. Each choice, and why:

1. **How far read detection goes: one command, one file, a known extent.** A command is a
   recognised read only when the whole command string, after trimming whitespace, is one simple
   command that reads one named file. It must have no `;`, `&`, `|`, `<`, `>`, newline, backtick,
   `$`, `(`, `)`, `{`, `}`, glob character (`*`, `?`, `[`) or leading `~`. Quoting is limited to a
   whole token in single quotes, or in double quotes with none of those characters inside. The
   read's extent must be known from the command alone. The recognised forms:

   | Shell | Form | Judged as |
   |---|---|---|
   | Unix | `cat [-<letters>…] FILE`, `less FILE`, `more FILE` | whole file (no `limit`) |
   | Unix | `head FILE`, `tail FILE` | `limit` 10 |
   | Unix | `head`/`tail` with `-n N`, `-nN`, `-N` or `--lines=N` (N a positive integer) | `limit` N |
   | Unix | `sed -n 'Np' FILE`, `sed -n 'A,Bp' FILE` (quoted or bare, 1 ≤ A ≤ B) | `offset` A, `limit` B−A+1 |
   | PowerShell | `Get-Content`, `gc`, `cat` or `type`, with FILE positional or after `-Path` / `-LiteralPath`, optionally `-Raw` or `-Encoding <name>` | whole file |
   | PowerShell | the same with `-TotalCount N`, `-Head N`, `-First N`, `-Tail N` or `-Last N` | `limit` N |

   PowerShell command and parameter names match case-insensitively; parameter abbreviations are
   not recognised. Everything else is not a recognised read. That includes a byte count
   (`head -c`), an open-ended range (`sed -n '5,$p'`, `tail -n +5`), a pipe, a redirect, a
   wrapper (`bash -c`, `powershell -Command`), a path written with a variable and an unknown
   option. Such a command falls through to Guard 3 alone, as today. The entry prefers misses to
   false positives. An open-ended range is left out because Guard 1 counts the whole file, so
   `tail -n +390` of a 400-line file would be denied for 11 lines.
2. **Output piped onward: allowed.** A pipe means the command is not a recognised read
   (Decision 1). So `cat big.txt | wc -l`, `cat big.txt | head -n 50` and
   `Get-Content big.txt | Select-Object -First 50` are judged by Guard 3 alone and pass. The miss
   (`cat big.txt | cat`) is accepted: telling a reduction from a pass-through would need a model of
   every filter, and the entry suggests allowing.
3. **Which shell: Windows means PowerShell.** Codex's shell call reaches the adapter as `Bash` on
   every platform. On Windows, Codex runs it in PowerShell. The adapter therefore sets
   `conductor_shell: "powershell"` when `process.platform` is `win32`, and `"posix"` otherwise,
   read in one place and passed into the mapping so tests can set either on any OS. A Windows
   user whose Codex runs Git Bash instead keeps the Unix rules, because Guard 3 runs both rule
   sets there (Decision 4), and gets PowerShell's alternative text in denials. That is accepted
   until a Windows session is measured. The adapter overwrites any `conductor_shell` value the
   incoming call carries. The field adds checks and changes denial text. It lifts one verdict
   only: Guard 1 on a skill file (Decision 6, the owner's ruling), where a `Read` with no limit of
   a 400-line `SKILL.md` below a `skills` directory passes with the field and is denied without
   it. Nothing else the field changes turns a deny or an `ask` into an allow. The exemption is
   reachable only through the field, which the Codex adapter alone sets and always overwrites
   with its own value. Claude Code, OpenCode and Antigravity never send it, so their `Read` of a
   `SKILL.md` is judged as today (AC16).
4. **Guard 3's PowerShell rules, designed for any harness, delivered for Codex.** With
   `conductor_shell: "powershell"`, Guard 3 runs its Unix checks unchanged (so `cat *.log` stays
   denied) and then four PowerShell checks, and one denial lists the ids of both. The PowerShell
   checks:
   - **PS1, reader with a wildcard:** `Get-Content`, `gc`, `cat` or `type` in command position,
     with an argument holding `*` or `?`, quoted or not (PowerShell expands wildcards in `-Path`
     inside quotes too), unless the argument follows `-LiteralPath`. This covers W1, W2 and W3.
     Like Unix P7 (`head *.log`), a count does not save a wildcard read:
     `Get-Content *.log -TotalCount 5` is denied. A reader's arguments end at the first unquoted
     `|`, `;`, `&&`, `||`, `)`, `}` or newline, so what follows is another command, judged on its
     own. `?` is also the alias of `Where-Object`, and in `gc a.txt | ? { $_ -match 'x' }` it
     stands after the `|`, outside the reader's arguments, so the command is allowed.
   - **PS2, listing piped into a reader:** `Get-ChildItem`, `gci`, `ls` or `dir` in command
     position, with any parameters or none (`-Recurse` is not required), followed later in the
     same pipeline by a reader from PS1, directly or inside `ForEach-Object` / `%` (W4, and also
     `Get-ChildItem *.log | Get-Content`, `gci src | gc` and `dir *.ts | % { gc $_ }`).
   - **PS3, reader over a computed listing:** a reader from PS1 whose argument is a `( … )` or
     `$( … )` subexpression containing `Get-ChildItem`, `gci`, `ls`, `dir` or `Resolve-Path`
     (W5). A subexpression that lists nothing, such as `(Join-Path $d 'a.txt')`, is not matched.
   - **PS4, PowerShell inside PowerShell:** `powershell`, `powershell.exe`, `pwsh` or `pwsh.exe`
     with `-Command`, `-c` or a prefix of `-Command`. The rest of the line, with one surrounding
     quote pair removed, is scanned by PS1 to PS3 once more and its ids are reported as `PS4`
     (W6).

   Command position is the start of the string or a point after `;`, `|`, `&&`, `||`, `(`, `{`,
   `$(`, or the call operator `&` followed by whitespace. Matching is case-insensitive. Text inside
   quotes is not command position. A listing with no reader after it, such as a bare
   `Get-ChildItem -Recurse`, stays allowed: it lists names, as Glob does, and the entry asks only
   for the listing piped into a reader.
   Claude Code and OpenCode on Windows can turn these checks on later by sending the field (or a
   tool name mapped to it); this item delivers them for Codex only.
5. **The denial names that shell's bounded forms.** With the field set, the guard swaps three
   texts. Without it, all three are byte-identical to today's:
   - Guard 3's constant alternatives (`G3_ALTERNATIVES`). `posix`: `Bounded alternatives in this
     shell: 1. grep -n <pattern> <file> for targeted content. 2. git ls-files '<glob>' or ls <dir>
     for a path listing. 3. sed -n '<start>,<end>p' <file> or head -n <count> <file>, at most 150
     lines.` `powershell`: `Bounded alternatives in this shell: 1. Select-String -Pattern
     <pattern> -Path <file> for targeted content. 2. Get-ChildItem <dir> -Name for one
     directory's listing. 3. Get-Content <file> -TotalCount <count>, or Get-Content <file> |
     Select-Object -Skip <start> -First <count>, at most 150 lines.` The per-pattern remedies and
     the operator-policy sentence stay as they are.
   - Guard 1's lookup-chain sentence becomes `Read at most 150 lines at a time:` followed by the
     same shell's third and first alternatives, with the file's path filled in.
   - Guard 4's `Use Glob for existence checks.` becomes `Check existence with ls <path>` (`posix`)
     or `Test-Path <path>` (`powershell`), without reading the file.

   Each alternative is itself allowed by the guard in that shell (AC6), so the denial alone is
   enough to succeed on the next call.
6. **Guard 1 on a shell read: a range wider than 150 lines counts as no limit.** Claude Code's
   `Read` passes whenever it has a `limit` (`pre-tool-use.mjs:133`), so `sed -n '1,400p'` carried
   as `limit` 400 would pass and S2 would stay open. With `conductor_shell` set, Guard 1 treats a
   `limit` above `LINE_LIMIT` as no limit and counts the file. A 120-line file read with
   `sed -n '1,400p'` therefore passes, and a 400-line one is denied. The threshold stays one
   constant in the guard. Claude Code's `Read`, which never carries the field, is unchanged.
   Also with the field set, Guard 1 does not apply to a skill file: a path whose file name is
   `SKILL.md` and which has a directory named `skills` among its ancestors, inside or outside
   the project (for example `.agents/skills/cc-plan/SKILL.md`, 276 lines). On Codex the model
   loads a skill by reading that file whole through the shell, and several shipped skills are
   longer than 150 lines. The guard splits the resolved path (Decision 7) on both `/` and `\`,
   and the names match exactly, case included. On Windows, whose file system ignores case,
   `skills\x\skill.md` therefore reads the same file but is not exempt, and a whole read of it
   over 150 lines is denied. That is accepted: every shipped skill file is named `SKILL.md` in a
   `skills` directory, Codex reads the path its skill list gives, and the cost is a denial that
   names a bounded form, not a missed read. Guard 4 still applies to such a path: a `SKILL.md`
   under `node_modules` is denied.
7. **Paths.** The `Read` payload's `file_path` is the token resolved against the call's `cwd`
   (Codex may run in a subdirectory, and the guard runs with the project root as its working
   directory). Tokenizing follows the shell, resolving follows the host. The shell decides how
   the command splits into tokens and which quoting applies (Decision 1). The host's `path`
   module, the `resolve` the adapter already imports for patch paths, turns the token into
   `file_path`. Under `powershell` the token's `\` are first turned into `/`: PowerShell takes
   both as separators, Windows' `resolve` accepts either, and on a POSIX host `.\big.txt` becomes
   `./big.txt`, a file the guard can `stat`. In real use the host and the shell agree
   (Decision 3). The split matters for the tests, which force either shell on any OS while CI
   runs on Linux and on Windows: with the shell's own path rules, `Get-Content big.txt` forced
   to `powershell` on Linux would resolve to `\tmp\proj\big.txt`, Guard 1 could not `stat` it and
   would pass, and AC3 would fail (and `posix` forced on Windows would break AC1 the same way).
   What host resolution leaves out are paths that only make sense on the other OS: a drive path
   (`C:\x`) read under a forced `powershell` on a POSIX host, or a Git Bash path (`/c/Users/x`)
   under `posix` on Windows. Each resolves to a path that does not exist, so Guard 1 passes it,
   a miss as for a missing file. The tests use relative paths and paths built with the host's
   `join`. A path outside the project is judged like any `Read`. Guards 1 and 4 do not confine. When
   `cwd` is missing or not a string, the command is not a recognised read, and Guard 3 judges it
   alone. A read cannot be attributed to a file, so it is a miss, not an error.
8. **Order and output.** A recognised read gives two payloads: the `Bash` call first, so Guard 7
   still denies a role without a shell before anything else, then the `Read`. The first deny or
   `ask` stops, as for a patch (`outputFor`, `conductor-guard.mjs:205`). A shell denial carries the
   guard's reason with no patch prefix, and an `ask` becomes a deny with `CODEX_ASK_LINE`, so
   `lean` denies as under strict. When both pass, the adapter prints the `Bash` run's stdout byte
   for byte, as today.
9. **One spec, not two.** The entry allows a split. Both pieces depend on the same field and the
   same denial texts, and splitting would land a field that half its readers ignore. One spec, one
   plan.
10. **Coordination with `[BUG-115]` (#466).** It also changes Guard 3's matching (`g3GlobWalk`,
    `g3Scan`). The PowerShell checks are new functions and touch neither, so whichever item lands
    second rebases its corpus rows, as the entry says.

## Owner decisions

Decided by the owner on 2026-12-17. They settle the two questions this spec left open and add one
requirement:

- **Q1. Where the PowerShell rules' authority lives: option (a).** Only the header of
  `tests/fixtures/guard3-reference.sh` is amended, as the seventh sanctioned exception, to say
  that its authority covers the Unix dialect and that the PowerShell checks' authority is the
  PowerShell corpus with its expected verdicts. The header amendment lands in the same commit as
  the PowerShell corpus. No executable line moves, so the predicted red table is empty, and the
  plan writes it before any run. Options (b), PS1 to PS4 reimplemented in the bash reference, and
  (c), the file left untouched with no note, are not taken.
- **Q2. The PowerShell rule set: PS1 to PS4, with PS2 widened.** PS2 drops the `-Recurse`
  requirement: any `Get-ChildItem`, `gci`, `ls` or `dir` piped into a reader, directly or inside
  `ForEach-Object` / `%`, is denied (Decision 4 is written that way). The corpus gains
  `Get-ChildItem *.log | Get-Content`, `gci src | gc` and `dir *.ts | % { gc $_ }` as deny rows. A
  listing with no reader stays allowed. `-EncodedCommand`, `Invoke-Expression` / `iex` and
  `cmd /c` wrappers stay for a later item.
- **Skill files.** On a shell read, Guard 1 does not apply to a file named `SKILL.md` below a
  skills directory, inside or outside the project. Guard 4 still applies (Decision 6, AC16).
- **Everything else stands as proposed:** output piped onward is allowed (Decision 2), a range
  wider than 150 lines counts as a whole-file read (Decision 6), and the item is one spec, not two
  (Decision 9).

## Behavior

### Main path

The adapter reads the call and identifies the caller as today (`readCall`, `callerOf`). For a
`Bash` call it then:

1. Determines the shell (Decision 3) and sets `conductor_shell` on the payload it forwards.
2. Tries to recognise a read (Decision 1). If it is one and `cwd` is usable, it adds a `Read`
   payload `{ file_path, offset?, limit? }` carrying the same caller identity, `session_id`,
   `cwd` and `conductor_shell`.
3. Runs the guard once per payload, `Bash` first (Decision 8).

The guard, with `conductor_shell` set:

- on `Bash`: Guard 7 as today, then Guard 3 with the Unix checks, plus PS1 to PS4 under
  `powershell`, and that shell's alternatives in the denial;
- on `Read`: Guard 4, then Guard 1 with Decision 6's limit rule, each with that shell's text.

The rows then end as follows. S1: `Read` with no limit, 400 lines, Guard 1 deny naming
`sed -n '1,150p' <path>`. S2: `Read` with `limit` 400, the same deny. S3: `Read` under
`node_modules`, Guard 4 deny naming `ls <path>`. W1 to W3: PS1. W4: PS2. W5: PS3. W6: PS4. Each
PowerShell row is denied with the PowerShell alternatives.

Bounded reads pass on both shells: `sed -n '1,120p' big.txt`, `head -n 100 big.txt`,
`head big.txt`, `Get-Content big.txt -TotalCount 100`, `Get-Content big.txt -Head 100`, and the
alternatives each denial names.

### Alternative paths

- **A small file:** `cat small.txt` (150 lines or fewer) becomes a `Read`, and Guard 1 passes it,
  as on Claude Code.
- **A missing file or a binary file:** Guard 1 passes it, as for `Read` (`pre-tool-use.mjs:135`,
  `:139`), and the shell reports the error itself.
- **A skill file:** `cat .agents/skills/cc-plan/SKILL.md` (276 lines), or the same through
  `Get-Content`, becomes a `Read` that Guard 1 passes (Decision 6). The same path under
  `node_modules` is denied by Guard 4.
- **A bounded read under `node_modules`:** `head -n 20 node_modules/x/index.js` is denied by
  Guard 4, as Claude Code's `Read` with a `limit` is. Guard 4 forbids the path whatever the
  extent.
- **The `lean` profile or `CC_GUARD3_WARN`:** Guard 1 or 3 asks, and the adapter answers with a
  deny carrying `CODEX_ASK_LINE` (`[BUG-120]`).
- **A band role:** a role without a shell is denied by Guard 7 on the `Bash` payload and the
  `Read` is never judged. A shell role's allowed command that reads one file is judged by Guards 4
  and 1 too.
- **Claude Code, OpenCode, Antigravity:** no `conductor_shell`, so every guard verdict and text is
  unchanged. Claude Code's `cat big.txt` still passes, and `Read` stays the guarded path there.
- **Codex on Linux or macOS:** Guard 3's verdicts are unchanged. Only its alternatives text changes.

### Error cases

- A recognised read whose `Read` guard run fails (spawn error, timeout, non-JSON output): the
  adapter denies, as for any payload today.
- A `conductor_shell` value other than `posix` or `powershell` reaching the guard (only possible
  from a hand-made payload): the guard treats it as absent. Apart from the skill-file exemption
  to Guard 1 (Decisions 3 and 6), a valid value cannot narrow a check either.
- A PowerShell command with an unclosed quote: the Unix scanner's malformed rule applies, as it
  does to every Codex command on Windows today.

## Acceptance Criteria

- [ ] **AC1 (S1–S3, Unix shell reads).** In `tests/hooks/codex-guard.test.js`, against a temporary
  project with the real guard and `conductor_shell` forced to `posix`: `cat big.txt` and
  `sed -n '1,400p' big.txt` on a 400-line file are denied by Guard 1, and
  `cat node_modules/x/index.js` is denied by Guard 4. Each reason names a bounded Unix form
  (`sed -n` or `head -n` for Guard 1, `ls` for Guard 4) and does not contain `Grep`, `Glob` or
  `Read with`.
- [ ] **AC2 (W1–W6, PowerShell mass reads).** Through the adapter with the shell forced to
  `powershell`, each of the six commands is denied by Guard 3, its ids including the one Decision 4
  names for it (W5 may also match PS1), with the PowerShell alternatives, and the reason does not contain `Grep`, `Glob` or `Read with`.
- [ ] **AC3 (PowerShell shell reads).** With the shell forced to `powershell`,
  `Get-Content big.txt`, `gc big.txt` and `type .\big.txt` on a 400-line file are denied by Guard 1
  naming `Get-Content <path> -TotalCount`, and `Get-Content node_modules\x\index.js` by Guard 4
  naming `Test-Path`.
- [ ] **AC4 (bounded forms pass on both shells).** `sed -n '1,120p' big.txt`,
  `head -n 100 big.txt`, `head big.txt` and `cat big.txt | wc -l` (posix), and
  `Get-Content big.txt -TotalCount 100`, `Get-Content big.txt -Head 100` and
  `Get-Content big.txt | Select-Object -First 50` (powershell), are allowed on the 400-line file.
  `sed -n '1,400p'` and `cat` on a 120-line file are allowed.
- [ ] **AC5 (recognition table).** A unit test over the adapter's read recogniser covers every row
  of Decision 1's table with its `offset` and `limit`, and the not-recognised forms it names (a
  pipe, a redirect, `;`, `$VAR`, a glob, `~`, `head -c`, `sed -n '5,$p'`, `tail -n +5`, a
  wrapper, an unknown option, a parameter abbreviation, two files). Each of those not-recognised
  forms gives no `Read` payload.
- [ ] **AC6 (alternatives pass).** Every command form named in the Decision 5 texts, filled with a
  sample file of 400 lines and a count of 150, is allowed through the adapter in its own shell.
  So that a pass cannot come from a path the guard failed to find, the same test first shows
  the whole-file read of that sample path in that shell (`cat <path>`, `Get-Content <path>`)
  denied by Guard 1.
- [ ] **AC7 (PowerShell corpus).** A PowerShell corpus `POWERSHELL` in
  `tests/fixtures/guard3-corpus.js`, rows `{ label, command, verdict }` as in `CORPUS`, holds W1–W6,
  the bounded forms, case variants (`GET-CONTENT`, `Gc`), `-LiteralPath`, `& gc *.log`, quoted
  wildcards, a quoted reader name that is not in command position, `Get-ChildItem -Recurse`
  alone, `Get-ChildItem -Recurse | Select-String x`, a non-listing subexpression,
  `gc a.txt | ? { $_ -match 'x' }` as allow (PS1's argument scope ends at the `|`), and the deny
  rows `Get-ChildItem *.log | Get-Content`, `gci src | gc` and `dir *.ts | % { gc $_ }`. It is run
  through the guard directly (`Bash` with `conductor_shell: "powershell"`) and through the Codex
  adapter, and both must return every row's verdict.
- [ ] **AC8 (Unix corpus unchanged).** `CORPUS` and `DIALECT` keep every verdict through the guard
  with no field (the existing port and reference suites, unchanged) and with `conductor_shell:
  "posix"`. Under `"powershell"`, every deny row stays deny. Any allow row that turns deny is
  listed by label in a table beside `POWERSHELL` with the PowerShell id that fires, and the table
  is asserted exactly. Through the Codex adapter, the existing corpus test passes, except rows
  whose command is a recognised read of a file that Guard 1 or 4 denies. Those rows are listed in
  the same way.
- [ ] **AC9 (Claude Code unchanged).** Without `conductor_shell`, `G3_ALTERNATIVES`, Guard 1's
  and Guard 4's reasons are byte-identical to today's, a `Read` with `limit` 400 on a 400-line file
  passes, and `Bash` with `Get-Content *.log` passes. `project-template/.claude/settings.json`,
  the OpenCode plugin and the Antigravity adapter are unchanged, and their suites pass unchanged.
- [ ] **AC10 (order, identity, lean).** A recording stub guard shows `Bash` then `Read` for a
  recognised read, both carrying the same `agent_type`, `session_id` and `conductor_shell`, and an
  absolute `file_path` resolved against the call's `cwd` (a subdirectory). A `conductor-docs`
  caller running `cat big.txt` is denied with `ROLE_SHELL_DENIED` and the stub sees no `Read`.
  Under `{"profile":"lean"}` S1 is denied with `CODEX_ASK_LINE`, and no output carries
  `"permissionDecision":"ask"`. An incoming `conductor_shell` is overwritten.
- [ ] **AC11 (shell selection).** The adapter's mapping, given platform `win32`, sets
  `powershell`, and given `linux` or `darwin`, sets `posix`. `main()` passes `process.platform`.
- [ ] **AC12 (authority).** Per the owner's ruling on Q1, option (a): the reference's header
  gains the seventh exception, and no executable line of the file changes. The header amendment
  and the `POWERSHELL` corpus land in the same commit. The plan carries the predicted red table
  (empty), written before any run. `tests/hooks/guard3.test.js` and
  `tests/hooks/guard3-port.test.js` pass unchanged.
- [ ] **AC13 (flow log).** `GUARD_NUMBER` still records PowerShell denials as Guard 3, and a
  shell read's `Read` event is recorded with its relative path as target.
  `tests/installer/flow-status.test.js` passes.
- [ ] **AC14 (docs).** The wiki's Harness-Support Codex table states Guards 1 and 4 as enforced on
  a recognised shell read of one file, with the forms. It states that Guard 3 runs the PowerShell
  rules on Windows and that denials name that shell's forms. Guards-Reference gains the PowerShell
  ids and the field. README's Codex harness row (`README.md:122`) drops "Guards 1 and 4 not
  reached". The README "Known limits" lines are not touched.
- [ ] **AC15.** `npm test` passes.
- [ ] **AC16 (skill files).** Reading every shipped `.agents/skills/*/SKILL.md` whole is allowed
  on both shells: in a temporary project holding a copy of `project-template/.agents/skills/`,
  `cat .agents/skills/<name>/SKILL.md` (posix) and `Get-Content .agents\skills\<name>\SKILL.md`
  (powershell) pass through the adapter for every shipped skill, the 276-line `cc-plan` among
  them. As a control, a copy of `cc-plan`'s `SKILL.md` named `COPY.md` in the same directory is
  denied by Guard 1 on both shells, so the passes come from the exemption and not from a path
  the guard could not find. A 400-line `skills/x/skill.md`, in lower case, is denied by Guard 1
  (exact match, Decision 6). A 400-line `SKILL.md` below a `skills` directory outside the
  project is allowed too, a 400-line `notes.md` beside it is denied by Guard 1, and
  `cat node_modules/x/skills/y/SKILL.md` is denied by Guard 4. Without the field, a `Read` of a
  400-line `SKILL.md` with no limit is denied as today.
- [ ] **AC17 (real `stat` on both runners).** The tests for AC1, AC3, AC6 and AC16 force each
  shell on whatever OS runs them, build their files in a temporary directory with the host's
  `join`, and use relative tokens (`big.txt`, `.\big.txt`, `node_modules\x\index.js`). Their
  denials by Guard 1 prove the resolved `file_path` reached a real file, and they pass on both CI
  runners (ubuntu and windows-latest, `.github/workflows/test.yml`) with no platform skip. A unit
  test of the adapter pins Decision 7: under `powershell`, `.\a\b.txt` resolves to the host's
  `resolve(cwd, 'a/b.txt')`, on any OS.

## Out of Scope

- PowerShell rules for Claude Code's or OpenCode's own Windows shell tools: designed for
  (Decision 4), not routed here.
- `-EncodedCommand`, `Invoke-Expression` / `iex`, `cmd /c` wrappers, a listing with no reader
  after it, and `Select-String` match-all patterns (a later item, per the owner's ruling on Q2).
- Read detection beyond Decision 1: pipelines, wrappers, open-ended ranges, byte counts, several
  files, `awk`, `nl` and other readers.
- Guard 1 on Claude Code's `Read`, and any `Read` without the field: unchanged.
- The live Codex suite (`[FEAT-091]`). These rows are added to the Codex payload fixture module so
  it can run them, but a Windows Codex session is not measured here.
- `[BUG-115]`'s matching change; the Codex documentation item; the README "Known limits",
  `CHANGELOG.md`, `VERSION` and the backlog (records written at release).
- `.codex/hooks.json`: unchanged, so no install has to re-trust its hooks.

## System Impact

- `project-template/.codex/hooks/conductor-guard.mjs`: shell selection, the read recogniser,
  `Bash` plus `Read` payloads, the shell denial without a patch prefix, stdout passthrough when
  both pass. Protected surface (hooks).
- `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs` (kept
  byte-identical): `conductor_shell` read once per payload, PS1–PS4 in Guard 3, the three
  shell-aware texts, and Decision 6 in Guard 1 (the wide-range rule and the skill-file
  exemption). Protected surface (hooks).
- `tests/fixtures/guard3-reference.sh`: header only, per the owner's ruling on Q1, in the same
  commit as the PowerShell corpus. Frozen authority.
- `tests/fixtures/guard3-corpus.js` (`POWERSHELL` and its exceptions table), and
  `tests/fixtures/codex-payloads.js` (rows S1–S3, W1–W6).
- `tests/hooks/codex-guard.test.js`, `tests/hooks/guard3-port.test.js` or a new
  `tests/hooks/guard3-powershell.test.js`, and `tests/hooks/pre-tool-use` suites for Guards 1 and 4
  with the field.
- `.github/wiki/pages/Harness-Support.md`, `.github/wiki/pages/Guards-Reference.md` and
  `README.md:122`. `tests/wiki/docs-site.test.js` and `tests/tools/repo-invariants.test.js` are
  checked for assertions on that text and on the corpus file list (`repo-invariants.test.js:93`).
- Reviewed, not changed: `project-template/.claude/settings.json` (matcher), the OpenCode plugin,
  the Antigravity adapter and `project-template/.codex/hooks.json`.

### Files Requiring Full Read (deferred to /cc-plan)

- `project-template/.codex/hooks/conductor-guard.mjs`: lines 36–160 (`readCall`, `callerOf`,
  `mapCall` and the payload shape) beyond the 30-line cap.
- `.claude/hooks/pre-tool-use.mjs`: `budgetDecision`, `deny`, `emit` (lines 30–64), Guard 3's
  scanner and walks (450–800) and `main` (1046–1080), to place the field read and PS1–PS4.
- `tests/hooks/codex-guard.test.js`, `tests/hooks/guard3-port.test.js`,
  `tests/hooks/guard3.test.js`: their helpers and how the corpora are driven.
- `tests/fixtures/guard3-corpus.js`: the `EXCEPTIONS` shape (line 438 on).

## Complexity Estimate

L. Two protected surfaces change (the guard and the Codex adapter), Guard 3 gains a second shell
dialect with its own corpus, and the frozen authority gains a ruled header exception. Each behavior is
still pinned by payload-level tests against the real guard.
