# Plan: FEAT-048 slice 8, context injection on Antigravity CLI

Spec: `docs/superpowers/specs/2026-11-30-feat048-antigravity-context-injection-design.md`

- [X] 1. Tests first:
  - `tests/hooks/antigravity-context.test.js` (AC1-4);
  - flat-handler cases in `tests/installer/settings-merge.test.js` (AC6);
  - Antigravity context cases in `tests/installer/deploy.test.js` (AC5).
  Run them and see them fail.
- [X] 2. `lib/installer/settings-merge.mjs`: `entryMatches` and `entryHasCommand` read the commands of a grouped entry or of a flat handler.
- [X] 3. `project-template/.agents/hooks/conductor-context.mjs`: the PreInvocation adapter.
- [X] 4. `project-template/.agents/hooks.json`: the flat `PreInvocation` entry.
- [X] 5. `lib/installer/deploy.mjs`: install the adapter and merge with both fingerprints.
- [X] 6. Pins: update `tests/installer/templates.test.js` if it lists the template's harness files. (It does not list `.agents/hooks`, so nothing changed.)
- [X] 7. Docs:
  - the README Antigravity rows;
  - the wiki Getting-Started `--antigravity` row;
  - `.gitignore` leaf lines for this spec and plan.
- [X] 8. Run the affected suites, then push and open the PR (Part of #97).
