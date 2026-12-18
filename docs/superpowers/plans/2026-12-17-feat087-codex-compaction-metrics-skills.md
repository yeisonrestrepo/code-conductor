# FEAT-087: compaction reset, cc-metrics, superpowers and design skills on Codex, implementation plan

**Goal:** a `--codex` install resets the turn counter on compaction, ships `cc-metrics` reading Codex
sessions, and offers superpowers and the frontend design skills where Codex reads them.

**Spec:** `docs/superpowers/specs/2026-12-17-feat087-codex-compaction-metrics-skills-design.md`.

**Tech stack:** Node ESM, vitest, `node:` builtins only.

## Global constraints

- Records are not touched: `VERSION`, package versions, `CHANGELOG.md`, the backlog, `.claude/memory/**`.
- A Claude Code-only install writes byte-identical files.
- Third-party installs keep explicit consent, pinned versions and fail-open.
- Run only the affected suites; gh neutralised.

## Tasks

1. **Compaction.** Test (`tests/hooks/codex-context.test.js`): a `PostCompact` payload runs
   `post-compact.sh`, prints nothing, and resets `turn-count.txt`; the template's `PostCompact` entry
   targets the context adapter. Test (`tests/installer/deploy.test.js`): an existing install gains the
   entry with the re-trust line. Code: `project-template/.codex/hooks.json`,
   `project-template/.codex/hooks/conductor-context.mjs`, the report line in `lib/installer/deploy.mjs`.
2. **Codex metrics reader.** Test (`tests/scripts/codex-metrics.test.js`) over synthetic rollouts: cwd
   filter, totals from the last `token_count`, peak context, compactions, malformed lines, missing
   dir, `--codex` dispatch through `session-metrics.mjs`. Code: `scripts/codex-metrics.mjs`,
   `scripts/session-metrics.mjs` main.
3. **cc-metrics Codex skill.** Tests (`tests/installer/harness-commands.test.js`,
   `tests/installer/deploy.test.js`): `cc-metrics` renders for Codex with `--codex`; an older render
   is no longer retired. Code: `CODEX_EXCLUDED`, `CODEX_SUBSTITUTIONS` in
   `lib/installer/harness-commands.mjs`; regenerate with `node lib/installer/harness-commands.mjs --write`.
4. **superpowers on Codex.** Test (`tests/installer/plugins.test.js`): `offerCodexSuperpowers`
   consent, spawn args, outcomes; Claude `already` line names Claude Code. Code: `lib/installer/plugins.mjs`.
5. **Frontend skills on Codex.** Test (`tests/installer/frontend-skills.test.js`): Codex install args,
   paths, hook lookup, record, re-trust line; Claude target unchanged. Code: `lib/installer/frontend-skills.mjs`.
6. **bin wiring.** Test (`tests/installer/cli.test.js`): `--project --codex` offers both agents with one
   answer; without `--codex` no Codex offer. Code: `bin/code-conductor.mjs`.
7. **Docs.** Wiki Harness Support and FAQ lines for the new behaviour.
