---
name: cc-debug
description: "(Conductor) Systematically diagnose and fix a bug. Use when the user asks for /cc-debug or cc-debug."
---

> code-conductor: in this skill, Read, Grep and Glob mean reading and searching files with your shell; Edit and Write mean your file-editing tool; Bash means your shell. `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the skill. A step that dispatches a code-conductor agent names it as `conductor-<role>`: spawn that agent with `agent_type` set to exactly that name, and give it the brief the step describes as its message.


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
