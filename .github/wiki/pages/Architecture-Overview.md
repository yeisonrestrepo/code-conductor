# Architecture Overview

This page describes code-conductor with the [C4 model](https://c4model.com/): **Level 1** puts the system among the people and systems around it, **Level 2** opens it into the containers that actually run or hold state. [C4 Components](C4-Components) goes one level deeper (Level 3) into the guard chain, the orchestrator, the installer and the context guard, and ends with one Level 4 sequence.

Each element names the reference page that documents it in detail.

Legend for every diagram on these pages: blue is a person, dark blue is code-conductor, teal is a container of code-conductor, grey is an external system, and dashed grey is retired.

## Level 1: System Context

```mermaid
flowchart TB
  dev["Developer / project owner<br/>[Person]<br/>Installs code-conductor and works in Claude Code sessions"]
  contrib["Contributor<br/>[Person]<br/>Files issues and pull requests"]
  maint["Maintainer<br/>[Person]<br/>Mints ids, reviews, merges, cuts releases"]

  cc["code-conductor<br/>[Software System]<br/>Slash commands, hooks, role agents, skills and memory<br/>that make Claude Code follow a spec-first workflow"]

  harness["Claude Code harness<br/>[External]<br/>Runs sessions, loads commands, skills and agents,<br/>invokes hooks, dispatches subagents"]
  node["Node.js runtime >= 20<br/>[External]<br/>Runs the CLI, the hooks' front door and every script"]
  npm["npm registry<br/>[External]<br/>Distributes @yeison.restrepo.r/code-conductor"]
  gh["GitHub<br/>[External]<br/>Repository, Issues, Actions, Releases, Wiki"]
  ghcli["gh CLI<br/>[External]<br/>Ticket intake and writeback for --ticket"]
  sp["Superpowers plugin<br/>[External]<br/>Skills behind /cc-spec, /cc-plan, /cc-debug,<br/>/cc-refactor, /cc-review, /cc-test"]
  graphify["graphify<br/>[Retired]<br/>Old hook removed by the installer's heal step"]

  dev -->|"runs npx ... --project"| npm
  npm -->|"delivers the package"| cc
  dev -->|"types prompts and /cc-* commands"| harness
  harness -->|"loads payload, calls hooks on stdin"| cc
  cc -->|"executes on"| node
  harness -->|"loads skills from"| sp
  cc -->|"fetches issues, posts comments via"| ghcli
  ghcli -->|"REST calls"| gh
  contrib -->|"issues and PRs"| gh
  maint -->|"reviews, merges, releases"| gh
  gh -->|"Actions: test, publish, wiki-sync"| npm
  cc -.->|"heals: removes retired hook"| graphify

  classDef person fill:#1f6feb,stroke:#0b3d91,color:#ffffff
  classDef system fill:#0b3d91,stroke:#061f4a,color:#ffffff
  classDef ext fill:#6e7781,stroke:#424a53,color:#ffffff
  classDef retired fill:#d0d7de,stroke:#6e7781,color:#24292f,stroke-dasharray:5 5
  class dev,contrib,maint person
  class cc system
  class harness,node,npm,gh,ghcli,sp ext
  class graphify retired
```

| Element | Role | Read more |
|---|---|---|
| Developer / project owner | Installs with `npx`, then works through `/cc-*` commands | [Getting Started](Getting-Started), [Commands Reference](Commands-Reference) |
| Contributor | Files an issue; work starts only when the maintainer mints an id | [Contributing](Contributing) |
| Maintainer | Mints ids, approves specs and plans, merges, publishes releases | [Contributing](Contributing) |
| Claude Code harness | The host: every command, skill, agent and hook runs inside it | [FAQ](FAQ) |
| Node.js `>= 20` | The installer refuses older Node; the SQLite cache needs `>= 22.5` and self-disables below it | [Memory Architecture](Memory-Architecture) |
| npm registry | `publish.yml` publishes on a GitHub Release, with provenance | [Contributing](Contributing) |
| GitHub | Source, Issues, Actions CI, Releases, and this wiki (rebuilt by `wiki-sync.yml`) | [Contributing](Contributing) |
| `gh` CLI | Only `/cc-orchestrate --ticket` and `ticket.mjs writeback`; code-conductor holds no credential | [Orchestrator Guide](Orchestrator-Guide) |
| Superpowers plugin | Offered by the installer (it asks first; a non-interactive run installs it only with `--with-plugins`); six commands call its skills | [Getting Started](Getting-Started) |
| graphify | Retired. The installer removes its old `UserPromptSubmit` hook, with a backup, and deletes its hook files only when they match the shipped bytes | [FAQ](FAQ) |

## Level 2: Containers

```mermaid
flowchart LR
  dev["Developer<br/>[Person]"]
  harness["Claude Code harness<br/>[External]"]
  npm["npm registry<br/>[External]"]
  ghcli["gh CLI<br/>[External]"]
  ghub["GitHub: Wiki, npm publish<br/>[External]"]

  subgraph shipped["code-conductor: shipped in the npm package"]
    cli["Installer CLI<br/>[Node]<br/>bin/code-conductor.mjs + lib/installer/*"]
    gpay["Global payload<br/>[Files: ~/.claude]<br/>CLAUDE.md, 4 commands, 5 skills,<br/>verbosity-remind.sh, memory/, settings.json"]
    ppay["Project payload<br/>[Files: project .claude]<br/>14 commands, 13 agents, hooks,<br/>memory stubs, scripts/, settings.json"]
    hooks["Hook processes<br/>[Node + bash/PowerShell]<br/>pre-tool-use.mjs on PreToolUse;<br/>context-guard and verbosity-remind on UserPromptSubmit;<br/>post-compact on PostCompact"]
    scripts["Script CLIs<br/>[Node, .claude/scripts]<br/>orchestrate, snap-build, snap-validate,<br/>resume-read, conductor-db, detect-stack, ticket ..."]
    state[("State stores<br/>[Files + SQLite]<br/>.claude/memory, .conductor/,<br/>docs/superpowers specs and plans")]
  end

  subgraph repo["code-conductor repository only: never shipped"]
    tools["Release instruments<br/>[Node, tools/]<br/>id-ceiling, injection-guard, issue-link-guard,<br/>record-parity, records-guard, secure-coding-guard, skip-baseline, version-gate"]
    ci["CI workflows<br/>[GitHub Actions]<br/>test.yml, publish.yml, records-guard.yml,<br/>issue-link-guard.yml, injection-guard.yml,<br/>wiki-sync.yml"]
  end

  dev -->|"npx code-conductor --project"| cli
  npm -->|"package tarball"| cli
  cli -->|"copies; merges CLAUDE.md and settings hooks"| gpay
  cli -->|"copies; merges CLAUDE.md, .gitignore, settings hooks"| ppay
  harness -->|"loads commands, skills, agents"| gpay
  harness -->|"loads commands, agents; reads hook matchers"| ppay
  harness -->|"hook JSON on stdin, decision on stdout"| hooks
  harness -->|"commands run them through Bash"| scripts
  hooks -->|"reads envelope and run file; writes turn count"| state
  scripts -->|"reads and writes run state, snapshots, cache"| state
  scripts -->|"ticket.mjs"| ghcli
  ci -->|"runs vitest, then skip-baseline"| tools
  ci -->|"publish on release; rebuild wiki on main"| ghub

  classDef person fill:#1f6feb,stroke:#0b3d91,color:#ffffff
  classDef container fill:#1a7f74,stroke:#0d4d46,color:#ffffff
  classDef ext fill:#6e7781,stroke:#424a53,color:#ffffff
  class dev person
  class cli,gpay,ppay,hooks,scripts,state,tools,ci container
  class harness,npm,ghcli,ghub ext
```

| Container | What it is | Read more |
|---|---|---|
| **Installer CLI** | `bin/code-conductor.mjs` with `lib/installer/*`, published as the package's npm `bin`. There is no `install.sh` or `install.ps1`. Flags: `--project`, `--verbosity MIN\|INFO\|VERBOSE`, `--opencode`, `--antigravity`, `--codex`, `--claude`, `--profile strict\|lean`, `--with-plugins`, `--with-frontend-skills`, `--no-deps`, `--version`, `--help` | [Getting Started](Getting-Started), [C4 Components: installer](C4-Components#installer-phases) |
| **Global payload** `~/.claude/` | `CLAUDE.md` (managed block merged), `/cc-checkpoint`, `/cc-stack`, `/cc-lang`, `/cc-compact`, the five skills under `skills/<name>/SKILL.md`, `hooks/verbosity-remind.sh`, `memory/personal.md` and `verbosity.md`, `settings.json` | [Skills](Skills), [Memory Architecture](Memory-Architecture) |
| **Project payload** `<project>/.claude/` | 14 project commands, 13 agents (`spec`, `plan`, `test-writer`, `code`, `audit`, `security`, `qa`, `docs`, `release`, `analyst`, `ux`, `define-review`, `proxy`), the hooks, memory stubs, `flow-status.mjs`, `review-loop.settings.json`, `settings.json`, and every `scripts/*.mjs` under `.claude/scripts/`. With `--opencode`, `--antigravity` or `--codex`, the harness files under `.opencode/`, `.agents/` or `.codex/`. A Codex-only install (`--codex` alone) writes neither this folder nor the global payload: the same files go to `.codex/` and `.conductor/memory/` ([where the files live](Harness-Support#where-the-files-live)) | [Commands Reference](Commands-Reference), [Band Roles & Agents](Band-Roles-and-Agents) |
| **Hook processes** | Short-lived processes Claude Code starts per event. `pre-tool-use.mjs` (Guards 1–7) runs on `Read`, `Write`, `Edit`, `create_file`, `write_file`, `Bash`, `Agent` and `SendMessage`. `context-guard` (`.sh` and `.ps1`) and `verbosity-remind.sh` run on every `UserPromptSubmit`; `post-compact` (`.sh` and `.ps1`) runs after `/compact` | [Guards Reference](Guards-Reference), [C4 Components](C4-Components) |
| **Script CLIs** | Zero-dependency Node modules the commands call: `orchestrate.mjs` (band router), `snap-build`/`snap-validate`/`snap-contract` (SNAP), `resume-read`, `conductor-db` (SQLite cache), `session-id`, `detect-stack`, `claude-md-fields`, `adopt-claude-md`, `init-wizard`, `doc-locations`, `ticket`, `security-scan`, `docs-sync`, `release`, `session-metrics`, `proxy-intent`, `requirements`, `codex-metrics` (Codex session reader), and the helpers `child-process`, `session-env` and `instructions-file` | [SNAP Protocol](SNAP-Protocol), [Orchestrator Guide](Orchestrator-Guide) |
| **State stores** | `.claude/memory/` (`project.md` in git; `turn-count.txt`, `band-envelope.json`, `orchestrator-run.json`, `session-snapshot.json`), `.conductor/` (local-only: `cache.db`, `ticket/`), and `docs/superpowers/specs` and `plans` written by `/cc-spec` and `/cc-plan` | [Memory Architecture](Memory-Architecture) |
| **Release instruments** `tools/` | Repository-only. `id-ceiling` has two halves: its ceiling query is run by hand before minting, and its duplicate check (no id filed twice) runs in CI on every PR through `tests/tools/repo-invariants.test.js`; `version-gate` and `record-parity` run through `tests/tools/repo-invariants.test.js`; `skip-baseline` runs in `test.yml` after the suite; `records-guard` and `issue-link-guard` run in the workflows of the same names on every pull request not opened by the owner; `injection-guard` runs in `injection-guard.yml` on every pull request; `secure-coding-guard` runs through `tests/tools/secure-coding-guard.test.js` | [Contributing](Contributing) |
| **CI workflows** | `test.yml` (Node 20 and 24 on Ubuntu, Node 24 on Windows), `publish.yml` (on a published GitHub Release), `records-guard.yml`, `issue-link-guard.yml` and `injection-guard.yml` (on every pull request, from the base branch), `wiki-sync.yml` (on push to `main`, fail-open) | [Contributing](Contributing) |

## What runs when you type a prompt

This is the Claude Code sequence. Codex runs the same guard and context hooks through its own adapters: see [Harness Support](Harness-Support#codex-cli).

1. Claude Code fires `UserPromptSubmit`: `verbosity-remind.sh` re-injects the active verbosity level, and `context-guard` counts the turn for this session and warns at 80% of the threshold.
2. The model answers by calling tools. Before each `Read`, `Write`, `Edit`, `create_file`, `write_file`, `Bash`, `Agent` or `SendMessage`, Claude Code starts `pre-tool-use.mjs`, which runs that tool's guards in order and returns allow, ask or deny. See [C4 Components: guard chain](C4-Components#pre-tool-use-guard-chain).
3. A `/cc-*` command is a prompt file; the ones that keep state call the script CLIs (`resume-read`, `conductor-db`, `orchestrate`, `snap-validate`) through `Bash`.
4. After `/compact`, `post-compact` resets the turn counter and reminds you of the last checkpoint.

The manual workflow is `/cc-spec` → approval → `/cc-plan` → approval → `/cc-implement`, with `/cc-checkpoint` and `/cc-compact` at phase boundaries. `/cc-orchestrate` runs the same route through role agents: see [C4 Components: orchestrator](C4-Components#cc-orchestrate-bands) and the [Orchestrator Guide](Orchestrator-Guide).

## Repository layout

The source repository, as shipped in the npm package plus its repository-only surfaces:

```
code-conductor/
+-- README.md
+-- VERSION
+-- bin/code-conductor.mjs         npm CLI entry (npx @yeison.restrepo.r/code-conductor)
+-- lib/installer/                 CLI modules (env, config, deploy, settings, settings-merge, merge-md, file-merge,
|                                  host-owned, heal, plugins, frontend-skills, stale-uipro, file-digests,
|                                  harness-commands, agents-md, codex-runtime, codex-offers)
+-- global/
|   +-- CLAUDE.md                  Global agent behavior (all projects)
|   +-- settings.json
|   +-- commands/                  /cc-checkpoint, /cc-stack, /cc-lang, /cc-compact
|   +-- hooks/
|   |   +-- verbosity-remind.sh    Verbosity reminder on UserPromptSubmit
|   +-- memory/
|       +-- personal.md            Template (never committed)
|       +-- verbosity.md           Active verbosity level
+-- project-template/
|   +-- CLAUDE.md
|   +-- gitignore                  Merged into the host project's .gitignore
|   +-- .opencode/plugin/conductor-guard.js  OpenCode guard plugin, only with --opencode (FEAT-048)
|   +-- .opencode/command/cc-*.md            Rendered cc-* commands for OpenCode, only with --opencode
|   +-- .opencode/agent/conductor-*.md       Rendered band agents and proxy as OpenCode subagents, only with --opencode
|   +-- .opencode/plugin/conductor-context.js  OpenCode verbosity and context-guard plugin, only with --opencode
|   +-- .agents/hooks/conductor-guard.mjs    Antigravity CLI guard adapter, only with --antigravity (FEAT-048)
|   +-- .agents/hooks/conductor-context.mjs  Antigravity CLI context-hook adapter, only with --antigravity
|   +-- .agents/hooks.json                   Antigravity hook entry, merged, only with --antigravity
|   +-- .codex/hooks/conductor-guard.mjs     Codex guard adapter, only with --codex (BUG-094)
|   +-- .codex/hooks/conductor-context.mjs   Codex context-hook adapter, only with --codex
|   +-- .codex/hooks.json                    Codex hook entries (guard, context, compaction), merged, only with --codex
|   +-- .codex/agents/conductor-*.toml       Band agents and proxy as Codex agents, only with --codex (FEAT-089)
|   +-- .agents/workflows/cc-*.md            cc-* commands as Antigravity workflows, only with --antigravity
|   +-- .agents/plugins/code-conductor/      band agents (conductor-<role>) and their search server as an Antigravity plugin, only with --antigravity
|   +-- .agents/skills/cc-*/SKILL.md         cc-* commands as Codex skills, only with --codex
|   +-- .agents/skills/conductor-*/SKILL.md  critical-review and code-simplifier, only with --codex or --antigravity
|   +-- .claude/
|       +-- settings.json          Hooks wiring
|       +-- review-loop.settings.json  Auto mode exception for the review loop (FEAT-041)
|       +-- flow-status.mjs        Flow status line
|       +-- agents/                Band roles: spec, plan, code, audit, qa (FEAT-012), security (FEAT-034),
|       |                          docs (FEAT-036), release (FEAT-035), test-writer (FEAT-033),
|       |                          analyst and ux (FEAT-032);
|       |                          define-review (FEAT-041); proxy (FEAT-009)
|       +-- commands/              /cc-init, /cc-resume, /cc-spec, /cc-plan, /cc-implement,
|       |                          /cc-orchestrate, /cc-review, /cc-debug, /cc-refactor,
|       |                          /cc-test, /cc-docs, /cc-release, /cc-metrics, /cc-flow
|       +-- hooks/
|       |   +-- pre-tool-use.mjs   Node front door: Guards 1 to 7
|       |   +-- context-guard.sh   Turn-counter warning (.sh + .ps1)
|       |   +-- post-compact.sh    Checkpoint reminder + cache sweep after /compact (.sh + .ps1)
|       |   +-- verbosity-remind.sh  Project-level verbosity reminder
|       +-- memory/
|           +-- project.md         Shared team memory (in git)
|           +-- bash-scan-allowlist.txt  Guard 3 operator exceptions (commented template)
|           +-- context-threshold.txt    Turn-counter threshold
+-- scripts/
|   +-- conductor-db.mjs           Zero-dep node:sqlite engine (.conductor/cache.db)
|   +-- resume-read.mjs            Phase-entry resume reader (DB snapshot, then handoff)
|   +-- snap-contract.mjs          SNAP limits, caps, field sets, version ceiling
|   +-- snap-build.mjs             SNAP handoff serializer
|   +-- snap-validate.mjs          SNAP schema validator
|   +-- session-id.mjs             Stable session-id resolver
|   +-- session-env.mjs            The session id the running agent sets: Codex's, else Antigravity's, else Claude Code's
|   +-- instructions-file.mjs      Picks the rules file, AGENTS.md or CLAUDE.md (BUG-118)
|   +-- orchestrate.mjs            Band router: run file, envelopes, hand-backs (FEAT-011)
|   +-- security-scan.mjs          Security seat's local scan: secrets and guard-denied scripts (FEAT-034)
|   +-- ticket.mjs                 Ticket intake and writeback through gh (FEAT-031)
|   +-- detect-stack.mjs           Stack auto-detection scanner
|   +-- claude-md-fields.mjs       CLAUDE.md field reader/writer
|   +-- adopt-claude-md.mjs        Adoption of a host CLAUDE.md's sections named like the managed block's (FEAT-040)
|   +-- init-wizard.mjs            /cc-init helper
|   +-- doc-locations.mjs          Spec, plan and test-surface location resolver (FEAT-047)
|   +-- docs-sync.mjs              /cc-docs --release digest and diff check (FEAT-036)
|   +-- child-process.mjs          Runs a child with files for its input and output (Codex sandbox, FEAT-089)
|   +-- release.mjs                /cc-release profile, digest, diff check and handoff (FEAT-035)
|   +-- session-metrics.mjs        /cc-metrics report (FEAT-046)
|   +-- codex-metrics.mjs          cc-metrics report from Codex's session files (FEAT-087)
|   +-- proxy-intent.mjs           Proxy agent intent-block parser (FEAT-009)
|   +-- requirements.mjs           Requirements document completeness check (FEAT-032)
+-- skills/
|   +-- code-simplifier/SKILL.md   Always active: complexity and simplicity rules
|   +-- critical-review/SKILL.md   Always active: 4-phase adversarial review protocol
|   +-- verbosity/SKILL.md         Always active: MIN/INFO/VERBOSE response rules
|   +-- memory-first/SKILL.md      Always active: memory, grep, read chain
|   +-- agent-delegation/SKILL.md  Always active: sub-agent spawn rules
+-- tools/                         Release instruments (repository only, not shipped)
    +-- README.md                  Instrument notes and the retired-instrument registry
```

Claude Code registers personal skills only at `~/.claude/skills/<name>/SKILL.md`, which is where the installer puts them.

## File layout in a host project

```
<project>/
├── .claude/
│   ├── agents/          # spec, plan, test-writer, code, audit, security, qa,
│   │                    # docs, release, analyst, ux, define-review, proxy
│   ├── commands/        # 14 /cc-* project commands
│   ├── flow-status.mjs  # flow status line
│   ├── hooks/           # pre-tool-use.mjs (Guards 1–7), context-guard (.sh/.ps1),
│   │                    # post-compact (.sh/.ps1), verbosity-remind.sh
│   ├── memory/          # project.md, bash-scan-allowlist.txt, context-threshold.txt,
│   │                    # plus run state written at runtime
│   ├── scripts/         # the 19 script CLIs
│   ├── settings.json    # hook matchers
│   └── review-loop.settings.json  # auto-mode exception for the review loop
├── .conductor/          # local-only (gitignored): cache.db, ticket/
├── .gitignore           # gains one labelled Code Conductor block
└── CLAUDE.md            # managed block between cc:managed markers + your content
```
