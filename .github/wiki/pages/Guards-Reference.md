# Guards Reference

All guards live in a single zero-dependency Node script: `.claude/hooks/pre-tool-use.mjs`. It fires before `Read`, `Write`, `Edit`, `create_file`, `write_file`, `Bash`, `Agent` and `SendMessage`, the tools named in the `PreToolUse` matcher of `.claude/settings.json`. Every path exits 0 — a denial is data, never a crash.

The guards run per tool, in this order, and the first decision wins:

| Tool | Guards, in order |
|---|---|
| `Read` | 4, 1 |
| `Write`, `create_file`, `write_file` | 5, 6, 2 |
| `Edit` | 5, 6 (no Guard 2: editing in place is what Guard 2 recommends) |
| `Bash` | 7, 3 |
| `Agent`, `SendMessage` | 6 (nested-dispatch check only) |

[C4 Components](C4-Components#pre-tool-use-guard-chain) draws this chain and explains the order.

## Guard 1: Large-File Read

| | |
|---|---|
| **Fires on** | `Read` |
| **Enforces** | A file over 150 lines needs an explicit `limit`; otherwise denied |
| **Redirect** | Memory → grep → bounded read |
| **On Codex** | A recognised shell read of one file reaches Guard 1 as a `Read`. There a `limit` over 150 lines counts as none, and a `SKILL.md` below a `skills` directory is exempt. The denial names that shell's bounded forms |

## Guard 2: Duplicate Write

| | |
|---|---|
| **Fires on** | `Write`, `create_file`, `write_file` |
| **Enforces** | Writing to an existing path asks first, showing path, line count and last-modified time |
| **Redirect** | Edit in place, confirm the overwrite, or cancel |

## Guard 3: Bash Scan

| | |
|---|---|
| **Fires on** | `Bash` |
| **Enforces** | 12 mass content-dump patterns plus an obfuscation check, denied before execution. A command over 8192 characters, or one with an unclosed quote, is denied fail-closed |
| **On Codex** | A command that opens an interactive shell or interpreter, one that would read its commands from later input because it has no script, no inline command and no input of its own in the same command, is denied with the reason code `INTERACTIVE_SHELL`: Codex sends text typed into a running command (`write_stdin`) to no hook. The `lean` profile and `CC_GUARD3_WARN` do not soften this denial, and the allowlist does not exempt it. [Known limits on Codex](Harness-Support#known-limits-on-codex) lists what still accepts later input |

### The patterns

A denial names the ids that matched, for example `Pattern ids: P7`. The ids are those of the `G3_CHECKS` table in `pre-tool-use.mjs`:

| Id | Pattern |
|---|---|
| `P1` | `find` deeper than one level: only `-maxdepth 0` and `-maxdepth 1` pass; any other depth, or no `-maxdepth` at all, is denied |
| `P2` | `find -exec`, `-execdir`, `-ok` or `-okdir` running a reader or a shell |
| `P3` | `xargs` with a reader |
| `P4` | `cat` followed by an unquoted glob |
| `P5` | Command substitution as a reader's argument |
| `P6` | `grep -r` with a match-all pattern |
| `P7` | A pager or filter (`less`, `more`, `head`, `tail`, `sed`, `awk`) followed by an unquoted glob |
| `P8` | `ls -R` |
| `P9` | Shell loops (`for`, `while`, `until`) |
| `P10` | `mapfile` and `readarray` |
| `P11` | `eval`, `source` and the dot operator |
| `P12` | An alias that remaps to a reader, `eval`, `source` or `.` |
| `OBF` | Obfuscation sequences, such as a `$"..."` string or a command word split by quotes or backslashes |

`P6` and `P12` read quoted text by design (the grep pattern, the alias value); every other check reads the command with quoted regions masked.

### PowerShell checks

The Codex adapter, and only it, adds the payload field `conductor_shell` (`posix` or `powershell`; `powershell` on Windows, where Codex runs PowerShell). With `powershell`, Guard 3 runs the Unix checks above unchanged and then these four, all case-insensitive. Any other value of the field is treated as absent.

| Id | Pattern |
|---|---|
| `PS1` | `Get-Content`, `gc`, `cat` or `type` with a wildcard (`*` or `?`) in an argument, quoted or not; `-LiteralPath` takes its value as written |
| `PS2` | `Get-ChildItem`, `gci`, `ls` or `dir` piped into a reader, directly or inside `ForEach-Object`, `foreach` or `%` |
| `PS3` | A reader whose argument is a `( )` or `$( )` subexpression that lists with `Get-ChildItem`, `gci`, `ls`, `dir` or `Resolve-Path` |
| `PS4` | `powershell` or `pwsh` with `-Command`, `-c` or a prefix of it, whose command text trips `PS1` to `PS3` |

The Unix checks still run, so one denial can list both sets of ids. A listing with no reader after it stays allowed. The authority for these four checks is the `POWERSHELL` corpus in `tests/fixtures/guard3-corpus.js`, not the Unix reference.

### The denial message

Every denial carries the constant alternatives (the `Grep`, `Glob` and `Read` tools; with `conductor_shell`, that shell's bounded forms instead) and, on a pattern denial, the operator-policy sentence about the allowlist. Patterns with a mechanical accepted form add their own sentence, so the message alone is enough to succeed on the next attempt even on a host that does not expose the `Grep` and `Glob` tools:

- `P1` states that `find` passes only with `-maxdepth 0` or `-maxdepth 1`, and names Bash fallbacks the guard accepts: `git ls-files '<glob>'`, `ls <dir>`, and a bounded `grep -rn <pattern> <dir>`.
- `P8` states that `ls` passes without `-R` or `--recursive`, one directory per call.

### Allowlist

Permanent exceptions live in `.claude/memory/bash-scan-allowlist.txt`, one entry per line, blank lines and `#` comments ignored and whitespace trimmed. An entry ending in `/` covers paths under that prefix, rejecting any suffix that walks up the tree with `..`; any other entry matches a whole command token. **Entries match literally: regex metacharacters carry no special meaning, so `file.ts` matches `file.ts` and nothing else.** The installer ships this file once as a commented template and creates it only when it is absent; it never overwrites an existing one. Every line in it disarms patterns for matching commands, so give each entry a comment saying why it exists; an uncommented entry is a review smell. An agent may *propose* an entry but must never add one to clear its own denial.

### Triage mode

Hit a block you believe is wrong? Re-run the command with `CC_GUARD3_WARN=1` and the guard asks instead of denying, carrying the same pattern ids. That is a triage aid for reporting a false positive while you keep working, not a configuration mode: the allowlist is the sanctioned permanent exception. The variable affects Guard 3 alone.

```bash
CC_GUARD3_WARN=1  # ask instead of deny (triage aid, not a config mode)
CC_HOOK_DEBUG=1   # show diagnostic lines
```

### What Guard 3 learned

Guard 3 is not a sandbox and not a security boundary. The interesting part is what it got wrong, because that is what the record documents.

**It read quoted content as code.** A grep pattern, a commit message, an English sentence with a period: all scanned as though they were shell. Fixed in `1.31.x` by masking quoted spans before the checks, with two checks kept unmasked on purpose because a grep pattern and an alias value are the data those checks exist to read.

**It read heredoc bodies as code.** Writing a file whose content contained `[`, `?`, a `$(...)`, or an odd number of apostrophes was denied by patterns written to catch *reads*. Four specimens accumulated across four consecutive working sessions before it was fixed in `1.33.0` by giving both scanners a sixth state. The argument is one sentence: **a heredoc body is content being written and is already inside the command string the scanner is holding, so it cannot flood anything.**

### The honest numbers

Every figure here is cited, and none of them is rounded in the project's favor.

| Measurement | Value | Source |
|---|---|---|
| Guard 3 denials recovered from one real working session | **47 events, 43 unique commands** | `.claude/memory/project.md:991` |
| ...of which flipped `deny` to `allow` after the `1.31.x` fixes | **36 of 43** | same table |
| unplanned regressions from those fixes | **0** | same table |
| that session's own denials, replayed verbatim against today's hook | **3: one now allowed, two still denied** | reproducible |
| ...of the two still denied, the guard being **right** | **1** (a genuine shell loop) | corpus control row |
| ...the guard being **wrong** | **1** (a `P7` denial of a chained read, fixed under `[BUG-115]`) | cause measured in issue #466 |

The population in row 1 grew from 41 to 43 *mid-measurement, because two of the scripts written to perform the measurement were themselves denied by the bug they were measuring.* That sentence is in the record, not in the marketing.

**The chained-read false positive is fixed** under `[BUG-115]`. A chain such as `sed -n 1,5p README.md && grep -n 'run:' .github/workflows/*.yml` used to deny under `P7`, and the `cat` form under `P4`, because the scan for a glob ran from the pager or `cat` to the end of the command string, so a glob that belonged to a later command was attributed to the reader. The `P4` and `P7` scans now stop at the end of the reader's simple command: the first `;`, `&&`, `||`, `|`, `&` or newline that is outside quotes and not escaped. A separator inside a parenthesis opened after the reader does not end the scan, so `cat <(sort a | uniq) *.ts` still denies. A reader in a later command is still judged on its own arguments. Since `[BUG-130]`, `P4` and `P7` also find a reader behind `if`, a name assignment (`LC_ALL=C cat *.ts`), a leading redirection or a wrapper (`nice`, `ionice`, `chrt`, `taskset`, `timeout`, `stdbuf`, `setsid`, `sudo`, `doas`, `busybox`, `winpty`), and one whose name is quoted or escaped. A wrapper outside that list still hides a reader, and the other patterns do not read past these prefixes. The `PREFIXED` table in `tests/fixtures/guard3-corpus.js` is the authority for these rows, not the Unix reference. This page once called the chained-read denial the `[BUG-041]` quote-parity residual; that was an attribution made without a probe, and the parity residual's specimen is an `allow` row in the corpus. Issue [#466](https://github.com/yeisonrestrepo/code-conductor/issues/466) carries the reproduction.

## Guard 4: node_modules

| | |
|---|---|
| **Fires on** | `Read` |
| **Enforces** | Paths containing `node_modules` as exact path component denied |
| **Note** | Backslashes and `..` resolved first. Use Glob for existence checks |
| **On Codex** | A recognised shell read of one file reaches Guard 4 as a `Read`, whatever its extent. The denial names `ls <path>` or `Test-Path <path>` for the existence check |

## Guard 5: Band Scope

| | |
|---|---|
| **Fires on** | `Write`, `Edit`, `create_file`, `write_file` from a band role |
| **Enforces** | Writes must be inside the role's installed SNAP envelope scope |
| **Data** | `.claude/memory/band-envelope.json` |

Roles checked: `spec`, `plan`, `code`, `audit`, `qa`, `security`, `docs`, `release`, `test-writer`, `analyst`, `ux`. A write is checked against the nearest `.claude/memory/band-envelope.json` above its working directory, a SNAP v3 envelope. A malformed envelope, an agent that is not the envelope's role, a role not holding `RW`, or a path outside the envelope's `scope` globs (anchored at the band root, the directory whose `.claude/` holds the envelope) is denied with a named reason. The main session, any other agent, and any project without an envelope are untouched. It assumes cooperative agents: `agent_type` is a name taken on trust, and `Bash`, `NotebookEdit`, MCP write tools, and symlinked paths are not covered.

During a run, Guard 5 also splits Build by path: a `code` write inside the run's test surface and a `test-writer` write outside it are denied `BAND_TEST_SURFACE`, whatever the envelope's scope lists, and a `test-writer` with no recorded test surface is denied every write. That split holds against the write tools only, and a file the test command changes is no tool write, so `orchestrate.mjs` checks it at the hand-back: `install` records a fingerprint of the work tree's changed, non-ignored files for each `test-writer` and `code` dispatch (it halts `ORCH_RUN_FILE_FULL` rather than write a fingerprint that would carry the run file past its 8 MiB bound), with the commit `HEAD` names and a hash of `.git/info/exclude` and of the `core.excludesFile` file, and `handback`, diffing against that recorded commit, halts `ORCH_HANDBACK_SURFACE_CROSSED`, naming the files, when one on the other role's side of the split changed during the dispatch, whatever `ops.f` lists, or when `HEAD` or either ignore file moved. A fingerprint that is missing or malformed, or that git can no longer check, halts `ORCH_HANDBACK_SPLIT_UNVERIFIED`, recovered with `resume`; the one case that fails open is a git already unavailable at `install`, whose hand-back is recorded with `split check: unavailable (<reason>)`. Two known false positives: a runner artifact outside the surface that no ignore rule hides (a coverage report, a cache) stops `test-writer` on every dispatch, so ignore its folder and delete it before `resume`; a snapshot created on `code`'s first passing run stops `code`, so review it and keep it (or delete it) before `resume`. `resume` does not revert a crossing: keep or revert the named files by hand first.

## Guard 6: Orchestrator Writes

| | |
|---|---|
| **Fires on** | `Write`, `Edit`, `create_file`, `write_file`, `Agent` and `SendMessage` during a live `/cc-orchestrate` run |
| **Enforces** | Non-band writers may only touch the orchestrator's write surface |

While a `/cc-orchestrate` run is live, its run file `.claude/memory/orchestrator-run.json` binds it to one session by `session_id`. In that session, a write from anything but a band role (the main session, a payload carrying only `agent_id`, any other agent) is denied with `ORCH_WRITE_DENIED` unless its target lies inside the orchestrator's write surface, anchored at the run root. Allowed surface: `orchestrator-run.json`, `band-envelope.json`, `session-snapshot.json`, `.conductor/**`. Band roles stay under Guard 5. Outside a live run there is no Guard 6. On a Codex-only install the run files are in `.conductor/memory/` and only the run folders under `.conductor/` are allowed, so project memory, the release profile and the logs there stay protected.

Stale/invalid run files only warn the main session (`ORCH_RUN_STALE`, `ORCH_RUN_INVALID`), so a crashed run never locks it out; an invalid run file denies `code` and `test-writer` writes (`BAND_TEST_SURFACE`) and a role's nested dispatch (`ORCH_NESTED_DISPATCH`).

Nested `Agent` or `SendMessage` from a subagent is denied (`ORCH_NESTED_DISPATCH`).

## Guard 7: Role Shell

| | |
|---|---|
| **Fires on** | `Bash` from a band role |
| **Priority** | Runs before Guard 3 — `CC_GUARD3_WARN` cannot override it |

| Role | Shell Access |
|------|-------------|
| `spec` | None (`ROLE_SHELL_DENIED`) |
| `plan` | None (`ROLE_SHELL_DENIED`) |
| `audit` | None (`ROLE_SHELL_DENIED`) |
| `docs` | None (`ROLE_SHELL_DENIED`) |
| `release` | None (`ROLE_SHELL_DENIED`) |
| `analyst` | None (`ROLE_SHELL_DENIED`) |
| `ux` | None (`ROLE_SHELL_DENIED`) |
| `code` | Exactly the recorded test command, byte for byte |
| `test-writer` | Exactly the recorded test command, byte for byte |
| `qa` | Exactly the recorded test command, byte for byte; outside every run, the `test_command` in its band envelope (FEAT-061) |
| `security` | Exactly its two recorded commands: the dependency audit (when not `null`) and the scan |

Chaining characters (`;`, `&`, `|`, backtick, `$(`, `<`, `>`, newline) are denied first (`ROLE_SHELL_CHAINING`). No live run in this session (and, for `qa`, no envelope command), or no recorded command, is denied as `ROLE_SHELL_UNRESOLVED`; any other command is denied as `ROLE_SHELL_NOT_ALLOWED`, naming the allowed one. An error inside the guard denies too.

## Unparseable Input

Fails closed. Denied with one stderr line naming `CC_HOOK_ALLOW=1`, which overrides that denial alone and leaves every guard active on readable payloads. Set `CC_HOOK_DEBUG=1` to see the diagnostic lines it otherwise swallows.

## Flow status

After each decision is written, the pre-tool-use hook appends one JSON line to `.claude/.flow-events.jsonl`: the tool, the verdict, the deciding guard and its reason code, the guards that passed before it, and a short target (a path relative to the project, an agent type, or the first word of a Bash command after any `VAR=value` words, never the full command; quotes are honored when finding that word, and an unclosed quote or a `$( )`, backtick or `${ }` substitution among those words records an empty target instead of a guess). The file is capped at about 160 KiB and rotated to its last 250 lines, it is git-ignored by the managed `.gitignore` block, and Guard 4 keeps the agent from reading it into context. Writing it can never block or change a tool call: any error is swallowed.

- **Status line.** `--project` sets `"statusLine": {"type": "command", "command": "node .claude/flow-status.mjs"}` in `.claude/settings.json`. It shows one line below the prompt for the current session, for example `⛔ G3 P9 · 12 calls · 3 deny` after a denial or `✓ 12 calls · 3 deny` after an allow. Claude Code refreshes it when a new assistant message arrives, not on every tool call.
- **`/cc-flow`.** Prints one lane per tool family with each guard's pass, deny and ask counts, then the newest 20 events.
- **What Guard 4 covers.** It denies the `Read` tool on `.claude/.flow-events.jsonl` and on rotation's `.flow-events.jsonl.tmp`. A plain `cat .claude/.flow-events.jsonl` through Bash is not caught: Guard 3 looks for mass-dump shapes, not this file's name.
- **`CC_FLOW_OFF=1`** stops the hook from writing events; the status line goes blank and `/cc-flow` says the log is off.
- **An existing status line wins.** If your project or user `settings.json` already has a `statusLine`, the installer leaves both files untouched and prints a line saying the flow status line was skipped; `/cc-flow` still works, and you can set the entry above by hand. An entry whose command names `flow-status.mjs` is treated as the installer's own and kept current.

## The other hooks

- **context-guard** (project). Fires on every `UserPromptSubmit` and atomically increments a turn counter in `.claude/memory/turn-count.txt`. At 80% of the threshold it emits a CONTEXT WARNING; at or above the threshold, CONTEXT CRITICAL. The threshold is read from `.claude/memory/context-threshold.txt` (default 25). Ships for Unix (`context-guard.sh`) and Windows (`context-guard.ps1`). `CC_GUARD_DEBUG=1` prints debug info to stderr; `CC_PROJECT_ROOT` overrides the project root used for the memory directory.
- **post-compact.** Fires after `/compact`. Resets the turn counter to 0, reads `project.md`, shows the timestamp of the last `/cc-checkpoint`, and reminds you to checkpoint if this session's context has not been saved. Ships for Unix and Windows.
- **verbosity-remind** (global + project). Fires on every `UserPromptSubmit` and re-injects the active MIN/INFO/VERBOSE constraint, so the level does not drift as the window fills (BUG-014). The global hook defers to a project-level hook if one exists (upward traversal from `$PWD`), and the level is read from the nearest `.claude/memory/verbosity.md` ancestor file. Set `CC_VERBOSITY_SKIP=1` to disable it in CI/CD.

  When `$HOME` is unset (some CI containers, `sudo -H` shells, minimal Docker images), `verbosity-remind.sh` exits 0 with no output and Claude falls back to MIN. Set `HOME` to the appropriate home directory in the container to restore full hook behavior. The hook never raises an error when `$HOME` is absent, so your session is never blocked.
