# Getting Started

## Prerequisites

| Dependency | Required for | How to get it |
|---|---|---|
| Node.js `>= 20` | Running the CLI | Any current Node LTS |
| Claude Code, or another [supported agent](Harness-Support) | The environment everything runs inside | [Anthropic's Claude Code docs](https://www.anthropic.com/claude-code), or your agent's own docs |
| superpowers plugin | `/cc-spec`, `/cc-plan`, `/cc-debug`, `/cc-refactor`, `/cc-review`, `/cc-test` | The installer offers it (it asks first; a non-interactive run needs `--with-plugins`). Fallback: `/plugin install superpowers@claude-plugins-official` inside Claude Code, then `/reload-plugins`. Optional on Codex |
| GitHub CLI (`gh`) | Only `/cc-orchestrate --ticket` | [Install GitHub CLI](https://cli.github.com/), then `gh auth login` |

## Installation

**Minimum safe version: `1.34.4`.** Always install `@latest`.

### Global only (all projects get the core)

```bash
npx @yeison.restrepo.r/code-conductor@latest
```

### Global + project scaffold

```bash
npx @yeison.restrepo.r/code-conductor@latest --project
```

### Codex

```bash
npx @yeison.restrepo.r/code-conductor@latest --project --codex            # Codex only
npx @yeison.restrepo.r/code-conductor@latest --project --codex --claude   # Codex and Claude Code
```

Then open `codex` in the project, run `/hooks` and approve the hooks: no guard runs until you do. [Harness Support](Harness-Support#codex-cli) says what the installer asks, where the files live, what works and what does not.

### Flags

| Flag | Description |
|---|---|
| `--project` / `-Project` | Also scaffold `.claude/` in the current directory. Refused, before anything is written, in a clone of code-conductor itself |
| `--no-deps` / `-NoDeps` | Accepted for compatibility with the retired shell installers; a no-op that does not affect the superpowers offer |
| `--verbosity MIN\|INFO\|VERBOSE` / `-Verbosity LEVEL` | Response verbosity (default `MIN`; also `--verbosity=INFO`). An invalid value warns and falls back to `MIN`. PowerShell's `-Verbosity:INFO` is not supported; it warns and stays `MIN` |
| `--profile strict\|lean` | Selects the instruction text: `lean` installs the lean variants of `~/.claude/CLAUDE.md`, the project `CLAUDE.md` and the memory-first, agent-delegation and verbosity skills (also `--profile=lean`; default `strict`). An explicit choice (the flag or `CC_PROFILE`) is recorded in `~/.claude/conductor.json`, and with `--project` also in `.claude/conductor.json`; an install with no explicit choice keeps the recorded global profile. Without `--project`, the flag sets the global profile only. `CC_PROFILE` overrides the files; the flag overrides `CC_PROFILE`. An invalid value warns and records `strict` |
| `--opencode` | With `--project`, also install the OpenCode guard plugin at `.opencode/plugin/conductor-guard.js`, which sends OpenCode's `bash`, `read`, `write`, `edit`, `multiedit`, patch and `task` calls to the project's own guard, lets read-only tools through, and blocks every other tool. Also install the `cc-*` commands in `.opencode/command/`, and the band agents in `.opencode/agent/` as `conductor-<role>` subagents. Also install `.opencode/plugin/conductor-context.js`, which adds the verbosity and context-guard lines to each of your prompts. Without `--project` it warns and writes nothing for OpenCode |
| `--antigravity` | With `--project`, also install the Antigravity CLI (`agy`) guard: `.agents/hooks/conductor-guard.mjs` plus a `PreToolUse` entry merged into `.agents/hooks.json`. It maps agy's command, file, subagent and MCP tools to the project's own guard, lets the tools that touch no file through, and blocks `run_workflow`, `swarm` and any tool it does not know. It also installs `.agents/hooks/conductor-context.mjs` with a `PreInvocation` entry, which injects the verbosity and context-guard lines once per prompt. The band agents come as the plugin `.agents/plugins/code-conductor/`, one `conductor-<role>` subagent per role, with a read-only search server for them. `antigravity.roleModels` in `.claude/conductor.json` changes a role's model tier; an unknown value stops the install before anything is written (see [Harness Support](Harness-Support#choosing-a-roles-model-on-antigravity-cli)). Without `--project` it warns and writes nothing for Antigravity |
| `--codex` | With `--project`, install for Codex only, with nothing under `.claude/` or `~/.claude/`. It merges three entries into `.codex/hooks.json`: `PreToolUse` runs the guards, `UserPromptSubmit` adds the verbosity and context-guard lines, and `PostCompact` resets the turn counter after a compaction. It installs the `cc-*` skills and the band agents, and offers superpowers and, on frontend projects, the design skills for Codex. Without `--project` it warns and writes nothing for Codex. See [Harness Support](Harness-Support#codex-cli) |
| `--claude` | With `--project --codex`, also install Claude Code; both agents then share the `.claude/` layout. `--opencode` and `--antigravity` have the same effect on the layout |
| `--with-plugins` | Install the superpowers plugin without asking (`claude plugin install superpowers@claude-plugins-official`); a non-interactive run installs it only with this flag. On any failure the installer prints the manual command and still exits 0. With `--project --codex` it also installs the plugin for Codex, through `codex plugin add superpowers@openai-curated-remote`, a catalog that needs a ChatGPT login |
| `--with-frontend-skills` | With `--project` on a `frontend` or `fullstack` project, install the three frontend design skills without asking; a non-interactive run installs them only with this flag. With `--codex` it also installs them for Codex, into `.agents/skills/`; Impeccable then adds its hook to `.codex/hooks.json`, so Codex asks for trust again. See [Skills](Skills) |
| `--version`, `-v` | Print the version and exit |
| `--help`, `-h` | Print usage and exit |

Any other argument is reported as unrecognized on stderr and ignored; the install continues. The installer offers the superpowers plugin (it asks first, or installs it with `--with-plugins` when non-interactive); Claude Code and `gh` stay yours to set up (see Prerequisites).

## Your First Session

```bash
# 1. Install into your project
cd your-project
npx @yeison.restrepo.r/code-conductor@latest --project

# 2. Commit the scaffold (a Codex-only install has other folders, see Harness Support)
git add .claude/ && git commit -m "chore: add code-conductor scaffold"

# 3. Start Claude Code and resume context (in Codex, ask for the skill: "use cc-resume")
/cc-resume

# 4. The workflow
/cc-spec user-auth        # write spec → wait for approval
/cc-plan                  # write plan → wait for approval
/cc-implement             # execute tasks one by one
/cc-checkpoint            # save decisions to memory
```

## What the installer creates

```
~/.claude/                        # Global core (all projects)
  CLAUDE.md                       # Managed block merged; your content kept
  settings.json                   # verbosity-remind hook entry merged in
  commands/cc-checkpoint.md
  commands/cc-stack.md
  commands/cc-lang.md
  commands/cc-compact.md
  hooks/verbosity-remind.sh       # The only global hook
  skills/<name>/SKILL.md          # The five skills
  memory/personal.md              # Seeded once, never overwritten
  memory/verbosity.md             # Level from --verbosity
  memory/conductor-version.md     # Installed version

<project>/                        # With --project (a Codex-only install differs, see below)
  CLAUDE.md                       # Managed block merged
  .gitignore                      # One labelled Code Conductor block
  .claude/commands/cc-*.md        # 14 project commands
  .claude/agents/                 # 13 agents: spec, plan, test-writer, code, audit, security,
                                  # qa, docs, release, analyst, ux, define-review, proxy
  .claude/flow-status.mjs         # Flow status line
  .claude/hooks/pre-tool-use.mjs  # Guards 1–7
  .claude/hooks/context-guard.sh  # Turn counter (+ .ps1)
  .claude/hooks/post-compact.sh   # Counter reset after /compact (+ .ps1)
  .claude/hooks/verbosity-remind.sh  # Project-level verbosity re-injection
  .claude/memory/                 # project.md, bash-scan-allowlist.txt, context-threshold.txt
  .claude/scripts/*.mjs           # The script CLIs (detect-stack, orchestrate, snap-*, ...)
  .claude/settings.json           # Hook matchers (hooks merged into an existing file)
  .claude/review-loop.settings.json  # Auto-mode exception for the review loop
  .opencode/                      # With --opencode: plugin/, command/, agent/
  .agents/                        # With --antigravity: hooks/, hooks.json, workflows/;
                                  # with --codex: skills/ (cc-* and two conductor-* skills)
  .codex/                         # With --codex: hooks/, hooks.json, agents/
  AGENTS.md                       # With --codex: the project rules, instead of a new CLAUDE.md
```

A Codex-only install (`--project --codex`) writes no `.claude/` and no global core: [where its files live](Harness-Support#where-the-files-live).

Both the `.sh` and `.ps1` hooks are copied on every platform, and `settings.json` registers both. [Architecture Overview](Architecture-Overview#level-2-containers) shows how these payloads fit together.

## Verify it works

```bash
# This should be DENIED by Guard 3 (mass content dump)
cat *.ts

# This should run with no friction
grep -n 'export' src/index.ts
```

If the first command shows `BASH SCAN BLOCKED`, the guards are active.
