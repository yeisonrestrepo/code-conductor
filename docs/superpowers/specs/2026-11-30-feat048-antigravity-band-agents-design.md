# FEAT-048 slice 9: band agents on Antigravity CLI

Part of #97. Slices 6 and 8 gave OpenCode its band agents and Antigravity its context hooks. Antigravity still installs no band agents, so `/cc-orchestrate` and the commands that dispatch a role cannot run there.

## Measured on agy 1.5.18 (2026-11-30)

- agy has custom subagents, but **only from Agent Plugins**:
  - a file at `.agents/agents/<name>.md` is not loaded;
  - a plugin folder at `<project>/.agents/plugins/<plugin>/` is loaded with no install step: `plugin.json` plus `agents/<name>.md`.
- `agy plugin validate` reads the agent frontmatter:
  - `name` and `description`;
  - `tools` must be a YAML list;
  - `model` takes a tier (`pro`, `flash`, `flash_lite`, `inherit`), never a Claude model name. The band profiles set no model, so none is written.
- Tool names are agy's own: `read_file`, `write_file`, `edit_file`, `run_command`.
  - A Claude Code name (`Read`) fails the subagent at start ("tool "Read" not found in registry").
  - agy has no grep or glob tool.
  - A subagent always has `send_message`, whether or not its `tools` list names it.
- `invoke_subagent` args are `{TypeName, Role, Prompt}`.
  - The project's PreToolUse hook runs for it, and also for every call the subagent makes.
  - The subagent's calls carry the subagent's own `conversationId` and `transcriptPath`.
  - The subagent reports back with `send_message {Recipient: <parent conversationId>, Message}`.
- PostToolUse carries no tool result, so the child's id is never handed to a hook.
- Each conversation's transcript is at `<brain>/<conversationId>/.system_generated/logs/transcript_full.jsonl`:
  - A main conversation's first line is `USER_INPUT`.
  - A subagent's first line is a `SYSTEM_MESSAGE` holding `[Message] timestamp=… sender=<parent id> priority=… content=<Prompt>` and then `\n</SYSTEM_MESSAGE>`. The prompt is byte for byte the parent's `Prompt`, multi-line text included.
  - The parent's transcript records the `invoke_subagent` call with its `TypeName` and `Prompt`.
- Today the guard denies `invoke_subagent` and `send_message` as unmapped tools, so even a correctly installed plugin agent could not run.

## Variants

| | What | Verdict |
|---|---|---|
| A | Render the band agents into a project plugin `.agents/plugins/code-conductor/`. The guard maps `invoke_subagent` and `send_message`, and identifies a subagent from the transcripts agy writes. | **Chosen.** It works per project with no global state, and the role guards (5, 6, 7) see the role. |
| B | `agy plugin install` into `~/.gemini/config/plugins/`. | Rejected: it changes the user's global agy setup, and the project install has no step for it. |
| C | Have the model call `define_subagent` at run time. | Rejected: the definition is model-authored, so nothing pins the profile. |
| D | Ship the agents and map the tools, with no identity. | Rejected. Every subagent would look like the main session, so Guards 5 and 7 would never apply to a role, and Guard 6 would block a role's writes during a run. |

## Design

1. **Render.** `lib/installer/harness-commands.mjs` renders each `project-template/.claude/agents/<role>.md` to `.agents/plugins/code-conductor/agents/conductor-<role>.md`:
   - The frontmatter is `name: conductor-<role>`, `description` (JSON-quoted) and `tools: [...]`.
   - Tools map as follows: Read, Grep and Glob become `read_file`; Write becomes `write_file`; Edit becomes `edit_file`; Bash becomes `run_command`. Duplicates are dropped, and an unmapped tool throws.
   - A preamble names those agy tools.
   - The `conductor-` prefix keeps clear of agy's built-in `self` and `research` and of a host's agents, the same as on OpenCode.
2. **Workflows.** Each rendered `.agents/workflows/cc-*.md` gains one sentence: a code-conductor agent the command names, such as audit, is the Antigravity subagent `conductor-audit`, dispatched with `invoke_subagent`.
3. **Manifest.** `project-template/.agents/plugins/code-conductor/plugin.json` is static and checked in.
4. **Guard.** `project-template/.agents/hooks/conductor-guard.mjs`:
   - **`invoke_subagent`** (args `TypeName`, `Role`, `Prompt`, `toolSummary`) maps to Claude Code's `Agent` with `{subagent_type: role, description: Role, prompt: Prompt}`. The role is `TypeName` with the prefix dropped.
   - **`send_message`** (args `Message`, `Recipient`, `toolSummary`):
     - from a subagent to its own parent, it is the subagent's report, and it is allowed;
     - otherwise it maps to `SendMessage` `{to, message}`, so Guard 6 R7 sees it.
   - **Identity**, worked out for each call:
     - With no `conversationId`, nothing is added, as before.
     - Otherwise the guard reads `transcriptPath`, whose conversation folder must equal `conversationId`. An unreadable file or a mismatch blocks.
     - The guard skips the steps agy's SDK writes (`source: SYSTEM_SDK`) and reads the first remaining step. This matters because the slice 8 adapter's `PreInvocation` system message comes before a subagent's first message. The live check of the first build found it: that build read only line one, took the subagent for the main session, and let a write outside the scope through.
     - A `USER_INPUT` step marks the main session: `{session_id: conversationId}`. Any step that is neither `USER_INPUT` nor a sender message blocks.
     - A sender message marks a subagent. The guard reads the parent's transcript next to it. The `invoke_subagent` calls in it whose `Prompt` equals the child's prompt must name exactly one `TypeName`; none, or two different ones, blocks.
     - `agent_type` is that `TypeName` with the prefix dropped. `session_id` is the root conversation, followed through at most 32 parents.
5. **Install.** `deployProject(..., {antigravity: true})` copies `.agents/plugins/code-conductor/` and reports `installed the band agents as an Antigravity plugin in .agents/plugins/code-conductor/`.
6. **Docs.** The README Antigravity table's "Band agents" row, and the wiki Getting-Started `--antigravity` row.

## Acceptance criteria

- AC1: renderAll produces one plugin agent per band profile, with agy frontmatter and mapped tools. The drift test covers the committed files, and a profile tool with no mapping throws.
- AC2: `agy plugin validate` accepts the rendered plugin, checked live, with an agent count equal to the number of profiles.
- AC3: the guard maps `invoke_subagent` to Agent. An unknown argument blocks.
- AC4: a subagent's `send_message` to its parent is allowed. A `send_message` to anyone else goes through the guard as SendMessage.
- AC5: identity works as follows.
  - The main session gets its own id as `session_id`.
  - A subagent gets its parent's root as `session_id` and its role as `agent_type`, so Guard 5 denies a role write outside the envelope scope.
  - An ambiguous or missing dispatch blocks. So does a missing transcript, or a transcript whose folder doesn't match `conversationId`.
- AC6: deploy installs the plugin only with `antigravity`, and a re-run leaves it unchanged.
- AC7: live on agy, a band agent dispatched in a deployed project runs with the guard active: the guard sees its role, and its report reaches the parent.

## Limits

- Identity rests on agy's transcript format, which is undocumented and was measured on 1.5.18. Any change to it blocks rather than mis-identifies.
- The transcripts sit under `~/.gemini`, outside the project. A session that rewrites its own transcript could change how it is identified. That is the same trust level as `run_command`, which the guard already cannot fully confine.
- Read-only roles get `read_file` only. agy has no search tool to give them.
- Guard 6 gets the root conversation as `session_id`, but `orchestrate.mjs` binds a run to `CLAUDE_CODE_SESSION_ID`, which agy does not set. So `/cc-orchestrate` cannot start a run on agy, and Guard 6 has no run to enforce. Guards 5 and 7 apply to band agents dispatched by phase commands. Binding runs on other harnesses is left for later.
- A subagent's report to its parent skips the guard and the decision log. It is the only reply channel agy gives a subagent.
- Review follow-ups (PR #384):
  - The guard now blocks a call that has no `conversationId`.
  - A half-written last transcript line is skipped.
  - The opening is read from the transcript's first 64 KiB.
  - Only a `conductor-` name maps to a role.
  - The agent-name prefix is pinned between the render and the guard.
  - A band agent's `invoke_subagent`, and its `send_message` to anyone but its parent, block in the adapter. Guard 6 R7 never fires on agy, which has no run, and a child of a band agent would otherwise escape Guards 5 and 7.
