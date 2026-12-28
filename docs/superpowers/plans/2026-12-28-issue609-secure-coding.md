# Issue #609: secure coding rules and checks, implementation plan

**Spec:** `docs/superpowers/specs/2026-12-28-issue609-secure-coding-design.md`

**Goal:** the secure coding rules are written down, and the ones a machine can decide block a merge.

## Global Constraints

- No new dependency and no new workflow. Existing violations in shipped code are listed, not fixed.
- `VERSION`, `CHANGELOG.md`, `AGENT-READABLE BACKLOG.md` and `.claude/memory/` stay out of every commit.

### Task 1: The guard

**Files:**
- Create: `tools/secure-coding-guard.mjs`
- Modify: `tools/README.md`
- Test: `tests/tools/secure-coding-guard.test.js`

- [x] [T-001] Measure what each candidate finds today
- [x] [T-002] Write the failing tests: each rule on a violation and on a look-alike, the exceptions, the command
- [x] [T-003] Implement the checks and the exception list; run the file, all green

### Task 2: The rules

**Files:**
- Modify: `CONTRIBUTING.md`
- Modify: `.github/pull_request_template.md`
- Test: `tests/tools/secure-coding-guard.test.js`

- [x] [T-004] Write the failing tests: every rule has its marker, the CI names match the checks, both links exist
- [x] [T-005] Write the section and the links; run the affected suites, all green

## Test List

- [x] [T-006] tests/tools/secure-coding-guard.test.js (Tasks 1 and 2): 7 checks, exceptions, command, documentation
