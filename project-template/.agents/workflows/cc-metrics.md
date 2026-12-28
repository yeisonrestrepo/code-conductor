---
description: "(Conductor) Report token and time spend from local session logs, with recommendations"
---

> code-conductor: `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the command. Read a file with read_file (StartLine and EndLine give a line range), create one with write_file, change one with edit_file, and run a shell command with run_command. `grep` and `glob` are the tools of an MCP server: use call_mcp_tool with ServerName code-conductor_search and ToolName grep or glob. That server skips files git ignores; for one of those, or if you cannot call it, run one search limited to the files you need with run_command. A code-conductor agent this command names, such as audit, is the Antigravity subagent conductor-audit: dispatch it with invoke_subagent and that TypeName.


Read-only. This command prints one compact report of the sessions Claude Code ran in this project, from their local logs. It does not count agy conversations: say so when you relay the report. It registers no hook and writes no file.

## Step 1 — Run the reader

Resolve the reader by presence, the deployed copy first, and run it once:

```bash
M=.claude/scripts/session-metrics.mjs; [ -f "$M" ] || M=scripts/session-metrics.mjs; node "$M" '$ARGUMENTS'
```

If neither file exists, output `"cc-metrics: reader not found. Run the installer with --project."` and stop.

## Step 2 — Relay the report

Output the reader's stdout verbatim, inside one code block. Do not open, grep or summarize the log files yourself: the report already holds every number, and reading the logs would spend the tokens this command measures.

Every recommendation line quotes the number it rests on. Values labelled `est` are estimates (characters / 4). A line starting `cc-metrics: no session logs at` or `cc-metrics: failed:` is the whole report: relay it and stop. From a git worktree, the project's logs live under the main checkout's directory; pass it with `--dir`.
