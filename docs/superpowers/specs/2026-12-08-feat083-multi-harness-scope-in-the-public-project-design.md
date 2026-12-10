# FEAT-083: Multi-harness scope in the public project descriptions

**Status:** Approved 2026-12-08 by independent review (round 1)

**Item:** `[FEAT-083]` (intake of issue #460). Pillar 5: infrastructure, ecosystem and quality assurance.

## Problem

Since `[FEAT-048]` the installer ships support for three more harnesses next to Claude Code: OpenCode (`--opencode`),
Antigravity CLI (`--antigravity`) and Codex CLI (`--codex`), parsed at `bin/code-conductor.mjs:41-45`. The project's
one-line descriptions still name Claude Code only, so a reader arriving from npm, a search result or a shared link
learns a narrower scope than the installer ships.

Measured on this branch (base `d66ce635`, which already carries PR #458):

| Surface | Today | Names the other harnesses |
|---|---|---|
| `package.json` `description` (the npm page) | "A governance layer for Claude Code sessions: hooks that check an agent's commands before they run, a spec-first workflow, and project memory the next session reads." | No |
| GitHub About line | The same sentence (FEAT-038 made them identical), per the issue, read 2026-12-08 | No |
| `package.json` `keywords` (11 terms) | `agentic-development` ... `spec-driven-development` | No |
| GitHub topics | The 11 keywords plus `agent-skills`, `ai-governance`, `token-efficiency` (14), per the issue | No |
| `tests/tools/repo-invariants.test.js:100-111` | Pins the description, its ASCII and one-sentence rules, and the keyword list | n/a |
| `README.md` tagline (line 8) | "Make Claude Code work like a senior engineer, not an enthusiastic intern." | No, and claims no exclusivity |
| `README.md` introduction (lines 14-16) | Lead sentence names Claude Code; line 16, added by PR #458, says "It is built for Claude Code, and its guards and commands also install for OpenCode, Antigravity CLI and Codex CLI. Coverage differs by harness: see [Supported harnesses](#supported-harnesses)." | Yes, since #458 |
| `.github/wiki/pages/Home.md` opening (lines 3-5) | Tagline plus "a drop-in governance layer for Claude Code"; the harnesses appear only in a navigation row (line 14) | Not in the opening |
| `.github/wiki/pages/FAQ.md` "What is code-conductor?" (line 7) | "A governance layer for Claude Code that installs ..." | No |
| Root `CLAUDE.md` Project Identity (line 7) | "A spec-first, token-efficient Claude Code configuration that turns AI-assisted coding into a disciplined, repeatable engineering workflow." | No |
| `docs/launch/SHOW-HN-DRAFT.md` | "a governance layer for Claude Code sessions" | No |

Coverage is not equal across harnesses (README "Supported harnesses", wiki `Harness-Support.md`): OpenCode enforces
Guards 1 to 4 and Guards 5 to 7 for subagents; Antigravity CLI enforces Guards 1 to 4, and 5 and 7 for a band agent
dispatched by a phase command; Codex CLI enforces Guard 3 on shell commands only, after hook trust, and installs no
band agents. Any new wording must therefore not imply parity: "built for Claude Code, also installs for ..." is true,
"works with any coding agent" is not.

## Solution

One new sentence (V1) becomes the npm description, the GitHub About line and the root `CLAUDE.md` Project Identity
description. It keeps FEAT-038's three backed clauses and adds the scope with a non-parity qualifier. The README
opening already states that scope (PR #458) and does not change; the wiki Home opening and the FAQ answer gain the same
scope in README's own words. One list (V2) becomes both the npm `keywords` and the GitHub topics again: the three
topics the GitHub side carries alone join the keywords, and three harness terms join both. The existing invariant
test pins V1 and V2, and one new test pins that every repository-side description surface names the four harnesses
with the same qualifier, and that the installer still parses the three flags. The GitHub half (About line, topics) is
an owner checklist of exact values to paste, as in FEAT-038.

## The exact values

### V1: description (npm `description`, GitHub About line, root `CLAUDE.md` Project Identity, identical)

```
A governance layer built for Claude Code that also installs for OpenCode, Antigravity CLI and Codex CLI, with coverage that differs by harness: hooks that check an agent's commands before they run, a spec-first workflow, and project memory the next session reads.
```

263 characters (measured with `node`), under GitHub's 350-character About limit. Printable ASCII only. One
sentence-ending mark: the regex the test applies, `/[.!?](\s|$)/g`, matches only the final period.

| Clause | Backed by |
|---|---|
| "A governance layer built for Claude Code" | README introduction, lines 14 and 16 ("built for Claude Code"); README "Supported harnesses": "Claude Code is the primary harness" |
| "that also installs for OpenCode, Antigravity CLI and Codex CLI" | `bin/code-conductor.mjs:41-45` (`--opencode`, `--antigravity`, `--codex`); README line 16 "also install for", verbatim scope |
| "with coverage that differs by harness" | README line 16 "Coverage differs by harness"; the per-harness table in README "Supported harnesses" and wiki `Harness-Support.md`. This is the non-parity clause the issue requires |
| "hooks that check an agent's commands before they run" | Kept from FEAT-038. True on every harness that receives it: Guard 3 checks shell commands on all four (on Codex CLI after hook trust, which the qualifier covers) |
| "a spec-first workflow" | Kept from FEAT-038. The `cc-*` commands install on all four harnesses (slash commands, OpenCode commands, Antigravity workflows, Codex skills) |
| "and project memory the next session reads" | Kept from FEAT-038. The memory files are plain project files, read by the same commands on every harness |

**Choices this entry left open, and the one taken:**

- **"built for Claude Code", not "for Claude Code sessions".** "for Claude Code sessions" followed by "also installs
  for" would read as if the others were second installs of the same thing; "built for" says which harness is primary,
  as README line 16 does.
- **Names, not a count.** "four harnesses" alone would hide that one is primary; naming them is searchable and lets
  the qualifier attach to the named three.
- **Harness names as the installer and README spell them**: "OpenCode", "Antigravity CLI", "Codex CLI". "Antigravity
  CLI", not "Antigravity": only the `agy` CLI is covered, not the IDE or app (`Harness-Support.md:29`).
- **Rejected wordings**: "works with any coding agent" and "for AI coding agents" (imply coverage the installer does
  not ship); "with partial support for ..." (understates OpenCode, which enforces Guards 1 to 4, and 5 to 7 for subagents).

### V2: keywords and topics (one list, used for both)

In the order npm stores them (code-point order, as today):

```
agent-skills, agentic-development, ai-agents, ai-governance, antigravity-cli, claude, claude-code, claude-code-hooks, claudecode, cli, codex-cli, developer-tools, guardrails, opencode, skills, spec-driven-development, token-efficiency
```

17 terms, lowercase with hyphens, each under 50 characters: inside GitHub's topic format and its 20-topic limit.

| Added term | To | Backed by |
|---|---|---|
| `agent-skills` | keywords | Already a topic. `skills/` ships in the package's `files`; the installer copies them to `~/.claude/skills/` |
| `ai-governance` | keywords | Already a topic. V1's lead noun, "governance layer" |
| `token-efficiency` | keywords | Already a topic. README introduction, line 14: "It cuts token usage along the way"; the read guards' purpose |
| `opencode` | both | `--opencode`; `lib/installer` OpenCode plugin and commands |
| `antigravity-cli` | both | `--antigravity`; the `agy` CLI only, so the topic does not claim the IDE |
| `codex-cli` | both | `--codex`; names the product, where a bare `codex` would also match unrelated projects |

**Reconciliation: the lists become identical.** FEAT-038 defined one list for both listings and the test's comment
says "The keyword list doubles as the GitHub topic list". The drift since then came from three topics added on the
GitHub side only. Each is backed, so the change adds them to the keywords rather than removing them from GitHub. No
term is removed from either list. Keywords name what can be searched, not coverage; the parity limit lives in V1's
qualifier.

## Behavior

### Main path

1. **Repo half**, on the feature branch, through the plan:
   - `package.json`: `description` set to V1, `keywords` set to V2. No other field changes (the version is a
     release record).
   - `tests/tools/repo-invariants.test.js`: the existing FEAT-038 test pins V1 and V2 in place of the old values; its
     ASCII and one-sentence assertions stay unchanged and must pass on V1. Its comment gains that the description now
     also appears in root `CLAUDE.md`.
   - Same file, one new test ("states the same harness scope on every repository description surface"): for each of
     `package.json` `description`, the README opening (the text before the first `\n---\n`), the wiki `Home.md`
     opening (same rule), the wiki `FAQ.md` "What is code-conductor?" answer (from its `### ` heading to the next
     `### `), and the root `CLAUDE.md` `- Description:` line, it asserts the text contains `Claude Code`,
     `OpenCode`, `Antigravity CLI`, `Codex CLI` and, case-insensitively, `differs by harness`. It also asserts the
     root `CLAUDE.md` description line equals `package.json` `description`, and that `bin/code-conductor.mjs` parses
     `'--opencode'`, `'--antigravity'` and `'--codex'`, so the harness list cannot outlive an installer flag
     silently.
   - Root `CLAUDE.md` line 7: `- Description: ` followed by V1.
   - `.github/wiki/pages/Home.md`: after the line-5 paragraph, one new paragraph, README line 16 adapted to the wiki's
     link form: "It is built for Claude Code, and its guards and commands also install for OpenCode, Antigravity CLI
     and Codex CLI. Coverage differs by harness: see [Harness Support](Harness-Support)."
   - `.github/wiki/pages/FAQ.md` line 7 becomes: "A governance layer built for Claude Code that installs slash
     commands, hooks, guardrails, and a persistent memory system. It enforces a spec-first workflow and cuts token
     usage. Its guards and commands also install for OpenCode, Antigravity CLI and Codex CLI, and coverage differs by
     harness: see [Harness Support](Harness-Support)."
2. **PR and merge** through the usual gate. The wiki pages publish from `.github/wiki/pages/` as they do today.
3. **npm** picks up V1 and V2 at the next publish, which the release cuts; nothing here publishes.
4. **Owner checklist (below)**, after the merge, so the About's source of truth is on `main`.
5. **Verify GitHub, read-only**: `gh repo view yeisonrestrepo/code-conductor --json description,repositoryTopics`
   shows the description equal to V1 byte for byte and the topic set equal to V2 as a set.

### Owner checklist (copy, do not compose)

Run once, after the PR merges. Either the web UI or the command.

**Web UI.** github.com/yeisonrestrepo/code-conductor, gear icon beside **About**:

- **Description:** paste V1 exactly.
- **Topics:** add `opencode`, `antigravity-cli`, `codex-cli`. Remove none. The result is the 17 terms of V2.
- Save.

**Or, one command:**

```bash
gh repo edit yeisonrestrepo/code-conductor \
  --description "A governance layer built for Claude Code that also installs for OpenCode, Antigravity CLI and Codex CLI, with coverage that differs by harness: hooks that check an agent's commands before they run, a spec-first workflow, and project memory the next session reads." \
  --add-topic opencode,antigravity-cli,codex-cli
```

If the installed `gh` rejects the comma-separated form, repeat `--add-topic` once per term.

### Alternative paths

- **The topics on GitHub differ from the issue's reading** (a topic added or removed after 2026-12-08). Step 5's set
  comparison shows the difference. The owner makes the set equal V2: a backed term found only on GitHub is a V2
  change for a follow-up item, not a silent extra; an unbacked one is removed.
- **A future harness flag** (a fifth harness) changes `bin/code-conductor.mjs`, V1, V2 and the scope test together.
  The scope test does not detect a new flag on its own: it pins the three named flags, and a new one is caught by its
  own item's spec, as `multi-agent` was held for its item in FEAT-038.
- **A harness is dropped**: removing its flag fails the new test's flag assertion, which points at the descriptions
  that still name it.
- **The About line is not updated after merge.** npm and the repository say V1, GitHub says the old sentence. Nothing
  is broken, but the AC is not met until step 5 passes; the release that ships this item holds its closing note on it.

### Error cases

- **Someone edits `package.json` `description` alone**: the FEAT-038 test fails on the exact-text pin, and the new
  test fails on the `CLAUDE.md` equality.
- **A curly apostrophe or an en dash reaches V1 through a paste**: the ASCII assertion fails.
- **A wiki or README edit drops a harness name or the qualifier from an opening**: the new test fails and names the
  surface.
- **`gh repo edit` rejects the description** (for example a quoting error in the shell): GitHub keeps the old About;
  step 5 shows it; the owner retries with the web UI.

## Acceptance Criteria

- [ ] `package.json` `description` equals V1; it is printable ASCII and contains exactly one sentence-ending mark,
      as the existing assertions check.
- [ ] `package.json` `keywords` equals V2, in V2's order; `tests/tools/repo-invariants.test.js` pins both values.
- [ ] Root `CLAUDE.md` Project Identity `- Description:` equals V1, and a test asserts it equals `package.json`
      `description`.
- [ ] The README opening, the wiki `Home.md` opening and the wiki FAQ "What is code-conductor?" answer each name
      Claude Code, OpenCode, Antigravity CLI and Codex CLI and state that coverage differs by harness; a test asserts
      it for each surface, plus the description and the `CLAUDE.md` line.
- [ ] A test asserts `bin/code-conductor.mjs` parses `--opencode`, `--antigravity` and `--codex`, the scope the
      descriptions name.
- [ ] No description surface says or implies equal coverage: each carries the "differs by harness" qualifier, and
      none uses "any coding agent" or an equivalent.
- [ ] After the merge, `gh repo view --json description,repositoryTopics` shows the description equal to V1 and the
      topic set equal to V2 (owner step, verified read-only).
- [ ] `npm test` passes; no record file (`VERSION`, `CHANGELOG.md`, backlog, memory, the `package.json` version)
      changes.

## Out of Scope

- **The taglines** ("Make Claude Code work like a senior engineer, not an enthusiastic intern.") in README line 8 and
  wiki `Home.md` line 3. Decision: they stay. A tagline is the project's voice, not its scope statement: it names the
  primary harness and claims no exclusivity, so it stays true, and the scope sentence follows it within the same
  opening on both pages. Rewriting it is a branding choice no criterion here requires.
- **The README introduction.** PR #458's line-16 sentence already states the scope with the qualifier; this item only
  pins it with the new test.
- **`docs/launch/SHOW-HN-DRAFT.md`.** Decision: it picks up the scope in its own rewrite. The draft carries a ruling
  (its line 5): "The figures below are known stale ... and are not patched piecemeal. The draft is regenerated once, on
  posting eve." Editing one sentence here would be the piecemeal patch that ruling forbids; the regeneration reads the
  tree, where V1 and the README opening will state the scope.
- **The social preview card** (already lists the four harnesses, per the backlog entry) and every other launch-kit
  file.
- **Coverage itself.** No guard, adapter or installer behavior changes; the wording follows coverage, not the reverse.
- **The other wiki pages.** `Harness-Support.md`, `Architecture-Overview.md` and `Getting-Started.md` already state the
  scope, per the entry.
- **Publishing to npm and the version bump**: release-side.

## System Impact

- `package.json`: `description`, `keywords`. No dependency, script or version change.
- `tests/tools/repo-invariants.test.js`: the FEAT-038 test (lines 96-111) updated; one new test in the same
  `describe`. It may reuse the file's `read` helper; the FAQ slice needs `### ` boundaries, which the `section`
  helper (`## ` only) does not cover, so the new test slices on its own.
- Root `CLAUDE.md` line 7. Checked: the other tests that read root `CLAUDE.md`
  (`tests/unit/staging-convention.test.js:87`, `tests/tools/repo-invariants.test.js:79` and `:157`) read other
  sections or search for unrelated needles; V1 contains none of them. Line 157 treats root `CLAUDE.md` and
  `project-template/CLAUDE.md` as mirrors only for the FRONTEND_ONLY and delegation rows; the template's
  `- Description:` is blank by design (filled per project by the installer), so it does not change.
- `.github/wiki/pages/Home.md`, `.github/wiki/pages/FAQ.md`: prose only. `tests/scripts/docs-sync.test.js`,
  `tests/installer/commands-parity.test.js`, `tests/unit/proxy-profile.test.js` and `tests/unit/role-profiles.test.js`
  read wiki pages; the plan confirms none pins Home's opening or the FAQ answer.
- GitHub repository settings (About, topics): owner checklist, after merge.
- Protected surfaces (hooks, installer, SNAP scripts, settings): untouched. `bin/code-conductor.mjs` is only read by
  the new test.
- `.gitignore`: this spec's leaf line, in sorted position.

### Files Requiring Full Read (deferred to /cc-plan)

- `tests/tools/repo-invariants.test.js` (read here only at lines 1-23, 74-80, 90-125 and 150-162): the plan reads the
  `describe` layout before placing the new test.
- `tests/scripts/docs-sync.test.js`: to confirm it does not pin the wiki Home opening or the FAQ answer.

## Complexity Estimate

S: prose edits on four files, one manifest's two fields, one updated and one new assertion block in an existing test
file, plus an owner paste; no runtime code changes.

## Amendments (2026-12-08)

Added by the owner after approval, before the merge. The approved text above is unchanged; its sha256 at approval was
`d0282e690d16281e7efb77f7ebbb1d55609de5e0f0c4ea6a031459b13360e9c4`, the value the plan records.

**Why.** `[FEAT-081]` (PR #452, merge `c129b02`) landed while this item was in flight and added a public surface the
spec could not have named: the GitHub Pages site at `https://yeisonrestrepo.github.io/code-conductor/`.
`docs-site/scripts/generate-docs.mjs` generates it from `.github/wiki/pages/`, so its Home and FAQ pages carry whatever
`Home.md` and `FAQ.md` say, and `docs-site/docusaurus.config.js` line 8 holds a third copy of the tagline.

**What the amendment adds.**

- **Surface.** The documentation site's Home and FAQ pages join the public one-line descriptions this item covers.
  They need no edit of their own: the template edits already made here reach them through the generator.
- **Acceptance criterion.** The generated Home and FAQ pages name OpenCode, Antigravity CLI and Codex CLI.
  `tests/wiki/docs-site.test.js` asserts it on `generateDocs` output, so no Docusaurus install is needed.
- **Out of Scope, the taglines.** The decision extends to the third copy: the `tagline` in
  `docs-site/docusaurus.config.js` stays, for the same reason as the other two. The three copies must stay one string,
  and `tests/wiki/docs-site.test.js` asserts the config tagline equals the README's and the wiki Home's.
- **Owner checklist.** After the merge, open the live site and confirm Home and FAQ show the new text.
  `pages-deploy.yml` is fail-open, so a failed deploy does not turn CI red.
- **System Impact.** `tests/wiki/docs-site.test.js` gains two assertions. `docs-site/docusaurus.config.js` is read, not
  edited. `.github/workflows/pages-deploy.yml` is not edited; it redeploys because this change touches
  `.github/wiki/**`.

**Verified.** Both new assertions were checked red against a mutant each (the config tagline altered; the scope
sentence removed from `FAQ.md`) and pass on this branch. V1, V2 and every decision in the approved text stand.

**Second amendment, same day: the tagline decision is reversed by the owner.** Out of Scope above ruled that the
taglines stay. After `1.64.0` shipped, the owner read the README as a visitor and overruled it: the first screen still
named Claude Code only, and the other harnesses appeared one paragraph later. The owner's direction is that the
opening must not read as closed to Claude Code, and that every surface tells the same story: the project was built for
Claude Code first and, as it was adopted, grew to support the other three.

- The tagline becomes "Make your coding agent work like a senior engineer, not an enthusiastic intern." in all three
  copies (README, wiki `Home.md`, `docs-site/docusaurus.config.js`), which the docs-site test keeps equal.
- The README opening, the wiki Home opening and the FAQ answer lead with "a governance layer for AI coding agents",
  name the four harnesses in the same sentence, and keep the "coverage differs by harness" qualifier.
- V1 (the npm description, the GitHub About line, the root `CLAUDE.md` line) and V2 are unchanged: V1 already names
  the four harnesses in one sentence and says the project was built for Claude Code.
- Landed as a documentation-only pull request after the release; no record file changes.

**Third amendment, 2026-12-10: the project is the harness, by the owner's ruling before the launch.** V1 changes, and
with it one word of this spec's vocabulary.

- **Why.** "Governance layer" names the category of a different product of the owner's, and reads as corporate
  control tooling to the launch audience. What code-conductor ships is a harness in the plain sense: the guardrails,
  the workflow and the memory that sit around the model. Calling Claude Code and the other three "harnesses" in the same
  opening would give the word two meanings, so first-contact text calls them coding agents, by name.
- **V1, new:** "A harness for AI coding agents, built for Claude Code with partial support for OpenCode, Antigravity
  CLI and Codex CLI: guardrails that check an agent's commands before they run, a spec-first workflow, and project
  memory the next session reads." It is `package.json` `description`, the root `CLAUDE.md` line and, pasted by the
  owner, the GitHub About line.
- **V2:** `ai-governance` leaves the keyword list and `agent-harness` joins it. The GitHub topics follow, by the owner.
- **The qualifier** on every opening reads "partial support" where it read "differs by harness";
  `tests/tools/repo-invariants.test.js` follows.
- **Dropped:** "as it was adopted, support followed for the other three". It implied adoption no record can show.
- **Not renamed:** the wiki's Harness Support page, the installer's vocabulary and every record keep "harness" for the
  four coding agents. Only first-contact text changes; renaming the page is a separate change.
