# BUG-121: Codex guard unbounded patch section count can exceed the hook timeout and let an unchecked patch through

**Status:** Approved 2026-12-18 by independent review (round 1)

**Item:** `[BUG-121]` (intake of issue #515, reported by the automated security review of the
`1.65.2` release candidate). Pillar 5: infrastructure, ecosystem and QA.

## Problem

On Codex, `project-template/.codex/hooks/conductor-guard.mjs` judges an `apply_patch` call by
parsing the patch into file sections (`parseSections`, `conductor-guard.mjs:103`), turning each
section into one or two Claude Code payloads (`sectionPayloads`, `:121`; an `Update File` with a
`Move to` gives two), and running the project's unchanged `.claude/hooks/pre-tool-use.mjs` once per
payload, one after another (`outputFor`, the loop at `:340`). Each run is a separate `node`
process bounded only by `GUARD_TIMEOUT_MS` (60 s, `:20`). Nothing bounds the number of sections.

Measured on this branch with the real guard in a temporary copy of the template: one section takes
about 40 ms and twenty sections about 810 ms, so the cost is linear at roughly 40 ms per run. A
patch with thousands of sections therefore runs for minutes, and in the worst case (a guard run
that hangs to its timeout) for thousands of minutes. `.codex/hooks.json` sets no `timeout` for the
`PreToolUse` hook, so Codex's own default applies. How Codex treats a call whose hook times out is
not verified (the issue says so too); if it lets the call through, that patch is applied with no
guard check.

Who is affected: anyone running Codex in a project installed with `--project --codex`. The attack
needs a crafted, oversized patch. It is no worse than the release before `1.65.2`, which did not
check `apply_patch` at all, but it is a fail-open path in a guard that is meant to fail closed
(the adapter's header comment: "whenever the guard cannot give a trustworthy verdict, answer
Claude's deny shape").

## Solution

The adapter denies an `apply_patch` call whose patch has more file sections than a fixed cap,
`MAX_PATCH_SECTIONS = 100`, before it runs the guard even once. The check sits in `patchCall`
(`conductor-guard.mjs:132`), right after `parseSections` succeeds and before the sections become
payloads, and uses the existing `blocked()` shape, so the answer is the same deny JSON every other
patch refusal gives. A patch at or under the cap goes through exactly the code it goes through
today. The cap is exported so a test can pin its value, and a test pins the behaviour on both
sides of it against a stub guard that records every run.

### Decisions this spec takes (the entry leaves them open)

1. **What is counted: file sections, not payloads.** The entry's criterion speaks of sections. A
   section is one `*** Add File:`, `*** Update File:` or `*** Delete File:` marker; a
   `*** Move to:` belongs to its `Update File` section and is not a section of its own (that is
   how `parseSections` already builds `files`). So the cap bounds the guard runs at
   `2 × MAX_PATCH_SECTIONS` = 200, a bound the spec states rather than hides.
2. **The value: 100.** At the measured ~40 ms per run, 100 sections cost about 4 s and the
   200-run bound about 8 s, well inside any plausible hook timeout, while 100 files is far above
   what an agent's single patch normally touches. A larger change is still possible: it is split
   across several `apply_patch` calls, each judged in full. The deny text says so.
3. **Where: after parsing, before any guard run.** Parsing is a single linear pass over the
   patch text in-process with no child process, so it is cheap even for a huge patch, and it must
   run first anyway: a malformed patch keeps its existing, more specific deny reason. Counting
   while parsing (stopping at section 101) would save nothing measurable and would change which
   reason a patch that is both malformed and oversized gets; the spec keeps parsing unchanged.
4. **Codex only.** The OpenCode plugin (`project-template/.opencode/plugin/conductor-guard.js`)
   has the same grammar but is not named by the entry, and its runtime's hook timeout semantics
   differ. The parity test (`tests/hooks/codex-patch-parity.test.js`) compares the two copies on
   a fixed corpus whose patches are all far under the cap, so it is unaffected; no over-cap case
   is added to that corpus, because there the two copies are now meant to differ.

## Behavior

### Main path

1. Codex sends `apply_patch` with a patch of N file sections, N ≤ 100.
2. The adapter parses it as today, finds N ≤ `MAX_PATCH_SECTIONS`, builds the payloads and runs
   the guard once per payload, in order, exactly as before this change. The answer (allow, the
   first denial naming its file, or a fail-closed deny) is byte-for-byte what it is today.

### Alternative paths

- **N = 100 exactly:** judged as today (the cap is inclusive).
- **N = 101 or more:** the adapter answers the deny JSON
  `code-conductor guard blocked "apply_patch": the patch has <N> file sections, more than the 100
  this guard checks in one call; split it into smaller patches` and runs the guard zero times.
- **100 `Update File` sections each with a `Move to`:** under the cap; 200 guard runs, judged as
  today.
- **Every other tool, and a subagent's patch:** unchanged. A subagent's oversized patch is denied
  by the same check, since `patchCall` serves both callers.

### Error cases

- **A malformed patch with more than 100 sections:** parsing fails first and the patch is denied
  with the existing grammar reason, as today; the cap never sees it.
- **A malformed marker after the 101st section:** the same, by the same order.
- **A missing or relative `cwd`:** denied before parsing, as today.

## Acceptance Criteria

- [ ] AC1: An `apply_patch` call whose patch has `MAX_PATCH_SECTIONS + 1` (101) valid file
      sections is denied with the deny JSON naming the section count and the cap, and the stub
      guard records zero payloads (no guard run).
- [ ] AC2: A much larger patch (for example 5000 sections) is denied the same way, with zero
      guard runs.
- [ ] AC3: A patch with exactly `MAX_PATCH_SECTIONS` (100) file sections is judged as today: the
      stub guard records one payload per section, in order, and the call is allowed.
- [ ] AC4: A 100-section patch whose last section the stub guard denies is denied with today's
      "the patch is blocked at <file>" text, so the cap does not change judging under it.
- [ ] AC5: A test pins the cap: `MAX_PATCH_SECTIONS` is exported from the adapter and asserted
      equal to 100, so changing it fails a test.
- [ ] AC6: A patch that is both malformed and over the cap gets the existing grammar deny reason,
      not the cap's.
- [ ] AC7: The existing suites stay green unchanged, including `tests/hooks/codex-guard.test.js`
      and `tests/hooks/codex-patch-parity.test.js`; `npm test` exits 0.

## Out of Scope

- Setting a `timeout` on the Codex `PreToolUse` hook in `.codex/hooks.json`, and verifying how
  Codex treats a call whose hook times out. Both are unverified Codex behaviour; the cap makes
  the question moot for patch size, which is what this entry asks.
- An aggregate deadline across the guard runs of one call. A single guard run that hangs to its
  60 s timeout is a separate failure (the guard's own speed), not caused by the patch's section
  count, and is not this entry.
- The OpenCode plugin and the Antigravity adapter (the latter does not map patches).
- The README "Known limits" line for `[BUG-121]`, `CHANGELOG.md`, `VERSION` and the backlog:
  records the release writes.

## System Impact

- `project-template/.codex/hooks/conductor-guard.mjs`: one exported constant and one guard
  clause in `patchCall`; the header comment gains `BUG-121`. A protected surface (hooks): the
  change only adds a deny path, so it tightens the guard and widens nothing.
- `tests/hooks/codex-guard.test.js`: a new `describe` for BUG-121, using the existing
  `stubProject()` recording guard and the `applyPatch` / `patchText` fixtures.
- No installer change: the installer copies the template file as it already does. No change to
  `pre-tool-use.mjs`, to the OpenCode plugin, or to the parity corpus.

### Files Requiring Full Read (deferred to /cc-plan)

- `project-template/.codex/hooks/conductor-guard.mjs` (lines 100-140 and 329-347, the parse,
  `patchCall` and the run loop), read here only through targeted searches.
- `tests/hooks/codex-guard.test.js` (lines 315-360, `STUB_GUARD`, `stubProject()` and the
  "what the guard receives" block the new tests sit beside).

## Complexity Estimate

S: one constant and one guard clause in one file, plus one test block that reuses the existing
stub guard and payload fixtures.
