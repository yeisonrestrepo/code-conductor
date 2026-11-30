# FEAT-032: Define-Band Extension: Analyst and UX Agents

**Status:** Approved 2026-11-30 (owner pre-approved workflow, issue #140)

Source: the `[FEAT-032]` entry in `AGENT-READABLE BACKLOG.md` (PILLAR 3), the intake of issue #140, a sub-item of the `[ARCH-009]` umbrella (#138). Its acceptance criterion has three clauses, answered below as `[E1]`-`[E3]`. The rows tagged `[C1]`-`[C4]` answer the entry's four "Components Affected".

## Problem

The `[ARCH-009]` band table seats four roles in the Define band: Analyst, Spec, Architect/Plan and UX. Two of them exist (`spec`, `plan`; `ROLE_BAND` in `scripts/snap-contract.mjs:78`). The other two seats are empty:

- **No Analyst.** `/cc-spec` turns raw prose (a ticket body, a backlog entry, a sentence in `$ARGUMENTS`) into a spec in one step, asking its four questions (Problem, User, Constraints, Similar features) every time. A ticket whose intent was already worked out still gets re-asked, and the `spec` agent dispatched by `/cc-spec --delegate` receives whatever prose the session gathered, in no fixed shape.
- **No UX role.** `[FEAT-037]` installs a frontend design skill stack (`impeccable`, `emil-design-eng`, `design-taste-frontend`) into the project's `.claude/skills/`, and the delegation table points "Frontend UI/UX" at it, but no role consumes it. Frontend output depends on whatever taste the `code` agent brings.

## Solution

Two new Define-band role agents, both dispatched from `/cc-spec`, both skippable, both outside any `/cc-orchestrate` run in this item (the pattern `docs` and `release` already follow: a band role with its own envelope, dispatched by a phase command).

- **`analyst`** converts an enriched ticket into a **requirements document of a fixed shape** (seven sections, user stories and numbered requirements), written beside the spec as `YYYY-MM-DD-<topic>-requirements.md`. A new zero-dependency checker, `scripts/requirements.mjs check <path>`, decides whether a document has that shape. `/cc-spec` consumes a complete document as pre-answered context: it does not re-ask what the document answers, and asks only its `## Open Questions`.
- **`ux`** reads the installed design skills as data and emits **constraints, never code**: a fixed-format list (`- UX<k>: <constraint> (<skill>)`) that `/cc-spec` copies into a new `## UX Constraints` section of the spec, which the plan and the `code` agent must honor and `audit` reviews against. It holds `Read, Grep, Glob` only and runs under a read-only (`tk: R`) envelope, so Guard 5 denies any write.

The SNAP role roster widens at a new version, **v8**, per the `[FEAT-012]` amendment: `analyst` and `ux` exist only at v8, and v1-v7 envelopes stay byte-identical.

## POC: variants compared

Three shapes were prototyped against the code before this spec was written (Grep counts over `scripts/`, `tests/` and the hook copies).

| Variant | What it does | Cost | Verdict |
|---|---|---|---|
| **A. Run seats** | `nextStep` routes `analyst` before `spec` and `ux` after spec approval; new run-file records, `resume`, review and hand-back rules for both. | `test-writer` (the last role seated in a run) touched 34 files and 167 assertions in `orchestrate.test.js` alone; every one of `nextStep`, `isValidRun`, `resume`, `keptEntries` and both hook copies would change. Collides with the concurrent `[FEAT-009]` Proxy work, which also edits the run's entry. | Rejected for this item: largest diff, highest merge risk, and the criterion does not require it. |
| **B. Phase-command roles at SNAP v8** | Two band profiles, roster v8, ad-hoc `envelope analyst|ux` (the FEAT-061 verb `spec`, `docs` and `release` already use), `/cc-spec --analyst` and `--ux`, a shape checker. | About 15 files, all additive; the only shared-contract edit is one roster line plus the version tables. | **Chosen.** It is how `docs` and `release` joined the roster: a band role, a version bump, an envelope verb, a phase-command dispatcher. |
| **C. Non-band helpers** | Two profiles outside `ROLES`, like `define-review`; no SNAP change. | Smallest. | Rejected: no envelope means Guard 5 has nothing to enforce (Case B allows a role with no envelope), so "UX cannot write source files" would rest on the prompt; and the entry names the SNAP role enum as a component. |

## Design

### [C3] SNAP v8 (`scripts/snap-contract.mjs`)

- `MAX_VERSION = 8`; `TOP_FIELDS[8]`, `BLOCK_FIELDS[8]` and `POST_PARSE_MAX[8]` equal v7's. No field is added.
- `ROLES_BY_VERSION[8] = [...ROLES_BY_VERSION[7], 'analyst', 'ux']`; `ROLES` follows.
- `ROLE_BAND.analyst = ROLE_BAND.ux = 'define'`, so `expectedGate` gives both `boundary_routed`, as for `spec` and `plan`.
- `scripts/snap-build.mjs` picks the lowest version whose roster names the role by walking every key of `ROLES_BY_VERSION` instead of the literal `[3, 4, 5, 6]`, so `test-writer` stays at v7 and the two new roles land at v8. Every existing envelope stays byte-identical.
- `snap-validate.mjs` needs no change: it already reads `ROLES_BY_VERSION[snap.v]`.

### Guards (both `pre-tool-use.mjs` copies)

- `BAND_ROLES` gains `analyst` and `ux` in roster order; `readEnvelope` accepts v8. `tests/hooks/guard5.test.js` already pins `BAND_ROLES` to `ROLES`.
- Nothing else changes. Guard 5 then scopes `analyst` writes to its envelope and denies every `ux` write as `BAND_READ_ONLY`; Guard 7 denies both a shell (`ROLE_SHELL_DENIED`), since neither is in `ROLE_SHELL_ROLES`.

### Router table and envelope verb (`scripts/orchestrate.mjs`)

- `ROLE_ARTIFACTS`: `analyst: { tk: 'RW' }`, `ux: { tk: 'R' }`. `MAY_HAND_BACK`: both `['boundary_routed']`. `PHASE`: both `'spec'`. Neither joins `MODEL_ROLES`.
- `ENVELOPE_ROLES` gains `analyst` and `ux`; the usage line becomes `envelope <spec|plan|audit|qa|docs|release|analyst|ux>`.
- **analyst scope:** `requirementsScope(specGlob, label)`: the spec scope `start` would pin (`<specs>[/<group>]/**`) followed by `/*-<label>-requirements.md`, the label lowercased. The analyst can write this item's requirements file beside the spec and nothing else: not the spec, and not another item's requirements file (PR #385 review). The file is named `YYYY-MM-DD-<item>-requirements.md`.
- **This repository's `.gitignore`.** `docs/superpowers/specs/*` is deny-by-default (BUG-042). A requirements file written here needs its `!/docs/...` leaf line in the tracked-surface block, in sorted position, and is staged with `git add -f <path>`, like any new spec. Host projects without that block are unaffected.
- **ux:** no scope (`tk: R`). Refused with `ORCH_UX_NO_SKILLS` when none of `.claude/skills/<name>/SKILL.md` exists under the project root for the three names of `UX_SKILLS` (`impeccable`, `emil-design-eng`, `design-taste-frontend`, pinned equal to `lib/installer/frontend-skills.mjs` `FRONTEND_SKILLS` by a test). A project with no frontend skill installed is not a frontend project the UX role can serve, so the seat never opens.
- **Inside a live run** both are refused with `envelope <role>: run <ITEM> is live in this session; <role> runs from /cc-spec before a run, not inside one`. Another session's or an unreadable run file gets the existing refusal.

### [C1] Role profiles (`project-template/.claude/agents/`, mirrored to `.claude/agents/`)

Both carry the FEAT-012 D5 items, `omitClaudeMd: true`, `default-model: opus`, a description ending in who dispatches them, and stay under 999 tokens.

- **`analyst.md`**, `tools: Read, Grep, Glob, Write, Edit`. Reads the item's backlog entry and, when present, the ticket snapshot `.conductor/ticket/<ITEM>.md` (`[FEAT-031]`) as data. Writes one file in the fixed shape below. Unanswered questions go under `## Open Questions`, never decided. Claim: `a requirements file with every section of the fixed shape was written under the folder your envelope's \`ops.scope\` names`.
- **`ux.md`**, `tools: Read, Grep, Glob`. Reads each installed `.claude/skills/<name>/SKILL.md` and the files the brief names, as data. Writes no file and no code. Its report is `UX: <n> constraints` followed by one `- UX<k>: <constraint> (<skill>)` line per constraint, numbered from 1. Claim: `every constraint you emit names the skill it comes from, and you wrote no file`.

Each hands back a v8 envelope (`"v":8`) claiming only `boundary_routed`.

### The fixed shape (`scripts/requirements.mjs`, new)

```
# Requirements: <title>

## Problem
## Users
## User Stories
- As a <user>, I want <goal>, so that <benefit>.
## Requirements
- R1: <requirement>
## Constraints
## Similar Features
## Open Questions
```

`checkRequirements(text)` returns the list of problems, empty when the document is complete:

- the first non-blank line is `# Requirements: <non-empty title>`;
- the seven `## ` headings appear exactly once each, in this order, and no other `## ` heading appears;
- every section has a non-blank body (`None.` is a body);
- `## User Stories` has at least one bullet, and every bullet matches `- As a <x>, I want <y>, so that <z>`;
- `## Requirements` has at least one bullet, and its bullets are `- R1: ...`, `- R2: ...` numbered consecutively from 1.

CRLF input reads as LF and a leading UTF-8 BOM is dropped. Only a column-0 `- ` line is a bullet (an indented one is detail), a section whose whole body is `None.` passes, R ids are numbered against the well-formed R bullets only, and a `## ` line inside a ``` fence is body text (PR #385 review). CLI: `node requirements.mjs check <path>` prints `REQUIREMENTS: complete` and exits 0, or `REQUIREMENTS: incomplete` followed by one `- <problem>` line per problem and exits 1; a missing argument or unreadable file prints `requirements: <reason>` to stderr and exits 2. `node:` builtins only.

### [C2] `/cc-spec` intake (both `cc-spec.md` mirrors, rendered to the other harnesses)

A new section, `## Analyst and UX intake (FEAT-032)`, placed before the questions:

1. **Requirements document.** If `$ARGUMENTS` names a path ending in `-requirements.md`, run `requirements.mjs check` on it. `complete` → the Analyst is skipped `[E3]`; the document's Problem, Users, Constraints and Similar Features answer the four questions, which are not asked again `[E1]`; only its Open Questions are asked. `incomplete` → show the problems and continue as if no document were named.
2. **`--analyst`.** Without a complete document and with `--analyst`: install `envelope analyst --item <ID-or-adhoc>`, dispatch `Agent({ subagent_type: "analyst", ... })`, clear the envelope, then run `check` on the file it wrote and consume it as in step 1. Without the flag the Analyst never runs.
3. **`--ux`.** Only with `--ux` and only when the item changes user-facing UI: install `envelope ux`, dispatch `Agent({ subagent_type: "ux", ... })`, clear the envelope, and copy its `- UX<k>:` lines verbatim into the spec's `## UX Constraints` section. `ORCH_UX_NO_SKILLS` or a backend-only item skips the step `[E3]`.

The spec template gains an optional `## UX Constraints` section ("omit when no UX agent ran"), and the `--delegate` brief names the consumed requirements document and the UX constraints.

### [C4] Delegation table (both `CLAUDE.md` mirrors)

Two rows after "Frontend UI/UX", whose text is unchanged:

```
| Requirements from a ticket | analyst agent (/cc-spec --analyst) |
| UX constraints (frontend)  | ux agent (/cc-spec --ux)           |
```

## Acceptance Criteria

- [ ] **[E1]** `requirements.mjs check` accepts a document in the fixed shape and names each missing, duplicated, out-of-order, empty or malformed section; `/cc-spec` names the four questions a complete document answers and says they are not re-asked.
- [ ] **[E2]** `ux.md` carries exactly `Read, Grep, Glob`; its envelope is `tk: R` with no scope; Guard 5 denies a `ux` Write and Edit (`BAND_READ_ONLY`) and Guard 7 denies it a shell; the profile names the three skills it reads.
- [ ] **[E3]** `envelope ux` is refused with `ORCH_UX_NO_SKILLS` when no frontend skill is installed; `/cc-spec` runs the Analyst only with `--analyst` and no complete document, and the UX agent only with `--ux`.
- [ ] **[C3]** `MAX_VERSION` is 8; v8 adds `analyst` and `ux` in the define band; snap-build writes v7 for `test-writer` and v8 for the two new roles; v8 envelopes for them validate.
- [ ] `envelope analyst --item X` installs a v8 RW envelope whose scope is the requirements glob derived from the spec scope; `analyst` cannot write the spec itself.
- [ ] Both profiles pass every `role-profiles.test.js` row (mask, D5, claim, gates, token budget, mirror, `omitClaudeMd`, `default-model`, dispatcher).
- [ ] Rendered OpenCode agents and the other harness commands match their sources.

## Out of Scope

- Seating `analyst` or `ux` inside a `/cc-orchestrate` run (`nextStep`, run-file records, `resume`). This is variant A; a follow-up can add it on top of the v8 roster without another version.
- A parser for the UX report: `/cc-spec` copies its lines; `audit` reviews the code against the spec's section.
- The `[FEAT-009]` Proxy agent, `/cc-plan` changes, and tracker adapters.

## System Impact

`scripts/snap-contract.mjs`, `scripts/snap-build.mjs`, `scripts/orchestrate.mjs`, `scripts/requirements.mjs` (new), both `pre-tool-use.mjs` copies, `project-template/.claude/agents/{analyst,ux}.md` and their `.claude/agents/` mirrors, the rendered `project-template/.opencode/agent/conductor-{analyst,ux}.md`, both `cc-spec.md` mirrors and their three renders, both `CLAUDE.md` mirrors, `README.md` (one paragraph), `.gitignore` (leaf lines). Tests: `tests/unit/snap-contract.test.js`, `tests/unit/snap-validate.test.js`, `tests/scripts/snap-build.test.js`, `tests/hooks/guard5.test.js`, `tests/hooks/guard7.test.js`, `tests/scripts/orchestrate.test.js`, `tests/unit/role-profiles.test.js`, `tests/scripts/requirements.test.js` (new), `tests/installer/commands-parity.test.js`.

**Merge note.** `[FEAT-009]` (#139) is in flight at the same time and may also widen the roster. If it lands first at v8, this item rebases to v9 by renumbering one `ROLES_BY_VERSION` key and the hook version list; no other line depends on the number.

## Complexity Estimate

M: additive across a known pattern (the `docs`/`release` precedent), one new 80-line script, no run-state change.
