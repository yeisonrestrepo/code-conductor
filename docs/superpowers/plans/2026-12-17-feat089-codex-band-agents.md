# FEAT-089: install the band agents on Codex, implementation plan

**Goal:** `--project --codex` installs the 13 band agents as Codex agents, the Codex skills dispatch them, and a
read-only grammar is ready for #503's adapter.

**Spec:** `docs/superpowers/specs/2026-12-17-feat089-codex-band-agents-design.md` (approved).

**Tech stack:** Node ESM, vitest. No new dependency.

## Global constraints

- The Claude Code install, the OpenCode and the Antigravity renders do not change.
- `.codex/hooks/conductor-guard.mjs` is #503's and is not edited.
- Rendered files are regenerated with `node lib/installer/harness-commands.mjs --write`, never by hand.

## Tasks

1. **Tests first.** `tests/hooks/codex-read-only.test.js` (accepted forms, rejected commands, documented forms).
   `tests/installer/harness-commands.test.js`: `renderCodexAgent` shape, preamble by tool list, TOML escaping, `'''`
   guard, unknown tool, CRLF; drift count and `.codex/agents/` keys; committed skills dispatch `conductor-<role>`
   and no longer print the not-dispatched line; `CODEX_READ_FORMS` equals `READ_ONLY_FORMS`.
   `tests/installer/deploy.test.js`: agents installed with `codex` only, host agent kept, grammar installed.
   `tests/hooks/codex-band-roles.test.js`: plain rows that hold today, `it.fails` rows for #503.
2. **Grammar.** `project-template/.codex/hooks/conductor-read-only.mjs`.
3. **Render.** `renderCodexAgent`, `CODEX_AGENT_DIR`, `CODEX_READ_FORMS`, `codexAgentPreamble`; `renderAll` and
   `staleRenders` cover `.codex/agents/`. Drop the not-dispatched substitutions, rewrite `Agent({...})`, drop the
   live-run sentence in cc-spec and cc-plan, update `CODEX_PREAMBLE`. Run `--write`.
4. **Install.** `deployProject`: copy `.codex/agents/` and install the grammar with `codex`.
5. **Docs.** Wiki `Harness-Support.md` band-agent row; `.gitignore` leaves for the spec and plan.
6. **Verify.** Run the four test files above plus `tests/hooks/codex-guard.test.js`, `tests/installer/templates.test.js`
   and `tests/unit/gitignore-block-parity.test.js`.

## Commit order

One commit: `feat: install the band agents on Codex [FEAT-089]`.
