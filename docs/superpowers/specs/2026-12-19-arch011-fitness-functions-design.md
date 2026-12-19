# ARCH-011: fitness functions, evaluated on past reviews

**Item:** `[ARCH-011]` (issue #543). Pillar 5: infrastructure, ecosystem and quality assurance.

**Status:** approved by the contributor on 2026-12-19; the owner reviews it in the pull request.

## Problem

Reviews confirm some architecture rules by reading code, although a test could confirm them. The issue asks how
often that happens, which rules are worth a test, and whether the result helps the reviewer.

## Design

1. **Count.** Read every review that requested changes in pull requests #289 to #560. Put each distinct finding in
   one group: already checked, an exact rule nobody checks, or a judgment.
2. **Prototype.** Two checks in `tests/fitness/installed-layouts.test.js`, on real installs in temporary folders:
   - every module an installed file loads is installed beside it;
   - the installer writes nothing outside the project through a planted link. It covers the Codex-only layout and
     the profile record, the places that state this rule.
3. **Proof.** Run both on the commits that held the real mistakes of #528 and #490.
4. **Comparison.** The `audit` role reviews both past changes, with and without the check results in its brief.
5. **Decision.** `docs/fitness-functions.md` holds the counts, the rules, the comparison and the decision.

## Out of scope

- Changes to the `audit` brief, to `/cc-review` or to any shipped command.
- Help for users to define their own fitness functions.
- New dependencies.

## Acceptance criteria

- [x] **AC1.** The document gives the counted findings, the chosen rules and the reasons for discarding the others.
- [x] **AC2.** Each check passes on `main` and fails on a real past mistake.
- [x] **AC3.** The document compares tokens and findings with and without the check results.
- [x] **AC4.** The document states one decision, and what follows from it.
- [x] **AC5.** Each rule has a stated reason and a way to change it.
