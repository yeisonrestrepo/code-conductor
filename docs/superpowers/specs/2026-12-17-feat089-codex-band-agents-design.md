# FEAT-089: install the band agents on Codex

**Status:** Approved 2026-12-17 by the contributor (pre-approved for the Codex support set)

**Item:** `[FEAT-089]` (issue #505). Pillar 5: infrastructure, ecosystem and quality assurance. Blocked by #503
`[BUG-120]`; blocks #506 and #508.

## Problem

`--project --codex` installs no band agent. `cc-spec`, `cc-plan`, `cc-review` and `cc-test` print
`<role> not dispatched` and continue in the session; `cc-release <version>` and `cc-docs --release` stop. Codex does
load project agents from `.codex/agents/`, dispatches them by name and sends `agent_type: conductor-<role>` on every
hook call they make. Roles without a shell in their Claude Code tool list cannot read at all on Codex, because the
shell is Codex's only reader and Guard 7 denies it to them once #503 maps the role.

## Solution

1. **Render.** `renderCodexAgent` in `lib/installer/harness-commands.mjs` renders each of the 13
   `project-template/.claude/agents/*.md` into `project-template/.codex/agents/conductor-<role>.toml`:
   `name`, `description` (a TOML basic string, written with JSON escapes) and `developer_instructions` (a TOML
   multi-line literal string; a body holding `'''` throws). No `model`, sandbox or tool key: Codex lets a project
   agent set neither sandbox nor tools, and the Claude model names (`opus`, `haiku`) do not exist there, so each role
   inherits the session's model. The render is committed and covered by the existing drift test; `staleRenders`
   covers the new folder.
2. **Preamble.** Each agent body is prefixed by a Codex preamble chosen from its tool list: a role with `Bash` reads
   with its shell; a role without one is told it has no shell and given the read-only forms (item 4) verbatim; a role
   with `Write` or `Edit` is told those mean `apply_patch`. `.claude/` paths stay as they are, because today's
   `--codex` install writes `.claude/` (see Overlaps).
3. **Skills dispatch.** The Codex skill substitutions that printed `<role> not dispatched: band agents are not
   installed for Codex` are removed (cc-docs, cc-plan, cc-release, cc-review, cc-spec x3, cc-test x2). Every
   `` `Agent({ subagent_type: "<role>", ... })` `` in a shipped skill becomes
   ``the Codex agent `conductor-<role>` (spawn it with `agent_type` set to `conductor-<role>`)``, and the skill
   preamble says the same, because Codex tells its model to omit `agent_type` unless asked. The `envelope` verb runs
   unchanged on Codex: it needs no session id when no run file exists. The sentence about a run that `is live in this
   session` is dropped from cc-spec and cc-plan: Codex sets no `CLAUDE_CODE_SESSION_ID`, so no run is ever live there.
4. **Read-only grammar.** `project-template/.codex/hooks/conductor-read-only.mjs` exports `readOnlyCall(command)`:
   for exactly one accepted read it returns the guard call it stands for, else `null`. Accepted forms
   (`READ_ONLY_FORMS`, kept equal to `CODEX_READ_FORMS` by a test):
   `cat <file>` -> Read; `head -n <N> <file>` -> Read offset 1, limit N; `sed -n '<A>,<B>p' <file>` -> Read offset A,
   limit B-A+1; `grep [-rniwlcFE] <pattern> <path>` and `rg [-niwlcF] <pattern> <path>` -> Grep;
   `rg --files [<path>]` and `ls [-la] [<path>]` -> Glob. Words are split on spaces and tabs; a word is bare
   (`[A-Za-z0-9._/-]`) or wholly single-quoted, never mixed. Paths are relative, with no `..` segment, no leading `-`,
   no drive, glob or escape character. No `-R` (follows links), no `rg -z`/`--pre` (run programs), no `grep -f`,
   no option as operand, a search path is required (without one grep and rg read stdin). Pure, no I/O. Installed
   with `--codex` beside the adapter.
5. **Install.** `deployProject` with `codex` copies `.codex/agents/` (the host's own agents there are kept; ours carry
   the `conductor-` prefix) and the grammar. Without `--codex` nothing under `.codex/` is written; the Claude Code
   install is byte-identical.
6. **Wiki.** `Harness-Support.md`'s band-agent row says the agents are installed and that the guards are the only
   limit on a Codex role.

## What #503 must provide (the contract this branch relies on)

`.codex/hooks/conductor-guard.mjs` is #503's file and is not edited here. For roles to be enforced, #503's adapter must:

1. Map `agent_type: conductor-<role>` to `<role>` for every band role, and any other `agent_type` to a non-role
   (`codex:<name>`), before calling the unchanged guard. Roles: the 13 file names in `.claude/agents/`.
2. Map `apply_patch` to `Write`/`Edit` per file, `spawn_agent` to `Agent`, `send_message`/`followup_task` to
   `SendMessage`, and `ask` to `deny`.
3. For a shell call (`tool_name` `Bash`, with the command as one string in `tool_input.command`) from a role **not**
   in `code`, `qa`, `security`, `test-writer`: `import { readOnlyCall } from './conductor-read-only.mjs'`; when it
   returns a call, ask the guard about `{ ...payload, tool_name, tool_input }` from that call instead of the shell
   call (so Guards 1, 4 and 5 judge the read) and answer with its verdict; when it returns `null`, pass the shell call,
   which Guard 7 denies with `ROLE_SHELL_DENIED`. Only the Codex adapter does this, so Guard 7 does not loosen in
   Claude Code, OpenCode or Antigravity.

`tests/hooks/codex-band-roles.test.js` holds this contract as `it.fails` rows (a role runs another command, chains,
patches, reads `node_modules/`). They pass today because the adapter passes everything through; each starts failing
when #503 lands, and the fix is to make it a plain `it`.

## Acceptance Criteria

1. `--project --codex` installs 13 `.codex/agents/conductor-<role>.toml` and `.codex/hooks/conductor-read-only.mjs`;
   a host file in `.codex/agents/` survives; without `--codex` no `.codex/` is written.
2. Each render parses as the three TOML keys, is named after its file, has no model, and matches its committed copy.
3. No shipped Codex skill contains `band agents are not installed for Codex`, `Agent(` or `subagent_type`; the eight
   dispatching steps name `conductor-<role>` and its `agent_type`.
4. `readOnlyCall` accepts each documented form and rejects chaining, pipes, redirection, substitution, globs, double
   quotes, mixed quoting, absolute or `..` paths, options as operands, unknown flags and commands, and non-strings.
5. The Claude Code install, OpenCode and Antigravity renders are unchanged.

## Needs owner OK

- Model: inherit the session's model for every role, `proxy` included. A `- Role models:` line naming Codex models
  is not built here.
- The `it.fails` tripwire turns red in #503's CI if this lands first; #503 then flips the rows.
- Windows: Codex runs PowerShell there; `cat` and `ls` are aliases and `head`, `sed`, `grep` may be absent. The
  grammar stays POSIX; a PowerShell read form is #504's ground.
- Whether Codex loads `.codex/agents/` in an untrusted project is not measured.

## Overlaps

- #485 (`feat/issue-485-feat085-codex-runtime-dir`): a Codex-only install skips this `deployProject` path and
  rewrites `.claude/` paths. Whichever lands second must copy `.codex/agents/` and the grammar in
  `deployCodexProject` too, through its path transform, and `orchestrate.mjs`'s `findAgent` must find the role there.
- #499: edits the same wiki row; #511: the live suite should check that a dispatching skill names `agent_type`.
