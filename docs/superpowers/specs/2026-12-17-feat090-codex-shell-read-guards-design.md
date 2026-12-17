# FEAT-090: Guards 1 and 4 for shell reads on Codex, and Guard 3 for PowerShell

**Status:** Draft 2026-12-17, pre-approved for implementation by the contributor; the items under "Needs owner OK"
wait for the owner's ruling.

**Item:** `[FEAT-090]` (issue #504, part of the Codex support set #502 to #508). Pillar 5: infrastructure, ecosystem and
QA. Labelled `security`.

## Problem

Codex has no read tool, so every file read is a shell command and Guard 1 (large reads) and Guard 4 (`node_modules`)
never see one: `cat big.txt` (400 lines), `sed -n '1,400p' big.txt` and `cat node_modules/x/index.js` run. On Windows
Codex runs PowerShell, and Guard 3 knows only Unix commands: `Get-Content *.log`, `gc *.ts`, `type *.log`,
`Get-ChildItem -Recurse | Get-Content`, `Get-Content (Get-ChildItem -Recurse -Filter *.js)` and
`powershell -Command "Get-Content *.log"` are allowed.

## Goal

- Every row above ends in a denial whose text names a bounded form for the shell that was used.
- Bounded forms pass on both shells: `sed -n '1,120p' f`, `head -n 100 f`, `Get-Content f -TotalCount 100`,
  `Get-Content f | Select-Object -First 100`, `cat f | wc -l`.
- A PowerShell corpus is tested the way the Unix corpus is.
- Claude Code, OpenCode and Antigravity behave exactly as today: `pre-tool-use.mjs` and
  `tests/fixtures/guard3-reference.sh` are not touched.

## Design

### Where it lives

A new pure module, `project-template/.codex/hooks/shell-scan.mjs`, beside the adapter. It has no I/O: path functions
are injected. The adapter (`conductor-guard.mjs`) gains one wrapper, `withShellScan`, called from `main()` after the
existing `outputFor`, so `outputFor` and the tool-name mapping #503 adds there stay separate. The installer copies the
module in `installCodexHook`, next to the adapter, so the Codex-only layout of #485 gets it too.

The guard is not forked and Guard 3's frozen authority is not extended: PowerShell rules run in the Codex adapter only.

### Order on a `Bash` call

1. The guard judges the call as today (Guard 7, then Guard 3). A deny or ask it gives is returned unchanged.
2. The shell scan runs. A PowerShell mass read is denied.
3. Each plain read of a named file is sent to the same guard as a `Read` (`file_path` relative to the project when it
   is inside it, else absolute; `offset` and `limit` from the command). Any decision it gives, an `ask` under `lean`
   included, becomes a deny whose text replaces the Grep/Glob/Read remedy with shell forms.
4. Otherwise the guard's original output passes through.

The module failing to load denies `Bash` calls only, naming its path. Other tools are unaffected.

### Read detection

A linear tokenizer (quotes, escapes, operators, redirections, comments) and a recursive parser into statements, pipeline
stages and groups (`( )`, `$( )`, `{ }`). No backtracking regex touches the whole command; the only regexes are anchored
checks of single short words.

- **Readers:** `cat`, `tac`, `nl`, `more`, `less` (whole file); `head`, `tail` (`-n N`, `-N`, `--lines=N`, `+N`, `-c N`);
  `sed -n 'A,Bp' | 'Ap' | 'A,$p'` and `sed 'Nq'`; `Get-Content`, `gc`, `type`, and `cat` with a Get-Content parameter
  (`-Path`, `-LiteralPath`, `-TotalCount`/`-Head`/`-First`, `-Tail`/`-Last`, unique prefixes and `-Name:value`).
- **Range:** a range of at most 150 lines is sent as `limit`; a wider one is sent without a limit, so the guard judges it
  by the file's size. `head -c` up to 16384 bytes counts as bounded.
- **What counts as reaching the model:** a reader stage whose later pipeline stages only pass input through (`cat`,
  `tee`, `more`, `less`, `Out-String`, `Out-Host`, `Write-Output`, `Out-Default`). `cat big.txt | wc -l` and
  `gc f | Select-Object -First 20` pass. A stdout redirection (`>`, `>>`, `*>`, `&>`) ends the read; `2>` does not.
- **Scope:** every statement of a sequence (`;`, `&&`, `||`, `&`, newline), groups and command substitutions, wrappers
  (`command`, `env`, `sudo`, assignments), `cd` / `Set-Location` with a literal target, and nested shells
  (`bash -c`, `sh -c`, `powershell -Command`, `pwsh -c`, `cmd /c`) up to three levels.
- **Not judged (allowed, left to Guard 3):** a path with a variable, `~`, a glob or a substitution; `sed` scripts other
  than the forms above; `(Get-Content f).Count` and other member access; assignments such as `$c = Get-Content f`.
- **At most 16 reads** are checked per command; more is denied.
- Backslash is an escape everywhere but Windows, where it is the path separator.

### PowerShell mass reads

| Id | Denies |
|---|---|
| PS1 | A content reader (`Get-Content`, `gc`, `type`; `cat` when PowerShell) with a wildcard path, quoted or not except under `-LiteralPath`, or with `-Filter` / `-Include` |
| PS2 | A listing (`Get-ChildItem`, `gci`, `Get-Item`, `gi`; `ls` and `dir` when PowerShell) piped, directly or through a `{ }` block, into a content reader |
| PS3 | A content reader given a listing as its argument: `Get-Content (Get-ChildItem ...)`, `gc $(gci -r)` |
| PS4 | `powershell` / `pwsh` with `-EncodedCommand` (`-e`, `-ec`, `-enc...`), which cannot be scanned |
| PS5 | Shells nested past three levels, or groups past 64, which the scanner does not follow |

`cat` and `ls` are both Unix commands and PowerShell aliases. Outside a script given to `powershell` or `pwsh` they
count as PowerShell only with a PowerShell parameter, so `ls | cat` (names only on Unix) passes and a Unix `cat *.log`
stays Guard 3's, allowlist included.

### Denial text

Guard 1: the guard's sentence up to "Follow the orchestrator lookup chain", then "Codex reads files through the shell:
read at most 150 lines at a time with" `sed -n '1,120p' <file>` / `head -n 120 <file>` (Unix forms),
`Get-Content <file> -TotalCount 120` / `... | Select-Object -Skip 120 -First 120` (PowerShell forms), and a search
form (`grep -n`, `Select-String`). `cat` gets both. Guard 4: the guard's first sentence, then `ls <dir>` / `Test-Path
<path>`. PowerShell scan: `SHELL SCAN BLOCKED (Guard 3, PowerShell). Pattern ids: ...` plus the bounded and search forms
for both shells.

## Answers to the issue's questions

- **How far detection goes:** further than "one command, one file": every statement, pipeline stage, group and nested
  shell, since the narrow reading is bypassed by `cd x && cat big` or `(cat big)`. What cannot be resolved statically
  is still allowed.
- **Piped output:** allowed, except through pass-through stages.
- **Claude Code and OpenCode on Windows:** the module is harness-neutral and pure, so either adapter can call it later;
  only Codex uses it here.

## Needs owner OK

1. PowerShell rules live in the Codex adapter, not in Guard 3 and not in `guard3-reference.sh`. Ids are `PS1` to `PS5`,
   and the denial prefix is `SHELL SCAN BLOCKED (Guard 3, PowerShell)` rather than `BASH SCAN BLOCKED`.
2. The Guard 3 allowlist does not apply to PowerShell denials, and `CC_GUARD3_WARN` does not turn them into asks.
3. Adapter-level denials (PowerShell, too many reads, module missing) are not in `.claude/.flow-events.jsonl`; the
   synthetic `Read` checks are, as `Read` events.
4. On Codex a shell range wider than 150 lines counts as unbounded, unlike the Read tool, where any limit passes.
   `head -c` up to 16384 bytes counts as bounded.
5. A Guard 1 `ask` under `lean` is a deny for shell reads, as #503 proposes for every ask on Codex.
6. More than 16 reads in one command is denied rather than partly checked.
7. Encoded PowerShell and shells nested past three levels are denied (PS4, PS5).
8. PowerShell rules apply whatever the platform, since Codex on Linux or macOS may run `pwsh`; `type` and
   `Get-Content` glob reads are denied there too.
9. `Get-ChildItem -Recurse` alone (the PowerShell `find`) is not denied; Guard 3 denies `find` and `ls -R` on Unix.
   Left out because the issue asks for mass reads only.

## Known misses

`Get-Content $f`, `cat $(echo big.txt)`, `sed 's/a/b/' big.txt`, `awk 1 big.txt`, `[IO.File]::ReadAllText(...)`,
`Get-Content big.txt | ForEach-Object { $_ }`, `ls | cat` in PowerShell, and text typed into a running shell
(`write_stdin` runs no hook). Each is allowed as it is today.

## Overlaps

- #503 edits the same adapter. This change adds functions after `outputFor` and one line in `main()`; scaffolds in
  #503's tests that copy only the adapter must also copy `shell-scan.mjs`.
- #485 renders `.codex/hooks/` files for a Codex-only install through `installCodexHook`, which this change extends by
  one line; the module holds no `.claude/` path.
- #466 changes Guard 3's matching in `pre-tool-use.mjs`; this change does not touch that file.
