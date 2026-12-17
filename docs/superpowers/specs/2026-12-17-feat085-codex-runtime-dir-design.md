# FEAT-085: Codex install without a .claude/ folder

**Status:** Draft 2026-12-17, decisions pre-approved by the contributor's flow; every choice the issue left open is
listed under "Needs owner OK" for confirmation on the PR.

**Item:** `[FEAT-085]` (issue #485, part 2 of 3 of the Codex install report). Pillar 5: infrastructure, ecosystem and
QA. Labelled `security`.

## Problem

`npx @yeison.restrepo.r/code-conductor --project --codex` writes the whole Claude Code tree (`.claude/` with hooks,
scripts, lib, memory, commands, agents and settings) and 15 files under `~/.claude/`, then adds the Codex files on
top. A project that uses only Codex gets a `.claude/` it does not use, and the user's home gets a Claude Code install.

Deleting `.claude/` is not an option today: the Codex adapters wrap `.claude/hooks/pre-tool-use.mjs`, so the guard
adapter then denies every tool call, and the context adapter adds nothing. Moving everything into `.codex/` is not an
option either: Codex keeps `.codex/` read-only inside its writable workspace, so memory and run files could not be
written there.

## Goal

`--project --codex` without any other harness flag is a **Codex-only install**:

| What | Where | Why |
|---|---|---|
| Guard (`pre-tool-use.mjs`), the two context hooks, scripts, `lib/installer/merge-md.mjs` | `.codex/hooks/`, `.codex/scripts/`, `.codex/lib/` | Read-only under Codex: the agent cannot edit its own guard |
| The Guard 3 allowlist | `.codex/bash-scan-allowlist.txt` | It is operator policy, not session state; read-only is the point |
| Memory, counters, run files, release profile | `.conductor/memory/` | The agent has to write them |
| Flow log, hook log | `.conductor/.flow-events.jsonl`, `.conductor/logs/` | Written every session, never committed |

Nothing is written under `<project>/.claude/` or `~/.claude/`.

## Design

### One guard source, rendered per layout

The shipped sources stay as they are, so a Claude Code install is unchanged byte for byte. A Codex-only install
writes **renders** of them: `lib/installer/codex-runtime.mjs` holds one ordered table of path rewrites
(`CODEX_PATH_RULES`) and applies it to the guard, the context hooks, the scripts, the Codex adapters, the Codex
skills and the merged root files (instructions file and `.gitignore`). The rules are anchored so that only
project-relative paths move: `~/.claude/...`, `$HOME/.claude/memory/verbosity.md` and
`project-template/.claude/...` are left alone.

The render is a derived copy in the way the Codex skills are a derived copy of the commands, not a fork: there is no
second source to edit. A test lists every `.claude` occurrence left in each rendered file and pins that list, so a
later source change that adds a `.claude/` runtime path fails the suite until the table covers it.

The rendered adapter `.codex/hooks/conductor-guard.mjs` points only at `.codex/hooks/pre-tool-use.mjs`. There is no
fallback to `.claude/hooks/`: a fallback to a writable folder would let an agent plant a guard of its own after the
real one went missing. A missing guard keeps failing closed, as today.

### Who gets which layout

| Flags with `--project` | Layout |
|---|---|
| none | Claude Code, unchanged |
| `--codex` | Codex only (new) |
| `--codex --claude` | Claude Code plus Codex, which is today's `--codex` |
| `--codex` with `--opencode` or `--antigravity` | Claude Code plus those harnesses, as today: both wrap `.claude/hooks/pre-tool-use.mjs` |

A Codex-only install skips every step that writes to the home folder: the global deploy, the verbosity file and hook,
the graphify heal, the version file, the stale ui-ux-pro-max sweep, the frontend skills offer and the superpowers
offer. `--verbosity`, `--with-plugins` and `--with-frontend-skills` given with a Codex-only install print one line
saying they were not applied.

### Re-run over an existing install

A project that already has `.claude/` keeps it untouched. Each regular file directly in `.claude/memory/` is copied
to its Codex place when that place is still empty (the allowlist to `.codex/`, the rest to `.conductor/memory/`);
nothing is deleted. The installer then lists the `.claude/` entries Codex no longer needs.

### .gitignore

`.conductor/` is ignored whole today, which would hide `project.md`. The Codex-only render of the managed block
replaces that line with `.conductor/*` followed by `!.conductor/memory/`, so the memory folder is visible to git and
the run files inside it stay ignored by their own lines. A host `.gitignore` that already carries the plain
`.conductor/` line (a Claude Code install before) still hides the folder; the installer says so and names the line
to change rather than editing a host line.

### Symlinks

Every path this feature writes is checked with `lstatSync` first, the pattern of `writeProfile` on the FEAT-084
profile branch: nothing is written through a symlink. A symlink at a managed file itself (guard, script, skill) is
removed and the shipped file written in its place, as BUG-087 does for the plugins, so a planted link can never stand
in for the guard; the file it pointed to is not touched. A symlink at any folder between the project root and the
file skips the file with a warning; if that file is the guard, the adapter keeps denying, so the result fails
closed, and a symlinked `.codex/hooks/` wires no hook at all. Memory is written only to an absent path, and the
memory copy skips a source that is a symlink.

## Acceptance criteria

1. `--project --codex` in an empty project creates no `.claude/` in the project and none in the user's home.
2. Through the shipped `.codex/hooks.json` bootstrap, Guard 3 denies `cat *.log` and allows `echo ok`, from the
   project root and from a subdirectory.
3. A Codex-only install leaves no `.claude/memory|scripts|hooks` path in the 18 Codex skills; memory paths read
   `.conductor/memory/`, which is outside `.codex/` and `.agents/`. (The live-session check of `cc-checkpoint` is
   out of reach of the suite; see open risks.)
4. The superpowers line is not printed on a Codex-only install.
5. Without `--codex`, the project and home trees are byte-identical to what the same sources gave before this
   change; `--codex --claude` gives today's `--codex` tree.
6. OpenCode and Antigravity renders are not changed.

## Out of scope

- The instructions file name, `CLAUDE.md` to `AGENTS.md`, and the scripts that resolve it: issue #484.
- The rest of the Codex skill text (Claude Code tools, skills, agents, the session id): issue #486.
- OpenCode and Antigravity layouts: the rule table is a plain data table so they can reuse it later.
- `CONTROL_PLANE` in the shipped `orchestrate.mjs`: changing it would change Claude Code installs. Only the Codex
  render moves it (`.claude/hooks/**` becomes `.codex/**`).

## Needs owner OK

1. `--codex` alone means Codex only; `--claude` asks for both (the issue's suggested answer).
2. Re-run: `.claude/` is kept, memory is copied and never deleted, the unused entries are listed (suggested answer).
3. The writable-state folder is not shared across harnesses in this change: Claude Code keeps `.claude/memory/`, and
   a team on both runs `--codex --claude`, which keeps one memory under `.claude/` (smallest option; no suggestion).
4. OpenCode and Antigravity keep `.claude/`; the rule table is reusable (suggested answer).
5. State folder is `.conductor/memory/`, re-included in git by `.conductor/*` plus `!.conductor/memory/`.
6. The Guard 3 allowlist moves to `.codex/bash-scan-allowlist.txt`, read-only for the agent, instead of memory.
7. `--codex` combined with `--opencode` or `--antigravity` keeps the full `.claude/` tree, since both wrap it.
8. A Codex-only install writes nothing to the home folder: no version file, no verbosity file. `--verbosity` there is
   reported as not applied.
9. The hook log moves from `~/.claude/logs/` to `.conductor/logs/` in the Codex render; the global verbosity
   fallback `~/.claude/memory/verbosity.md` is still read when present, never written.
10. The release profile `.claude/release-profile.json` renders to `.conductor/memory/release-profile.json`.
11. An existing plain `.conductor/` ignore line is reported, not edited.
12. The `.claude/` paths inside the merged instructions file are rendered too; its file name stays `CLAUDE.md` until
    #484 lands.
13. `.claude/agents`, `.claude/skills`, `.claude/settings.json` and `.claude/flow-status.mjs` mentions in the skills
    and scripts are left for #486: Codex has no band agents or Claude Code settings to point them at.

## Open risks

- No live Codex session was run; the sandbox behaviour of `.codex/` and `.conductor/` comes from
  openai/codex#19846, as in the issue.
- The rule table is text substitution over code. The pinned leftover list catches a new path; a rewrite that is
  wrong but still parses is caught only by the behavioural tests (the guard and the root resolvers).
- #484 edits the same root-file loop in `deploy.mjs`; the Codex-only function will need its rename too.
