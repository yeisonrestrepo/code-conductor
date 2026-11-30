# FEAT-009 slice 2: Proxy front door plan

- **Spec:** `docs/superpowers/specs/2026-11-30-feat009-proxy-front-door-design.md` (approved 2026-11-30).
- **Status:** APPROVED 2026-11-30 (pre-approved workflow by the owner).
- **Test command:** `npx vitest run <the affected files>`; CI runs the full suite.

## Tasks

- [x] [T-001] The wrap check.
  - Test: `tests/scripts/proxy-intent.test.js` (AC1-AC4), written first and red.
  - Files: `scripts/proxy-intent.mjs`.
- [x] [T-002] Wrap mode in the proxy profile.
  - Test: `tests/unit/proxy-profile.test.js` (AC5), written first and red.
  - Files: `project-template/.claude/agents/proxy.md`, `.claude/agents/proxy.md`; then `node lib/installer/harness-commands.mjs --write` for the rendered copies.
  - Test: `tests/installer/harness-commands.test.js` (drift).
- [x] [T-003] The Proxy-First rule.
  - Test: `tests/unit/proxy-profile.test.js` (AC6), written first and red; `tests/installer/templates.test.js`, `tests/installer/merge-md.test.js`, `tests/unit/adopt-claude-md.test.js` stay green.
  - Files: `project-template/CLAUDE.md`.
- [x] [T-004] README and wiki lists.
  - Test: `tests/unit/proxy-profile.test.js` (AC7), written first and red; `tests/tools/repo-invariants.test.js` stays green.
  - Files: `README.md`, `.github/wiki/pages/Band-Roles-and-Agents.md`.
- [x] [T-005] Records: the spec and plan leaves in `.gitignore`; `tests/unit/gitignore-block-parity.test.js` stays green.
