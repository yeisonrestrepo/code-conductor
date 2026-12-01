# BUG-108: OpenCode guard maps unprefixed subagents to band roles

**Item:** `[BUG-108]` (intake of issue #370). Pillar 3: multi-agent software factory.

## Problem

`roleOf` (`project-template/.opencode/plugin/conductor-guard.js:108`) strips the `conductor-` prefix when present and
passes any other agent name through unchanged. It names the role in two places:

- `identify` (`:207`) sends a subagent session's agent as `agent_type`;
- `taskTool` (`:122`) sends a task's `subagent_type` as the `Agent` call's `subagent_type`.

So a host-defined OpenCode subagent named after a band role (`code`, `qa`, `docs`, ...) reaches the guard as that
role. Guards 5 and 7 then restrict it, which fails safe. Guard 6 lets band roles write during a live run
(`pre-tool-use.mjs`, `guard6OrchestratorRun`, `:272`), which is not reachable on OpenCode today but would be once
`/cc-orchestrate` can start a run there. Reproduced on `main`: a host subagent `code` writes with `agent_type: "code"`,
and a task with `subagent_type: "qa"` is sent as `qa`.

## Solution

Only `conductor-<role>` names a band role. Every other name is sent as `opencode:<name>`, which cannot equal any
entry of `BAND_ROLES`:

```js
const roleOf = (agent) => (agent.startsWith(AGENT_PREFIX) ? agent.slice(AGENT_PREFIX.length) : `opencode:${agent}`);
```

## Choices made

1. **`opencode:` as the namespace.** The backlog names it. The Antigravity adapter already does the same with `agy:`
   (`project-template/.agents/hooks/conductor-guard.mjs:44`), so both harness adapters follow one rule.
2. **One function, both call sites.** A task's target and a session's agent are the same kind of name, so both go
   through `roleOf`. A task that targets a host agent named `qa` is no longer recorded as dispatching the band role.
3. **The primary session is unchanged.** It carries `agent_type` only when its agent is `conductor-<role>`
   (`:206`); a primary `build` session still carries none.
4. **The `agent_type` still names the host agent.** `opencode:general` keeps the name visible in the guard's denial
   text and in the run log.

## Behavior

- `conductor-code` → `code` (unchanged).
- `code`, `general`, `build` as a subagent → `opencode:code`, `opencode:general`, `opencode:build`.
- The guard treats `opencode:*` as a non-band subagent: Guard 5's test-surface split, Guard 7's role shell and
  Guard 6's band write exemption do not apply; Guard 6's nested-dispatch denial still does, since it keys on the
  presence of `agent_type`.
- No new error case.

## Acceptance criteria

1. An unprefixed subagent session named `code` sends `agent_type: "opencode:code"`.
2. A task with `subagent_type: "general"` is sent as `opencode:general`; `conductor-audit` is still sent as `audit`.
3. A subagent session `conductor-code` still sends `agent_type: "code"`.

## Out of scope

- Starting `/cc-orchestrate` runs on OpenCode.
- The README "Known limits" line for `[BUG-108]`, the CHANGELOG and the backlog: owner-side records.

## Files

- `project-template/.opencode/plugin/conductor-guard.js`: `roleOf` and its comment.
- `tests/hooks/opencode-guard.test.js`: the task-mapping and attribution describes.

## Open questions

None.
