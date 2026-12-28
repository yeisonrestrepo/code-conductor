---
description: "(Conductor) Show the guard lanes and the latest hook decisions"
---

> code-conductor: `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the command. Read a file with read_file (StartLine and EndLine give a line range), create one with write_file, change one with edit_file, and run a shell command with run_command. `grep` and `glob` are the tools of an MCP server: use call_mcp_tool with ServerName code-conductor_search and ToolName grep or glob. That server skips files git ignores; for one of those, or if you cannot call it, run one search limited to the files you need with run_command. A code-conductor agent this command names, such as audit, is the Antigravity subagent conductor-audit: dispatch it with invoke_subagent and that TypeName.


Run this one command from the project root and nothing else:

```bash
node .claude/flow-status.mjs --detail
```

Echo its output verbatim inside a code block. Add nothing before or after it: no summary, no interpretation, no advice.

The output lists one lane per tool family with each guard's pass, deny and ask counts, then the newest 20 events from `.claude/.flow-events.jsonl`. Do not open that file with `read_file`; Guard 4 denies it, and this command is the way to see it.

If the command fails, print its error output verbatim and stop.
