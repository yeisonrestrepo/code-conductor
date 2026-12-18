# BUG-121: Codex guard unbounded patch section count, implementation plan

**Goal:** the Codex adapter denies an `apply_patch` call whose patch has more than `MAX_PATCH_SECTIONS` (100) file
sections before it runs the guard even once, and judges a patch at or under the cap exactly as today.

**Architecture:** one exported constant and one guard clause in `patchCall`
(`project-template/.codex/hooks/conductor-guard.mjs`), placed after `parseSections` succeeds and before the sections
become payloads, answering with the existing `blocked()` shape. One new `describe` in
`tests/hooks/codex-guard.test.js` drives the shipped hook command against the existing recording stub guard.

**Tech stack:** Node ESM, vitest 4. Test command: `npm test`.

**Spec:** `docs/superpowers/specs/2026-12-18-bug121-codex-guard-unbounded-patch-section-count-can-design.md`
(approved by independent review, round 1; sha256 `686477d1de55376a4cf23adf81f09b98a07cad4b51a1f8c6a899007967607e44`).
Its Decisions 1 to 4 are binding and are not repeated here.

## Global constraints

- Records are not touched: `VERSION`, the `package.json` and `package-lock.json` versions, `CHANGELOG.md`, the
  backlog, `.claude/memory/**`, and the README "Known limits" lines (spec, Out of Scope).
- No new dependency, no network, no workflow change, `tools/skip-baseline.json` unchanged.
- Protected surface touched: the Codex guard adapter (hooks). The change only adds a deny path. No change to
  `project-template/.claude/hooks/pre-tool-use.mjs`, `project-template/.codex/hooks.json`, the OpenCode plugin
  (`project-template/.opencode/`), the Antigravity adapter (`project-template/.agents/hooks/`), the installer, or the
  parity corpus (`tests/hooks/codex-patch-parity.test.js`). The installer is never run.
- Functions stay at 30 lines or fewer, flat with early returns; comments say why. No em dashes in authored text.
- Write `.mjs` and `.js` edits with the Edit tool, never a `cat` heredoc.
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*`, so `git add -f`; every
  other path in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan.

1. **Where the constant lives.** `export const MAX_PATCH_SECTIONS = 100;` sits directly under
   `GUARD_TIMEOUT_MS` (`conductor-guard.mjs:20`), with a why-comment: the cap bounds the guard runs of one call (at
   most two per section, a `Move to` adding the second), so an oversized patch is denied instead of outlasting the
   Codex hook timeout. It is above `blocked` (`:72`) and `patchCall` (`:132`), which read it at call time.
2. **The clause.** `patchCall` changes from one return line to three:

   ```js
   const parsed = parseSections(input.command, cwd);
   if (parsed.deny) return parsed;
   if (parsed.files.length > MAX_PATCH_SECTIONS) return tooManySections(parsed.files.length);
   return { payloads: parsed.files.flatMap(sectionPayloads), patch: true };
   ```

   with a one-line helper beside `blocked`, so the long reason text does not widen `patchCall`:

   ```js
   const tooManySections = (n) => blocked(`the patch has ${n} file sections, more than the ${MAX_PATCH_SECTIONS} this guard checks in one call; split it into smaller patches`);
   ```

   The deny text is the spec's, byte for byte: `code-conductor guard blocked "apply_patch": the patch has <N> file
   sections, more than the 100 this guard checks in one call; split it into smaller patches`. The grammar check
   still runs first (spec Decision 3), so a malformed oversized patch keeps its grammar reason (AC6).
3. **The header comment** line 2 becomes `// code-conductor guard adapter for the Codex CLI, BUG-094, BUG-120, BUG-121.`
   Nothing pins that line (searched: no test or source reads `BUG-094, BUG-120`).
4. **The test's expected reason is a literal**, with `100` written out rather than read from the constant, so the
   pin (AC5) and the text are checked independently: changing the constant fails both the pin and the text rows.
5. **Test timeouts.** Measured while planning: a 100-section patch through the adapter against a trivial stub guard
   takes about 4.1 s on this machine (about 40 ms per guard run, matching the spec). The two 100-section tests get
   `{ timeout: 90000 }`, above the 60 s `spawnSync` limit `runIn` already sets, so a slow CI leg fails at that
   limit with a readable status rather than at vitest's 30 s default. The over-cap rows run no guard and need none.

## Test predictions

Written before any run. `npx vitest run tests/hooks/codex-guard.test.js -t "BUG-121"` selects exactly the six tests
of the new describe `Codex adapter: the patch section cap (BUG-121)`; no existing test name in the file contains
`BUG-121` (searched).

After Task 1 (tests in, adapter unchanged), T-001-B:

| Test | State | Why |
|---|---|---|
| `pins the cap at 100 sections` | FAIL | `adapter.MAX_PATCH_SECTIONS` is `undefined` |
| `a 101-section patch is denied naming the count, with no guard run` | FAIL | today the patch is judged: allowed, 101 runs recorded |
| `a 5000-section patch is denied naming the count, with no guard run` | FAIL | today 5000 guard runs take about 200 s; `runIn`'s 60 s `spawnSync` limit kills the shell, `status` is not 0 |
| `a 100-section patch is judged as today: one run per section, in order, allowed` | PASS | under the cap, unchanged path |
| `a 100-section patch denied at its last section names that file` | PASS | under the cap, unchanged path |
| `a malformed patch over the cap gets the grammar reason, not the cap` | PASS | parsing already denies first |

So 3 failed, 3 passed, and the rest of the file skipped by the filter. The red run takes about a minute because of
the 5000-section row; that is expected, not a hang.

After Task 2, T-002-C: the same filter, 6 passed. T-002-D: the whole file passes with the same skipped set as before
the change. T-003-A: `npm test` exits 0, no new skip.

---

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Modify `.gitignore`: add the leaf
    `!/docs/superpowers/plans/2026-12-18-bug121-codex-guard-unbounded-patch-section-count-can.md` to the tracked-surface
    block in sorted position, after `!/docs/superpowers/plans/2026-12-17-feat090-guards-1-and-4-for-shell-reads-on-codex-and.md`
    and before `!/docs/superpowers/plans/pillar-3/2026-12-07-feat080-orchestration-eval-harness.md`. Depends on nothing.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-18-bug121-codex-guard-unbounded-patch-section-count-can.md`,
    then `git add -u .gitignore`. Depends on T-000-A.
  - [X] [T-000-C] Commit (runner): `docs: plan for capping the Codex guard's patch section count [BUG-121]`.
    Depends on T-000-B.

### Task 1: the tests first, and the predicted red run

**Files:**
- Test: `tests/hooks/codex-guard.test.js`

- [X] [T-001] Task 1: the BUG-121 tests
  - [X] [T-001-A] Modify `tests/hooks/codex-guard.test.js`: insert the block below directly after the closing `});` of
    `describe('Codex adapter: the patch fails closed (BUG-120, AC9)', …)` and before the
    `describe('Codex adapter: AC8 against the real guard and pins (BUG-120)', …)` line. It reuses `stubProject`,
    `recorded`, `shape`, `run`, `decide`, `decisionOf`, `expectDenied`, `applyPatch`, `patchText`, `join` and the
    `adapter` import, all already in scope; no import changes. Text, verbatim:

    ```js
    // BUG-121: a patch with more file sections than the cap is denied before any guard run, so its
    // guard runs cannot outlast the Codex hook timeout. At or under the cap nothing changes.
    const manySections = (n) => Array.from({ length: n }, (_, i) => [`*** Add File: s${i}.txt`, '+x']).flat();
    const capReason = (n) => `code-conductor guard blocked "apply_patch": the patch has ${n} file sections, more than the 100 this guard checks in one call; split it into smaller patches`;

    describe('Codex adapter: the patch section cap (BUG-121)', () => {
      const CAP = 100;
      it('pins the cap at 100 sections', () => {
        expect(adapter.MAX_PATCH_SECTIONS).toBe(CAP);
      });
      it.each([CAP + 1, 5000])('a %i-section patch is denied naming the count, with no guard run', (n) => {
        const dir = stubProject();
        expect(decide(dir, applyPatch(dir, patchText(...manySections(n))))).toEqual({ decision: 'deny', reason: capReason(n) });
        expect(recorded(dir)).toHaveLength(0);
      });
      it('a 100-section patch is judged as today: one run per section, in order, allowed', { timeout: 90000 }, () => {
        const dir = stubProject();
        expect(decide(dir, applyPatch(dir, patchText(...manySections(CAP)))).decision).toBe('allow');
        expect(recorded(dir).map(shape)).toEqual(Array.from({ length: CAP }, (_, i) => ['Write', join(dir, `s${i}.txt`)]));
      });
      it('a 100-section patch denied at its last section names that file', { timeout: 90000 }, () => {
        const dir = stubProject();
        const res = decide(dir, applyPatch(dir, patchText(...manySections(CAP - 1), '*** Add File: denied.txt', '+y')));
        expect(res.decision).toBe('deny');
        expect(res.reason.startsWith(`code-conductor on Codex: the patch is blocked at ${join(dir, 'denied.txt')}:`)).toBe(true);
        expect(recorded(dir)).toHaveLength(CAP);
      });
      it('a malformed patch over the cap gets the grammar reason, not the cap', () => {
        const dir = stubProject();
        const res = run(dir, applyPatch(dir, patchText(...manySections(CAP + 1), '*** Frobnicate: x')));
        expectDenied(res, ['not an exact marker']);
        expect(decisionOf(res).reason).not.toContain('file sections');
        expect(recorded(dir)).toHaveLength(0);
      });
    });
    ```

    Rows map to the spec: pin AC5; 101 AC1; 5000 AC2; 100 allowed AC3; 100 denied at the last AC4; malformed AC6.
    Depends on nothing.
  - [X] [T-001-B] Run `npx vitest run tests/hooks/codex-guard.test.js -t "BUG-121"`. Expected: exactly the Test
    predictions table after Task 1 (3 failed, 3 passed). Any other result halts the task. Depends on T-001-A.
  - [X] [T-001-C] `git add -u tests/hooks/codex-guard.test.js docs/superpowers/plans/2026-12-18-bug121-codex-guard-unbounded-patch-section-count-can.md`.
    Depends on T-001-A and T-001-B.

### Task 2: the cap in the adapter

**Files:**
- Modify: `project-template/.codex/hooks/conductor-guard.mjs`

- [X] [T-002] Task 2: the cap
  - [X] [T-002-A] Modify `project-template/.codex/hooks/conductor-guard.mjs` per Decisions 1 to 3: the header line,
    `MAX_PATCH_SECTIONS` with its why-comment under `GUARD_TIMEOUT_MS`, `tooManySections` directly under `blocked`,
    and the clause in `patchCall`. Nothing else in the file changes. Depends on T-001-C.
  - [X] [T-002-B] Check `patchCall` and the new helper: at most 30 lines, flat (code-simplifier). Depends on T-002-A.
  - [X] [T-002-C] Run `npx vitest run tests/hooks/codex-guard.test.js -t "BUG-121"`. Expected: 6 passed.
    Depends on T-002-A.
  - [X] [T-002-D] Run `npx vitest run tests/hooks/codex-guard.test.js tests/hooks/codex-patch-parity.test.js`.
    Expected: both pass whole, the skipped set unchanged (AC7). Depends on T-002-C.
  - [X] [T-002-E] Run `git diff --stat origin/main -- project-template/.claude project-template/.codex/hooks.json project-template/.opencode project-template/.agents lib tests/hooks/codex-patch-parity.test.js tests/fixtures`.
    Expected: empty (spec, System Impact). Depends on T-002-A.
  - [X] [T-002-F] `git add -u project-template/.codex/hooks/conductor-guard.mjs tests/hooks/codex-guard.test.js docs/superpowers/plans/2026-12-18-bug121-codex-guard-unbounded-patch-section-count-can.md`.
    Depends on T-002-A to T-002-E.

### Task 3: full suite and the build commit

- [X] [T-003] Task 3: verify and commit
  - [X] [T-003-A] Run `npm test`. Expected: exit 0, no failure, the same skipped set as before (AC7). Depends on T-002-F.
  - [X] [T-003-B] `git add -u docs/superpowers/plans/2026-12-18-bug121-codex-guard-unbounded-patch-section-count-can.md`.
    Depends on T-003-A.
  - [X] [T-003-C] Commit (runner): `fix: the Codex guard denies a patch with more than 100 file sections before any guard run [BUG-121]`.
    Depends on T-003-B.

## Test list

- [X] [T-101] `tests/hooks/codex-guard.test.js` (Task 1): the cap pinned at 100 (AC5); 101 and 5000 sections denied
  with the cap text and zero guard runs (AC1, AC2); 100 sections allowed with one run per section in order (AC3);
  100 sections denied at the last naming it, 100 runs (AC4); a malformed 101-section patch denied with the grammar
  reason and zero runs (AC6).

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (the spec is already committed).
2. Tasks 1 to 3: one build commit (runner) with the adapter, the tests and the ticked plan. Tasks 1 and 2 stage only;
   the commit is T-003-C, after the full suite.

## Identified risks

- **The red run is slow.** The 5000-section row runs today's adapter until `runIn`'s 60 s limit kills the shell; the
  `node` adapter under it may keep spawning stub guards in its temp project until it ends. That is a one-off of the
  red step; `afterAll` removes the directory, and once the cap is in the row runs no guard. If the red run instead
  shows the row passing, the filter or the build is wrong: stop.
- **A slow CI leg on the 100-section rows.** About 4 s here; the rows carry a 90 s vitest timeout and inherit the 60 s
  `spawnSync` limit, so only a leg about 15 times slower fails, and it fails with `status` not 0, which names the cause.
- **Stub guard file names.** The stub denies any path ending in `denied.txt` and asks on `asked.txt`; the generated
  names are `s<i>.txt`, so no generated section trips either rule by accident.
- **Windows paths.** Expected paths are built with `join(dir, …)`, never a literal `/`, as the BUG-120 rows do.
- **Parity suite.** Its corpus is far under the cap, so it does not move; T-002-D proves it. An over-cap row is
  deliberately not added there (spec Decision 4).
- **The deny text drifts from the spec.** The test compares the whole reason with `toEqual`, so any wording change
  fails AC1 and AC2 with a readable diff.
