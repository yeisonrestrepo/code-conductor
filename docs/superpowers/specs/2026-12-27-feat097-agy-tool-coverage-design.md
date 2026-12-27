# FEAT-097: the guard covers every Antigravity CLI tool, and read-only roles can search

Issue: #596 (part of epic #593, FEAT-100). Status: approved 2026-12-27 (the user asked for #596 end to end, without a stop at each approval).

## Problem

On Antigravity CLI (`agy`) the guard adapter knows six tools and blocks the rest. Three things follow:

- Ordinary editing breaks. On agy 1.6.4 the model overwrites with `write_file` `Overwrite`, appends with `Append`, and makes several changes with `edit_file` `Edits`. The adapter was measured on 1.5.15, does not know these arguments, and blocks each of those calls.
- Harmless tools are blocked: the step list, questions to the user, web search, timers, task status, MCP and the browser.
- Read-only roles cannot search. agy has no search tool, so `audit`, `proxy` and the others read files one at a time.

## Measurement (2026-12-27, agy 1.6.4, Windows 11, `gemini-4-carbon-medium`)

A hook that only records was installed in scratch projects. Rows marked "declared" come from the model's own listing of its tool declarations, not from a recorded call.

| Tool | Arguments | Source |
|---|---|---|
| `run_command` | plus `NotificationTimeoutSeconds` | declared |
| `read_file` | plus `ByteOffset`, `AudioOptions`, `DocumentOptions`, `ImageOptions`, `SpreadsheetOptions`, `VideoOptions` | declared |
| `write_file` | plus `Append`, `Overwrite` (recorded), `ArtifactMetadata` (declared) | both |
| `edit_file` | plus `Edits: [{ Target, Replacement }]` (recorded), `ArtifactMetadata` (declared) | both |
| `invoke_subagent` | plus `Model`, `Workspace`, both `inherit` by default | declared |
| `define_subagent` | `Name`, `Description`, `SystemPrompt` (recorded), `EnableMCPTools`, `EnableSubagentTools`, `EnableWriteTools` (declared) | both |
| `call_mcp_tool` | `ServerName`, `ToolName`, `Arguments` | recorded |
| `mcp_<server>_<tool>` | the MCP tool's own, plus `toolSummary`. `/browser` runs a `browser` subagent that calls `mcp_chrome_devtools_new_page` | recorded |
| `list_resources`, `read_resource` | `ServerName`; `ServerName`, `Uri` | declared |
| `manage_task` | `Action` (`list`, `status`, `kill`, `send_input`), `TaskId`, `Input` | `list` recorded |
| `manage_subagents` | `Action` (`list`, `kill`, `kill_all`), `ConversationIds` | `list` recorded |
| `schedule` | `Prompt`, `DurationSeconds` (recorded), `CronExpression`, `ExactTiming`, `IsDaemon`, `MaxIterations`, `TimerCondition` (declared) | both |
| `search_web`, `update_steps` | `query`, `domain`; `steps` | recorded, `domain` declared |
| `ask_question` | `questions` | declared |
| `run_workflow`, `swarm` | a Python script or its path; a swarm of workers | declared |

Two more facts:

- **A plugin agent's `tools:` list does not hold back MCP.** An agent declared with `read_file` alone also got `call_mcp_tool`, `list_resources`, `read_resource` and `manage_task`, and called an MCP tool of the project. A read-only role can therefore reach any MCP server the user configured.
- **`grep_search`, `find_by_name` and `list_dir` are gone in practice.** An agent that lists them starts without an error, but does not receive them.
- **A project plugin can ship an MCP server.** `mcp_config.json` in the plugin folder is loaded, the server starts with the plugin folder as its working directory, its name becomes `<plugin>_<server>`, and the plugin's agents can call it.

## Approaches for the search path

| | Approach | Trade-off |
|---|---|---|
| A | Declare agy's old search tools on the read-only agents | Nothing to build, but agy 1.6.4 drops them silently |
| B | Give read-only roles `run_command`, limited by the adapter to one search script | Puts a shell in roles whose contract is "No shell", and needs a parser for the command line of each shell |
| C | Ship a small read-only MCP server, `search`, in the plugin | Structured arguments and no shell. It adds one file, and agy asks the user to approve the MCP tool, as it does for every MCP tool |

**Chosen: C.** It keeps the read-only roles without a shell, and the adapter checks two names instead of a command line.

## Behavior

### What the adapter does with each tool

| Tool | Main conversation and host agents | Band agent (`conductor-*`) |
|---|---|---|
| `run_command`, `read_file` | As today; the new arguments do not change what runs or which file is read | As today |
| `write_file` | `Append: true` goes to the guard as `Edit`, since it keeps the content; anything else as `Write`, so Guard 2 still blocks an overwrite | Same, under Guard 5 |
| `edit_file` | `Edits` goes to the guard as one `Edit` on its path | Same, under Guard 5 |
| `invoke_subagent` | As today; `Model` and `Workspace` pass only as `inherit` | Blocked, as today |
| `define_subagent` | Goes to the guard as `Agent`. A `Name` that starts with `conductor-` is blocked: it would pass for a band role | Blocked |
| `call_mcp_tool`, `mcp_<server>_<tool>` | Goes to the guard as `mcp__<server>__<tool>` (or `mcp__<server>_<tool>`, since agy's joined name does not say where the server ends) with the tool's own arguments. Browser tools are this case: allowed | Blocked, except the search server's `grep` and `glob` |
| `list_resources`, `read_resource`, `search_web`, `ask_question`, `update_steps`, `schedule`, `manage_subagents` | Allowed: they touch no project file and run no command | Blocked |
| `manage_task` | `list`, `status`, `kill` allowed. `send_input` blocked: it types into a running process, which no guard can inspect | Same |
| `run_workflow`, `swarm` | Blocked, with the reason: a script or a worker does work under an agent the guard cannot identify | Blocked |
| Any other tool, or an unknown argument | Blocked, as today | Blocked |

Every call is still identified from the transcripts first, so an unidentified conversation blocks whatever the tool.

### The search server

`.agents/plugins/code-conductor/search.mjs`, zero dependencies, MCP over stdio, two read-only tools:

- `grep`: `pattern` (JavaScript regular expression), optional `path`, `glob`, `ignoreCase`. Returns `file:line:text`.
- `glob`: `pattern`, optional `path`. Returns paths.

Files come from `git ls-files` (tracked, plus untracked files that are not ignored), or from a directory walk when the project is not a git repository. `node_modules`, `.git` and the guard's flow log are always left out. `path` only filters that list, so nothing outside the project can be named. Links, binary files and files over 1 MiB are skipped. Results stop at 200 lines, lines are cut at 300 characters, and a runaway pattern is stopped after 5 seconds with an error (a limit per batch of files, so a slow machine does not trip it).

The band agents' preamble names the two tools for Grep and Glob.

### Error cases

- A bad pattern, an unknown tool or a missing argument: an MCP tool error with the reason; the server keeps running.
- The user does not approve the MCP tool: agy refuses the call and the role falls back to `read_file`, as today.

## Acceptance Criteria

- [x] 1. Each row of the behavior table has a test through the real adapter and the real guard, for the main conversation and for a band agent.
- [x] 2. `write_file` with `Append` on an existing file passes, with `Overwrite` on an existing file is blocked by Guard 2, and both obey Guard 5 and Guard 6.
- [x] 3. `edit_file` with `Edits` passes, and obeys Guard 5.
- [x] 4. A band agent cannot call an MCP tool other than the search server's, in either name form.
- [x] 5. An unknown tool and an unknown argument still block, naming it.
- [x] 6. The search server answers `initialize`, `tools/list` and `tools/call`; it never returns a `node_modules` path, an ignored file or anything outside the project, and survives a pattern with catastrophic backtracking.
- [x] 7. The installer ships the server and its `mcp_config.json`; each rendered agent names the two tools.
- [x] 8. Live on agy 1.6.4: a read-only role finds a word with the search server, and an `Append` and an `Edits` call pass the real guard.
- [x] 9. The Harness Support page and the README describe the new state.

## Out of Scope

- Guard warnings and Guard 2's question (#595), a Gemini model per role (#597), and agy tool names across the workflows and agent bodies (#598).
- `Workspace` `branch` and `share`: the subagent would work in a copy the envelope's scope was not written for.
- `generate_image`, `read_url_content` and other names seen in agy's binary but not offered in any measured session. They block as unknown.
- What an MCP tool does. As on Claude Code, the guard has no rule for MCP tools, so a server that writes files is not held by Guards 2 or 6.

## System Impact

`project-template/.agents/hooks/conductor-guard.mjs`, `project-template/.agents/plugins/code-conductor/` (two new files, 13 agents rendered again), `lib/installer/harness-commands.mjs`, and docs. The shared guard `.claude/hooks/pre-tool-use.mjs` does not change.

## Complexity Estimate

M: one adapter, one small server and the renders; the risk is in the band-agent rules, which the tests cover per tool.
