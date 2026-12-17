---
name: cc-refactor
description: "(Conductor) Refactor a file or module for clarity and simplicity. Use when the user asks for /cc-refactor or cc-refactor."
---

> code-conductor: in this skill, Read, Grep and Glob mean reading and searching files with your shell; Edit and Write mean your file-editing tool; Bash means your shell. `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the skill. A step that dispatches a code-conductor agent names it as `conductor-<role>`: spawn that agent with `agent_type` set to exactly that name, and give it the brief the step describes as its message.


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
