# FEAT-096: a model tier per band role on Antigravity CLI, implementation plan

**Spec:** `docs/superpowers/specs/2026-12-28-feat096-agy-role-models-design.md`

**Goal:** each agy band agent carries a model tier, which the project can override.

**Architecture:** a new module, `lib/installer/antigravity-models.mjs`, owns the tier list, the mapping, the config reader and the edit of the `model:` line. The renderer and the installer both use it.

## Global Constraints

- No new dependency. `VERSION`, `CHANGELOG.md`, `AGENT-READABLE BACKLOG.md` and `.claude/memory/` stay out of every commit.
- Codex and OpenCode renders do not change.
- Rendered files are written only by `node lib/installer/harness-commands.mjs --write`.
- Tests are written before the code.

## Review Focus

- Text from `conductor.json` reaching the YAML or the terminal unescaped.
- A write through a planted symlink.
- An install that writes some files before it refuses a value.

### Task 0: Commit the design

- [ ] [T-000] Add both leaves to the `.gitignore` block, in sorted position; commit the spec and the plan

### Task 1: Render the tier

**Files:** `lib/installer/antigravity-models.mjs`, `lib/installer/harness-commands.mjs`, `project-template/.agents/`, `tests/installer/harness-commands.test.js`

- [ ] [T-001] Tests: the mapping per alias, an unknown alias throws, the tier of each shipped role, the `cc-orchestrate` note
- [ ] [T-002] Implement, re-render, check that only `.agents/plugins/` and the agy `cc-orchestrate` workflow changed

### Task 2: Override

**Files:** `lib/installer/antigravity-models.mjs`, `lib/installer/deploy.mjs`, `bin/code-conductor.mjs`, `tests/installer/antigravity-models.test.js`, `tests/installer/deploy.test.js`, `tests/installer/cli.test.js`

- [ ] [T-003] Tests: valid, unknown and malformed config; re-install; symlink; exit 1 with nothing written
- [ ] [T-004] Implement: validate before any write, apply after the plugin copy

### Task 3: Document and verify

**Files:** `.github/wiki/pages/Harness-Support.md`, `.github/wiki/pages/Getting-Started.md`, `README.md`

- [ ] [T-005] Document the tiers and the override
- [ ] [T-006] Install into a temporary project, run `agy plugin validate` and one live dispatch
