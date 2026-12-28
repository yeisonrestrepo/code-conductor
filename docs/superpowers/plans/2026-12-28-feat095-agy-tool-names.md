# FEAT-095: agy tool names, implementation plan

**Spec:** `docs/superpowers/specs/2026-12-28-feat095-agy-tool-names-design.md`

**Goal:** what ships to agy names agy's own tools, agents and skills, and a test keeps it so.

**Architecture:** the agy render applies exact entries to the source, then one rename to the body. Entries that hold on Codex too are taken from the Codex tables. The installer copies the two bundled skills the workflows load.

## Global Constraints

- No new dependency. `VERSION`, `CHANGELOG.md`, `AGENT-READABLE BACKLOG.md` and `.claude/memory/project.md` stay out of every commit.
- Rendered files are written only by `node lib/installer/harness-commands.mjs --write`.
- No file under `.codex/`, `.opencode/` or `.agents/skills/` changes.
- The agent frontmatter (#597) and the guard adapter (#595) stay as they are.

## Review Focus

- A leftover name the test does not see: a verb-like form such as "in one Edit" (Task 1).
- `cc-implement` calling a plan finished because the search server skips it (Task 1).
- A workflow loading a skill the install does not ship (Task 2).

### Task 0: Commit the design

**Files:**
- Modify: `.gitignore`

- [x] [T-000] Add both leaves to the tracked-surface block, in sorted position; commit `docs: add the agy tool names spec and plan [FEAT-095]`

### Task 1: The renders

**Files:**
- Modify: `lib/installer/harness-commands.mjs`
- Modify: `tests/installer/harness-commands.test.js`
- Test: `tests/installer/antigravity-tool-names.test.js`

- [x] [T-001] Write the leftover check over every rendered agy file, with samples it must catch and let pass, and the tests of the entries and dispatches
- [x] [T-002] Add the entries, the rename and the two preambles; render
- [x] [T-003] Run the check against the renders of `HEAD`: every workflow and agent fails

### Task 2: The skills

**Files:**
- Modify: `lib/installer/deploy.mjs`
- Test: `tests/installer/deploy.test.js`

- [x] [T-004] An `--antigravity` install without `--codex` ships `conductor-critical-review` and `conductor-code-simplifier`, no `cc-*` skill, and keeps the host's own skills

### Task 3: Docs

**Files:**
- Modify: `.github/wiki/pages/Harness-Support.md`
- Modify: `.github/wiki/pages/Architecture-Overview.md`
- Modify: `README.md`

- [x] [T-005] Update the agy rows, the skills line of the layout, and the `--antigravity` flag
