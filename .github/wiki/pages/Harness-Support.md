# Harness Support

code-conductor runs primarily inside Claude Code, and its guards, commands and band agents are also installed for three other harnesses, each behind its own installer flag. This page holds the per-harness status tables; the flags themselves are in the README's Install section.

## OpenCode

`--project --opencode` adds `.opencode/plugin/conductor-guard.js`, an [OpenCode](https://opencode.ai) plugin, plus a context plugin, the `cc-*` commands in `.opencode/command/` and the band agents in `.opencode/agent/`. It does not copy the guard: before each `bash`, `read`, `write`, `edit`, `multiedit`, patch or `task` call it sends the call to the project's own `.claude/hooks/pre-tool-use.mjs`, in the payload Claude Code sends, and blocks the call when the guard denies it. Read-only tools pass, and every other tool is blocked, because the guard cannot inspect it. A Claude Code install without the flag is unchanged.

This is part of `[FEAT-048]` (issue #97), and it covers enforcement, the commands, the band agents and the context hooks:

| On OpenCode | Status |
|---|---|
| Guards 1, 2, 3 and 4 | Enforced. Guard 2's "file already exists" question blocks the write, because a plugin cannot ask you; the model is told to edit instead |
| Guards 5, 6 and 7 (band roles, orchestrator run) | Enforced for subagents. The plugin asks OpenCode which agent runs the call's session, and sends it as `agent_type` with the `conductor-` prefix removed, under the root session's id. A call whose session it cannot identify is blocked |
| Guard warnings | Not shown |
| `patch`/`apply_patch`, `multiedit` | Sent to the guard; a patch is checked file by file, confined to the project, under a strict marker grammar |
| `bash` with an argument other than `command`, `description` or `timeout`, a working directory included | Blocked: the guard checks a command as if it runs in the project directory, so put any `cd` in the command itself |
| `task` | Sent to the guard as Claude Code's `Agent` call. Blocked with `task_id`, because a resumed session may run another agent than the one it records, and with an `@path` in the prompt, because OpenCode attaches that file without a tool call |
| `batch`, MCP and any other tool | Blocked: the guard cannot inspect them |
| `glob`, `grep`, `list`, `webfetch`, `websearch`, `codesearch` and other read-only tools | Allowed, as on Claude Code |
| `cc-*` commands | Installed in `.opencode/command/` and run as `/cc-spec`, `/cc-plan` and so on. They are rendered from the Claude Code commands by `lib/installer/harness-commands.mjs`, with one change: OpenCode runs every `` !`…` `` in a command in your shell, and attaches every `@path`, without a tool call the guard could see, so the render puts a space after each such `!` and `@`, and between `$ARGUMENTS` and an adjacent backtick, since OpenCode substitutes your arguments before its shell pass. A test fails if a rendered command still has a trigger, with or without sample arguments substituted. A complete `` !`…` `` you type in your own arguments still runs |
| Band agents | Installed in `.opencode/agent/` as subagents named `conductor-<role>`, such as `conductor-audit`, with the `proxy` agent as `conductor-proxy` (read, grep and glob only). The prefix keeps them from overriding OpenCode's built-in `plan` agent or your own. Each one denies every tool its Claude Code tool list does not name. It asks before each shell command or file edit, as Claude Code's permission prompt does, since `allow` in OpenCode would skip that prompt. `/cc-review --spec --plan` and the `--delegate` forms can dispatch them. `/cc-orchestrate` cannot start a run, because it needs `CLAUDE_CODE_SESSION_ID`. A subagent's calls go to the guard under the root session's id, as on Claude Code. Only a `conductor-<role>` agent is a band role to the guard: a subagent of your own, even one named `code`, `docs` or `qa`, reaches it as `opencode:<name>` |
| Verbosity and context hooks | Installed as a second plugin, `.opencode/plugin/conductor-context.js`. On each of your prompts it runs the project's unchanged `verbosity-remind.sh` and `context-guard.sh`, on Windows with Git for Windows' bash, and adds their output to the message as a part only the model sees. A subagent's prompt gets nothing, as on Claude Code. It fails open: a missing hook or bash adds nothing. OpenCode's compaction does not reset the turn counter; a new session does. OpenCode reads `CLAUDE.md` when there is no `AGENTS.md`, and loads `.claude/skills` when a project ships one — this template ships none; the installer puts the conductor skills at `~/.claude/skills/` |

The plugin needs `node` on `PATH`. If the guard cannot run, the call is blocked and the reason names the guard's path. Checked against OpenCode 1.18.33 during the proof of concept, and against 1.19.6 for the commands, the band agents and the context plugin. Two copies follow OpenCode 1.19.6 and are re-checked whenever the supported version moves: the `@path` regex in `conductor-guard.js` and the render test, and the part id shape in `conductor-context.js`.

## Antigravity CLI

`--project --antigravity` adds `.agents/hooks/conductor-guard.mjs` and merges one `PreToolUse` entry (`node hooks/conductor-guard.mjs`) into `.agents/hooks.json`, keeping any entries already there. Google's [Antigravity CLI](https://antigravity.google) (`agy`) runs the adapter before every tool call; the adapter maps `run_command` to `Bash`, `read_file` to `Read` (with `StartLine`/`EndLine` as offset and limit), `write_file` to `Write` (or `Edit` when it only appends) and `edit_file` to `Edit`, runs the project's own `.claude/hooks/pre-tool-use.mjs`, and replies `{"decision":"deny"}` when the guard denies or asks. Only the `agy` CLI is covered, not the Antigravity IDE or app.

| On Antigravity CLI | Status |
|---|---|
| Guards 1, 2, 3 and 4 | Enforced. Where Guard 2 would ask you before replacing a file, it blocks the write and the agent asks you to rename or delete that file yourself, in your editor or your own terminal. After that, the same write goes through once, because the file is no longer there. A subagent is told to report to the agent that dispatched it instead. The adapter does not use agy's own question (`force_ask`): on agy 1.6.4 `--dangerously-skip-permissions` answers it without you, and the hook cannot tell that this mode is on |
| Guards 5, 6 and 7 (band roles, orchestrator run) | Enforced. `/cc-orchestrate` binds a run to the agy conversation that started it, through `ANTIGRAVITY_ROOT_CONVERSATION_ID`, which agy sets in every `run_command` shell (measured on agy 1.5.20; Google does not document it). If agy was opened from a Claude Code or Codex terminal, that session's variable is inherited: `start` and `resume` refuse with `ORCH_SESSION_ID_CONFLICT` and write nothing. Unset `CLAUDE_CODE_SESSION_ID` or `CODEX_SESSION_ID` in that terminal, restart agy and try again. agy does not tell the hook which agent made a call, so the adapter works it out from agy's transcripts. A subagent's transcript opens with its parent's message, and the parent's transcript holds the `invoke_subagent` call with the subagent's `TypeName` and prompt. The calls of the main conversation carry its id as the session id. A band agent's calls carry its role and the root conversation's id. A call with no conversation id, a transcript that does not read this way, or a prompt that two different agents were dispatched with, blocks the call. The prompt must match byte for byte, so if agy ever reshapes it on delivery, the subagent's calls block. Only a `conductor-` name is a band role; a host agent named `docs` is not. This was measured on agy 1.5.18; the format is not documented by Google |
| A tool the adapter knows, with an argument it does not | Blocked, naming the argument. The tools and arguments are those of agy 1.6.4. If a later agy adds an argument, the calls that carry it block until the adapter learns it |
| `invoke_subagent` and `send_message` | `invoke_subagent` goes to the guard as `Agent`; its `Model` and `Workspace` pass only as `inherit`. A subagent's `send_message` to its own parent is its report, and is allowed without running the guard. Any other `send_message` goes to the guard as `SendMessage`, so Guard 6 denies a band agent dispatching or messaging during a run |
| `define_subagent` | Goes to the guard as `Agent`. A name that starts with `conductor-` is blocked, because it would pass for a band agent |
| MCP and browser tools | `call_mcp_tool` goes to the guard as `mcp__<server>__<tool>`, and a tool agy loads up front, `mcp_<server>_<tool>`, as `mcp__<server>_<tool>`. `/browser` uses the second form (`mcp_chrome_devtools_*`). They are allowed: as on Claude Code, no guard has a rule for an MCP tool, so one that writes files is not held by Guards 2 or 6. A band agent may call only the search server below |
| `search_web`, `ask_question`, `update_steps`, `schedule`, `manage_subagents`, `list_resources`, `read_resource` | Allowed, except to a band agent |
| `manage_task` | `list`, `status` and `kill` are allowed. `send_input` is blocked: it types into a running process, where no guard can read it |
| `run_workflow` and `swarm` | Blocked: a workflow script runs agents and commands the guard never sees, and a swarm's workers are not started with `invoke_subagent`, so the guard cannot tell which agent each one is |
| Any other tool, such as one a later agy adds | Blocked until the adapter maps it |
| Guard warnings | Shown to the model, which is told to pass them on to you. agy drops the reason of a call it allows, so after a round that wrote a file `conductor-context.mjs` runs the guard again on one of its calls and injects the warning as a system message before the next model call, once while it is still in the recent part of the transcript. If the write was blocked, the warning is in the block's reason. Text that comes from a file name or the run file is escaped and cut at 1000 characters. It fails open: if the adapter cannot read the transcript, no warning is shown |
| Context injection (verbosity line, context-guard turn warning) | Injected once per prompt. agy runs no `UserPromptSubmit` hook from `hooks.json`, so a flat `PreInvocation` entry runs `.agents/hooks/conductor-context.mjs` before each model call. Only on the first call of your turn (`invocationNum` 0) does it run the project's unchanged `verbosity-remind.sh` and `context-guard.sh` (Git for Windows' bash on Windows), with the conversation id as the session id. It then injects their output as one system message. Tool rounds run neither hook, so the turn counter counts prompts. Each injected message stays in the conversation. It fails open: a missing hook or bash adds nothing |
| `cc-*` commands | Installed as workflows in `.agents/workflows/`; run them as `/cc-spec`, `/cc-plan` and so on. They are rendered from the Claude Code commands by `lib/installer/harness-commands.mjs`, and name agy's own tools: a dispatch is an `invoke_subagent` with `TypeName` `conductor-<role>`, and a search is the `grep` or `glob` tool described under *Search* below. A test fails if a rendered file still names a Claude Code tool, agent or skill. `/cc-metrics` counts Claude Code sessions only: its reader has no agy mode |
| Skills | `conductor-critical-review` and `conductor-code-simplifier` are installed in `.agents/skills/`, where agy reads project skills; the workflows load them. The superpowers skills the Claude Code commands use are not needed: each workflow holds those steps itself |
| Band agents | Installed as the agents of a project plugin, `.agents/plugins/code-conductor/`. agy loads a plugin found there with no install step, but loads no agent file outside a plugin. Each agent is named `conductor-<role>` and is dispatched with `invoke_subagent`. They are rendered from the Claude Code agents by `lib/installer/harness-commands.mjs`, with agy's tool names, in the tool list and in the text: Read becomes `read_file`, Write becomes `write_file`, Edit becomes `edit_file`, Bash becomes `run_command`, and Grep and Glob become the search server's `grep` and `glob`. agy gives a plugin's agents the project's MCP servers whatever their tool list says, so the adapter, not the list, closes those to a band agent. |
| Model per role | Each agent file sets a model tier, and agy picks the Gemini model for it: `flash` for `proxy` and `qa`, `inherit` (the model of the conversation that dispatches it) for `docs` and `release`, and `pro` for the rest. A `- Role models:` line in `CLAUDE.md` has no effect here. To change a tier, see [Choosing a role's model on Antigravity CLI](#choosing-a-roles-model-on-antigravity-cli) |
| Search | agy has no search tool, so the plugin ships one: `search.mjs`, an MCP server with two read-only tools, `grep` and `glob`, which agy names `code-conductor_search`. It lists files with `git ls-files` (or walks the folder outside a git repository), so it returns no ignored file, nothing under `node_modules` and nothing outside the project. It stops at 200 results, and stops a pattern that runs away. agy asks you to approve it, as it does for any MCP tool; if you do not, the role reads files with `read_file` |

### Choosing a role's model on Antigravity CLI

Set the tier of any role in the project's `.claude/conductor.json`, then run the installer again with `--project --antigravity`:

```json
{ "antigravity": { "roleModels": { "qa": "pro", "code": "inherit" } } }
```

- The values are `flash_lite`, `flash`, `pro` and `inherit`. agy 1.6.4 takes no other value in an agent file: it skips an agent whose file names a full model id, such as one listed by `agy models`.
- The installer checks the file first. If a role or a value is unknown, or the file is not valid JSON, it names the problem, exits with code 1 and writes nothing.
- Every later install applies the file again. To go back to a default, remove the role and run the installer again.
- To run every role on the conversation's model, set each one to `inherit`.

### How it was checked

The adapter needs `node` on `PATH`. If the guard cannot run, crashes or prints something that is not JSON, the call is blocked. Checked live against agy 1.5.15: `cat *.log` was denied by Guard 3, a read under `node_modules/` by Guard 4, and `echo ok` ran. Checked live against agy 1.6.4: `conductor-audit` found a word with the search server and was denied another MCP server; an `Append` and a call with several `Edits` ran; an `Overwrite` was stopped by Guard 2; the model quoted a stale-run warning, and Guard 2's reason with the step for you. The context adapter was checked live against agy 1.5.18: the model followed the injected verbosity line, and `invocationNum` was 0 again on the second prompt of a conversation.

The adapter can only block a call when it gets to answer. It stops waiting for the guard after 20 seconds and blocks the call, well before the 60 second `timeout` its entry sets in `.agents/hooks.json` and the 30 seconds agy applies to an entry without one. An older install gets both values when you run the installer again; any other entry in that file is kept as it is. agy itself allows a call when a project hook fails, so these cases still **fail open**: `node` is not on the `PATH` agy runs with or is too old to run the adapter, the adapter's file is missing, or the adapter crashes or passes its `timeout` before it answers. agy writes the failure to its log and does not stop. Checked live against agy 1.6.4 with a guard that never answers in time: the command ran with the earlier values and was blocked with these. It was also blocked in a project opened through a Windows junction, where the earlier adapter never ran the guard (nor the context hooks).

## Codex CLI

[Codex CLI](https://github.com/openai/codex) has partial support. The guards, the `cc-*` commands, the band agents and the context hooks are installed for it; [Known limits on Codex](#known-limits-on-codex) lists what is not enforced or not tested yet.

### Install for Codex

| You use | Flags | Result |
|---|---|---|
| Codex only | `--project --codex` | Code goes to `.codex/`, project memory to `.conductor/memory/`. Nothing is written under `.claude/` or `~/.claude/` (`[FEAT-085]`) |
| Codex and Claude Code | `--project --codex --claude` | The normal Claude Code install plus the Codex files. Both agents share the guard, scripts and memory in `.claude/` |
| Codex and OpenCode or Antigravity | `--project --codex` with `--opencode` or `--antigravity` | As the row above, because those two run the guard from `.claude/` |

```bash
npx @yeison.restrepo.r/code-conductor@latest --project --codex
```

**Then approve the hooks by hand.** Open `codex` in the project, trust the project when it asks, run `/hooks` and approve them. Until you do, no guard runs. In a project you do not trust, Codex also finds no band agents. On Windows, Codex may also need a [sandbox setting](#windows) before it can run commands. Codex asks again after every change to `.codex/hooks.json`, and the installer tells you when it changed that file. The hooks need `node` on `PATH`, and bash (on Windows, Git for Windows) for the context lines.

**What the installer asks.** Two offers of third-party code. When you install both agents, one answer covers both:

| Offer | When | Default | Without a terminal | Where it writes for Codex |
|---|---|---|---|---|
| superpowers plugin | Always | No | Only with `--with-plugins` | Codex's home folder (`$CODEX_HOME`, by default `~/.codex`), through `codex plugin add superpowers@openai-curated-remote`. That catalog needs a ChatGPT login |
| Frontend design skills | `frontend` and `fullstack` projects | Yes | Only with `--with-frontend-skills` | `.agents/skills/`, plus Impeccable's engine in `~/.impeccable/bin`. Impeccable also adds a hook to `.codex/hooks.json`, so approve `/hooks` again |

On a Codex-only install, the installer itself writes nothing to your home folder; only an offer you accept does. The `cc-*` skills work without superpowers: they do those steps in the session.

**Moving from an earlier `--codex` install.** Before `[FEAT-085]`, `--codex` always installed Claude Code too; add `--claude` to keep that. Without it, the next run switches the project to the Codex-only layout: `.claude/` is kept, its memory files are copied to their new places unless a file is already there, and the installer lists what Codex no longer uses. A memory file of your own that git ignores is not copied, and neither are subfolders. The installer names what it left behind: move it yourself before you remove `.claude/`. `personal.md` is copied and stays ignored. `project.md` is copied too; if git ignored it, a warning says that git can see the copy. The copy goes one way: if you add `--claude` to a Codex-only install later, copy what you need from `.conductor/memory/` to `.claude/memory/` yourself. If it warns about a `.conductor/` line of your own in `.gitignore`, change that line to `.conductor/*` and move it above the installer's block. Below the block it still hides the project memory from git.

### Where the files live

| What | Codex only | With `--claude` |
|---|---|---|
| Project rules | `AGENTS.md` | the same |
| Hook entries and Codex adapters | `.codex/hooks.json`, `.codex/hooks/` | the same |
| Guard and shell hooks | `.codex/hooks/` | `.claude/hooks/` |
| Scripts | `.codex/scripts/` | `.claude/scripts/` |
| `cc-*` commands and two skills | `.agents/skills/` | the same |
| Band agents | `.codex/agents/conductor-<role>.toml` | the same |
| Project memory, run files | `.conductor/memory/` | `.claude/memory/` |
| Hook logs (the hook log, the flow log) | `.codex/logs/` | `~/.claude/logs/`, `.claude/.flow-events.jsonl` |
| Guard 3 allowlist | `.codex/bash-scan-allowlist.txt` | `.claude/memory/bash-scan-allowlist.txt` |

Other wiki pages name the `.claude/` paths; on a Codex-only install read them through this table. Commit `AGENTS.md`, `.gitignore`, `.agents/`, `.codex/` and `.conductor/memory/`. The installer's `.gitignore` block keeps the run files, `personal.md`, the session snapshots and `*.tmp` in that folder out of git; `project.md` and the other files there are visible. The block also keeps `.codex/logs/` out of git.

A `CLAUDE.md` already in the project is kept. Its filled fields are copied to `AGENTS.md`, and it gains an `@AGENTS.md` import so Claude Code reads the same rules (`[BUG-118]`). Agent files of your own in `.codex/agents/` are kept too.

### What works

The guards and the context lines need the hooks approved first.

| On Codex CLI | Status |
|---|---|
| Guard 1 (large reads) and Guard 4 (`node_modules`) | Codex reads files through the shell, so they judge a plain shell read of **one named file**: `cat`, `less`, `more`, `head`, `tail` and `sed -n 'A,Bp'`, or PowerShell's `Get-Content`, `gc`, `cat` and `type`. A range over 150 lines counts as a whole-file read. A skill's `SKILL.md` may be read whole. A pipe, a variable, a glob or several files leave the command to Guard 3 alone |
| Guard 2 (overwrites) | Enforced on `apply_patch`, file by file. Blocked: adding a file that exists or moving onto one, a path that is absolute or outside the project, a patch that does not parse, and a patch with more than 100 file sections |
| Guard 3 (mass dumps) | Enforced on every new shell command, with extra checks for PowerShell on Windows. A denial names that shell's bounded commands. It also blocks a command that opens an interactive shell or interpreter with no script, no inline command and no input of its own (`sh`, `bash -i`, `python`, `node`, `pwsh`, `cmd`), since what is typed into it later reaches no hook. See [Guards Reference](Guards-Reference) |
| Guards 5, 6 and 7 (band roles, orchestrator run) | `spawn_agent` and Codex's message tools are judged as `Agent` and `SendMessage`. Only a `conductor-<role>` agent is a band role to the guard; an agent of your own named `docs` or `qa` is not |
| `cc-*` commands | All 18, as skills: ask Codex to use `cc-spec`, `cc-plan` and so on. `cc-metrics` reads Codex's own session files and reports only the sessions started inside the project |
| `cc-orchestrate` | Installed (`[FEAT-088]`). See [Running cc-orchestrate on Codex](#running-cc-orchestrate-on-codex) |
| Band agents | Installed with no model of their own, so each one uses the session's model. `cc-spec`, `cc-plan --delegate`, `cc-review --spec --plan`, `cc-test`, `cc-docs --release`, `cc-release <version>` and `cc-orchestrate` dispatch them by name with `spawn_agent`, so these steps need a trusted project. A band agent also receives the project's `AGENTS.md` |
| Skills | `conductor-critical-review` and `conductor-code-simplifier`. The other three bundled skills are not installed for Codex |
| Context lines | The verbosity line and the turn warning are added to your prompts. If bash is missing or a hook fails, nothing is added and the prompt goes on |
| Turn counter | Reset after Codex compacts the conversation (`PostCompact`, `[FEAT-087]`) |

If the guard cannot run or its answer cannot be read, the call is blocked. Codex may be started from the project root or any folder inside it.

**What a band agent may do.** Codex has no tool list or sandbox per agent, so the guards are the only limit on a `conductor-<role>` agent:

- Read one file at a time through the shell, inside the project and with a plain command, judged by Guards 1 and 4. On Windows, a role without a shell quotes file names only with double quotes, uses `type` only without options and with `\` in the path, and cannot read a name with `~` followed by a digit.
- Run the commands recorded for it, only as `code`, `qa`, `security` or `test-writer`.
- Change files only when its Claude Code tool list has `Edit` or `Write`; create, move or delete them only with `Write`.
- Nothing else: no other agent, no message to one, no MCP tool and no image viewer.

### Running cc-orchestrate on Codex

- The project must be trusted: without trust Codex offers no band agents to dispatch.
- The sandbox must let commands write to the temp folder. If your Codex config excludes it, `start` fails with `ORCH_TEST_COMMAND_UNRESOLVED` (`EPERM`).
- A run belongs to the Codex session that started it (`CODEX_SESSION_ID`). If `CLAUDE_CODE_SESSION_ID` is also set and differs, as when you open one agent from the other's terminal, `start` and `resume` refuse with `ORCH_SESSION_ID_CONFLICT` and write nothing. In that terminal, unset the one that does not belong to the agent you are using (`CLAUDE_CODE_SESSION_ID` in Codex, `CODEX_SESSION_ID` in Claude Code), restart the agent and try again.
- No step of a run commits. A commit you ask for, `--ticket` and the ticket write-back need your approval in the default sandbox, where `.git` is read-only and the network is off. If approvals are off or you refuse, the skill stops there.
- `start` records the dependency scan as not covered when Codex reports that the network is off.
- A `- Role models:` line has no effect: every role runs on the session's model.
- After you update an installed project, commit the scripts folder before the next `start`. The security check runs the scanner from the base commit.

### Windows

Codex runs PowerShell on Windows, so the guards judge PowerShell commands there. Measured for `[FEAT-091]` on Windows with `codex-cli` 0.172.0 and 0.178.0:

- With `sandbox_mode = "workspace-write"` alone, Codex fell back to a read-only sandbox and rejected every command "by policy". Choosing a Windows sandbox in Codex's `config.toml` fixed it:

  ```toml
  sandbox_mode = "workspace-write"

  [windows]
  sandbox = "unelevated"
  ```

- On GitHub's `windows-latest` runner, that sandbox then refused every command with "cannot enforce split writable root sets directly". Leaving the project as the only writable folder fixed it. A local machine did not need this:

  ```toml
  [sandbox_workspace_write]
  exclude_tmpdir_env_var = true
  exclude_slash_tmp = true
  ```

  This also takes the temp folder away from `cc-orchestrate`, whose `start` then fails. Use it only if you need it.

`unelevated` is the only Windows sandbox tried here. [Codex's Windows guide](https://developers.openai.com/codex/windows) prefers `mxc` or `elevated` where your machine allows them, because `unelevated` isolates the network less.

### What has been checked

- **In the real Codex CLI.** The `Codex live` workflow runs on Ubuntu and Windows, with Codex pinned at 0.178.0 and a weekly run on the latest version. It installs the packed code-conductor with `--project --codex`, the Codex-only layout, and a scripted stand-in plays the model. The layout shared with Claude Code passed the same checks before `--codex` alone became Codex-only. It checks that `cat *.log` is denied from the root and from a subfolder, that `echo ok` runs, that the verbosity line reaches the model, that a patch applies, and that a subagent's call reaches the hook. It also dispatches `conductor-audit` by name, and checks that the agent gets its own instructions and that Guard 7 denies it a shell command. It skips the `/hooks` approval with a Codex flag, on its own temporary project only.
- **The guard rows, in the same workflow** (`[FEAT-092]`). The sample calls of the adapter tests are made again by the real Codex CLI, the POSIX ones on Ubuntu and the PowerShell ones on Windows:
  - denials by Guards 1, 2, 3, 4, 5 and 7, and Guard 3 under the `lean` profile in the layout shared with Claude Code;
  - what each band agent may read and change, with every row of the adversarial list of read commands;
  - an agent dispatch, a message, an MCP call and an image view, blocked for a band agent;
  - attempts to write in `.codex/logs/`, to rename it inside `.codex/` and to add a link in it, which failed. The hooks' own log writes left the hash that their approval is bound to as it was.
- **`orchestrate.mjs` in the default sandbox, on Ubuntu only.** `envelope audit`, `envelope qa` and `envelope --clear` answer as they do outside Codex. A run starts, installs a role, dispatches it and ends, and Guard 6 blocks a write by the main session while it is live.
- **By hand in the real Codex CLI** (0.178.0, inside the `workspace-write` sandbox, on Windows and on Linux in WSL2). `cc-orchestrate`'s `start`, the install of one role, its dispatch, its hand-back and `end --abandon` succeeded. The model was scripted, so this proves the mechanics, not a full run by a real model.
- **With sample calls through the real guard, not in a live session.** The rest of the guard behavior above.

### Known limits on Codex

Limits that come from Codex. Its documentation was read again on 2026-12-18, when the latest release was 0.179.0:

- **Trusting the hooks is manual.** Without it nothing is enforced, and a change to `.codex/hooks.json` switches the changed hooks off until you approve them. Codex loads `.codex/hooks.json` and `.codex/agents/` only in a project you trust.
- **Some tools never reach the hooks.** Hosted tools such as web search are outside them. Text sent to a command that is already running (`write_stdin`) is not checked again. Guard 3 narrows this gap and does not close it: it blocks a command that opens an interactive shell or interpreter, but these still accept later input: programs with their own way to run commands (`psql`, `vim`, a debugger, `ssh`, `su`, `script`, `tmux`), an interpreter outside the check's list, a pipe or substitution whose source passes on later input (`cat | sh`), a wrapper the check does not read (`setsid`, `stdbuf`, `busybox`, `doas`, `xargs`), `sudo -s` and `sudo -i` with no command, and a command word or redirect target built from an expansion (`$SHELL`).
- **Hooks are a guardrail, not a security boundary.** Codex's [hooks documentation](https://developers.openai.com/codex/hooks) says so, and this project says the same about its guards.
- **A hook cannot ask you.** Where a guard would ask in Claude Code, Codex blocks the call. This includes the `lean` profile.
- **No sandbox per agent.** Subagents inherit the main session's sandbox and approvals.
- **Commits need approval.** `.git` is read-only in the default sandbox.
- **No custom status line.** Ask for `cc-flow` to see the same information.
- **Node child processes on Linux and WSL.** With the network off, Codex's sandbox can break a Node process that reads a child's output through a pipe ([openai/codex#64509](https://github.com/openai/codex/issues/64509), still open). The bundled scripts use files instead; your own Node tools, test runners included, can still fail there.

Limits of this project's support:

- **Not run in a live Codex session yet:** a whole `cc-orchestrate` run by a real model, and the counter reset after a real compaction. On Windows, Guard 6 and the `envelope` commands have not run in the workflow. macOS has not been measured.
- **Guard warnings are not tested.** The adapter passes a warning on to Codex, except for a patch of several files; whether Codex shows it has not been checked.
- **MCP tools in the main session are not inspected.** They pass; for a band agent they are blocked.
- **With `--claude`, the guard sits in `.claude/`**, a folder the agent can edit. On a Codex-only install it sits in `.codex/`, which Codex's sandbox protects by default ([openai/codex#19846](https://github.com/openai/codex/pull/19846)); this was not tested here.
- **The hook logs rely on Codex's sandbox.** On a Codex-only install the hooks run outside the sandbox and write their logs in `.codex/logs/`, which the sandbox keeps read-only for the agent (`[BUG-127]`). With the sandbox turned off (`danger-full-access`, or a command approved to run unsandboxed) the agent can write anywhere, `.codex/` included, and this protection does not apply. Logs of an earlier install stay in `.conductor/`; remove them yourself.
- **A Codex-only install does not apply `--verbosity` and does not record `--profile`.** The profile picks the text of `AGENTS.md`; the guards stay `strict`.
