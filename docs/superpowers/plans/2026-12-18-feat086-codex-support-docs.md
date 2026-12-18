# FEAT-086 implementation plan: Codex documentation

**Spec:** `docs/superpowers/specs/2026-12-18-feat086-codex-support-docs-design.md`. **Branch:**
`docs/issue-508-codex-support-docs`.

## Tasks

- [x] **Task 1: base.** Merge PRs #529, #528 and #511 into the branch. Install once with `--project --codex` and once
  with `--claude` in temporary folders, and compare the files with the pages.
- [x] **Task 2: `Harness-Support.md`.** Rewrite the Codex section.
- [x] **Task 3: `README.md`.** The "Where it runs" row, "If you use Codex", the flag rows, the Known limits entry.
- [x] **Task 4: the other wiki pages.** Fix every Codex mention; link to `Harness-Support.md` for detail.
- [x] **Task 5: verify.** The suites that read the README, the wiki or the docs, and
  `tests/unit/gitignore-block-parity.test.js`.
