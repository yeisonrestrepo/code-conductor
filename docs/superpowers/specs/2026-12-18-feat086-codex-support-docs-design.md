# FEAT-086: README and wiki for the Codex support and its limits

**Status:** Approved in advance by the contributor. **Item:** `[FEAT-086]` (issue #508). Pillar 5: infrastructure,
ecosystem and QA. Documentation, and two agent texts.

## Problem

The README and the wiki describe Codex in one dense table. They do not say how to install for Codex, what the
installer asks, where the files go, or which limits stay. Some lines are out of date (`Getting-Started.md` omits the
compaction hook and the Codex offers).

## Solution

- `Harness-Support.md` holds all the Codex detail: install, files, what works, Windows, what was checked, limits.
- The README holds first contact: the table row, "If you use Codex" and one Known limits entry.
- Every other page says one line and links to `Harness-Support.md`.
- "Partial support" stays true, so `package.json`, the root `CLAUDE.md` and the GitHub About line do not change.
- Two Codex agent texts that were false are corrected through `CODEX_AGENT_SUBSTITUTIONS`: `conductor-audit` said no
  `AGENTS.md` is loaded, and `conductor-docs` named a file that does not exist. The Claude Code sources do not change.
- `[BUG-123]` shipped in PR #533, so the wiki describes its rules. Its README entry stays until the owner closes the
  backlog item, because `repo-invariants.test.js` lists every open defect there.

This branch is built on PRs #529, #528 and #511 and describes what they ship.

## Evidence

| Claim | Source |
|---|---|
| Codex-only layout, re-run, `.gitignore`, home folder, `--profile`, `--verbosity` | FEAT-085 spec; `lib/installer/codex-runtime.mjs`; `bin/code-conductor.mjs`; `tests/installer/codex-only-install.test.js` |
| Offers, defaults and where they write | FEAT-087 spec; `lib/installer/plugins.mjs`, `frontend-skills.mjs`, `codex-offers.mjs` |
| `AGENTS.md` and a kept `CLAUDE.md` | `lib/installer/agents-md.mjs`; `tests/installer/codex-agents-md.test.js` |
| Guards on shell reads, patches, dispatches; questions are blocks | `project-template/.codex/hooks/conductor-guard.mjs`; `tests/hooks/codex-guard.test.js` |
| Band agents' limits | FEAT-089 spec; `CONDUCTOR_ROLE_TOOLS` in `pre-tool-use.mjs` |
| `cc-orchestrate` | FEAT-088 spec; `tests/scripts/orchestrate-codex.test.js` |
| Windows sandbox, live coverage | FEAT-091 spec; `tests/live/`; `.github/workflows/codex-live.yml` |
| Trust, hosted tools, `write_stdin`, no `ask`, guardrail | Codex hooks documentation, read 2026-12-18 |
| Subagents inherit the sandbox | Codex subagents documentation, read 2026-12-18 |
| Node child processes | openai/codex#64509, open on 2026-12-18; 0.179.0 still denies `setsockopt` in `linux-sandbox/src/seccomp.rs` |

The live CI suite passed on Ubuntu and Windows with a scripted model in both layouts: shared at 4555bf1, and Codex-only
at 1f54bb8 (run 50352811259, where `--project --codex` installs Codex-only). The
hand measurements of 2026-12-18 (0.178.0, scripted model, Windows and WSL2) cover dispatch by name and the mechanics
of a `cc-orchestrate` run.
The limits were not measured again on 0.179.0. The read-only `.git` was measured on 0.178.0 (backlog, `[FEAT-086]`).

## Acceptance criteria

1. The README alone tells a Codex-only reader what works, what does not and the one manual step.
2. README and wiki agree with each other and with the live suite.
3. No page says that Codex reaches only Guard 3 or that band agents are not installed.
4. Each limit the issue lists is documented, and untested behavior is named as untested.

## Out of scope

`VERSION`, `CHANGELOG.md`, the backlog, and any code change other than those two agent texts.
