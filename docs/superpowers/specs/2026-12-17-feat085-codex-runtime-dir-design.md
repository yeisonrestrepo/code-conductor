# FEAT-085: Codex install without a .claude/ folder

**Status:** Approved: the owner accepted items 1 to 14 under "Needs owner OK" on 2026-12-17, and item 15 and the
reworded item 13 and item 16, added with FEAT-087, on 2026-12-18, so all 16 are approved.
Revised after the independent reviews of `0d63745` and `2ad9bfc`.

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
| Guard (`pre-tool-use.mjs`), the three context hooks (`post-compact.sh` included), scripts, `lib/installer/merge-md.mjs` | `.codex/hooks/`, `.codex/scripts/`, `.codex/lib/` | Read-only under Codex: the agent cannot edit its own guard |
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
second source to edit. A test lists every `.claude` occurrence left in every file a Codex-only install renders (runtime, adapters, skills,
root files, memory seeds) and pins that list, so a later source change that adds a `.claude` reference fails the
suite until the table covers it or the pin names it. `flow-status.mjs` is rendered to `.codex/flow-status.mjs`, since
`cc-flow` runs it; `.claude/settings.json` becomes `.codex/hooks.json` in skill text; the `.claude/specs` discovery
candidate of `doc-locations.mjs` is dropped, since a Codex project keeps no documents under `.claude/`.

### The band agents (FEAT-089)

The `conductor-<role>.toml` agents are rendered into `.codex/agents/` too, so the envelope and run-file paths they
name match the rendered guard. `orchestrate.mjs` looked a role up as `.claude/agents/<role>.md`, which would refuse
every `envelope <role>` with `ORCH_AGENT_MISSING`; the render looks in `.codex/agents/` for `name = "conductor-<role>"`.

### The write surface during a run (Guard 6)

While a `/cc-orchestrate` run is live, Guard 6 lets the main session write only the three run files and
`.conductor/**`. That glob is safe in the Claude Code layout, where `.conductor/` holds run output only. Here
`.conductor/` also holds project memory, the release profile (whose commands run after the run ends), the flow log
and the hook log, so the unchanged glob opened files the Claude Code layout protects. The render replaces it, in the
guard, in `orchestrate.mjs` and in the `cc-orchestrate` text, with the folders a run uses (`handback`, `review`,
`delegate`, `ticket`, `writeback`, `release`, `proxy`) and `security-pre-existing.txt`.

The list names what is allowed instead of excluding `memory/`, because an exclusion would be passed by
`.conductor/MEMORY/` or an NTFS alias on a case-insensitive file system. The cost is that a new run folder has to be
added to the table; a test reads the folder names from the shipped scripts and skills and fails until it is. The
delegated plan check keeps escalating a task that declares any path under `.conductor/`.

### Every place that treats `.conductor/` as run output

The same move matters wherever the shipped code gives `.conductor/` a meaning. Each place was checked:

| Place | What it does | Codex-only render |
|---|---|---|
| Guard 6 and `WRITE_SURFACE` | Main session may write there during a run | Narrowed to the run folders (above) |
| `isRouterFile` in the hand-back split check | Changes there never halt a `code` or `test-writer` hand-back | Narrowed: `.conductor/memory/` counts, except the run file and the envelope |
| `changeList` for `qa` | Ignored and new folders there are not listed | Narrowed by the same helper |
| Delegated plan check, `isControlPlanePath` | Escalates, or warns on a rejected release diff | Holds: all of `.conductor/`, the release profile and `.codex/**` are covered |
| `doc-locations.mjs` | Refuses documents there | Holds: refused whole, and so is every root dot-directory |
| `security-scan.mjs` | Reads the hook and the allowlist from the base commit | Holds: both paths render to `.codex/` |
| `release.mjs` | Reads the profile from `HEAD`; writes `.conductor/release/` | Holds: the block keeps the profile committable, and an ignored one is refused |
| `ticket`, `session-id`, `conductor-db`, `resume-read`, `post-compact.sh` | Write or remove files of their own by name | Hold: none names a folder that holds memory, only the session snapshot |

The split check lists files through git, so it does not see the ones git ignores. In the Codex-only layout that now
includes `personal.md` and the session snapshots; Guard 5 and Guard 6 still deny a write to `personal.md` through the
write tools. `codex-layout-parity.test.js` compares two real installs over one list of protected files, and pins how many
code lines name `.conductor`, so a new place fails the suite until someone has decided what it means for memory.

### The rules file in the skills (#484's deferred item)

#484 (PR #499) moves the Codex rules to `AGENTS.md` and deferred one case to this issue: the shared Claude Code
commands such as `/cc-stack` ship from `global/commands/` to `~/.claude/commands/` and write `- Specs:` and
`- Plans:` to `CLAUDE.md`, which a Codex project ignores once `AGENTS.md` holds the block. A Codex-only install
installs no shared commands, so its skill renders are the only writers, and #499's render already names `AGENTS.md`
in every skill; the path rules leave that name alone, and a test pins that no rendered skill names `CLAUDE.md` and
that `cc-stack` writes both lines to `AGENTS.md`. The Codex-only path calls #499's `installAgentsMd` with the path
render, so `AGENTS.md` carries the Codex layout while a kept `CLAUDE.md` keeps its own block in the Claude Code
layout and gains the `@AGENTS.md` import. #499's security rule holds unchanged: no field is carried from `CLAUDE.md`
through an `AGENTS.md` that resolves outside the project. Scripts keep their own lookup, which #484 owns.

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
the graphify heal, the version file, the stale ui-ux-pro-max sweep and Claude Code's half of the two third-party
offers. `--verbosity` given with a Codex-only install prints one line saying it was not applied.

### Compaction, metrics and the Codex offers (FEAT-087)

FEAT-087 (#507) landed after this spec was approved. Its code works in this layout through the same table:
`post-compact.sh` ships rendered to `.codex/hooks/` and resets the counter in `.conductor/memory/`, and `cc-metrics`
runs the reader from `.codex/scripts/`. The superpowers and design-skill offers run their Codex half only, with
Codex's own full disclosure and question; `--with-plugins` and `--with-frontend-skills` apply to Codex. The answer is
recorded in `.codex/frontend-skills.json`, and nothing is written under `.claude/` or `~/.claude/`. When
`.agents/skills`, one of the three skill folders in it, `skills-lock.json`, `.codex`, or one of the two files written
there is a link, the design skills are not offered and a warning names the link.

### Re-run over an existing install

A project that already has `.claude/` keeps it untouched. Each regular file directly in `.claude/memory/` is copied
to its Codex place when that place is still empty (the allowlist to `.codex/`, the rest to `.conductor/memory/`);
nothing is deleted. A copy is byte for byte, so a `.claude/` path written inside it is not rewritten, and the report
line says so. The installer then lists the `.claude/` entries Codex no longer needs.

`.conductor/memory/` is visible to git, so a file that git ignored in `.claude/memory/` is not copied, with a
warning, unless it is one code-conductor knows. `project.md` is still copied, and a warning says git can see it.
Subfolders are not copied either: each is named in a warning, and the line that lists the unused `.claude/` entries
says to move what was left behind before removing the folder.

### .gitignore

`.conductor/` is ignored whole today, which would hide `project.md`. The Codex-only render of the managed block
replaces that line with `.conductor/*` followed by `!.conductor/memory/`, so the memory folder is visible to git and
the run files inside it stay ignored by their own lines. Four more lines ignore what is local in that folder:
`personal.md`, `session-snapshot.json`, `session-snapshot.md` and `*.tmp`. An existing block gets them on re-install. A host `.gitignore` that already carries the plain
`.conductor/` line (a Claude Code install before) still hides the folder; the installer says so and names the line
to change rather than editing a host line.

The managed block's own `.conductor/` line, left there by an earlier Claude Code install, is rewritten in place to
the lines above (line endings kept), because `mergeGitignoreText` only appends and an appended `!` line cannot
re-include a folder git never descends into. A re-run finds nothing to rewrite and prints nothing. A plain
`.conductor/` line outside the block is the host's: it is reported, never edited. The warning says to write it as
`.conductor/*` and keep it above the block: below it, the host line is the last match and hides the memory again, so
a `.conductor/*` line found there is reported too.

### Symlinks

Every path this feature writes is checked with `lstatSync` first, the pattern of `writeProfile` on the FEAT-084
profile branch: nothing is written through a symlink. A symlink at a managed file itself (guard, script, skill) is
removed and the shipped file written in its place, as BUG-087 does for the plugins, so a planted link can never stand
in for the guard; the file it pointed to is not touched. A symlink at any folder between the project root and the
file skips the file with a warning; if that file is the guard, the adapter keeps denying, so the result fails
closed, and a symlinked `.codex/hooks/` wires no hook at all. Memory is written only to an absent path, and the
memory copy reads nothing through a link: a symlink or junction at `.claude` or `.claude/memory` skips the whole copy
with a warning, and a memory file that is itself a symlink is skipped.

The hooks follow the same rule when they run. Codex runs them outside its sandbox, and the sandboxed agent can write
`.conductor/`, so a link planted there would carry a write out of the workspace. The rendered hooks check for a link
at `.conductor/`, at the folder and at the file before they write the hook log, the fence marker, the turn counter or
the flow log, and skip the write if they find one. The counter's temporary file comes from `mktemp`. The Claude Code
hooks are unchanged. The check and the write are two steps: a process that swaps a link in between them is not covered.

## Acceptance criteria

1. `--project --codex` in an empty project creates no `.claude/` in the project and none in the user's home.
2. Through the shipped `.codex/hooks.json` bootstrap, Guard 3 denies `cat *.log` and allows `echo ok`, from the
   project root and from a subdirectory.
3. A Codex-only install leaves no `.claude/memory|scripts|hooks` path in any Codex skill; memory paths read
   `.conductor/memory/`, which is outside `.codex/` and `.agents/`. (The live-session check of `cc-checkpoint` is
   out of reach of the suite; see open risks.)
4. Claude Code's superpowers line is not printed on a Codex-only install; since FEAT-087 Codex's own line is.
5. Without `--codex`, the project and home trees are byte-identical to what the same sources gave before this
   change; `--codex --claude` gives today's `--codex` tree.
6. OpenCode and Antigravity renders are not changed.
7. During a run, the main session is denied (`ORCH_WRITE_DENIED`) every file the Claude Code layout denies it, at its
   Codex-only place, through `Write`, `Edit` and `apply_patch`; the run files and run folders stay writable, and a run
   starts, installs a role, hands back and ends.
8. A protected file changed while `test-writer` runs halts the hand-back (`ORCH_HANDBACK_SURFACE_CROSSED`) in the
   Codex-only layout exactly when it does in the Claude Code layout.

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
   reported as not applied. The installed version is recorded in `.conductor/memory/conductor-version.md` instead,
   and the rendered `cc-resume` reads it there for its update check.
9. The hook log moves from `~/.claude/logs/` to `.conductor/logs/` in the Codex render; the global verbosity
   fallback `~/.claude/memory/verbosity.md` is still read when present, never written.
10. The release profile `.claude/release-profile.json` renders to `.conductor/memory/release-profile.json`.
11. An existing plain `.conductor/` ignore line outside the managed block is reported, not edited; the block's own
    line is rewritten in place.
12. The `.claude/` paths inside the merged instructions file are rendered too; since #484 landed that file is
    `AGENTS.md`.
13. What is left of `.claude/agents`, `.claude/commands` and the settings names in the rendered scripts is the list of
    protected paths in `CONTROL_PLANE` and comments; it opens no file.

14. `--profile` on a Codex-only install selects the project text but is not recorded, since the record lives in
    `.claude/conductor.json` (FEAT-084 landed after this spec was approved). A Codex-only install
    writes its own `.codex/hooks/profile.mjs`, which always answers strict, so a `.claude/conductor.json` an agent
    plants in the writable workspace cannot turn a budget-guard deny into an ask. The file is written on every
    install: the guard and the verbosity hook load it on every run, so leaving it out would run a `profile.mjs`
    already in the repository inside the guard. A test checks that every module an installed file loads is installed.

### Added later, approved 2026-12-18

15. The design skills the `ux` role reads are looked up in `.agents/skills/`, where Codex reads project skills, and not
    in `.claude/skills/`. Since FEAT-087 a Codex-only install offers those skills on a frontend or fullstack project and
    installs them there, which opens the `ux` seat; until one is installed the seat stays closed.

### New with FEAT-087, approved by the owner on 2026-12-18

16. Item 8 narrowed: a Codex-only install offers superpowers and the design skills for Codex. The installer still
    writes nothing to `~/.claude/`, but an accepted offer lets the third-party tools write to the home folder:
    `codex plugin add` installs into Codex's own home, and Impeccable puts its engine in `~/.impeccable/bin` (each
    question says so).

## Open risks

- No live Codex session was run; the sandbox behaviour of `.codex/` and `.conductor/` comes from
  openai/codex#19846, as in the issue.
- The rule table is text substitution over code. The pinned leftover list catches a new path; a rewrite that is
  wrong but still parses is caught only by the behavioural tests (the guard and the root resolvers).
