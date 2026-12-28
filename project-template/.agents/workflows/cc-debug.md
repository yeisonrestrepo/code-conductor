---
description: "(Conductor) Systematically diagnose and fix a bug"
---

> code-conductor: `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the command. Read a file with read_file (StartLine and EndLine give a line range), create one with write_file, change one with edit_file, and run a shell command with run_command. `grep` and `glob` are the tools of an MCP server: use call_mcp_tool with ServerName code-conductor_search and ToolName grep or glob. That server skips files git ignores; for one of those, or if you cannot call it, run one search limited to the files you need with run_command. A code-conductor agent this command names, such as audit, is the Antigravity subagent conductor-audit: dispatch it with invoke_subagent and that TypeName.


## Phase 0 — Skill activation

Before doing anything else, investigate in a sub-agent, if your harness offers one, or in this session, with grep and git log and no inline file reads. Then load the `conductor-critical-review` skill: its Phase 2 RESILIENCE check runs on the proposed fix before it is applied — confirm the fix doesn't introduce a silent failure or new boundary condition. The fix must pass Phase 3 self-correction before being committed. End with `[VALIDATION]`.

---

Characterize the problem before investigating:

**Symptom:** [what is observed]
**Expected:** [what should happen]
**Reproduction:** [exact steps to reproduce]
**Frequency:** [always / intermittent / only under condition X]
**Context:** [environment, recent changes, logs]

List 2–4 hypotheses ordered by probability. Present them and confirm which to investigate first before touching any code.

For visual bugs or UI flow problems, activate Playwright MCP:
"This looks like a visual/UI issue. I'll use Playwright MCP to inspect it — confirm?"

**Investigation:**
- Use grep to locate relevant code — never read whole files
- Read only the sections that match the hypothesis
- Check git log for recent changes to the area

**Report:**
- Root cause: [file:line]
- Why it happens: [explanation]
- Impact: [what else could be affected]
- Proposed fix: [exact change]

Apply the fix only after the developer confirms. After fixing, suggest a test that would have caught this bug.
