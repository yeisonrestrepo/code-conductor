# FEAT-095: agy workflows and agents name agy's own tools

Issue: #598 (part of epic #593, FEAT-100). Status: approved 2026-12-28 (the user approved the spec and the plan in advance).

## Problem

The `cc-*` workflows and the plugin agents that an Antigravity CLI (`agy`) install writes are rendered from the Claude Code sources. They still say `Skill({ ... })`, `Agent({ subagent_type })`, `Grep`, `Read` with `limit`, `SubagentHandback` and `~/.claude/skills/...`. A preamble tells the model to use "your closest equivalent", so what runs depends on a guess. The workflows also name superpowers skills that agy does not have.

## Facts this rests on

- agy 1.6.4 tools: `read_file` (`Path`, `StartLine`, `EndLine`), `write_file`, `edit_file` (`Target`, `Replacement`), `run_command`, `invoke_subagent` (`TypeName`, `Role`, `Prompt`), `call_mcp_tool` (`ServerName`, `ToolName`, `Arguments`). Measured in FEAT-097.
- agy has no search tool. The plugin's `code-conductor_search` server gives `grep` and `glob`. It has no offset, stops at 200 matches, cuts a line at 300 characters, and skips files git ignores.
- agy's binary documents `.agents/skills/<name>/SKILL.md` as its project skill folder and has `/compact`.
- An `--antigravity` install without `--codex` writes no `.agents/skills/`, so a workflow could not load `conductor-critical-review`.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| A | A longer preamble that maps each name | Small, but the body still names tools agy lacks, and the acceptance asks for none |
| B | Only exact entries, as for Codex | Safe, but dozens of entries for plain tool names, each of which breaks when a sentence changes |
| C | Exact entries for steps and verb-like names, plus one rename of the forms that can only be a tool name | Two mechanisms, both checked by one test |

**Chosen: C.** The rename follows `forCodex`, which already replaces one name everywhere.

## Behavior

- **Exact entries.** `ANTIGRAVITY_SUBSTITUTIONS` and `ANTIGRAVITY_AGENT_SUBSTITUTIONS` replace the steps agy cannot run. Each must match exactly once or the render throws. Where the Codex text also holds on agy (loading skills, the review loop of `cc-orchestrate`), the entry is taken from the Codex table by a piece of its source text, and finding none or two throws.
- **Rename.** In a body, `` `Read` ``, "the Read tool", "Read, Grep or Glob", `Grep`, `Glob`, `old_string` and the like become the agy names. A verb such as "Read the file" is left alone.
- **Dispatch.** Each `Agent({ ... })` becomes an `invoke_subagent` call with `TypeName` `conductor-<role>` and no `Model`. A failed or blocked call is shown and never retried another way.
- **Skills.** Superpowers steps are written out in the workflow. `critical-review` and `code-simplifier` become the bundled `conductor-*` skills, and an `--antigravity` install now ships those two. The `cc-*` skills stay with Codex: on agy each would repeat a workflow.
- **`cc-implement`.** One search replaces the paged scan. An empty search does not prove the plan is finished, because the server skips an ignored plan, so the workflow confirms with `git grep --no-index` before it reports completion.
- **`cc-metrics`.** The reader has no agy mode. The workflow stays, because a project may use both agents, and says that it counts Claude Code sessions only.
- **`cc-init`.** The hook check names agy's wiring instead of `.claude/settings.json`.

Codex and OpenCode output does not change.

### Kept on purpose

- `CLAUDE.md` and `.claude/` paths: an agy install writes them.
- `opus`, `sonnet` and `haiku` in `cc-orchestrate`: values of the `- Role models:` line and of the script's output, not names to call. The run notes already say they have no effect on agy.
- "the fast model" in `conductor-proxy`: the model per role is #597.

## Acceptance Criteria

- [x] 1. No rendered agy workflow, agent or shared skill names a Claude Code-only tool, argument, agent or skill. A test checks every file and fails on the renders of before this change.
- [x] 2. Each exact entry throws when its text is missing or repeated.
- [x] 3. Every `TypeName` a workflow uses is an agent the plugin ships, and every skill it loads is one an `--antigravity` install ships.
- [x] 4. The Codex and OpenCode renders are byte for byte the same.
- [x] 5. The Harness Support page describes the new state.

## Out of Scope

- A Gemini model per role (#597), and guard warnings and Guard 2's question (#595).
- An agy mode for the metrics reader.
- Claude Code-only names left in the Codex and OpenCode renders.

## System Impact

`lib/installer/harness-commands.mjs`, `lib/installer/deploy.mjs` (two skills copied), the 31 rendered agy files, tests and docs. No guard, hook or script changes.

## Complexity Estimate

M: text only, but in every workflow; the leftover test carries the risk.
