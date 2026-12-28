---
description: "(Conductor) Execute implementation tasks from an approved plan"
---

> code-conductor: `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the command. Read a file with read_file (StartLine and EndLine give a line range), create one with write_file, change one with edit_file, and run a shell command with run_command. `grep` and `glob` are the tools of an MCP server: use call_mcp_tool with ServerName code-conductor_search and ToolName grep or glob. That server skips files git ignores; for one of those, or if you cannot call it, run one search limited to the files you need with run_command. A code-conductor agent this command names, such as audit, is the Antigravity subagent conductor-audit: dispatch it with invoke_subagent and that TypeName.


## Phase entry - Resume Read

Before doing anything else, restore any stored context for the current commit by running `.claude/scripts/resume-read.mjs`. It resolves the current git hash, prefers a valid DB snapshot (`conductor-db get-snapshot`), falls back to the `.claude/memory/session-snapshot.json` handoff file, and prints a `RESUME_HIT` block on a hit / nothing on a miss. Capture its stdout **and** its exit code with the canonical per-platform form (each first probes for `node` and treats its absence as a clean miss, never an error):

- **Unix / Git Bash:**
  ```sh
  if command -v node >/dev/null 2>&1; then
    resume_out="$(node .claude/scripts/resume-read.mjs 2>>.conductor/last-write.log)"; resume_rc=$?
  else resume_rc=3; resume_out=""; fi
  ```
- **PowerShell:**
  ```powershell
  if (Get-Command node -ErrorAction SilentlyContinue) {
    $__eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    if (Test-Path variable:PSNativeCommandUseErrorActionPreference) {
      $__nap = $PSNativeCommandUseErrorActionPreference; $PSNativeCommandUseErrorActionPreference = $false
    }
    try {
      $resume_out = node .claude/scripts/resume-read.mjs 2>> .conductor/last-write.log; $resume_rc = $LASTEXITCODE
    } catch { $resume_rc = 3; $resume_out = "" }
    finally {
      $ErrorActionPreference = $__eap
      if (Test-Path variable:__nap) { $PSNativeCommandUseErrorActionPreference = $__nap }
    }
  } else { $resume_rc = 3; $resume_out = "" }
  ```

Branch on `resume_rc` - **only `0` and `4` are meaningful; every other code proceeds fresh:**

- **`0`** → parse the captured block and adopt it as this phase's starting context, then echo one banner to the user: `> Resumed from stored snapshot @ <commit> (phase: <phase>)`, appending ` (checkpoint prose available)` when the block reports `prose: available`. Parsing (the command owns normalization): split on `\n`; strip a trailing `\r` from every line; drop leading/trailing wholly-blank lines; require `lines[0].trim() === 'RESUME_HIT'` (anything else = miss); `key: value` lines split on the first `': '` (both sides trimmed); the `pending:` block is every subsequent `^\s*-\s+` line up to the first blank line or EOF, each item trimmed. Unknown keys are ignored. In PowerShell, `node …` binds `string[]` for multi-line output - normalize with `$lines = @($resume_out)`; a `$null`/empty capture with `resume_rc = 3` is a miss.
- **`4`** → **operational halt.** Do not run this phase's normal work. Emit exactly: `SNAP_INVALID: corrupt handoff at .claude/memory/session-snapshot.json - inspect or remove it, then re-run.` and enter standby awaiting user action. The corrupt file is left on disk (the script did not delete it).
- **`3` or any other code** → **proceed fresh** (clean miss, bypass, degrade, absent `node`, or any unexpected runtime code). Ignore the capture.

`resume-read.mjs` writes its own trace lines to `.conductor/last-write.log` via `appendFileSync`; the `2>>` redirect above only sinks the incidental exit-4 halt reason away from the UI - it is not the trace channel.

---

Before starting any task, read lines 1 to 60 of `.claude/memory/project.md` and stop at its `<!-- end current state -->` line: that `## Current State` digest is the bounded summary. For detail, search `project.md` with `grep` for the heading its `Active spec:` or `Last checkpoint:` line names, then read the 60 lines that start there. If the file has no `## Current State` section, read its lines 1 to 40 instead, then search it with `grep` for `^## (Spec|Checkpoint)` and read the 60 lines that start at the last match of each. Never read the whole file: its history is append-only and grows with the project.

## Surgical Plan State Ritual

Execute all plan tasks using the 5-step surgical ritual below. **Do not read the full plan file.**

### Checkbox State Protocol

| Symbol | Meaning |
|--------|---------|
| `[ ]` | Pending |
| `[>]` | In-progress (pre-flipped before execution begins) |
| `[X]` | Complete |
| `[!]` | Failed; halt immediately |

The `grep` locator targets only `[ ]` states. `[>]`, `[X]`, and `[!]` are invisible to the locator.

### String Rules

**Comparison normalization** (Steps 2 and 3 — used only to decide if strings match, never as `Target`):
1. Strip leading/trailing ASCII whitespace (space, tab)
2. Strip `\r`
3. Strip Unicode invisible characters: `​`, `﻿`, `‌`, `‍`

**`Target` construction** (Steps 3 and 5 — the actual string passed to `edit_file`):
- Take the line `read_file` returned verbatim; strip trailing whitespace and `\r` only
- Preserve all leading whitespace (indentation)
- Do NOT strip Unicode invisibles

### Step 1: Locate

Run `grep` with:
- `pattern`: `\[ \] \[T-\d{3,}(-[A-Z0-9]+)*\]`
- `path`: active plan file path (resolved from session context; never the workspace root)

One call returns at most 200 matches, as `file:line:text` with the text cut at 300 characters. Evaluate them in order; there is no second page.

**Unicode note**: the pattern assumes clean ASCII `[ ]` (U+0020 space only between brackets). Task lines with Unicode invisible characters within the checkbox brackets will not be matched; this condition is prevented by the ASCII-only generation rule in `cc-plan.md` (Task 3).

From the returned batch, apply dependency evaluation:
- **Eligible**: all declared prerequisites carry `[X]`
- **Transiently blocked** (`[ ]` prerequisite): skip to the next match
- **Stalled** (`[>]` prerequisite): halt with `PREREQUISITE_IN_PROGRESS`; report the in-progress task ID; do not skip to unrelated tasks
- **Permanently blocked** (`[!]` prerequisite): halt with `DEPENDENCY_FAILED`; report the failed prerequisite ID

**Scan cap**: 200 matches. If there are matches and none is eligible, halt with `SCAN_LIMIT_EXCEEDED`; list all blocked tasks and their unmet dependencies.

If the search returns no `[ ]` match, confirm it, because the search server skips a plan that git ignores: run `git grep --no-index -nE '\[ \] \[T-[0-9]{3}' -- <plan file>` with `run_command`. If it prints nothing and exits 1, output a completion summary and stop. If it prints tasks, git ignores the plan: use them as the batch, and run every later search of this ritual on the plan that way. On any other exit, halt and report it (do not output a completion summary).

### Step 2: Verify

Read line N of the active plan file: `read_file` with `StartLine` and `EndLine` set to N (N = 1-based line number from Step 1).

Apply Comparison Normalization to both the line `read_file` returned and the match (when the match was cut, compare only the part it holds):
- Normalized match → proceed to Step 3 using the line `read_file` returned for `Target` construction
- Normalized mismatch → line drift; discard N and return to Step 1

**Drift cap**: after 5 consecutive drift mismatches, halt with `VERIFY_DRIFT_EXCEEDED`.

### Step 3: Pre-flip

Assert uniqueness: run `grep` for the exact task ID — for task `[T-001-A]`, use pattern `\[T-001-A\]` (the closing `\]` prevents sub-task prefix matches without requiring PCRE2). Scope to the active plan file. Confirm match count = 1. If count ≠ 1, halt and report the ID for manual resolution.

Construct `Target` using the `Target` construction rule. Use `edit_file` to replace `[ ]` with `[>]`.

**Pre-flip retry cap**: if `edit_file` reports `Target` not found, return to Step 1. After 3 consecutive failures on the same task ID: run `grep` for the task ID pattern scoped to the active plan file → read the matched line with `read_file` (`StartLine` and `EndLine` set to its number) → construct `Target` from the line it returned verbatim (trailing whitespace and `\r` stripped, regardless of current checkbox state) → construct `Replacement` by replacing only the **first** `[_]` pattern (where `_` is any single character) with `[!]`, preserving all other brackets in the line → apply `edit_file`. Then halt with a pre-flip failure report.

### Step 4: Execute

Carry out the task described on that line.

### Step 4.5: OWASP Security Scan (post-implement guardrail)

**Applies only when Step 4 wrote or edited code files** (`.js`, `.ts`, `.mjs`, `.cjs`, `.py`, `.java`, `.go`, `.rb`, `.php`, `.jsx`, `.tsx`, `.vue`, `.svelte`). Skip this step for markdown, config, documentation, or non-code changes.

After executing the task, review every code change you made in Step 4 against the OWASP Top 10. Scan the **diff only** (lines you added or modified), not the entire file:

| ID | Category | What to flag |
|----|----------|-------------|
| A01 | Broken Access Control | Missing auth/authz checks on new endpoints, CORS set to `*`, exposed admin routes without middleware |
| A02 | Cryptographic Failures | Hardcoded secrets/tokens/passwords/API keys, `MD5`/`SHA1` for password hashing, `http://` for sensitive data, encryption keys in source |
| A03 | Injection | String concatenation in SQL/NoSQL queries, unsanitized `eval()`, `exec()`, `Function()`, template literals in shell commands, raw user input in queries |
| A04 | Insecure Design | Missing input validation at system boundaries (user input, API params), no length/type checks on untrusted data |
| A05 | Security Misconfiguration | `debug: true` or `DEBUG=*` in production config, default credentials, stack traces exposed to client, verbose error messages with internal paths |
| A06 | Vulnerable Components | _(deferred — not scannable from diff)_ |
| A07 | Auth Failures | Session tokens in URLs or query strings, missing brute-force protection on login, weak password validation |
| A08 | Data Integrity | `dangerouslySetInnerHTML` without sanitization, `innerHTML` assignment from user input, `JSON.parse()` / deserialization of untrusted data without validation |
| A09 | Logging Failures | Secrets, tokens, or passwords in log statements, PII logged in plaintext |
| A10 | SSRF | User-controlled URLs passed directly to `fetch`/`axios`/`http.get` without allowlist validation |

**Behavior:**

- **Finding detected:** emit `[SECURITY] file:line — A0X: one-sentence description` for each finding. Fix all findings immediately, re-scan the fixed lines, and proceed to Step 5 only when the re-scan is clean.
- **Finding unresolved:** if a finding cannot be fixed without changing the task's scope, do not proceed. Take the Step 5 failure path (`[>]` → `[!]`), run Step 6, then halt with `SECURITY_FINDING_UNRESOLVED`, re-emitting each open `[SECURITY]` line. The halt escalates to human review: the loop stays stopped until the developer resolves the finding and resets the task to `[ ]`.
- **Clean:** silent — no output, proceed directly to Step 5.

### Step 5: Post-flip

Construct `Target` from the pre-flip line with `[ ]` replaced by `[>]` (the state after Step 3). Apply the `Target` construction rule. Use `edit_file` to replace:
- `[>]` → `[X]` on success
- `[>]` → `[!]` on failure

On `[!]`: proceed to Step 6 to record the failure state, then halt with a failure report. Post-flip `edit_file` finds no match (unexpected `[>]` absence) → halt immediately for manual resolution; do not proceed to Step 6.

### Step 6: Hook

Runs after both success (`[X]`) and failure (`[!]`) paths. Record the task's final state to the local cache, best-effort:

1. Probe `node --version`. If it is missing or below `22.5.0`, skip the cache write (the `node:sqlite` engine needs `>= 22.5`); the plan file remains authoritative.
2. Decide how to launch so that an unrecognized flag can never fatally abort Node at startup. Probe with throwaway children, in order:
   a. **No flag first:** run `node --no-warnings -e "require('node:sqlite')"`. Exit 0 means `node:sqlite` is stable on this Node — launch the recorder **without** `--experimental-sqlite`.
   b. **Flag second:** else run `node --experimental-sqlite --no-warnings -e "require('node:sqlite')"`. Exit 0 means the flag is needed and recognized — launch the recorder **with** `--experimental-sqlite --no-warnings`.
   c. **Neither:** else skip the cache write. Both a too-old Node and a future Node that removed/renamed the flag land here.

   Each probe is a disposable child; a non-zero exit — including a fatal `bad option: --experimental-sqlite` from a Node that does not recognize the flag — is caught and simply advances to the next branch. The fatal startup error is therefore always contained inside a probe whose failure is expected; it never propagates and never aborts the hook.
3. Launch the chosen form, from the repo root, with the active plan file path, the task ID, and the just-written state character (`X` or `!`):

   `node <chosen-flags> .claude/scripts/conductor-db.mjs record "<plan_file>" "<task_id>" "<state>"`

   All three arguments **must** be wrapped in double quotes exactly as shown. A repository path can contain spaces (e.g. `/Users/me/My Projects/repo/docs/plan.md`); unquoted, the shell word-splits it into several argv entries and the recorder sees `!== 3` positionals, silently rejecting a legitimate write. `--no-warnings` (in both probe and launch) suppresses Node's `ExperimentalWarning: SQLite is an experimental feature` line so it never pollutes hook stderr; it does not affect the recorder's own `CONDUCTOR_DB:` diagnostics (those are direct `process.stderr` writes, not process warnings).

   The recorder self-initializes `.conductor/cache.db`, upserts the row, and exits 0 on every path. If the launch fails for any reason (permission error, unexpected abort), it is non-fatal: log a warning and continue. The plan file is the authoritative state record.

After the hook: if the task state is `[!]`, halt with the failure report from Step 5.

### Repeat from Step 1.

### Error Reference

| Condition | Action |
|-----------|--------|
| Verify drift < 5 | Discard line, return to Step 1 |
| Verify drift >= 5 consecutive | Halt; `VERIFY_DRIFT_EXCEEDED` |
| Pre-flip uniqueness != 1 | Halt; duplicate ID report |
| Pre-flip `edit_file` finds no match, < 3 times (same task) | Return to Step 1 |
| Pre-flip `edit_file` finds no match, >= 3 times (same task) | Mark `[!]`, halt |
| Post-flip `edit_file` finds no match | Halt; manual resolution |
| Task execution failure | Mark `[>]` → `[!]`, halt |
| Unfixable OWASP finding (Step 4.5) | Mark `[>]` → `[!]`, halt; `SECURITY_FINDING_UNRESOLVED`; report open `[SECURITY]` lines |
| Hook write failure | Log warning, continue |
| `[>]` prerequisite | Halt; `PREREQUISITE_IN_PROGRESS`; report task ID |
| `DEPENDENCY_FAILED` | Halt; report failed prerequisite |
| `SCAN_LIMIT_EXCEEDED` | Halt; report blocked task list |

---

Confirm between tasks unless the developer explicitly says to proceed without confirmation.

---

## Phase exit - session row

Step 1 found and confirmed no `[ ]` match, so every task is complete and the
implementation phase has finished. Write that fact here, at its own boundary, after
the completion summary has been output.

<!-- SESSION-ROW-TAIL:BEGIN -->
**Preconditions.** `c` is the full-40 `git rev-parse HEAD`, lowercased, matching `/^[0-9a-f]{7,40}$/`, `"0000000"` on any failure; `s` is the active spec stem or `"none"`. Both are derived exactly as this command's body already specifies.

1. Ensure `.conductor/` exists (`mkdir -p .conductor`, best-effort). If that fails, skip the tail entirely.
2. Resolve the session id: `id="$(node .claude/scripts/session-id.mjs 2>>.conductor/last-write.log)"`.
3. Probe how to launch `node:sqlite`, the same probe the `cc-implement` Step 6 hook runs: no flag first, else `--experimental-sqlite --no-warnings`, else skip the write.
4. Upsert the session row. Every argv scalar is double-quoted, because a repository path can contain spaces:

   `node <probe-flags> .claude/scripts/conductor-db.mjs session "$id" "impl" "$s" "$c" >> .conductor/last-write.log 2>&1`
5. **Loud degrade.** If the probe skipped the write, or the write exited non-zero, append one line naming the reason:

   `printf '%s\n' "CC_DB_TAIL: session row not written (<reason>)" >> .conductor/last-write.log`

   A row that is simply absent is the shape that let the recorded phase go stale across two boundaries unnoticed. The absence is always reported.

Every redirect uses append mode (`>>`), never `>`, so a rapid or parallel second run never truncates a preceding trace. Any failure in this block is **non-fatal**: the command reports its normal outcome regardless.

**Cross-platform note.** The forms above are Unix-canonical; the `.md` file is an agent instruction, not a literal script. On Windows/PowerShell realize the same semantics: set `$OutputEncoding = [System.Text.UTF8Encoding]::new($false)` first, capture `$id = node .claude/scripts/session-id.mjs`, and append the log with `… 2>&1 | Out-File -Append -Encoding utf8 .conductor/last-write.log`, never the bare `*>>`, whose default encoding is UTF-16LE on PS 5.1 and would corrupt the trace. Ensure the directory with `New-Item -ItemType Directory -Force .conductor`.
<!-- SESSION-ROW-TAIL:END -->
