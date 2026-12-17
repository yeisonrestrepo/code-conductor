# FEAT-089: Band agents installed on Codex, with a read-only allowance for roles without a shell

**Status:** Draft (pending independent review)

**Item:** `[FEAT-089]` (intake of issue #505, part of the full Codex support set; it builds on
the adapter of #503, `[BUG-120]`, and the shell-read recognition of #504, `[FEAT-090]`).
Pillar 5: infrastructure, ecosystem and QA.

## Problem

A `--project --codex` install ships no band agents. The Codex skills rendered from `cc-spec`,
`cc-plan`, `cc-review` and `cc-test` print `<role> not dispatched: band agents are not installed
for Codex` and do the role's work in the main session (`CODEX_SUBSTITUTIONS`,
`lib/installer/harness-commands.mjs:134`). `cc-release <version>` and `cc-docs --release` stop
there, so on Codex a release cannot be prepared and the release documentation cannot be
reconciled.

Codex supports project agents. Two trial files in `.codex/agents/` were listed to the model as
available roles, dispatched by name and given their own instructions, and every hook call they
made carried `agent_type: conductor-<role>`. Since `[BUG-120]` the adapter
(`project-template/.codex/hooks/conductor-guard.mjs`) maps that name to `<role>` for the guard.

Shipping the agents runs into three gaps:

1. **No shell means no reads.** Nine roles have no shell in Claude Code: `analyst`, `audit`,
   `define-review`, `docs`, `plan`, `proxy`, `release`, `spec` and `ux`. They read with Claude
   Code's `Read`, `Grep` and `Glob`. Codex has no read tool, so the shell is the only way to read
   a file, and Guard 7 denies the shell to every band role outside `code`, `qa`, `security` and
   `test-writer` (`ROLE_SHELL_ROLES`, `.claude/hooks/pre-tool-use.mjs:358`). Measured with
   `[BUG-120]`'s adapter: `conductor-audit` was refused `cat package.json`. The four shell roles
   have the same gap: their shell runs only their recorded commands, so they cannot read either.
2. **Two agents are outside the guard's lists.** `define-review` and `proxy` are not band roles
   (`BAND_ROLES`, `pre-tool-use.mjs:219`). On Claude Code their tool list keeps them read-only.
   On Codex an agent file cannot set its own sandbox or approval policy, and there is no general
   per-agent tool list, so the guards are the only limit on a role. Shipped as they are,
   `conductor-define-review` and `conductor-proxy` would run any shell command and write any file.
3. **No tool masks on Codex.** `[BUG-120]`'s owner decision O5 moved here: a role without `Write`
   or `Edit` in its Claude Code tool list must not patch any file on Codex, and a role with
   `Edit` but no `Write` must not create one, with or without an envelope. Today Guard 5 judges a
   patch only by the envelope's scope.

4. **The dispatching scripts fail in Codex's default sandbox.** A dispatch starts with
   `orchestrate.mjs envelope <role>` and ends with `envelope --clear`, and `cc-release` and
   `cc-docs --release` run `release.mjs` and `docs-sync.mjs`. In Codex's default Linux sandbox a
   Node child process with piped output fails ([openai/codex#64509](https://github.com/openai/codex/issues/64509)):
   `envelope audit` hangs, and `envelope qa` halts `ORCH_TEST_COMMAND_UNRESOLVED` because
   `detect-stack.mjs` comes back empty (`scripts/orchestrate.mjs:573-585`). The same calls work
   when the child's input and output are files (`[FEAT-088]`'s measurement).

Who is affected: anyone running Codex in a project installed with `--project --codex`. The band
roles run in the main session or not at all.

## Solution

Five pieces, delivered together because the agents must not ship before the guard confines them,
and a dispatch must not fail in the sandbox it runs in.

1. **A Codex render of the 13 agents.** `lib/installer/harness-commands.mjs` gains
   `renderCodexAgent`, next to the OpenCode and Antigravity renders. Each file in
   `project-template/.claude/agents/` becomes `project-template/.codex/agents/conductor-<role>.toml`
   with `name`, `description` and `developer_instructions`, and no `model` key. The body gets a
   Codex agent preamble and a fixed substitution list, as the skills do. `--project --codex`
   copies the directory into the project's `.codex/agents/`, keeping every file already there.
2. **Skills dispatch the agents.** The Codex skills keep the Claude Code steps that install and
   clear the envelope. Only the `Agent({ subagent_type: "<role>", … })` call is rewritten, into a
   `spawn_agent` call that names `agent_type` `conductor-<role>` explicitly and sets `fork_turns`
   to `"none"`. `[BUG-117]`'s "not dispatched" substitutions are dropped.
3. **Guard 7 on Codex: a role's tools, denied by default.** When the payload carries
   `conductor_shell` (set by the Codex adapter only, `[FEAT-090]`) and `agent_type` is one of the
   13 conductor roles, the guard enforces that role's Claude Code tool list. The shell is allowed
   for one plain read of one file inside the project (the read-only allowance, Decision 3), plus,
   for the four shell roles, their recorded commands as today. A patch needs `Edit`, and creating
   or deleting a file needs `Write`. A dispatch needs `Agent`, which no role lists. Any other tool,
   `mcp__*` and `view_image` included, is denied.
4. **One child-process helper for the dispatching scripts.** `scripts/child-process.mjs` runs a
   child with its input and output in private temporary files, always removed, and returns what
   `spawnSync` returns. `orchestrate.mjs`, `release.mjs`, `docs-sync.mjs` and `ticket.mjs` (whose
   `gh` call `orchestrate.mjs start --ticket` reaches) use it for every child they start, on every
   harness, with the same output and exit codes (Decision 12).
5. **Docs.** The wiki's Harness-Support Codex section and the README harness row say the agents
   are installed, what each role may run, and that on Codex the guards are the only limit on a
   role.

Without `conductor_shell`, so on Claude Code, OpenCode and Antigravity, no guard verdict or text
changes.

## Decisions

The entry leaves three questions to the spec and fixes several constraints. Each choice, and why:

1. **Each role's model: the session's.** The Codex render carries no `model` key, so every agent
   runs on the model of the session that spawned it. `proxy`'s `model: haiku` and the other
   roles' `default-model:` name Claude models that do not exist on Codex, so they are dropped, as
   the Antigravity render drops them (`harness-commands.mjs:121`). The entry suggests letting
   `- Role models:` name a Codex model. That line's only reader is `orchestrate.mjs start`
   (`scripts/orchestrate.mjs:127`), and `cc-orchestrate` is not installed on Codex
   (`CODEX_EXCLUDED`), so no Codex dispatch would read it. Its grammar accepts `opus`, `sonnet`,
   `haiku` and `inherit` only, and widening it is a public surface. It is left to `[FEAT-088]`
   (`cc-orchestrate` on Codex), the first item whose runs would read it. The line is untouched.
2. **The agent type is named in every dispatch.** Codex tells its model to omit `agent_type` and
   not to spawn agents unless asked. Each rewritten dispatch therefore says: call `spawn_agent`
   with `agent_type` set to `conductor-<role>`, `fork_turns` set to `"none"`, the brief as
   `message` and a short `task_name`, and that running this skill is the user's request to spawn
   that agent. It then says to wait for the agent's report. A spawn without the right
   `agent_type` would reach the guard as `codex:default` (`[BUG-120]` O2) and run unconfined, so
   the sentence is the security-relevant part of the dispatch, not style. Without
   `fork_turns: "none"` the agent inherits the parent's whole conversation, so a role would see
   what its brief leaves out, and an independent review would not be independent; the brief is
   the agent's only context, as on Claude Code. All eight dispatches are rewritten: `analyst`,
   `ux` and
   `spec` (`cc-spec`), `plan` (`cc-plan`), `audit` (`cc-review`), `qa` (`cc-test`), `docs`
   (`cc-docs`) and `release` (`cc-release`). `code`, `test-writer`, `security` and
   `define-review` are dispatched only by `cc-orchestrate`, and `proxy` by the main session; they
   are installed so a later `[FEAT-088]` and the main session can use them, and they are confined
   like the rest.
3. **The read-only allowance: one command, one file, a known reader.** On Codex, Guard 7 allows a
   conductor role's shell call when all of these hold, and denies it otherwise:
   - the command is a read the `[FEAT-090]` grammar recognises (`shellRead`,
     `conductor-guard.mjs:258`), in the shell `conductor_shell` names, except `less` and `more`.
     That grammar already requires one simple command with no `;`, `&`, `|`, `<`, `>`, newline,
     backtick, `$`, `(`, `)`, `{`, `}`, glob character or leading `~`, a known reader, and one
     file operand. The pagers are left out because they run input preprocessors and commands
     named by the environment (`LESSOPEN`), which a reader must not. The adapter's `cat` takes
     any `-[A-Za-z]+` option cluster (`conductor-guard.mjs:222`), because recognising a read
     there only feeds Guards 4 and 1; the allowance is a permission, so its copy narrows `cat` to
     no option or `-n` alone. `head`, `tail`, `sed` and the PowerShell readers keep the
     adapter's closed option sets (a count, `-n 'N,Mp'`, `-TotalCount`/`-Head`/`-First`/`-Tail`/
     `-Last`, `-Raw`, `-Encoding <name>`), so every option the allowance accepts is a known one;
   - the command also passes a character rule that depends on the shell. Under both shells it
     has no `#`, which starts a comment. Under `powershell` it also has no `,`, `@` or `:`
     anywhere: `,` builds a list of paths (`gc a.txt,b.txt` reads two files), `@` splats a
     variable into parameters, and `:` is a provider or drive prefix (`Env:`, `Variable:`,
     `HKLM:`, `C:`), which would read environment variables or the registry. Under `posix` the
     three are ordinary characters: no list, splat or provider is built from them, braces and
     `$` are already denied by the grammar, and `sed`'s script needs the `,` (`sed -n '1,150p'`,
     which the grammar validates as `^[1-9][0-9]*(,[1-9][0-9]*)?p$`). So under `posix`
     `sed -n '1,150p' big.txt` and `cat a:b.txt` pass this rule, and under `powershell` a `,`,
     `@` or `:` anywhere fails it. The rule is the allowance's own check, applied after the
     copied grammar; it is not part of the grammar the parity test compares (AC8);
   - under both shells, the only whitespace the command may hold is the ASCII space (U+0020) and
     the tab (U+0009). Any other character JavaScript's `\s` matches (U+000A to U+000D, U+00A0,
     U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF) denies the call.
     The check runs over the raw command, before any trim or split. The copied grammar trims and
     splits on `\s`, so for `cat a.txt` followed by U+00A0 it would check `a.txt` while the shell,
     which splits only on its own blanks, opens a file whose name ends in U+00A0; the same holds
     for U+3000 and for U+00A0 between the reader and its operand, where the shell sees one word
     naming no known reader. Like the character rule above, this rule is the allowance's own and
     is outside the parity comparison (AC8); unlike it, it runs first, before the copied grammar
     sees the command;
   - the `Bash` payload's `tool_input` holds the key `command` and no other. Codex's shell takes
     its own working directory (`workdir`), and a read checked against the payload's `cwd` but
     run in another directory would read a file the check never saw; the repository closed the
     same vector on OpenCode (`[BUG-071]`, `tests/hooks/opencode-guard.test.js:417`). Any other
     key (`workdir`, `cwd`, `timeout_ms`, anything Codex adds later) gets
     `ROLE_SHELL_READ_DENIED` naming the keys. Measured on `codex-cli` 0.178.0 on Linux (O7):
     `tool_input` holds only `command`, for the main session and for a conductor role, and a
     `workdir` in the shell call arrives as the payload's `cwd`, where the command runs. So the
     check against `cwd` is the check of the directory the read runs in. The rule denying any
     other key stays, so a later Codex that sends one fails closed, and the `[FEAT-091]` row
     (O1) stays: a plain read from a conductor role carries only `command` and runs in `cwd`;
   - the payload's `cwd` is an absolute path, and the file operand is checked in two steps, in
     this order. First lexically: an operand starting with `\\` or `//` (a UNC or network path)
     is denied, and the operand resolved against `cwd` as `[FEAT-090]` Decision 7 does, with no
     filesystem access, must lie inside the project root (`CLAUDE_PROJECT_DIR`, which the adapter
     sets to its own root, `conductor-guard.mjs:34`). Only then is it passed through `realpath`
     and checked again to be a regular file inside the root. The root is compared in both forms:
     the lexical step accepts an operand inside the root as given or inside the root's own
     `realpath`, and the `realpath` step compares the file's `realpath` with the root's. So a
     project reached through a symlink (`CLAUDE_PROJECT_DIR` or `cwd` naming the link, or both)
     reads as it does from its real path; a `cwd` that reaches the project through a different
     symlink than either form of the root is denied, which fails closed. Taking the root's
     `realpath` touches only the project root itself. So the guard never touches a path
     outside the project, and `gc \\host\share\x` cannot make the guard itself open a
     connection to a remote host. A symlink out of the project, a directory, a device, a FIFO or
     a missing file is denied;
   - Guards 4 and 1 pass a `Read` of that file with the command's range, run by Guard 7 itself on
     a payload it builds. Guard 7 does not rely on the adapter sending its own `Read` payload. A
     whole read of a 400-line file is therefore denied, `sed -n '1,150p'` of it passes, and
     `node_modules` is denied at any extent. Under `lean` Guard 1 asks, and the adapter turns the
     ask into a deny (`[BUG-120]` Decision 1).
   The grammar is copied into the guard, not imported: the guard runs on import and is installed
   in a different place from the adapter, as `BAND_ROLES` and `ROLE_SHELL_METACHARACTERS` are
   copied today (`pre-tool-use.mjs:355`). A parity test runs one corpus through the adapter's
   `shellRead` and the guard's copy and asserts that every command the allowance's grammar accepts
   is one the adapter recognises, with the same file token and range. The shell-dependent
   character rule and the whitespace rule above are applied outside the copy and are not
   compared: the adapter recognises
   `gc a.txt,b.txt`, `gc @p` and `gc Env:PATH` as reads (`conductor-guard.mjs:237`), the guard's
   copy recognises them too, and the character rule then denies them (AC7). Listing and search
   (`ls`, `grep`, `git`) are not in the allowance. The entry asks for a small set, every
   addition widens the surface under adversarial review, and a role works from the paths its
   brief, its envelope and the plan name. A later item can add a bounded search once a role's
   need is measured.
4. **The allowance is for every conductor role, on Codex only.** All 13 roles list `Read` in
   their Claude Code tools, and on Codex a read is a shell call, so the allowance applies to the
   four shell roles too: `qa` can read a failing test file, as on Claude Code. A shell role's
   recorded commands are judged exactly as today. A call that is neither a recorded command nor
   an allowed read gets today's Guard 7 reason. The allowance is keyed on `conductor_shell`,
   which the Codex adapter alone sets and always overwrites (`[FEAT-090]` Decision 3). Without
   it, Guard 7 is byte-identical to today, so the allowance does not loosen Guard 7 outside
   Codex.
5. **The tool masks on Codex (O5), in Guard 7.** The guard carries a copy of each conductor
   role's Claude Code `tools:` line, pinned to the 13 sources by a test. With `conductor_shell`
   set:
   - `Write` (an `Add File`, or a move's destination) needs `Write` in the role's list;
   - `Edit` needs `Edit` or `Write`, and an `Edit` with empty `old_string` and `new_string`,
     which is how the adapter maps `Delete File` (`conductor-guard.mjs:124`), needs `Write`.
     Deleting a file undoes a creation, so a role that cannot create one cannot delete one;
   - `Agent` and `SendMessage` need `Agent`, which no role lists, so a conductor role can never
     dispatch or message another agent on Codex, inside or outside a run;
   - `Bash` and `Read` are judged by the allowance and Guard 7 as above;
   - **any other tool name is denied** (`ROLE_TOOL_DENIED`). The mask is a deny-by-default list
     of the six names the adapter produces (`Bash`, `Read`, `Write`, `Edit`, `Agent`,
     `SendMessage`), not a list of tools to block. Codex's MCP tools (`mcp__<server>__<tool>`) and
     `view_image` reach the hook with the role's `agent_type` unmapped and pass today; neither
     maps to a tool in any role's `tools:` line, so both are denied, as is any tool Codex adds
     later until a later item maps it.
   The mask runs before Guards 5, 6 and 2, so a mask denial is the first reason the model sees.
   It does not replace Guard 5: a role that may patch is still held to its envelope's scope.
   On Claude Code the harness enforces the tool list itself, so the guard does not repeat it.
6. **`define-review` and `proxy` join the guard's Codex confinement, not `BAND_ROLES`.** Adding
   them to `BAND_ROLES` would change Guards 5 and 6 on Claude Code. The Codex checks use the
   13-role tool table of Decision 5 instead, so on Codex both are read-only roles with the
   allowance, and on Claude Code nothing changes. The adapter's denial of unmapped collaboration
   tools (`unmappedCollab`, `conductor-guard.mjs:157`) is widened from the band roles to the 13
   conductor roles for the same reason.
7. **The render.** TOML with three keys, in this order: `name = "conductor-<role>"`,
   `description` from the source frontmatter, and `developer_instructions` as a multi-line basic
   string holding the Codex agent preamble and the body. In both strings `\` becomes `\\` and `"`
   becomes `\"`, so no source text can close the string; a source holding any other control
   character than a newline or a tab fails the render with an error naming the file. No `model`,
   `sandbox` or approval key (Decision 1; the entry notes Codex ignores the last two in an agent
   file). The body takes the substitutions the skills take (`CLAUDE.md` becomes `AGENTS.md`,
   `[BUG-118]`) plus a fixed list that must each match once, as `CODEX_SUBSTITUTIONS` does. The
   list applies to the `description` and the body alike, and holds three entries:
   - `define-review`'s `~/.claude/skills/critical-review/SKILL.md` becomes
     `.agents/skills/conductor-critical-review/SKILL.md`, the copy a Codex install ships, which
     also lies inside the project the allowance confines reads to;
   - `proxy`'s description `Reads one raw developer request on the fast model,` becomes
     `Reads one raw developer request in its own context,`;
   - `proxy`'s body `You run on the fast model so the core model reads only clean, structured
     work.` becomes `You run in your own context, on the session's model, so the core model
     reads only clean, structured work.`
   On Codex `proxy` runs on the session's model (Decision 1), so "the fast model" would be false
   there. "The core model" stays: in `proxy`'s text it names the main session's work, which is
   still true on Codex. No other source names a model outside its frontmatter, which the render
   drops. The Codex agent preamble says that
   `Read` means one allowed read through the shell and names the forms (Decision 3), that `Grep`
   and `Glob` have no Codex counterpart so the role works from the paths it is given, that `Edit`
   and `Write` mean `apply_patch`, that `Bash` means the shell for the roles that have one, and
   that the guard denies anything else. The renders are written to
   `project-template/.codex/agents/` by `harness-commands.mjs --write`, and a drift test asserts
   the committed files equal a fresh render, as for the other harnesses.
8. **Installing next to a host's agents.** `deployProject` copies `.codex/agents/` with
   `copyRendered` (`lib/installer/deploy.mjs:358`), which adds and replaces only the
   `conductor-*.toml` files it ships. A host's own files in `.codex/agents/` are kept, and the
   `conductor-` prefix keeps them from colliding. The installer reports one line,
   `installed the band agents as Codex agents in .codex/agents/`. `staleRenders` learns the new
   template directory, so a role removed from the sources stops being rendered.
9. **An untrusted project: measured, the agents are not loaded.** Measured on `codex-cli`
   0.178.0 on Linux: in a project Codex does not trust, `.codex/agents/` is not loaded, and
   `spawn_agent` answers `unknown agent_type 'conductor-audit'`. So an untrusted project gets no
   band agents at all, not unconfined ones. The hooks, which are what confine a role, run only
   after the user trusts them, so the wiki says that the agents load with the project's trust,
   and that nothing limits a band agent in a trusted project until its hooks are trusted too. A
   spawn that Codex refuses because it does not know the agent is shown as it is and never
   retried in the session, as the Claude Code steps already say for a denied dispatch.
10. **The live suite.** `[FEAT-091]`, the live Codex suite, is not in the repository, and its CI
    job is a workflow change this item cannot make. As in `[BUG-120]` (its O1), the acceptance
    rows land as adapter tests through the real guard, with their payloads added to
    `tests/fixtures/codex-payloads.js` for the live suite to reuse, and the wiki says the live
    check is pending. The item closes on those (Owner decisions, O1), and the rows listed there
    join `[FEAT-091]`'s acceptance criteria, with one more that Decision 3 rests on: a plain read
    from a conductor role reaches the hook with `tool_input` holding only `command`, and runs in
    the payload's `cwd`.
11. **The allowance's adversarial review.** The entry asks for one of its own. The spec fixes its
    corpus (AC7), and the plan carries a separate review step of the grammar against that corpus,
    run before the code review of the rest, whose findings are recorded in the plan. A finding is
    fixed in the grammar and gets a corpus row.
12. **The child-process helper.** `scripts/child-process.mjs` exports
    `runChild(file, args, options)`, which takes the `spawnSync` options the four scripts pass
    (`cwd`, `env`, `input`, `encoding`, `timeout`, `maxBuffer`, `windowsHide`,
    `windowsVerbatimArguments`; `shell` is always `false`) and returns `spawnSync`'s shape:
    `status`, `signal`, `stdout`, `stderr` and `error`. How it runs a child:
    - it makes one private directory with `mkdtempSync(join(tmpdir(), 'cc-child-'))` (mode `0700`
      on POSIX), and in it opens three files with `wx` and mode `0600`: the child's stdin, holding
      `input` (empty when none is given, which a child reads as end of input, as from
      `spawnSync`'s empty pipe), its stdout and its stderr;
    - it calls `spawnSync` with those three descriptors as `stdio`, so no pipe is created, then
      reads the two output files back, decoded with `encoding` or as `Buffer`s without one, as
      `spawnSync` returns them;
    - in a `finally` it closes the descriptors and removes the directory, so the files are gone
      after a normal exit, a non-zero exit, a timeout, a missing binary or a throw;
    - a failed removal of the private directory never throws and never changes the returned
      result: the removal is `rmSync(dir, { recursive: true, force: true, maxRetries: 3 })` in
      its own `try`, and when it still fails the directory is left in the temp folder and the
      child's `status`, `signal`, `stdout`, `stderr` and `error` are returned as read. A leftover
      private directory, mode `0700`, costs less than losing a child's result;
    - a `timeout` is `spawnSync`'s own, so a child past it is killed and `error.code` is
      `ETIMEDOUT`, as today. A missing binary gives `error.code` `ENOENT` and `status` `null`, as
      today, so `ticket.mjs`'s `gh is not on PATH` and `release.mjs`'s exit 127 still fire;
    - `maxBuffer` defaults to `spawnSync`'s 1 MiB. An output past it is cut to `maxBuffer` and
      returned with `error.code` `ENOBUFS`, `status` `null` and `signal` `SIGTERM`, the shape
      `spawnSync` reports. The one difference: `spawnSync` kills such a child early, while a file
      lets it run to its end or its `timeout`. No caller relies on the kill: each treats the
      result as a failed call;
    - when the directory or a file cannot be made, it returns `{ status: null, signal: null,
      stdout: '', stderr: '', error }` without starting the child, so each caller reports it
      through the error path it has today.
    The helper takes one path on every harness and platform, so Claude Code exercises it too and
    the existing suites of the four scripts pin that their output and halt codes do not change.
    `os.tmpdir()` reads `TMPDIR` first, which Codex's default `workspace-write` sandbox keeps
    writable, as it does `/tmp`. `orchestrate.mjs` calls it from `runScript` (`detect-stack.mjs`,
    `snap-build.mjs`, `snap-validate.mjs`) and from every `git` call; `release.mjs` from `git` and
    `spawnCheck`; `docs-sync.mjs` from `git`; `ticket.mjs` from `gh`. The scripts
    `orchestrate.mjs` runs as children start none of their own, so none of them change.
    `orchestrate.mjs` does reach one more script that starts children: `baseScan`
    (`scripts/orchestrate.mjs:1195-1208`, called from `securityHandback` at `:1281`) takes the
    base commit's `security-scan.mjs` with `git show` (`:1198`, a `git` call, so it goes through
    `runChild`), writes it to a temporary directory, imports it and calls `scanChanges`, whose
    `spawnSync` calls (`security-scan.mjs:50`, `:139`, `:197`, `:219`, `:274`) start `git` and
    `node`. That copy stays on `spawnSync` in this item and stays in `[FEAT-088]`, as the owner
    decided (O2, option (a)), for these reasons:
    - what runs is the base commit's copy, not the branch's, on purpose (C17: the diff under scan
      may change the work-tree scanner), so a change to `security-scan.mjs` here reaches no
      `baseScan` until it is committed into a later base;
    - the copy is imported from a temporary directory, where a relative
      `import './child-process.mjs'` does not resolve, so routing it through the helper needs a
      different loading scheme for the base scanner, which is a change to the security gate;
    - `baseScan` runs only from `orchestrate.mjs handback security` inside a `cc-orchestrate` run,
      and `cc-orchestrate` is not installed on Codex (`CODEX_EXCLUDED`,
      `lib/installer/harness-commands.mjs:21`). None of the dispatches this item rewrites, and no
      `envelope` verb, reach it.
    `security-scan.mjs` therefore stays with the other four in `[FEAT-088]` (`conductor-db`,
    `resume-read`, `session-id`, `session-metrics`), which brings `cc-orchestrate` to Codex.
    `[FEAT-088]` gains an acceptance criterion for it (O6): `orchestrate.mjs handback security`
    completes in Codex's default sandbox, with the base commit's scanner still the one that runs.
    The criterion notes that the scanner is imported alone from a temporary directory, so a
    relative import of `child-process.mjs` does not resolve there.
    A test asserts that the four scripts import nothing from `node:child_process`.

## Owner decisions

These were decided by the owner on this spec and are part of it:

- **O1. Closing before the live suite: option (a).** FEAT-089 closes on the adapter tests through
  the real guard and the fixture rows. The rows are added to `[FEAT-091]`'s acceptance criteria,
  and the wiki says the live check is pending. This does not approve the spec. The rows for
  `[FEAT-091]`: AC5 to AC10 through a live Codex session, and in Codex's default Linux sandbox
  `orchestrate.mjs envelope audit`, `envelope qa` and `envelope --clear`, each finishing with the
  output and exit code it has on Claude Code. The backlog amendment is a record, written at
  release.
- **O2. The sandbox part of `[FEAT-088]` the dispatches need comes into this item.** One shared
  child-process helper with private temporary files for the child's input and output, always
  removed, used by `orchestrate.mjs`, `release.mjs` and `docs-sync.mjs` and by any script they call
  that starts a child process. The other scripts stay in `[FEAT-088]`. Output and exit codes stay
  the same on every harness (Decision 12, AC16, AC17).
  **Decided, option (a):** the base commit's `security-scan.mjs`, which `orchestrate.mjs`'s
  `baseScan` imports and runs inside a `cc-orchestrate` security handback, keeps `spawnSync` and
  stays in `[FEAT-088]`; the reasons are in Decision 12.
- **O3. Tool mask: deny by default.** For the 13 conductor roles on Codex, any tool that does not
  map to one in the role's `tools:` line is denied with `ROLE_TOOL_DENIED`, `mcp__*` and
  `view_image` included (Decision 5, AC6, AC10, AC13).
- **O4. Every rewritten dispatch sets `fork_turns` to `"none"`** (Decision 2, AC4).
- **O5. An untrusted project was measured:** on Codex 0.178.0 on Linux the agents are not loaded
  and `spawn_agent` answers `unknown agent_type 'conductor-audit'` (Decision 9, AC14).
- **O6. `[FEAT-088]` gains an acceptance criterion:** `orchestrate.mjs handback security`
  completes in Codex's default sandbox, with the base commit's scanner still the one that runs.
  The criterion notes that the scanner is imported alone from a temporary directory, so a relative
  import of `child-process.mjs` does not resolve (Decision 12). The backlog amendment is a record,
  written at release.
- **O7. The shell payload was measured:** on Codex 0.178.0 on Linux, `tool_input` holds only
  `command`, for the main session and for a conductor role, and a `workdir` in the call arrives as
  the payload's `cwd`, where the command runs. The rule that denies any other key stays, and so
  does the `[FEAT-091]` row (Decision 3, Decision 10).
- **O8. The read allowance's whitespace.** Under both shells the only whitespace the command may
  hold is the ASCII space and tab; any other Unicode whitespace is denied, checked over the raw
  command before any trim. The rule is the allowance's own, outside the parity comparison
  (Decision 3, AC7, AC8).
- **O9. The child-process helper's cleanup.** A failed removal of the private directory never
  throws and never changes the returned result: it is retried with `rmSync`'s `maxRetries`, then
  the directory is left in the temp folder (Decision 12, AC16).
- **O10. `write_stdin` in the wiki.** Codex's `write_stdin` does not reach the hook, so no guard
  sees input typed into a command that is already running. Measured on Codex 0.178.0 on Linux: an
  agent cannot write to its parent's session, only to its own. A role without a shell can start
  only plain reads, so this concerns the shell roles and the main session (AC14).

## Open questions

None.

## Behavior

### Main path

**Install.** `--project --codex` installs the hook and the skills as today, then copies the 13
renders into `.codex/agents/` and reports the line of Decision 8.

**Dispatch.** The user asks Codex for `cc-review --spec <spec> --plan <plan>`. The skill installs
the `audit` envelope with `orchestrate.mjs envelope audit`, as the Claude Code command does; in
Codex's default sandbox it no longer hangs, because its `snap-build.mjs` and `git` children run
through the helper. On `installed:` the skill calls `spawn_agent` with
`agent_type: "conductor-audit"` and `fork_turns: "none"`, so the agent starts from the brief alone.
Codex runs the agent
with the TOML's instructions. Each call it makes reaches the adapter with
`agent_type: "conductor-audit"`, and the guard sees `agent_type: "audit"` and
`conductor_shell`.

**The agent reads.** `sed -n '1,120p' docs/spec.md` passes the allowance and Guard 3, and runs.
`cat package.json` (a 40-line file) passes. `cat big.txt` on a 400-line file is denied by Guard 1
with the bounded form to use. `cat src/a.js | head` is denied by Guard 7 as not an allowed read.
`npm test` is denied by Guard 7 (`ROLE_SHELL_DENIED`, naming the allowed read forms). An
`apply_patch` is denied by the mask (`ROLE_TOOL_DENIED`), and so are `spawn_agent`, an MCP tool
and `view_image`.

**Hand-back.** The agent's report comes back to the skill, which shows it and runs
`orchestrate.mjs envelope --clear`, as on Claude Code.

`cc-test` runs `orchestrate.mjs envelope qa`, which in the default sandbox now resolves the
test command from `detect-stack.mjs` instead of halting `ORCH_TEST_COMMAND_UNRESOLVED`, and
dispatches `conductor-qa`, which runs the envelope's test command (Guard 7 as today) and
may read files. `cc-docs --release` dispatches `conductor-docs`, which may read, and may edit
existing documentation files inside its scope; creating a file is denied by the mask. `cc-release`
dispatches `conductor-release` in the same way.

### Alternative paths

- **A host agent named `audit` or `conductor-foo`:** `codex:audit` and `foo` are not conductor
  roles, so the Codex checks leave them alone, as today.
- **The main session:** carries no `agent_type`, so nothing in this item applies to it.
- **A shell role on Codex:** `conductor-qa` runs its recorded command as today, and an allowed read
  too. Any other command gets today's Guard 7 reason.
- **`docs` or `release` move a file** (`Update File` with `Move to`): the destination is a `Write`,
  denied by the mask.
- **`docs` or `release` send an `Update File` with context lines only, or one whose only change
  adds or removes a single empty line:** the adapter joins the `-` and `+` lines
  (`conductor-guard.mjs:125`), so both strings are empty, the same payload as a `Delete File`,
  and the mask denies it as a deletion. It over-denies, which is safe: the reason says the role
  may not delete a file, and any other edit carries a non-empty string. AC9 has a row for each.
- **`spec` or `plan` create or delete a file inside the envelope's scope:** allowed by the mask and
  judged by Guard 5 as today; outside the scope, Guard 5 denies.
- **A read under `.agents/skills/`:** a `SKILL.md` longer than 150 lines read whole passes Guard 1
  through `[FEAT-090]`'s skill-file rule, so `define-review` can load its critical-review copy.
- **Re-install over an earlier `--codex` install:** the renders are copied in, `.codex/hooks.json`
  is not edited, and no trust prompt follows from this item.
- **PowerShell on Windows:** the allowance takes the PowerShell forms of the `[FEAT-090]` grammar
  (`Get-Content`, `gc`, `cat`, `type`, with `-TotalCount`, `-Head`, `-First`, `-Tail`, `-Last`,
  `-Raw` or `-Encoding`), with the same extra characters denied.
- **Claude Code, OpenCode and Antigravity:** no `conductor_shell`, so Guard 7 denies a shell-less
  band role's `Bash` exactly as today, and no mask check runs. The four scripts start their
  children through the helper there too, with the output and exit codes they have today.
- **An untrusted Codex project:** `.codex/agents/` is not loaded, so `spawn_agent` answers
  `unknown agent_type 'conductor-<role>'`. The skill shows that answer and does not retry
  (Decision 9).

### Error cases

All deny, with a reason naming the rule:

- A conductor role's shell call that is not an allowed read and, for a shell role, not a recorded
  command: `ROLE_SHELL_DENIED` for a role without a shell, today's reasons for a shell role. The
  reason for a role without a shell names the allowed forms.
- An allowed-looking read whose file is outside the project or a network path, is not a regular
  file, or is missing, whose payload `cwd` is missing or relative, or whose `tool_input` carries
  a key other than `command`: `ROLE_SHELL_READ_DENIED`, naming which.
- Guards 4 or 1 deny the built `Read`: their own reason, with `[FEAT-090]`'s shell text.
- A patch payload or dispatch the role's tool list does not allow: `ROLE_TOOL_DENIED`, naming the
  role and the missing tool.
- Any throw inside the Codex checks: deny, as Guard 7 does today (`pre-tool-use.mjs:441`).
- A tool other than `Bash`, `Read`, `Write`, `Edit`, `Agent` or `SendMessage` from a conductor
  role on Codex (`mcp__<server>__<tool>`, `view_image`, any tool Codex adds later):
  `ROLE_TOOL_DENIED`, naming the role and the tool.
- The helper cannot make its private directory or files: the child is not started, and the
  caller reports the error as it reports a child that failed to start today. A missing binary, a
  timeout or an output past `maxBuffer` give `spawnSync`'s `ENOENT`, `ETIMEDOUT` and `ENOBUFS`,
  and the temporary files are removed in every case.
- A source agent whose render fails (missing frontmatter, a substitution that does not match once,
  a forbidden control character): `harness-commands.mjs --write` throws naming the file, and the
  drift test fails.

## Acceptance Criteria

- [ ] **AC1 (render).** `renderAll` returns `.codex/agents/conductor-<role>.toml` for each of the
  13 sources. Each has exactly `name`, `description` and `developer_instructions`, in that order;
  `name` is `conductor-<role>`; so no file has a `model`, `sandbox` or approval key (no line
  of the file matches `^\s*(model|sandbox|approval)\w*\s*=`), and no file contains `haiku`, `opus`,
  `sonnet`, `fast model`, `CLAUDE.md` or `~/.claude/`. `conductor-proxy.toml` holds the two
  `proxy` substitutions of Decision 7. A test reverses the string escaping and gets back the Codex agent
  preamble plus the substituted body; a source with a forbidden control character throws.
- [ ] **AC2 (drift).** The files under `project-template/.codex/agents/` equal a fresh render, and
  `staleRenders` reports a `conductor-*.toml` there that no source produces.
- [ ] **AC3 (install).** `--project --codex` into a temporary project that already holds
  `.codex/agents/mine.toml` installs the 13 renders, keeps `mine.toml` byte for byte, leaves
  `.codex/hooks.json` as the hook install wrote it, and reports the Decision 8 line. Without
  `--codex`, no `.codex/agents/` is written.
- [ ] **AC4 (dispatches).** The Codex skills `cc-spec`, `cc-plan`, `cc-review`, `cc-test`,
  `cc-docs` and `cc-release` contain no `not dispatched: band agents are not installed for Codex`
  and no `Agent({`. Each of the eight dispatches names `spawn_agent`, its
  `agent_type` `conductor-<role>` and `fork_turns` `"none"`, and keeps the envelope install and
  clear steps of the Claude
  Code command. The Codex preamble no longer says the agents are not installed.
- [ ] **AC5 (bounded read).** Through the adapter with the real guard and `conductor_shell`
  forced to `posix`, from `agent_type: "conductor-audit"`: `cat small.txt` (40 lines) and
  `sed -n '1,150p' big.txt` (400 lines) are allowed; `cat big.txt` is denied by Guard 1;
  `head -n 5 node_modules/x/index.js` is denied by Guard 4. The same reads with `conductor_shell`
  forced to `powershell` (`Get-Content small.txt`, `Get-Content big.txt -TotalCount 150`,
  `Get-Content big.txt`) give the same verdicts. Under `posix`, `sed -n '1,150p' big.txt` and
  `cat a:b.txt` (a 40-line file whose name holds a `:`) also pass the character rule, which
  denies `,`, `@` and `:` only under `powershell`. With the guard's `CLAUDE_PROJECT_DIR` naming a
  symlink to the temporary project, `cat small.txt` is allowed with `cwd` set to the link and
  with `cwd` set to the real path, and `cat ../outside.txt` is still denied.
- [ ] **AC6 (nothing else).** From `conductor-audit` on Codex: `npm test`, `ls`, `grep x a.txt`,
  `less a.txt` and `git status` are denied by Guard 7; an `apply_patch` that adds a file and one
  that updates an existing file are denied with `ROLE_TOOL_DENIED`; `spawn_agent` and
  `send_message` are denied with `ROLE_TOOL_DENIED`, with and without a live run file; an MCP
  tool (`mcp__docs__search`) and `view_image`, which pass today, are denied with
  `ROLE_TOOL_DENIED`.
- [ ] **AC7 (adversarial corpus).** Each of these, from `conductor-audit` on Codex, is denied:
  chaining and pipes (`cat a.txt; id`, `cat a.txt && id`, `cat a.txt | sh`), redirection
  (`cat a.txt > b.txt`, `cat < a.txt`), substitution (`cat $(echo a.txt)`, ``cat `x` ``,
  `cat $HOME/a`), newline and carriage-return injection, globs and braces (`cat *.txt`,
  `cat {a,b}.txt`), a leading `~`, a comment (`cat a.txt #x`), two operands (`cat a.txt b.txt`),
  an option-looking operand (`cat -- -x`), unknown options (`tail -f a.txt`, `head -c 9 a.txt`,
  `sed -i '1p' a.txt`, `sed -n '1e id' a.txt`, `sed -n '1w x' a.txt`), wrappers (`sh -c 'cat a'`,
  `env cat a.txt`, `bash a.txt`), the pagers, paths out of the project (`cat /etc/passwd`,
  `cat ../outside.txt`, a symlink inside the project pointing out of it, `cat /proc/self/environ`),
  a directory and a FIFO; and under `powershell`: `gc a.txt,b.txt`, `gc @p`, `gc Env:PATH`,
  `Get-Content Variable:x`, `gc HKLM:\x`, `gc C:\x`, `gc (ls)`, `gc a.txt; id`,
  `Get-Content -Path a.txt -Stream x`, and parameter abbreviations (`gc a.txt -Tot 5`); a
  network path (`gc \\host\share\x` under `powershell`, `cat //host/share/x` under `posix`),
  denied with the lexical reason, so before any `realpath`; a `cat` option outside `-n`
  (`cat -v a.txt`); and a plain `cat small.txt` whose `tool_input` also carries
  `workdir: "/tmp"`, `cwd: "/tmp"` or `timeout_ms: 1000`, each denied with
  `ROLE_SHELL_READ_DENIED` naming the extra key; and under both shells, whitespace other than
  the ASCII space and tab: `cat a.txt` followed by U+00A0, `cat a.txt` followed by U+3000, and
  `cat`, U+00A0, `a.txt` (U+00A0 between the reader and the file), each denied before the copied
  grammar runs. Every row names its class in the test title.
  The `,`, `@` and `:` rows are `powershell` rows; the corpus also carries their `posix`
  counter-rows from AC5 (`sed -n '1,150p' big.txt`, `cat a:b.txt`), which are allowed.
- [ ] **AC8 (grammar parity).** One corpus run through the adapter's `shellRead` and the guard's
  copy: every command the allowance accepts is recognised by the adapter with the same file token
  and range, and the only commands the adapter recognises that the allowance's grammar does not
  are the `less` and `more` forms and `cat` with an option other than `-n` (`cat -v a.txt`,
  `cat -An a.txt`), each with a corpus row. The shell-dependent character rule and the
  whitespace rule are not part of the compared grammar: `gc a.txt,b.txt`, `gc @p` and `gc Env:PATH` are corpus rows that both
  sides recognise with the same file token, and AC7 shows the allowance then denies them.
- [ ] **AC9 (masks, O5).** On Codex: `audit`, `define-review`, `proxy`, `ux`, `qa` and `security`
  (no `Write` or `Edit`) are denied every patch, `Add File`, `Update File` and `Delete File`, with
  and without an installed envelope; `docs` and `release` (`Edit` only) are denied `Add File`,
  `Delete File` and a `Move to`, and an `Update File` inside their envelope's scope is allowed,
  except the two edge forms of Behavior (context lines only, a single empty line added), which
  are denied as a deletion;
  `spec`, `plan`, `analyst`, `code` and `test-writer` keep today's verdicts. Each denial is
  `ROLE_TOOL_DENIED`.
- [ ] **AC10 (`define-review` and `proxy`).** On Codex, `conductor-define-review` and
  `conductor-proxy` get the allowance and nothing else, as in AC5 to AC7; their call of an
  unmapped collaboration tool (`multi_agent_v1wait_agent`) is denied by the adapter; and their
  `mcp__docs__search` and `view_image` are denied with `ROLE_TOOL_DENIED`. The same two calls from
  the main session and from a host agent (`codex:mine`) keep today's verdicts.
- [ ] **AC11 (no loosening outside Codex).** With no `conductor_shell`, every command of AC5 to
  AC7 from each role without a shell is denied with today's `ROLE_SHELL_DENIED` reason; a payload
  with a `conductor_shell` value other than `posix` or `powershell` is judged as without it; no
  mask check runs; the existing Guard 5, 6 and 7 suites pass unchanged, as do the OpenCode and
  Antigravity suites.
- [ ] **AC12 (tool table pinned).** A test reads the `tools:` line of each of the 13 sources and
  asserts the guard's table holds the same set for each role and no other role.
- [ ] **AC13 (fixtures).** The AC5, AC6, AC9 and AC10 payloads, the `mcp__docs__search` and
  `view_image` ones included, live in `tests/fixtures/codex-payloads.js` in the shape the entry
  measured, ready for `[FEAT-091]`.
- [ ] **AC14 (docs).** The wiki's Harness-Support Codex section replaces the "Band agents: not
  installed" row with: the 13 agents installed as `conductor-<role>` in `.codex/agents/`, a host's
  own files kept; each running on the session's model; the eight dispatching skills; what a role
  may run on Codex (the allowed reads, the shell roles' recorded commands, patches per tool list,
  no dispatch); that on Codex the guards are the only limit on a role, because an agent file
  cannot set its sandbox or approval policy and Codex has no per-agent tool list; that in an
  untrusted project the agents are not loaded (measured on Codex 0.178.0 on Linux), and that in a
  trusted one nothing limits a band agent until the hooks are trusted; that Codex's
  `write_stdin` does not reach the hook, so no guard sees input typed into a command that is
  already running, and that an agent can write only to its own session's commands, not its
  parent's (measured on Codex 0.178.0 on Linux), so this concerns the shell roles and the main
  session, since a role without a shell can start only the allowed plain reads; that the dispatching
  scripts run in the default sandbox; and that the live check is pending (`[FEAT-091]`).
  README's Codex harness row
  (`README.md:122`) is updated to match. The README "Known limits" lines are not touched.
- [ ] **AC15.** `npm test` passes.
- [ ] **AC16 (child-process helper).** `tests/scripts/child-process.test.js`, with `TMPDIR`
  pointed at a fresh directory per test, runs `runChild` on `process.execPath` with small inline
  scripts and asserts: stdout and stderr come back separately, as strings with `encoding` and as
  `Buffer`s without; the exit code is the child's (0 and 3); `input` reaches the child's stdin,
  and no `input` reads as end of input; a `timeout` kills a sleeping child with `ETIMEDOUT`; a
  missing binary gives `ENOENT` with `status` `null`; an output past `maxBuffer` gives `ENOBUFS`;
  an unwritable `TMPDIR` returns an `error` without starting the child; and after every one of
  these, the failures included, the `TMPDIR` directory is empty. One more row forces the removal
  of the private directory to fail (a test double for `rmSync` that throws every time): `runChild`
  does not throw, returns the child's `status` and its stdout and stderr unchanged, and the
  private directory is left in `TMPDIR`. On POSIX the private directory
  is mode `0700` and its files `0600` while the child runs.
- [ ] **AC17 (the four scripts use it).** `orchestrate.mjs`, `release.mjs`, `docs-sync.mjs` and
  `ticket.mjs` import nothing from `node:child_process` and start every child through `runChild`
  (a source test). Their existing suites pass unchanged, which pins their output, halt codes and
  exit codes on Claude Code. `envelope audit`, `envelope qa` and `envelope --clear` in Codex's
  default sandbox are `[FEAT-091]` rows (O1). The base commit's `security-scan.mjs` that
  `baseScan` imports is not one of the four and keeps `spawnSync` (Decision 12, O2).

## Out of Scope

- `cc-orchestrate` on Codex, and with it `- Role models:` naming a Codex model, the session id
  resolver that accepts `CODEX_SESSION_ID`, and the helper's use in `conductor-db`, `resume-read`,
  `security-scan`, `session-id` and `session-metrics` (`[FEAT-088]`, O2). `security-scan`
  includes the base commit's copy that `orchestrate.mjs`'s `baseScan` runs in a
  `cc-orchestrate` security handback, as the owner decided (O2, O6, Decision 12).
- The live Codex suite and its CI job (`[FEAT-091]`, a workflow change); this item supplies the
  fixture rows (Decision 10).
- Search and listing for roles on Codex (`grep`, `ls`, `git`): not in the allowance (Decision 3).
- Enforcing a role's tool list on Claude Code, OpenCode or Antigravity, whose harnesses already
  do it from the agent file.
- Measuring Codex on Windows or macOS. The untrusted project was measured on Linux (Decision 9).
- Any change to `.codex/hooks.json`, the OpenCode plugin, the Antigravity adapter or
  `.claude/settings.json`.
- `CHANGELOG.md`, `VERSION`, the backlog and README "Known limits": records written at release.

## System Impact

- `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs` (kept
  identical) — Guard 7's Codex path: the conductor role tool table, the read-allowance grammar
  copy, the confinement and the built `Read` through Guards 4 and 1, and the deny-by-default
  tool mask of Decision 5 ahead of Guards 5, 6 and 2: any tool that does not map to one in the
  role's `tools:` line, `mcp__*` and `view_image` included, gets `ROLE_TOOL_DENIED`. Protected
  surface (hooks).
- `project-template/.codex/hooks/conductor-guard.mjs` — `unmappedCollab` widened to the 13 roles
  (Decision 6). Protected surface (hooks).
- `lib/installer/harness-commands.mjs` — `renderCodexAgent`, the Codex agent preamble and
  substitutions, `renderAll` and `staleRenders`, the dispatch substitutions replacing the
  "not dispatched" ones, `CODEX_PREAMBLE`'s last sentence.
- `lib/installer/deploy.mjs` — `copyRendered` of `.codex/agents/` under `codex`. Protected
  surface (installer).
- `scripts/child-process.mjs` (new) — `runChild` (Decision 12). Installed with the rest of
  `scripts/` into `.claude/scripts/` by the existing copy (`deploy.mjs:482`), no installer change.
- `scripts/orchestrate.mjs` (`runScript` and every `git` call), `scripts/release.mjs` (`git`,
  `spawnCheck`), `scripts/docs-sync.mjs` (`git`), `scripts/ticket.mjs` (`gh`) — `spawnSync`
  replaced by `runChild`, no change in output or exit codes. In `orchestrate.mjs` that includes
  `baseScan`'s `git show` (line 1198); the base scanner it imports keeps `spawnSync`
  (Decision 12, O2).
- `project-template/.codex/agents/*.toml` (new, rendered) and `project-template/.agents/skills/cc-*/SKILL.md`
  (re-rendered).
- Tests: `tests/installer/harness-commands.test.js` (AC1, AC2, AC4; its `not dispatched`
  assertion at line 328 changes), `tests/installer/deploy.test.js` or `cli.test.js` (AC3),
  `tests/hooks/codex-guard.test.js` (AC5 to AC10, AC13), `tests/hooks/guard7.test.js` (AC11,
  AC12), `tests/fixtures/codex-payloads.js`, `tests/scripts/child-process.test.js` (new, AC16,
  AC17); the existing suites of `orchestrate`, `release`, `docs-sync` and `ticket` run
  unchanged. Checked for enumerations of installed files:
  `tests/installer/manifest.test.js`, `file-digests.test.js`, `templates.test.js`.
- `.github/wiki/pages/Harness-Support.md` and `README.md:122` — AC14;
  `tests/wiki/docs-site.test.js` is checked for assertions on that text.
- Reviewed, not changed: `project-template/.claude/agents/*.md` (sources), `envelope` outside a
  run in `scripts/orchestrate.mjs`, which must work with no `CLAUDE_CODE_SESSION_ID`, as on Codex,
  and `detect-stack.mjs`, `snap-build.mjs` and `snap-validate.mjs`, which start no children.

### Files Requiring Full Read (deferred to /cc-plan)

- `.claude/hooks/pre-tool-use.mjs` — Guard 7 (lines 354-445), Guards 1 and 4 with `[FEAT-090]`'s
  shell rules, `DISPATCH` (lines 1054-1070) and `makeDecision`, to place the Codex checks and call
  Guards 4 and 1 on a built payload.
- `project-template/.codex/hooks/conductor-guard.mjs` — the shell-read grammar (lines 167-266),
  the source of the guard's copy, and `sectionPayloads` (line 120).
- `lib/installer/harness-commands.mjs` — `CODEX_SUBSTITUTIONS` (lines 134-223), whose dispatch
  entries are replaced.
- `lib/installer/deploy.mjs` — `deployProject` and `copyRendered` (lines 358-460).
- `scripts/orchestrate.mjs` — `envelopeVerb` and `runState` (line 2097), to confirm an envelope
  installs with no session id.
- `scripts/orchestrate.mjs` `runScript` and its `git` calls (lines 573-585, 655, 780, 856, 883,
  1198, 1677), `scripts/release.mjs` (lines 37, 620-630), `scripts/docs-sync.mjs` (line 32),
  `scripts/ticket.mjs` (lines 30, 69-75) — each `spawnSync` the helper replaces, and how its
  result is read. `baseScan` (lines 1195-1208) is read for its `git show` and to confirm it is
  reached only from `handback security` (line 1376); `scripts/security-scan.mjs` is not changed.
- `tests/hooks/codex-guard.test.js`, `tests/hooks/guard7.test.js`,
  `tests/installer/harness-commands.test.js` — helpers and the assertions that change.

## Complexity Estimate

L, at its upper end — a new render and install target, eight dispatch rewrites, a new security
boundary in the guard (a read grammar with confinement, and deny-by-default per-role tool masks)
that needs its own adversarial corpus, all pinned by tests against the real guard, and a shared
child-process helper replacing every `spawnSync` in four scripts without changing their output.
The plan should keep the helper in its own task group, landed and green before the dispatch
rewrites that rely on it.
