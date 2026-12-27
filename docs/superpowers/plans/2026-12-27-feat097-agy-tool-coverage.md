# FEAT-097: Antigravity tool coverage, implementation plan

**Spec:** `docs/superpowers/specs/2026-12-27-feat097-agy-tool-coverage-design.md`

**Goal:** the agy guard adapter decides every tool agy 1.6.4 offers, and read-only roles can search.

**Architecture:** the adapter's `MAPPED` table grows one row per tool. A row maps to a guard payload, to an allow, or to a block with a reason. One list says which tools a band agent may call. Search is a zero-dependency MCP server in the project plugin.

## Global Constraints

- No new dependency. `VERSION`, `CHANGELOG.md`, `AGENT-READABLE BACKLOG.md` and `.claude/memory/project.md` stay out of every commit.
- `project-template/.claude/hooks/pre-tool-use.mjs` does not change.
- Unknown tools and unknown arguments block.
- Rendered files are written only by `node lib/installer/harness-commands.mjs --write`.

## Review Focus

- A band agent reaching MCP through either name form (Task 1).
- `Append` and `Overwrite` set together, or not booleans (Task 1).
- A defined subagent named like a band role (Task 1).
- A pattern with catastrophic backtracking hanging the server (Task 2).
- A `path` such as `../..` or an absolute path given to the server (Task 2).

### Task 0: Commit the design

**Files:**
- Modify: `.gitignore`

- [x] [T-000] Add both leaves to the tracked-surface block, in sorted position; commit `docs: add the FEAT-097 agy tool coverage spec and plan`

### Task 1: The adapter

**Files:**
- Modify: `project-template/.agents/hooks/conductor-guard.mjs`
- Test: `tests/hooks/antigravity-guard-tools.test.js`

**Interfaces:**
- Produces: `mapToolCall(toolCall)` returns `{ payload }`, `{ allow: true }` or `{ block }`; the constant `SEARCH_SERVER`, the name agy gives the plugin's server

- [x] [T-001] Write the failing tests, one per row of the spec's behavior table, main conversation and band agent
- [x] [T-002] Run them: the new rows fail
- [x] [T-003] Implement; run them and `tests/hooks/antigravity-guard.test.js`, all green

### Task 2: The search server

**Files:**
- Create: `project-template/.agents/plugins/code-conductor/search.mjs`
- Create: `project-template/.agents/plugins/code-conductor/mcp_config.json`
- Test: `tests/hooks/antigravity-search.test.js`

**Interfaces:**
- Produces: MCP server `search` with tools `grep({ pattern, path?, glob?, ignoreCase? })` and `glob({ pattern, path? })`

- [x] [T-004] Write the failing tests over stdio in a temporary git project and in one without git
- [x] [T-005] Implement; run them, all green

### Task 3: Agents and docs

**Files:**
- Modify: `lib/installer/harness-commands.mjs`
- Modify: `project-template/.agents/plugins/code-conductor/agents/` (rendered)
- Modify: `README.md`, `.github/wiki/pages/Harness-Support.md`, `.github/wiki/pages/Getting-Started.md`, `.github/wiki/pages/Architecture-Overview.md`
- Test: `tests/installer/harness-commands.test.js`
- Test: `tests/installer/deploy.test.js`

- [x] [T-006] Tests: the preamble names both search tools and the server name the adapter allows; the installer ships the server
- [x] [T-007] Implement, render, update the docs

### Task 4: Check live and ship

- [x] [T-008] In a scratch project installed from this branch, on agy 1.6.4: `conductor-audit` finds a word with the search server; an `Append` and an `Edits` call pass; a band agent's call to another MCP server is blocked
- [x] [T-009] Run the affected suites in parallel; push; open the pull request with `Closes #596`
