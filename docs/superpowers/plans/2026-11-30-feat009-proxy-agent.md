# FEAT-009 slice 1: Proxy Agent plan

- **Spec:** `docs/superpowers/specs/2026-11-30-feat009-proxy-agent-design.md` (approved 2026-11-30).
- **Status:** APPROVED 2026-11-30 (pre-approved workflow by the owner).
- **Test command:** `npx vitest run <the affected files>`; CI runs the full suite.

## Tasks

- [X] [T-001] The intent parser.
  - Test: `tests/scripts/proxy-intent.test.js` (AC5, AC6, AC7), written first and red.
  - Files: `scripts/proxy-intent.mjs`.
- [X] [T-002] The proxy profile and its mirror.
  - Test: `tests/unit/proxy-profile.test.js` (AC1, AC2, AC3, AC8); `tests/unit/role-profiles.test.js` adds `proxy` to the agents-directory listing.
  - Files: `project-template/.claude/agents/proxy.md`, `.claude/agents/proxy.md`, `.gitignore` (agents leaf).
- [X] [T-003] The OpenCode render.
  - Run `node lib/installer/harness-commands.mjs --write`; commit only `project-template/.opencode/agent/conductor-proxy.md`.
  - Test: `tests/installer/harness-commands.test.js` (AC4, existing drift test).
- [X] [T-004] Records of this slice: the spec and plan leaves in `.gitignore`; `tests/unit/gitignore-block-parity.test.js` stays green.

## Verification

`npx vitest run tests/scripts/proxy-intent.test.js tests/unit/proxy-profile.test.js tests/unit/role-profiles.test.js tests/installer/harness-commands.test.js tests/unit/gitignore-block-parity.test.js`
