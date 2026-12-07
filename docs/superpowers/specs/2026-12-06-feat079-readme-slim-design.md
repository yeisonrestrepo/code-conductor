# FEAT-079: README slimmed to first-contact essentials with deep-dive content moved to the wiki

**Item:** `[FEAT-079]` (intake of issue #432). Pillar 4: dynamic initialization and onboarding.

## Problem

`README.md` is ~700 lines and serves two audiences at once: first contact (what this is, install, quickstart) and
deep-dive reference (guard details, memory internals, the repo file map, orchestrator walkthrough, harness mirror
tables). A new user scrolls past internals to find how to start; maintainers edit one file for both audiences.

## Solution

The README keeps first-contact material; every removed section lands in a wiki template under
`.github/wiki/pages/` (the wiki is derived: `wiki-sync.yml` regenerates it from these templates on every push to
main), merged into the page that already covers the topic, and reachable from a README link hub and `_Sidebar.md`.

**Stays in the README** — intro and "Why this exists"; Quickstart with Dependencies; "The ideal workflow, day to
day" with the proxy front door; "How it works" (three layers, one screen); a Skills section reduced to the offered
frontend design skills (whose security-relevant description `repo-invariants` pins); Install with its flags, the
CLAUDE.md merge contract and the .gitignore block; "What this is not"; Known limits; Instruments; Uninstall notes;
Contributing; License; and a new **wiki link hub**.

**Moves** — each with its destination page:

| README section | Destination |
|---|---|
| Walkthrough: `/cc-orchestrate` + Review loop configurations | Orchestrator-Guide |
| Walkthrough: `/cc-debug` | Commands-Reference |
| Where the token savings come from | FAQ (Token Usage) |
| Guard 3, and what it learned + The honest numbers | Guards-Reference |
| Command reference tables + the proxy agent paragraph | Commands-Reference |
| Guardrails (hooks), Guard details, Flow status, The other hooks | Guards-Reference |
| Skills detail (five always-active skills) | Skills |
| Memory architecture + Local state cache | Memory-Architecture |
| OpenCode / Antigravity CLI / Codex CLI subsections | Harness-Support (new page) |
| Language support | Commands-Reference |
| File structure (repository map) | Architecture-Overview (new "Repository layout" section) |

## Choices made

1. **Tests pinning moved prose are retargeted, not deleted.** Several suites assert documentation phrases against
   `README.md` (`role-profiles` AC6, `proxy-profile` AC7's file-map regex, `commands-parity`'s orchestrate and
   security pins). Each pin follows its phrase to the wiki template that now holds it; the assertion's intent — the
   documentation states X — is unchanged. `tests/tools/repo-invariants.test.js` is not retargeted: the sections it
   pins stay in the README, per the item's acceptance criteria.
2. **Harness mirrors get their own page** (`Harness-Support`) rather than growing Getting-Started: three
   status tables of ~20 rows each would double that page.
3. **The README's fuller prose wins on merge.** Where a wiki page held a condensed duplicate of a README passage,
   the README's complete version replaces it; where the page had no coverage, the content is added as a new
   section. Nothing is summarized away.
4. **Cross-references move with the content** (coordinated with `[BUG-112]`): root `CLAUDE.md`'s "See README.md
   for the pattern list" becomes the Guards-Reference wiki link the template already carries; in-README anchors to
   moved sections become wiki links.

## Acceptance criteria

- Every section removed from the README lands in a wiki page reachable from the README link hub and
  `_Sidebar.md`, with no content dropped.
- Cross-references to moved README content point at the new location.
- `tests/tools/repo-invariants.test.js` stays green unmodified: README keeps its heading as first byte, Known
  limits, Instruments, Quickstart and Install sections, `code-conductor@latest`, and the frontend-skills
  description.
- The `wiki-gen.mjs` generated-table markers (`<!-- wiki-gen:... -->`) stay intact.
- The full suite stays green, with retargeted pins reading the wiki templates.
