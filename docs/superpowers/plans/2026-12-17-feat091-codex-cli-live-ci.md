# FEAT-091: live Codex CLI suite in CI, implementation plan

**Goal:** a CI job that installs the packed code-conductor with `--project --codex` and drives the real Codex CLI
against it through a local mock provider.

**Spec:** `docs/superpowers/specs/2026-12-17-feat091-codex-cli-live-ci-design.md` (approved).

**Tech stack:** Node ESM, vitest, GitHub Actions. No new dependency.

## Global constraints

- No guard or adapter code changes; `dependencies` stays `{}`.
- No secret, no API key, no network call to a model provider.
- `npm test` keeps its file set: `tests/live/**` is excluded from the root config.
- New tracked files under `/docs/` get their `.gitignore` leaf in sorted position.

## Tasks

1. **Unit tests first.** `tests/unit/codex-live-harness.test.js`: SSE event order and item shapes, the server records
   bodies and ends with a final message, `callOutput`, availability (run, local skip, CI fail), config TOML with the
   Windows block only on win32, env isolation, install flags accepted by the CLI, the recorder hook runs through a
   shell, `shapeErrors` accepts the measured payloads and names a renamed, retyped or missing field, the workflow's
   triggers, legs, pin, permissions and no secrets, and the root config excludes `tests/live/**`.
2. **Mock provider and harness.** `tests/live/codex/mock-provider.mjs`, `harness.mjs`, `payload-shape.mjs`.
3. **Live suite.** `tests/live/codex-cli.live.test.js` and `tests/live/vitest.config.mjs`; exclude `tests/live/**`
   from the root `vitest.config.js` default project.
4. **Workflow.** `.github/workflows/codex-live.yml`.
5. **Verify.** Run the new unit file, `tests/installer/workflow.test.js` and `tests/unit/gitignore-block-parity.test.js`;
   run the live suite locally against codex-cli 0.178.0 (mock provider only, nothing billed).

## Commit order

1. `test: run the real Codex CLI in CI against an installed project [FEAT-091]`
