# FEAT-092: live Codex rows, implementation plan

**Goal:** the rows BUG-120, FEAT-088 and FEAT-089 left to the live suite run in the real Codex CLI, from the same
fixture the adapter tests use.

**Spec:** `docs/superpowers/specs/2026-12-19-feat092-live-codex-rows-design.md`.

**Tech stack:** Node ESM, vitest, GitHub Actions. No new dependency.

## Global constraints

- No guard, adapter or installer change. Records are not touched.
- `npm test` keeps its file set; the live files run only through `tests/live/vitest.config.mjs`.
- New files under `/docs/` get their `.gitignore` leaf in sorted position.

## Tasks

1. **Fixture.** `tests/fixtures/codex-payloads.js`: `writeEnvelope`, `writeRunFile` and the setups that use them accept
   the memory folder and the session id; the defaults keep every adapter test as it is.
2. **Harness.** `tests/live/codex/harness.mjs`: the shared layout's flags, the two session ids dropped, the stand-in
   MCP server in the config, `listHooks`. `mock-provider.mjs`: `toolCall`, `shellResult`, a script that is a function.
   New `rows.mjs` and `mcp-server.mjs`.
3. **Unit tests.** `tests/unit/codex-live-harness.test.js`: each payload kind becomes its item, every row runs on one
   leg at least, the grouping, the setup's folder and session, and the workflow's new paths.
4. **Live suite.** `tests/live/codex-rows.live.test.js`.
5. **Workflow.** The four trigger paths in `.github/workflows/codex-live.yml`.
6. **Wiki.** `.github/wiki/pages/Harness-Support.md`: "What has been checked" and "Known limits".
7. **Verify.** The live suite with codex-cli 0.178.0 on Windows and Linux; the harness unit tests, the adapter tests,
   the Codex orchestrate tests, the wiki tests and the `.gitignore` parity test.
