# BUG-118: The Codex install writes CLAUDE.md instead of AGENTS.md

**Status:** Approved 2026-12-17; the owner gave OK to the five choices under "Needs owner OK", and independent review round 1 approved with fixes

**Item:** `[BUG-118]` (issue #484). Pillar 5: infrastructure, ecosystem and QA. Part 1 of 3; the `.claude/` runtime folder (#485) and the rest of the skill text (#486) are out of scope.

## Problem

`npx @yeison.restrepo.r/code-conductor --project --codex` writes the project rules to `CLAUDE.md` and writes no `AGENTS.md`.
Codex reads `AGENTS.override.md`, then `AGENTS.md`, then `project_doc_fallback_filenames`, so it never loads the rules.
8 of the 18 rendered Codex skills name `CLAUDE.md`. Renaming the file by hand does not fix it either:
`init-wizard.mjs report` exits 1 with `ENOENT`, and `doc-locations.mjs` ignores `- Specs:` / `- Plans:` recorded in
`AGENTS.md` and silently returns `docs/specs` + `docs/plans`.

Causes: `MERGED_ROOT_FILES` in `lib/installer/deploy.mjs` maps `CLAUDE.md` to `CLAUDE.md` whatever the flags;
`renderCommand` in `lib/installer/harness-commands.mjs` copies the command body unchanged into the Codex skill; and
`init-wizard.mjs`, `doc-locations.mjs` (twice) and `orchestrate.mjs` hardcode `CLAUDE.md`.

## Solution

1. **Installer.** With `--codex`, the project template `CLAUDE.md` is merged into `<project>/AGENTS.md` through the
   same managed-block engine (`mergeClaudeMdText`), with the same backup and report, and no `CLAUDE.md` is written.
   The new module `lib/installer/agents-md.mjs` owns this. The pre-flight `assertMergeTargets` also checks
   `AGENTS.md` when `--codex` is given.
2. **An existing `CLAUDE.md` under `--codex`.** On the first `--codex` install (the one where `AGENTS.md` gains the
   managed block), its filled fields (`Name`, `Description`, `Stack`, `Language`, `Build`, `Test`, `Lint`, `Format`,
   `Setup`, `Specs`, `Plans`, `Test files`, `Role models`) are carried to `AGENTS.md` where `AGENTS.md` leaves them
   blank, at `<command>` or at the template default; a field `AGENTS.md` lacks is added above its managed block. A
   value the host already set in `AGENTS.md` is never replaced. `CLAUDE.md` is backed up and gains one `@AGENTS.md`
   line at its end, and nothing else in it changes. Both steps are reported on stdout. It is never deleted.
3. **One resolver.** `scripts/instructions-file.mjs` exports `instructionsFileName(root)`: `AGENTS.md` when that file
   carries the `<!-- cc:managed:start -->` sentinel, else `CLAUDE.md`. `init-wizard.mjs`, `doc-locations.mjs` and
   `orchestrate.mjs` read through it, and their error texts name the file they read.
4. **Codex skills.** `renderCommand` replaces `CLAUDE.md` with `AGENTS.md` in the Codex skill only (description and
   body). Antigravity workflows and OpenCode commands are unchanged. The committed renders under
   `project-template/.agents/skills/` are regenerated with `node lib/installer/harness-commands.mjs --write`.
5. **Control plane.** `CONTROL_PLANE` gains `agents.md`, `agents.override.md` and `scripts/instructions-file.mjs`
   (a module the router imports at load time); `CONTROL_PLANE_NAMES` gains `agents.md` and `agents.override.md`, so
   either file at any depth escalates the unattended plan check, as `CLAUDE.md` does since BUG-082.

## Needs owner OK

1. **Source of truth when both harnesses are used:** `AGENTS.md` holds the content, and `CLAUDE.md` imports it with
   `@AGENTS.md`. The issue's suggested answer, adopted.
2. **How the scripts find the file:** one shared resolver (`scripts/instructions-file.mjs`), not a check per
   script. `AGENTS.md` wins only when it carries the code-conductor managed block, so a host `AGENTS.md` written for
   another tool never hides the `CLAUDE.md` a Claude Code install reads. The issue's suggested answer, adopted.
3. **A `CLAUDE.md` left by an earlier `--codex` install** (or by a Claude Code install in the same project; the two
   cannot be told apart): its filled fields are carried to `AGENTS.md` once and reported; it is never deleted. The
   issue's suggested answer, adopted. Beyond it, this spec adds the `@AGENTS.md` import to that `CLAUDE.md`, and
   leaves its old managed block and field lines in place, so Claude Code sees the rules twice until the owner of the
   project removes the duplicates by hand.
4. **`CONTROL_PLANE` / `CONTROL_PLANE_NAMES` protect `AGENTS.md` and `AGENTS.override.md`**, per the issue's
   constraint; `scripts/instructions-file.mjs` joins the router modules listed in `CONTROL_PLANE`.
5. **The `AGENTS.md` content is the `CLAUDE.md` template as it is**, including its title and the "Extends global
   CLAUDE.md" line; rewording the text for Codex belongs to #486.

### Review round 1

- **The resolver matches the sentinel as a whole trimmed line**, as the installer's merge engine does; an `AGENTS.md`
  that quotes `<!-- cc:managed:start -->` inside a sentence does not take over.
- **A leftover `CLAUDE.md` that still carries a managed block has that block's interior refreshed** on every
  `--codex` run, backed up and reported, so Claude Code never reads stale rules beside the imported `AGENTS.md`. A
  `CLAUDE.md` without a block is never given one. This narrows the duplicate noted under choice 3 to the field lines
  above the block.
- **Deferred to #485: the Claude Code commands still write `CLAUDE.md`.** In a project with both harnesses,
  `/cc-stack` run from Claude Code (and `/cc-init`, `/cc-resume`) writes `- Specs:`, `- Plans:` and the command
  fields to `CLAUDE.md`, which the resolver ignores once `AGENTS.md` carries the block. Not fixed here because
  `/cc-stack` ships from `global/commands/` into `~/.claude/commands/`, shared by every project, so it cannot be
  rendered per project; making the command text call the resolver changes the bytes of every Claude Code install,
  which this item's hard constraint forbids. #485 already moves the Codex runtime surfaces, and settles how the
  commands find the rules file there. Until then, a field written to `CLAUDE.md` by a Claude Code command in a
  `--codex` project must be copied to `AGENTS.md` by hand.

### Review round 2 (security)

- **No repository-controlled text reaches a file outside the project.** The carry-over copies `- <Field>: <value>`
  lines from the checkout's `CLAUDE.md`. When `AGENTS.md` resolves, through a symlink, outside the project's real
  path, the carry-over is skipped with a warning. That target can still receive only the fixed template block, as a
  symlinked `CLAUDE.md` always could; the `@AGENTS.md` import is fixed text too.

## Acceptance criteria

- AC1 `--project --codex` in an empty project writes `AGENTS.md` (the template, byte for byte) and no `CLAUDE.md`.
- AC2 A host `AGENTS.md` is merged through the managed block and backed up, never overwritten; a re-run changes
  nothing.
- AC3 `- Specs:`, `- Plans:`, `- Test files:` and `- Role models:` recorded in `AGENTS.md` take effect in
  `doc-locations.mjs` and `orchestrate.mjs start`; `init-wizard.mjs report` and `apply` read and write `AGENTS.md`.
- AC4 No rendered Codex skill names `CLAUDE.md`; `cc-init`, `cc-stack` and `cc-resume` name `AGENTS.md`.
- AC5 A pre-existing `CLAUDE.md` under `--codex` has its filled fields carried over, gains `@AGENTS.md`, is backed
  up and reported, and is not deleted.
- AC6 A Claude Code install (no `--codex`) is unchanged byte for byte: `CLAUDE.md` is the template or the merged
  host file as before, a host `AGENTS.md` is untouched, and the resolver keeps returning `CLAUDE.md`.
- AC7 `CONTROL_PLANE` and `CONTROL_PLANE_NAMES` pins include the new entries.

## Out of scope

The `.claude/` runtime folder of a Codex install (#485), the rest of the Claude Code wording in Codex skills (#486),
`~/.claude/CLAUDE.md` and any Codex global file, OpenCode (which reads `CLAUDE.md` only when there is no `AGENTS.md`;
the wiki notes it), and the README "Known limits" line, which the release records update.

## Risks

- In a project that also uses OpenCode, the new `AGENTS.md` hides `CLAUDE.md` from OpenCode. OpenCode then reads the
  same rules from `AGENTS.md`, so the effect is the file name only.
- A Claude Code-only re-install in a project whose `AGENTS.md` carries the block keeps the scripts on `AGENTS.md`;
  that is the intended source once `--codex` has run.
