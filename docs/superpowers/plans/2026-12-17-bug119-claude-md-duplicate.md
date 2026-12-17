# BUG-119 implementation plan: drop a pre-sentinel global copy on re-install

**Spec:** `docs/superpowers/specs/2026-12-17-bug119-claude-md-duplicate-design.md`. **Branch:** `fix/issue-476-bug116-claude-md-duplicate`.

## Tasks

- [x] **Task 1: fixture.** `tests/installer/fixtures/bug119-global-legacy/<commit>.md`, one per pre-sentinel
  `global/CLAUDE.md`, each the output of `git show <commit>:global/CLAUDE.md`. A test pins the fingerprints to them.
- [x] **Task 2: failing tests.** `tests/installer/merge-md.test.js` (legacy only, legacy plus user section, field shape,
  CRLF, edited copy, no fingerprints passed, fixture listed) and `tests/installer/deploy.test.js` (two re-installs
  through `deployGlobal`, one backup).
- [x] **Task 3: fix.** `lib/installer/merge-md.mjs`: `GLOBAL_CLAUDE_MD_LEGACY`, `legacyPrefixLength`, `dropLegacyCopy`,
  and a `{ legacy }` option on `mergeClaudeMdText`. `lib/installer/deploy.mjs`: `deployGlobal` passes the list.
- [x] **Task 4: verify.** `npx vitest run tests/installer/merge-md.test.js tests/installer/deploy.test.js
  tests/installer/file-merge.test.js tests/installer/templates.test.js tests/installer/merge-ordering.test.js
  tests/unit/adopt-claude-md.test.js tests/unit/gitignore-block-parity.test.js`, and the temp-HOME reproduction
  before and after.
