---
description: "(Conductor) Refactor a file or module for clarity and simplicity"
---

> code-conductor: `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the command. Read a file with read_file (StartLine and EndLine give a line range), create one with write_file, change one with edit_file, and run a shell command with run_command. `grep` and `glob` are the tools of an MCP server: use call_mcp_tool with ServerName code-conductor_search and ToolName grep or glob. That server skips files git ignores; for one of those, or if you cannot call it, run one search limited to the files you need with run_command. A code-conductor agent this command names, such as audit, is the Antigravity subagent conductor-audit: dispatch it with invoke_subagent and that TypeName.


## Phase 0 — Skill activation

Before doing anything else, load the `conductor-code-simplifier` skill: it defines the refactoring rules to apply. Make each change as its own step, one change at a time, in a sub-agent, if your harness offers one, or in this session, keeping the main context clean.

---

Diagnose the target file or module:

**Complexity issues found:**
- Functions over 30 lines: [list with line numbers]
- Nesting over 3 levels: [list with line numbers]
- Classes with 5+ dependencies: [list]
- Layers that only delegate: [list]
- Misleading names: [list]

Generate a refactor plan: ordered list of changes, one per step.

For each step:
- What changes (exact file:line range)
- Why (complexity signal it resolves)
- Risk (what could break)

**Execute one change at a time.** After each:
1. Run the test suite
2. Report: tests passed / failed
3. Confirm before the next step

**Final report:**
- Before: [line count, complexity metrics]
- After: [line count, complexity metrics]
- Test status: [passed / N failed]
