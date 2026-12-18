# FEAT-084: The guards and hooks follow the lean profile

**Status:** Approved 2026-12-17 (pre-approved by the user for the lean-profile epic, #471)

**Item:** `[FEAT-084]` (issue #473), part of the lean-profile epic `[FEAT-084]` (#471). Pillar 3: multi-agent
software factory.

## Problem

Guard 1 (a read of more than 150 lines with no limit) and Guard 3 (a Bash command that matches a mass content-dump
pattern) deny the call. The verbosity hook falls back to MIN, one sentence, when `verbosity.md` sets no level. Under the
opt-in `lean` profile these budget limits should warn rather than block, following the unhobbling-harnesses guidance
the epic cites. Guards 2, 4, 5, 6 and 7 protect a boundary, not a budget, and must not change.

## Profile contract

The resolver is `project-template/.claude/hooks/profile.mjs`, with a byte-identical copy at
`.claude/hooks/profile.mjs`, exactly as the epic's shared contract gives it: `CC_PROFILE`, then the field `profile` of
`<project>/.claude/conductor.json`, then `strict`. A missing file, bad JSON or an unknown value is `strict`.

## Solution

| Surface | strict (default) | lean |
|---|---|---|
| Guard 1, large read with no limit | deny | ask, same reason, same 150-line limit |
| Guard 3, content-dump, length or malformed command | deny (ask under `CC_GUARD3_WARN`) | ask, same reason, exactly as `CC_GUARD3_WARN` |
| verbosity-remind, no level in `verbosity.md` | MIN | INFO |
| Guards 2, 4, 5, 6, 7 | unchanged | unchanged, byte-identical output |
| context-guard | unchanged | unchanged (see Deferred) |

- `pre-tool-use.mjs` (both mirrored copies) loads `resolveProfile` with `await import('./profile.mjs')`. The import is
  dynamic, with a fallback to strict, because the file also runs alone: `scripts/security-scan.mjs` copies only the
  base commit's hook to a temporary directory, and the harness adapter suites copy only `pre-tool-use.mjs`. A static
  import would crash the hook there, and a crashed hook is the failure this file is designed never to have.
- The profile is resolved from the project root: the nearest ancestor of the payload's `cwd` that holds
  `.claude/conductor.json`, found with the same `findRootHolding` walk the boundary guards use, so a session started
  in a subdirectory still reads the project's choice. It is resolved only when Guard 1 or Guard 3 is about to decide,
  so an allowed call reads no extra file.
- Guard 7 already runs before Guard 3 on Bash, so a band role's shell deny still outranks a lean ask.
- **G1 limit:** kept at 150 under lean. The issue allows raising it, but any number would need a measurement this item
  does not have; the strict-vs-lean eval (#475) is where a different limit can be justified. Under lean the guard
  already stops blocking, which removes the budget cost the epic names.
- **Verbosity:** `project-template/.claude/hooks/verbosity-remind.sh` applies the profile only when no level was
  extracted; an explicit level always wins, and an invalid level still falls back to MIN. It asks `profile.mjs`, the
  file beside it, through one `node -e` call, starting from `${CLAUDE_PROJECT_DIR:-$PWD}` and walking up to the
  nearest `.claude/conductor.json` as the front door does, so the shell hook and `resolveProfile` never disagree
  (nested keys, case, a BOM). Any failure, such as no `node` or no resolver, means strict. Node is already required:
  every hook entry runs through `node`. There is no `.ps1` variant of this hook, so there is
  nothing else to keep in step. The global hook (`global/hooks/verbosity-remind.sh`) is unchanged: it runs only where
  no project hook exists, which is where no project profile exists either.

## Other harnesses

`project-template/.agents/hooks/conductor-guard.mjs` (Antigravity), the Codex adapter and the OpenCode plugin do not
share Guard 1 or Guard 3 logic: they spawn `pre-tool-use.mjs` and map its decision. The Antigravity adapter and the
OpenCode plugin read deny and ask alike as a block, so lean does not loosen Guards 1 and 3 there; the Codex adapter
relays the hook's JSON unchanged, so Codex handles the ask as it handles `CC_GUARD3_WARN`'s today. No change is
needed to keep them in step.

## Deferred

context-guard already prints the real turn count against the threshold (`Turn N/M`). It has no token or budget figure
to show: the `UserPromptSubmit` payload carries none, and computing one would mean reading the transcript on every
prompt. Showing real context numbers is left as a follow-up, recorded in the PR notes.

## Acceptance criteria

1. Strict passes the existing guard suites unchanged.
2. Under lean, from `CC_PROFILE` or from `conductor.json`, Guard 1 and Guard 3 ask with the reason strict denies with;
   `CC_PROFILE=strict` overrides a lean file.
3. Guards 2, 4, 5, 6 and 7 print byte-identical output under strict and lean.
4. The hook copied alone, without `profile.mjs`, behaves as strict and exits 0.
5. verbosity-remind emits INFO under lean when no level is set, MIN under strict, and keeps an explicit level.

Tests: `tests/hooks/guard-profile.test.js`.
