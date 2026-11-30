# Plan: FEAT-048 slice 9, band agents on Antigravity CLI

Spec: `docs/superpowers/specs/2026-11-30-feat048-antigravity-band-agents-design.md`

- [X] 1. Write the tests first, then run them and see them fail:
  - the plugin render cases in `tests/installer/harness-commands.test.js` (AC1);
  - the `invoke_subagent`, `send_message` and identity cases in `tests/hooks/antigravity-guard.test.js` (AC3-5);
  - the plugin install cases in `tests/installer/deploy.test.js` (AC6).
- [X] 2. `lib/installer/harness-commands.mjs`: `renderAntigravityAgent`, the workflow sentence, renderAll and staleRenders for the plugin folder.
- [X] 3. `project-template/.agents/plugins/code-conductor/plugin.json`, then `node lib/installer/harness-commands.mjs --write`.
- [X] 4. `project-template/.agents/hooks/conductor-guard.mjs`: the identity step, `invoke_subagent` and `send_message`.
- [X] 5. `lib/installer/deploy.mjs`: copy the plugin folder when `antigravity` is set.
- [X] 6. Docs: the README Antigravity rows, the wiki Getting-Started row, and the `.gitignore` leaves for this spec and plan.
- [X] 7. Live checks: `agy plugin validate` (AC2), then a deployed project dispatches a band agent (AC7).
- [X] 8. Run the affected suites, then push and open the PR (Part of #97).
