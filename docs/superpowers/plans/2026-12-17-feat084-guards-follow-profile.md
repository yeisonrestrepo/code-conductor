# FEAT-084: the guards and hooks follow the lean profile, implementation plan

**Goal:** under the opt-in lean profile, Guard 1 and Guard 3 ask instead of deny and verbosity-remind defaults to INFO;
strict and Guards 2, 4, 5, 6 and 7 do not change.

**Spec:** `docs/superpowers/specs/2026-12-17-feat084-guards-follow-profile-design.md` (approved 2026-12-17).

**Tech stack:** Node ESM (zero dependencies), bash, vitest.

## Global constraints

- `.claude/hooks/pre-tool-use.mjs` and `project-template/.claude/hooks/pre-tool-use.mjs` stay byte-identical, as do
  the two `profile.mjs` copies (the epic's exact content, shared with #472).
- Out of scope: the installer flag (#472) and the instruction text (#474).
- Never bare `git add -u`. New files under `docs/superpowers/` and `.claude/hooks/profile.mjs` take `git add -f`
  until their leaf lines land in the `.gitignore` tracked-surface block; tracked files take `git add -u <path>`.

## Tasks

1. **Tests first.** Add `tests/hooks/guard-profile.test.js`: the resolver's order and fallbacks; Guard 1 and Guard 3
   deny under strict and ask with the same reason under lean (env and file); `CC_PROFILE=strict` overrides a lean
   file; Guards 2, 4, 5, 6 and 7 byte-identical under both; the hook copied alone stays strict; verbosity-remind INFO
   under lean with no level. Run it and see the lean rows fail.
2. **Resolver.** Add `profile.mjs` to both hook directories with the contract's content.
3. **Front door.** In `pre-tool-use.mjs`: load `resolveProfile` through a dynamic import that falls back to strict;
   add `budgetDecision(payload)`; Guard 1 and `g3Blocked` decide through it, keeping `CC_GUARD3_WARN` first. Copy to
   the project-template mirror.
4. **Verbosity.** In `project-template/.claude/hooks/verbosity-remind.sh`, before the sanity guard, set INFO when no
   level was extracted and the profile is lean.
5. **Tracked surface.** Add the leaf lines for `profile.mjs`, the spec and this plan to `.gitignore`, sorted.
6. **Verify.** Run the new suite plus `guard3`, `guard3-port`, `guard4` to `guard7`, `pre-tool-use-contract`,
   `flow-events`, `hook-project-root`, the three adapter guard suites, `verbosity-remind`, `templates`, `flow-status`,
   `security-scan`, `proxy-profile` and `gitignore-block-parity`.
