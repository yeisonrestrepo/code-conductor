# BUG-124: refuse a run when the two session ids differ

**Status:** Approved 2026-12-18 by the owner (behavior of issue #538)

**Item:** `[BUG-124]`, intake of issue #538. Replaces the warning of FEAT-088 (D1, AC10).

## Problem

`CODEX_SESSION_ID` and `CLAUDE_CODE_SESSION_ID` are both inherited. In Claude Code opened from a Codex terminal, a run
binds to the Codex id and Guard 6 never enforces it; `start` and `resume` only warned.

## Behavior

`orchestrate.mjs start` and `resume` refuse with `ORCH_SESSION_ID_CONFLICT`, exit 2, when both ids are set, non-empty
and different. The reason names both variables and the fix for each agent. No exception per harness: nothing tells the
two nestings apart.

## Acceptance criteria

- [x] **AC1.** Two different ids: both verbs exit 2 and write nothing.
- [x] **AC2.** One id, equal ids, or one empty: both verbs behave as before.
- [x] **AC3.** The `cc-orchestrate` command and its renders tell the agent to report the code and stop.

## Out of scope

The other readers of `sessionIdFrom`: the other `orchestrate.mjs` verbs and `session-id.mjs`.
