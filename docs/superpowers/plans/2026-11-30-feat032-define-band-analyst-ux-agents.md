# FEAT-032: Define-Band Extension: Analyst and UX Agents — Implementation Plan

**Spec:** `docs/superpowers/specs/2026-11-30-feat032-define-band-analyst-ux-agents-design.md` (approved 2026-11-30)
**Branch:** `feat/feat-032-define-band-analyst-ux-agents`
**Test command (local, affected suites only):** `npx vitest run <files>`; CI runs the full suite.

Every task is test-first: write or extend the named tests, see them fail, then implement.

### Task 1: SNAP v8 roster

**Files:**
- Modify: `scripts/snap-contract.mjs`
- Modify: `scripts/snap-build.mjs`
- Test: `tests/unit/snap-contract.test.js`
- Test: `tests/unit/snap-validate.test.js`
- Test: `tests/scripts/snap-build.test.js`

- [ ] Tests: `MAX_VERSION` 8; v8 equals v7 in top fields, block fields and cap; `ROLES_BY_VERSION[8]` is v7 plus `analyst`, `ux`; both define band, `boundary_routed`; validator accepts v8 envelopes for both and rejects them at v7; snap-build writes v8 for both and still v7 for `test-writer`.
- [ ] Update existing literal pins (`MAX_VERSION` 7, the key lists, `ROLES`).
- [ ] Implement: version tables, roster, `ROLE_BAND`; snap-build walks `Object.keys(ROLES_BY_VERSION)`.

### Task 2: Guards accept the two roles

**Files:**
- Modify: `.claude/hooks/pre-tool-use.mjs`
- Modify: `project-template/.claude/hooks/pre-tool-use.mjs`
- Test: `tests/hooks/guard5.test.js`
- Test: `tests/hooks/guard7.test.js`

- [ ] Tests: under a v8 `analyst` envelope a Write inside the requirements glob is allowed and the spec file is denied; a v8 `ux` R envelope denies Write and Edit with `BAND_READ_ONLY` in both hook copies; Guard 7 denies `ux` and `analyst` a shell.
- [ ] Implement: `BAND_ROLES` plus `analyst`, `ux`; version list plus 8.

### Task 3: Router table and envelope verb

**Files:**
- Modify: `scripts/orchestrate.mjs`
- Test: `tests/scripts/orchestrate.test.js`

- [ ] Tests: `envelope analyst --item FEAT-011` installs a v8 RW envelope, scope = spec scope with `**` → `**/*-requirements.md`, gate `boundary_routed`, validates `--to analyst`; `envelope ux` with an installed skill installs a v8 R envelope with no scope; without one it is refused `ORCH_UX_NO_SKILLS` and writes nothing; both refused inside a live run with the role-specific line; usage line names both; `UX_SKILLS` equals `FRONTEND_SKILLS` names.
- [ ] Implement: `ROLE_ARTIFACTS`, `MAY_HAND_BACK`, `PHASE`, `ENVELOPE_ROLES`, usage, `requirementsScope`, `UX_SKILLS`, the ux skill check, the live-run refusal.

### Task 4: Requirements shape checker

**Files:**
- Create: `scripts/requirements.mjs`
- Test: `tests/scripts/requirements.test.js`

- [ ] Tests: a complete document passes (LF and CRLF); each rule fails with a named problem (missing title, missing/duplicate/out-of-order/unknown section, empty body, bad story, no story, bad or non-consecutive requirement ids); CLI exit codes 0/1/2 and output lines.
- [ ] Implement `REQUIREMENTS_SECTIONS`, `checkRequirements`, CLI.

### Task 5: Role profiles

**Files:**
- Create: `project-template/.claude/agents/analyst.md`
- Create: `project-template/.claude/agents/ux.md`
- Create: `.claude/agents/analyst.md`
- Create: `.claude/agents/ux.md`
- Create: `project-template/.opencode/agent/conductor-analyst.md`
- Create: `project-template/.opencode/agent/conductor-ux.md`
- Modify: `.gitignore`
- Test: `tests/unit/role-profiles.test.js`

- [ ] Tests: `MASKS`, `CLAIM`, `DISPATCHED_BY`, `DEFAULT_MODELS` rows; analyst pins the seven headings and the Open Questions rule; ux pins the three skill paths, the `UX:` report form and "write no file"; `MAY_HAND_BACK` for both is `['boundary_routed']`; neither is in `MODEL_ROLES`.
- [ ] Write both profiles, mirror byte-identically, render OpenCode agents with `node lib/installer/harness-commands.mjs --write`, add the two `/.claude/agents/` leaf lines.

### Task 6: `/cc-spec` intake, delegation table, README

**Files:**
- Modify: `.claude/commands/cc-spec.md`
- Modify: `project-template/.claude/commands/cc-spec.md`
- Modify: `project-template/.agents/skills/cc-spec/SKILL.md`
- Modify: `project-template/.agents/workflows/cc-spec.md`
- Modify: `project-template/.opencode/command/cc-spec.md`
- Modify: `CLAUDE.md`
- Modify: `project-template/CLAUDE.md`
- Modify: `README.md`
- Test: `tests/installer/commands-parity.test.js`

- [ ] Tests: both mirrors carry the intake section, `requirements.mjs check`, `envelope analyst`, `envelope ux`, `ORCH_UX_NO_SKILLS`, the not-re-asked rule and the `## UX Constraints` section; both CLAUDE.md mirrors carry the two delegation rows.
- [ ] Implement, then re-render harness commands and run the drift suite.

### Task 7: Verify

- [ ] Run the affected suites: `tests/unit/snap-contract.test.js tests/unit/snap-validate.test.js tests/scripts/snap-build.test.js tests/hooks/guard5.test.js tests/hooks/guard6.test.js tests/hooks/guard7.test.js tests/scripts/orchestrate.test.js tests/scripts/requirements.test.js tests/unit/role-profiles.test.js tests/installer/commands-parity.test.js tests/installer/harness-commands.test.js tests/tools/repo-invariants.test.js tests/unit/gitignore-block-parity.test.js`.
