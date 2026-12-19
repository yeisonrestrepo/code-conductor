# ARCH-011: plan

Spec: `docs/superpowers/specs/2026-12-19-arch011-fitness-functions-design.md`.

## Task 1: the checks

**Files:** `tests/fitness/installed-layouts.test.js`

- [x] Install each layout in a temporary folder and list the modules its files load that are missing.
- [x] Plant a link at each installed file and folder, install, and compare the files outside the project.
- [x] Run the file on `main`, on `eeaa8cd` (#528, before its fix) and on `a4baeb6` (#490, before its fix).

## Task 2: the evaluation

**Files:** `docs/fitness-functions.md`

- [x] Write the counts, the rules, the discarded candidates, the comparison and the decision.

## Task 3: tracked files

**Files:** `.gitignore`

- [x] Add the sorted lines for the three new documents.
- [x] Run `tests/fitness` and `tests/unit/gitignore-block-parity.test.js`.
