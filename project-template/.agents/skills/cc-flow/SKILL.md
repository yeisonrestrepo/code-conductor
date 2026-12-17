---
name: cc-flow
description: "(Conductor) Show the guard lanes and the latest hook decisions. Use when the user asks for /cc-flow or cc-flow."
---

> code-conductor: in this skill, Read, Grep and Glob mean reading and searching files with your shell; Edit and Write mean your file-editing tool; Bash means your shell. `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the skill. A step that dispatches a code-conductor agent names it as `conductor-<role>`: spawn that agent with `agent_type` set to exactly that name, and give it the brief the step describes as its message.


Run this one command from the project root and nothing else:

```bash
node .claude/flow-status.mjs --detail
```

Echo its output verbatim inside a code block. Add nothing before or after it: no summary, no interpretation, no advice.

The output lists one lane per tool family with each guard's pass, deny and ask counts, then the newest 20 events from `.claude/.flow-events.jsonl`. Do not open that file with the Read tool; Guard 4 denies it, and this command is the way to see it.

If the command fails, print its error output verbatim and stop.
