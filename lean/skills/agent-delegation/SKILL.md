---
name: agent-delegation
description: "When spawning a sub-agent pays for itself: wide searches whose raw output you do not need, and independent tasks that can run in parallel"
type: skill
---

# Agent Delegation

A sub-agent starts with only the brief you give it and returns only a summary, so it costs extra tokens and drops detail. Delegate when that trade is worth it; otherwise work inline.

## When Delegating Pays Off

- **Wide search:** answering means sweeping many files or naming conventions, and you need the conclusion, not the file contents. An `Explore` sub-agent keeps the raw output out of the main context.
- **Independent work:** two or more tasks share no state and can each be described on their own. Send the Agent calls in one message so they run in parallel.
- **A second opinion:** you want a review that is not anchored on your own reading; give it the code, not your conclusion.

## When to Work Inline

- A Grep, a Glob or a few tool calls answer the question.
- The answer is already in `.claude/memory/project.md`.
- The task needs back-and-forth with the user.

## Briefing a Sub-Agent

Give it the goal, what you have already ruled out, the files worth reading and an explicit scope, and ask for a short summary back. If it needs input from the user, it surfaces one question and stops.
