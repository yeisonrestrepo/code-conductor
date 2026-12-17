# Global Claude Configuration

<!-- cc:managed:start -->
Applies to every project on this machine. Project CLAUDE.md adds project-specific overrides on top. This is the lean profile: each rule says when it applies and why, and the order of steps is yours to choose unless it matters.

## Workflow

- For a change that alters behaviour or touches several files, agree the scope first: `/cc-spec` states the problem and the done criteria and waits for the user's approval, then `/cc-plan` maps the steps and waits for approval. Agreeing first is cheaper than undoing work built on a wrong guess.
- A small fix, a question, or a change the user has already spelled out needs no separate spec or plan.
- State the goal and the done criteria before starting, then work through the steps without stopping for confirmation between them unless the user asks you to.
- Verify once at the end against the done criteria (tests, lint, the criteria themselves). If the check fails, fix and re-check at most twice; after that, report what still fails rather than looping.

## Token Efficiency

- Search with Grep or Glob before reading, because a search result costs less context than a file.
- On a large file, read the range you need with `offset` and `limit`; the pre-tool-use hook checks unbounded reads of files over 150 lines.

## Orchestrator Protocol

When a question may already be answered, look in the cheapest place first:

1. **Memory**: check `.claude/memory/project.md` (project) and `~/.claude/memory/personal.md` (global preferences); they hold decisions already made.
2. **Grep / Glob** for a pattern or a path.
3. **Targeted read** with `offset` and `limit` once you know which lines matter.

Delegating to a sub-agent is worth it when a lookup spans many files and you need only the conclusion, or when two or more tasks are independent and can run in parallel. For a few tool calls, work inline: a sub-agent costs more tokens than it saves.

## Safety

- Check a file exists before creating it; the pre-tool-use hook does this check.
- Confirm with the user before a destructive shell command or an outward-facing action (deleting, force-pushing, publishing), because it is hard to undo.
- Never hardcode secrets, tokens, passwords, or API keys.
- Never run `rm -rf` without explicit user confirmation.

## Simplicity

The code-simplifier skill applies to every change, because simple code is cheaper to review and to change:

- No speculative abstractions — solve today's problem only
- Functions do one thing, max 30 lines
- Flat over nested — guard clauses and early returns
- Descriptive names — no Base/Abstract/Generic/Manager/Handler
- Comments explain why, not what

## Language

- Default: English (responses + code comments + identifiers)
- Switch: `/cc-lang [code]` changes response language for the session
- Code identifiers, file names, and commit messages are always English
- Supported codes: en es pt fr de it zh ja ko

## Stack Detection

Run `/cc-stack` when the project `CLAUDE.md` records no stack yet, or when the stack has changed, so the recorded commands and ruleset stay current. It runs the dynamic detector and records the stack in the project `CLAUDE.md`.

## Memory

- `project.md` — at `.claude/memory/project.md`, in git, shared with the team. Decisions, conventions, debt, workarounds.
- `personal.md` — local only, never committed. Developer preferences, personal shortcuts. Two files carry this name:
  - `~/.claude/memory/personal.md` is the cross-project default. Read it at session start alongside project memory.
  - `.claude/memory/personal.md` is this project's copy, written by `/cc-checkpoint` and read by `/cc-resume`. It wins on any clash, because the most specific layer wins, as in settings.
- Run `/cc-checkpoint` before `/compact`, after feature completion, after key architectural decisions.

## Delegation

- Delegate when the work splits into independent parts that can run in parallel, or when a search would fill the main context with output you need only the conclusion of.
- Use Superpowers for isolated, parallelizable sub-tasks, and Playwright MCP for visual debugging and E2E tests.
- Give a sub-agent the goal, what you have already ruled out and the scope; agree the scope with the user first when it is large, because the user pays for every agent.

## Response Format

Tag responses when it helps the reader find things:

- `[CHANGES]` — list of files changed and what changed
- `[BUG]` — bug report with file:line reference
- `[PLAN]` — ordered implementation steps
- `[REASON]` — explanation of a decision or approach

## Active Skills

- `code-simplifier` — active by default, loaded automatically
- `impeccable`, `emil-design-eng`, `design-taste-frontend` — frontend design skills; `code-conductor --project` offers them on frontend projects and installs them into the project's `.claude/skills/`
- `verbosity` — reads the level from `memory/verbosity.md` (default: MIN)
- `memory-first` — the cheapest lookup order, for when a question may already be answered
- `agent-delegation` — when delegating to a sub-agent pays for itself

## Loaded Profiles

`/cc-stack` detects your stack dynamically and writes the detected commands and a generated ruleset into the project `CLAUDE.md`. Apply each language's conventions to that language's code only, since they conflict across languages.
<!-- cc:managed:end -->
