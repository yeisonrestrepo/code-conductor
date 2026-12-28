# <picture><source media="(prefers-color-scheme: dark)" srcset="assets/code-conductor-horizontal-color-dark.svg"><img alt="code-conductor" src="assets/code-conductor-horizontal-color.svg" width="360"></picture>

[![npm version](https://img.shields.io/npm/v/%40yeison.restrepo.r%2Fcode-conductor.svg)](https://www.npmjs.com/package/@yeison.restrepo.r/code-conductor)
[![npm downloads](https://img.shields.io/npm/dw/%40yeison.restrepo.r%2Fcode-conductor.svg)](https://www.npmjs.com/package/@yeison.restrepo.r/code-conductor)
[![License](https://img.shields.io/github/license/yeisonrestrepo/code-conductor.svg)](https://github.com/yeisonrestrepo/code-conductor/blob/main/LICENSE)
[![GitHub issues](https://img.shields.io/github/issues/yeisonrestrepo/code-conductor.svg)](https://github.com/yeisonrestrepo/code-conductor/issues)

**Make your coding agent work like a senior engineer, not an enthusiastic intern.**

code-conductor is a harness for AI coding agents: the guardrails, the workflow and the memory that sit around the model. It checks what an agent is about to run before it runs, has it agree on a spec and a plan with you before it writes code, and keeps project memory that the next session reads.

It does not replace your coding agent; it installs into it. It was built for **Claude Code** first, and **OpenCode**, **Antigravity CLI** and **Codex CLI** have partial support: [Where it runs](#where-it-runs) states what reaches each one.

It is not a sandbox and not a security boundary. The guards are advisory: they stop wasted context and sloppy edits by a cooperative agent, and they do not contain a hostile process.

```bash
npx @yeison.restrepo.r/code-conductor@latest --project
```

One command to install. No code changes to your project. Works with any stack. And every claim below is checkable against a commit in this repository.

![A Claude Code session on a fresh install: the guard denies cat *.ts, allows a scoped grep, allows a heredoc that writes a file, and denies a file dump chained to a heredoc](docs/launch/guard-demo.gif)

*One unedited session on a fresh install (code-conductor 1.62.3, Claude Code 2.1.337): `cat *.ts` is denied, a scoped `grep` runs, a heredoc that writes a file passes, and a dump chained to a heredoc is denied again.*

---

## Why this exists

If you have used an AI coding agent for more than a week, you have probably seen all of this:

- **It reads entire files, or entire codebases, to answer a one-line question.** Every one of those reads burns tokens and fills the context window with noise.
- **It forgets everything between sessions.** The conventions you explained yesterday, the architectural decision from last sprint, the workaround for that flaky test: gone. You explain them again, and pay for the tokens again.
- **It starts coding before anyone agreed on *what* to build.** Fast output, wrong problem, full rewrite.
- **The context window fills up silently**, the session auto-compacts at the worst possible moment, and the agent loses the thread mid-task.
- **It overwrites files it should not**, and nobody finds out until the diff.

None of these are model problems. They are *process* problems, and process is exactly what code-conductor installs.

| Without code-conductor | With code-conductor |
|---|---|
| Free-form prompt, then the agent guesses, overwrites, drifts | `/cc-spec`, approved spec, `/cc-plan`, confirmed steps, implement |
| Full files read on every turn | **Guards deny mass reads before they run**: memory first, then grep, then a bounded read |
| Conventions re-explained every session | Project memory and the detected stack loaded at session start |
| Context fills up until it breaks | A turn counter warns at 80%, and `/cc-compact` snapshots state before you compact |
| Verbose markdown handoffs eat context | **SNAP**: minified single-line JSON handoffs, schema-validated by `scripts/snap-validate.mjs`, at least 15% smaller than the markdown snapshot they replaced |
| Hand-tuned CLAUDE.md per project | **Stack auto-detection** fills in your build/test/lint/format commands from `package.json`, `go.mod`, `Cargo.toml`, and friends |

**How much does it save?** There is no published benchmark yet, and this README will not quote a percentage it cannot back. What it changes is mechanical: a read is capped at 150 lines, a mass dump is denied, and a sub-agent hands back a summary of at most 200 words instead of raw files. To measure it on your own project, run `/cc-metrics` in Claude Code, or the `cc-metrics` skill in Codex, before and after: it reads the local session logs and reports token and time spend, and every recommendation quotes the number it rests on.

---

## How it works

Three mechanisms, each one a file in your repository that you can read:

1. **Guards check a tool call before it runs.** A hook sees every command, read and write the agent attempts. A mass file dump is denied with a message that names what to run instead; a targeted search passes untouched. The demo above is that hook at work. The [Guards Reference](https://github.com/yeisonrestrepo/code-conductor/wiki/Guards-Reference) lists Guards 1–7.
2. **Nothing is built before you approved it.** `/cc-spec` writes a spec and waits. `/cc-plan` turns the approved spec into ordered tasks and waits again. `/cc-implement` then executes one task at a time. See [The ideal workflow](#the-ideal-workflow-day-to-day).
3. **Memory outlives the session.** Decisions, conventions and debt are written to `.claude/memory/project.md`, which is committed and shared with your team. The next session reads it instead of asking you again, and a turn counter warns at 80% of the context window.

---

## Quickstart

Three commands, from nothing to a guarded session. The output below is **real**, captured by running exactly these commands in a scratch directory.

```bash
mkdir demo && cd demo && git init -q && npm init -y >/dev/null
npx @yeison.restrepo.r/code-conductor@latest --project
```

The installer exits 0. Its only output is the superpowers plugin offer (see [Dependencies](#dependencies)): an interactive run asks first, and a declined or non-interactive offer prints one stderr line with the manual install command. The scaffold itself says nothing, and that is asserted by a test: the stub-detection check runs *before* the seed, so a fresh scaffold cannot warn about the file it was just given (`tests/installer/deploy.test.js`, "says nothing on a fresh scaffold, whose stub it just wrote").

You now have `.claude/` with `commands/`, `hooks/`, `memory/`, `scripts/`, and `settings.json`, and the guardrails are already live. The third command is any command at all, run by the agent: start your agent in that directory and ask it to run the two below. The guard checks what the agent runs, not what you type in your own shell.

```bash
# scene 1: a mass content dump is denied, with a message that says what to do instead
cat *.ts
```

```
BASH SCAN BLOCKED. The command triggered a mass content-dump pattern. Pattern ids: P4.
Authorized alternatives: 1. Grep for targeted content search with file and pattern scope.
2. Glob for path listing without file content. 3. Read with an explicit offset and limit.
A permanent exception is operator policy, not a self-serve step: entries live in
.claude/memory/bash-scan-allowlist.txt, are reviewed in git, and an agent may propose one
but must not add it to clear its own denial.
```

```bash
# scene 2: the targeted form runs with no friction
grep -n 'export' src/index.ts
```

Nothing is printed by the hook. The command runs.

Commit `.claude/` to your repository and your whole team gets the same workflow, the same guardrails, and the same shared memory.

### Dependencies

code-conductor assumes these are already in place; the installer does not set them up for you:

| Dependency | Required for | How to get it |
|---|---|---|
| Node.js `>= 20` | Running the `code-conductor` CLI itself | Any current Node LTS |
| Claude Code, or another [supported coding agent](#where-it-runs) | The environment every command, skill and hook here runs inside | See [Anthropic's Claude Code docs](https://code.claude.com/docs), or your coding agent's own docs |
| **superpowers plugin** | `/cc-spec` (`brainstorming`), `/cc-plan` (`writing-plans`), and `/cc-debug`, `/cc-refactor`, `/cc-review`, `/cc-test` (all four via `subagent-driven-development`) | The installer offers it: an interactive run asks first (default No), and a non-interactive run installs it only with `--with-plugins`. If it cannot install it, it prints the manual fallback and still succeeds: run `/plugin install superpowers@claude-plugins-official` inside Claude Code, then `/reload-plugins`, **before** using these commands; without it, their `Skill(...)` calls fail |
| GitHub CLI (`gh`), authenticated | Only `/cc-orchestrate --ticket` and `ticket.mjs writeback`. code-conductor holds no credential; `gh` owns authentication | Install GitHub CLI, then run `gh auth login` |
| Frontend design skills: `impeccable`, `emil-design-eng`, `design-taste-frontend` | Frontend UI/UX work on a project the stack detector classifies as `frontend` or `fullstack` (the delegation row in `CLAUDE.md`) | `code-conductor --project` offers them: an interactive run asks first (default Yes), and a non-interactive run installs them only with `--with-frontend-skills`. Impeccable comes from `npx impeccable@4.11.1 install` with its design hook; the other two from `npx skills@1.9.0 add`, pinned to commits `64eb3deb9a5fbfa041faf783e0bc3fd635872e9c` and `952435f63acece7d2fcb4b4d3c1786c1c43603e0` in `skills-lock.json`. If an install cannot run, the installer prints the manual command and still succeeds |

---

## Where it runs

Claude Code is the primary coding agent: everything in this README runs there. Three more are supported behind an installer flag each, used together with `--project`. What reaches each one is not the same, so the table states it for each.

| Coding agent | Installer flag | Guards | `cc-*` commands | Band agents |
|---|---|---|---|---|
| Claude Code | none, the default | Guards 1–7 | Slash commands | Installed |
| OpenCode | `--opencode` | Guards 1–4 enforced; Guards 5–7 enforced for subagents | Slash commands in `.opencode/command/` | Installed as `conductor-<role>` subagents |
| Antigravity CLI | `--antigravity` | Guards 1–7 enforced | Workflows in `.agents/workflows/` | Installed as a project plugin |
| Codex CLI | `--codex` | Guards 1–7, after you approve the hooks once in Codex. Guards 1 and 4 cover a shell read of one named file; a guard question is a block | 18 `cc-*` skills and 2 `conductor-*` skills in `.agents/skills/` | Installed as `conductor-<role>` agents in `.codex/agents/`; the guards are their only limit |

```bash
npx @yeison.restrepo.r/code-conductor@latest --project --opencode
```

The status tables for each one, the versions each was checked against and the known gaps are in the wiki's [Harness Support](https://github.com/yeisonrestrepo/code-conductor/wiki/Harness-Support) page.

### If you use Codex

```bash
npx @yeison.restrepo.r/code-conductor@latest --project --codex            # Codex only
npx @yeison.restrepo.r/code-conductor@latest --project --codex --claude   # Codex and Claude Code
```

1. **Approve the hooks. This step is always manual.** Open `codex` in the project, trust the project, run `/hooks` and approve them. No guard runs until you do, the band agents exist only in a trusted project, and Codex asks again whenever `.codex/hooks.json` changes.
2. **On Windows, check the sandbox.** If Codex rejects every command "by policy", it needs a sandbox setting in its `config.toml`: see [Windows](https://github.com/yeisonrestrepo/code-conductor/wiki/Harness-Support#windows) in the wiki.
3. **Ask for a skill by name.** Codex has no `/cc-*` slash commands here: where this README says `/cc-spec`, ask Codex to use `cc-spec`.

A Codex-only install keeps its code in `.codex/` and `.agents/`, the project rules in `AGENTS.md` and the project memory in `.conductor/memory/`; it creates no `.claude/` folder. The guards, the `cc-*` commands, the band agents and the context warning are all installed. What does not work, or has not been tested, is under [Known limits](#known-limits).

---

## The ideal workflow, day to day

A typical session looks like this:

```
/cc-resume            # restore context: memory, latest spec/plan, git state, detected stack
/cc-spec user-auth    # agent searches the codebase, asks only for what is missing,
                      # writes a full spec, and WAITS for your approval
/cc-plan              # from the approved spec: ordered tasks with exact file paths,
                      # tests, commit order and risks. You approve again.
/cc-implement         # executes tasks one at a time, flipping [ ] to [>] to [X],
                      # without ever re-reading the whole plan
/cc-checkpoint        # writes decisions, conventions and debt to memory
/cc-compact           # snapshots phase state to a one-line JSON, then you /compact safely
```

The key idea: **nothing gets built until a human approved what will be built.** The spec gate and the plan gate are cheap, each a page of markdown to review, and they eliminate the single most expensive failure mode of AI coding: perfectly executed solutions to the wrong problem.

Two things make this cheaper than it sounds:

- **Every phase opens with a resume read.** `/cc-spec`, `/cc-plan` and `/cc-implement` restore any context stored for the current git commit, so work survives branch switches, rollbacks, and multi-day gaps (see the wiki's [Memory Architecture](https://github.com/yeisonrestrepo/code-conductor/wiki/Memory-Architecture)).
- **Memory does the remembering.** Decisions land in `.claude/memory/project.md` (committed, shared with the team) and preferences in `personal.md` (local only: `~/.claude/memory/` holds the cross-project copy, `.claude/memory/` the project's, which wins on any clash). The next session reads them instead of asking you.

### The proxy front door

In a project install, a free-text request goes to the `proxy` agent first (FEAT-009). It runs on the fast model with `Read`, `Grep` and `Glob` only, so the core model is spent on planning and code, not on reading a noisy request.

- **Inbound.** The proxy strips the conversational noise and keeps every requirement, path and error text verbatim. It answers a repository lookup itself, or hands the core model an intent block that names the command owning the work. `proxy-intent.mjs check` derives the tier from the route, so the fast model cannot promote or demote its own request. A block that does not parse (`PROXY_INTENT_INVALID`) falls back to the raw request.
- **Outbound.** A reply that would run past 20 lines goes back through the proxy, which shortens it. `proxy-intent.mjs wrap-check <source>` then compares the rewrite with its source and refuses it with `PROXY_WRAP_INVALID` when it drops a backticked span, an error code or a `[SECURITY]` or `[BUG]` line, is longer than the source, or does not end in a single `END REPLY` line. On a refusal you get the original text. A reply that holds a `[SECURITY]` or `[BUG]` line, or that asks you to confirm or approve an action, is never wrapped.
- **What skips it.** A request that starts with `/`, a live `/cc-orchestrate` run, and any project whose `CLAUDE.md` holds the line `- Proxy: off`.

The rule lives in the `### Proxy-First` section of the managed block in the project `CLAUDE.md`. It is an instruction, not a hook: the main session follows it the way it follows Search-First, and nothing denies a turn that skips it. Guard 3 allows both `proxy-intent.mjs` lines the rule runs, and a test pins that.

---

## What gets installed

code-conductor operates at three layers. The folders below are the Claude Code ones; a [Codex-only install](#if-you-use-codex) has its own and no global core:

- **Global core** (`~/.claude/`) applies to every project on your machine: the spec-first workflow, token-efficiency rules, safety checks, simplicity rules, and memory conventions. Installed once; always active.
- **Project template** (`.claude/`) lives in your repository and is shared with your team through git: project slash commands, write-guarding hooks, role agent definitions, and the shared memory file for decisions, conventions, and technical debt.
- **Dynamic stack discovery and skills.** `/cc-stack` runs the bundled `detect-stack.mjs` scanner and writes your detected build/test/lint/format commands, plus a concise generated ruleset, straight into your project `CLAUDE.md`, so the agent never guesses them. Skills enforce cross-cutting behavior (code simplicity, adversarial self-review, verbosity, memory-first, delegation) in every session.

---

## Deep dives: the wiki

This README stays at first contact: what code-conductor is, how to install it, and what to expect in a session. Everything deeper ships through two channels, both generated from the same templates in `.github/wiki/pages/` on every push to `main`, so nothing is written twice. To change either, edit the templates; direct edits are overwritten by the next sync:

- **[Documentation site](https://yeisonrestrepo.github.io/code-conductor/)**: the pages with a persistent sidebar, syntax highlighting and dark mode, built by Docusaurus from `docs-site/`.
- **[Project wiki](https://github.com/yeisonrestrepo/code-conductor/wiki)**: the same pages on GitHub, synced by the wiki workflow:

| Page | What it holds |
|---|---|
| [Getting Started](https://github.com/yeisonrestrepo/code-conductor/wiki/Getting-Started) | Installation and your first session, step by step |
| [Commands Reference](https://github.com/yeisonrestrepo/code-conductor/wiki/Commands-Reference) | Every `/cc-*` command in full, the proxy agent, the `/cc-debug` method, language support |
| [Guards Reference](https://github.com/yeisonrestrepo/code-conductor/wiki/Guards-Reference) | Guards 1–7 in detail, the Guard 3 pattern list and allowlist, the flow status line, the other hooks, and the honest numbers |
| [Orchestrator Guide](https://github.com/yeisonrestrepo/code-conductor/wiki/Orchestrator-Guide) | The full `/cc-orchestrate` walkthrough: bands, approvals, flags, the review loop, recovery |
| [Band Roles & Agents](https://github.com/yeisonrestrepo/code-conductor/wiki/Band-Roles-and-Agents) | The role matrix, tool masks and the hand-back |
| [SNAP Protocol](https://github.com/yeisonrestrepo/code-conductor/wiki/SNAP-Protocol) | The minified JSON handoff format and its caps |
| [Memory Architecture](https://github.com/yeisonrestrepo/code-conductor/wiki/Memory-Architecture) | The memory tree, the lookup chain, the local state cache and phase-entry resume |
| [Skills](https://github.com/yeisonrestrepo/code-conductor/wiki/Skills) | The five always-active skills and the frontend design skills |
| [Harness Support](https://github.com/yeisonrestrepo/code-conductor/wiki/Harness-Support) | Running the guards and commands on OpenCode, Antigravity CLI and Codex CLI |
| [Architecture Overview](https://github.com/yeisonrestrepo/code-conductor/wiki/Architecture-Overview) | C4 context and containers, the repository layout and the host-project layout |
| [FAQ](https://github.com/yeisonrestrepo/code-conductor/wiki/FAQ) | Troubleshooting, and where the token savings come from |

---

## Skills

Skills extend agent behavior for cross-cutting concerns that apply regardless of stack. Five ship always active (`code-simplifier`, `critical-review`, `verbosity` (default `MIN`: one sentence per response), `memory-first` and `agent-delegation`), each detailed on the wiki's [Skills page](https://github.com/yeisonrestrepo/code-conductor/wiki/Skills).

- **Frontend design skills (offered on frontend projects).** `code-conductor --project` offers three third-party skills when the project classifies as `frontend` or `fullstack`: Impeccable (`impeccable@4.11.1`, the lead design skill, with its design hook), `emil-design-eng` (`emilkowalski/skill`) and `design-taste-frontend` (`Leonxlnx/taste-skill`), the last two through `skills@1.9.0` and pinned to a commit in `skills-lock.json`. They are third-party code and run with the agent's permissions. Impeccable's hook runs on the agent's edits even when you deny the model's own commands and can download Impeccable's engine binary (checksum-verified) on first use; the Impeccable skill fetches visual directions from `impeccable.style` when a new design starts, and its skill content is signed by the vendor and not pinned to a commit, so the installer records the sha256 of each installed file in `.claude/frontend-skills.json`. With `--codex` the same skills are also offered for Codex, into `.agents/skills/`. On Codex the hook runs only once you approve it in `/hooks`, and the install itself puts the engine binary into `~/.impeccable/bin` in your home folder. The installer turns the CLIs' telemetry off (`DISABLE_TELEMETRY`, `DO_NOT_TRACK`). A `ui-ux-pro-max` copy left by the retired shell installers is removed only when it matches the `uipro-cli` 2.2.3 output byte for byte; any other copy stays and is named in the report.

---

## Install

**Minimum safe version: `1.34.4`.** Older versions can strip or damage an existing `CLAUDE.md`: every release before `1.24` overwrote it with no backup, `1.24` through `1.34.3` silently removed your sections whose headings matched the managed block's, and an older pre-sentinel version left at least one field file (a `CLAUDE.md` whose installer-managed field lines, `- Stack:` and friends, it fills in) with damaged lines. Always install `code-conductor@latest`, as below.

```bash
npx @yeison.restrepo.r/code-conductor@latest             # one-shot global setup
# or
npm install -g @yeison.restrepo.r/code-conductor && code-conductor
```

**Add to a project.** `--project` performs the global setup **and** scaffolds the project template in one call; there is no separate step to run first. Only a Codex-only install (`--project --codex`) skips the global setup:

```bash
npx @yeison.restrepo.r/code-conductor@latest --project   # global setup + scaffold ./.claude
```

By default, only the global core files are installed. Flags extend that:

| Flag | Description |
|---|---|
| `--project` / `-Project` | Also install the project template into the current directory |
| `--no-deps` / `-NoDeps` | Accepted for compatibility with the retired shell installers; a no-op that copies agent files only and does not affect the superpowers offer or the frontend skills offer (see `--with-plugins` and `--with-frontend-skills`) |
| `--verbosity MIN\|INFO\|VERBOSE` / `-Verbosity LEVEL` | Default response verbosity (default `MIN`). `MIN` = one sentence per response, `INFO` = bullet list, `VERBOSE` = full explanation. Re-run the installer to change it. PowerShell's `-Verbosity:INFO` form is not supported; it warns and the level stays `MIN`. |
| `--profile strict\|lean` | Selects the instruction text: `lean` installs the lean variants of `~/.claude/CLAUDE.md`, the project `CLAUDE.md` and the memory-first, agent-delegation and verbosity skills (also `--profile=lean`). An explicit choice (the flag, or the `CC_PROFILE` environment variable) is recorded in `~/.claude/conductor.json`, and with `--project` also in `.claude/conductor.json`. An install with no explicit choice keeps the recorded global profile, `strict` when none is recorded, and the project's recorded profile. Without `--project`, the flag sets the global profile only. `CC_PROFILE` overrides the files; the flag overrides `CC_PROFILE`. An invalid value warns and records `strict`. |
| `--opencode` | With `--project`, also install the OpenCode guard plugin at `.opencode/plugin/conductor-guard.js`, the context plugin at `.opencode/plugin/conductor-context.js`, the `cc-*` commands in `.opencode/command/` and the band agents in `.opencode/agent/` (see the wiki's [Harness Support](https://github.com/yeisonrestrepo/code-conductor/wiki/Harness-Support#opencode)). Without `--project` it warns and writes nothing for OpenCode |
| `--antigravity` | With `--project`, also install the Antigravity CLI guard and context adapter: `.agents/hooks/conductor-guard.mjs` and `.agents/hooks/conductor-context.mjs`, with a `PreToolUse` and a `PreInvocation` entry merged into `.agents/hooks.json`, plus the band agents, each with a model tier you can change in `.claude/conductor.json`, and their search server as the plugin `.agents/plugins/code-conductor/`, the `cc-*` workflows, and the `conductor-critical-review` and `conductor-code-simplifier` skills they load (see the wiki's [Harness Support](https://github.com/yeisonrestrepo/code-conductor/wiki/Harness-Support#antigravity-cli)). Without `--project` it warns and writes nothing for Antigravity |
| `--codex` | With `--project`, install for Codex only: the guards, the context hooks, the `cc-*` skills and the band agents, with nothing written under `.claude/` or `~/.claude/` (FEAT-085). It also offers superpowers and, on frontend projects, the design skills for Codex. Approve the hooks in Codex with `/hooks` afterwards (see [If you use Codex](#if-you-use-codex)). Without `--project` it warns and writes nothing for Codex |
| `--claude` | With `--project --codex`, also install Claude Code, in the shared `.claude/` layout that `--codex` gave before FEAT-085; each offer is then asked once for both agents. `--codex` with `--opencode` or `--antigravity` uses that layout too, since both run the guard from `.claude/` |
| `--with-plugins` | Install the superpowers plugin without asking, through `claude plugin install superpowers@claude-plugins-official` (60 s timeout). A non-interactive run installs it only with this flag; an interactive run asks instead. If the install cannot run, the installer prints `/plugin install superpowers@claude-plugins-official` and still exits 0. With `--project --codex` it also installs the plugin for Codex, through `codex plugin add superpowers@openai-curated-remote`, a catalog that needs a ChatGPT login, which writes to Codex's home folder (`$CODEX_HOME`, by default `~/.codex`), outside the project; one answer covers both agents. A Codex-only install runs only the Codex command |
| `--with-frontend-skills` | With `--project` on a `frontend` or `fullstack` project, install the three frontend design skills without asking (120 s timeout per command). A non-interactive run installs them only with this flag; an interactive run asks instead (default Yes). `--with-plugins` does not imply it, nor the reverse. The outcome, the pins and the sha256 of Impeccable's installed files are recorded in `.claude/frontend-skills.json`. With `--codex` it also installs them for Codex, into `.agents/skills/`; Impeccable then adds its hook to `.codex/hooks.json`, so Codex asks for trust again, and that outcome is recorded in `.codex/frontend-skills.json`; one answer covers both agents. A Codex-only install installs them only there |
| `--version` / `-v`, `--help` / `-h` | Print the version or the usage line on stdout and exit 0, writing nothing |

**Updating:** re-run the same install command. User-configured files are never overwritten; agent-managed files are always updated.

Two cautions:

- Do **not** clone this repository under a directory named `node_modules`. Guard 4 checks path components and will block agent `Read` calls on its source files.
- `--project` refuses to run in a directory whose `package.json` names this package, such as a clone of this repository (`[BUG-052]`, fixed in `1.39.1`): the installer exits 1 before writing anything, global half included, because its project half would land on its own source tree.

### How the installer treats your CLAUDE.md

With `--codex` the project rules go to `AGENTS.md`, the file Codex reads, under the same rules as `CLAUDE.md` here. `CLAUDE.md` and `.gitignore` are **merged**, never overwritten. Everything else the installer ships (`settings.json`, hooks, commands, `scripts/`) is replaced on every run.

- **code-conductor owns one block and nothing else.** Its content lives between `<!-- cc:managed:start -->` and `<!-- cc:managed:end -->`, and those two markers alone decide ownership; a heading's name never does. Every upgrade replaces the block's contents wholesale, so released improvements reach existing installs. Edits inside the block are lost, but recoverable from the backup.
- **Everything outside the block is yours, byte for byte.** Nothing outside it is removed, rewritten, reordered or added.
- **A file without the markers gets the block appended at the end**, after one blank line and in your file's line endings, and nothing else changes.
  - If your file already has sections named like the block's (`## Agent Identity`, `## Hard Constraints` and so on), you will see both: yours above, code-conductor's inside the block. That is deliberate. The installer never decides which of your sections are really its own; `/cc-stack` offers to reconcile them (FEAT-040).
  - The model only classifies each of your sections into a slot (identity, commands, architecture, conventions, out-of-scope, or keep), a script renders the whole resulting file, and you see it in full. Nothing is written unless you approve that exact render: the script writes only when handed the sha256 token of the render you were shown, so any other result is refused.
  - Your file is first copied to `CLAUDE.md.installer-backup.<UTC timestamp>` and the path is printed.
  - The managed block is never rewritten, unmapped sections stay byte for byte, and declining changes nothing.
  - The offer is repeated on every run for any file that still holds content other than conductor's own scaffold, including one you already adopted; only a scaffold-only file is excluded. Say no, or keep every section, and nothing changes.
- **Before any change, the installer copies your file to `CLAUDE.md.installer-backup.<UTC timestamp>`**, keeps the five most recent, and prints where it put it:

  ```
  code-conductor: backed up CLAUDE.md to CLAUDE.md.installer-backup.20260930T120000Z before merging (git-ignored by design)
  ```

  Backups are git-ignored so nobody commits one by accident and they stay out of every teammate's `git status`; the printed line is how you find yours. A fresh install, and a re-run that changes nothing, print nothing.

The same rules apply to `~/.claude/CLAUDE.md`, whose backup line names the `~/.claude/` path. If your file ends inside a code fence that is never closed, the installer leaves it untouched with a warning, because a block appended there would be hidden inside the fence.

If the markers in your file are damaged (a `start` with no `end`, two blocks, an `end` before its `start`), the installer prints a warning, leaves the file completely untouched, and finishes the rest of the install. Fix the markers and re-run.

### The .gitignore block

When installed with `--project`, the installer keeps its rules in one labeled block in your project's `.gitignore`:

```
# Code Conductor (added by the installer; safe to keep)
.claude/memory/turn-count.txt
*.installer-backup.*
*.installer-tmp.*
.claude/memory/band-envelope.json
.claude/memory/orchestrator-run.json
.conductor/
```

The block ends at the first blank line. Your own lines are never edited. A line that is exactly one of these rules (earlier versions appended them one at a time) is moved into the block, so each rule appears once; a line you changed, such as `/.claude/memory/turn-count.txt`, is not an exact match and stays where it is. If your `.gitignore` has any `!` line, nothing is moved, because moving a rule past a `!` can change what is ignored: the block then holds only the rules you lack, and the installer says so. A change to `.gitignore` is backed up and reported exactly as for `CLAUDE.md`.

The backup and temp rules keep the installer's own backups and crash-stranded temp files out of `git status`; the rest keep orchestrator run state and the local cache out of commits. The rules ship inside the package as `project-template/gitignore` (no leading dot) because npm strips any file literally named `.gitignore` from every published tarball; the installer restores the dot when it writes to your project.

---

## What this is not

- **Not a sandbox and not a security boundary.** The guards are advisory tooling against context exhaustion and sloppy habits, built for cooperative agents. They do not contain a hostile process and were never built to.
- **Not a model.** It is configuration, hooks, and scripts around your coding agent.
- **Not finished.** See the limits below.

---

## Known limits

- **The orchestrator (`1.36.0`) assumes cooperative agents.**
  - Guard 6 does not cover `Bash` writes, `claude -p` children included.
  - Inside a live run, a non-role agent the main session dispatched may write the orchestrator's write surface, the band envelope included.
  - The nested-dispatch rule (R7) protects live runs only.
  - An agent writing after its hand-back is bounded only by the envelope in force, so a same-role next task inherits it.
  - Under auto permission mode no human stands behind a Bash write or a hook `ask`.
  - A Guard 6 warning reaches you, never the model's tool result, and not in every case. Measured on `claude` 2.1.292:

    | Channel | Permission mode | A prompting decision rides along | You see the warning |
    |---|---|---|---|
    | stderr | `auto` | no | no |
    | `systemMessage` (Guard 6's channel) | `auto` | no; a hook `ask` does not prompt under `auto` | yes, behind `PreToolUse:Write says: ` |
    | `systemMessage` | `default` | no | yes, in full |
    | `systemMessage` | `default` | yes, for example Guard 2's overwrite prompt | no: the warning is lost |
  - Agent definitions provided by plugins are not searched.
  - `resume` (`[FEAT-055]`) needs approvals that recorded their commit: a run approved before it is refused `ORCH_RESUME_UNANCHORED` and still needs `end`, then `start`, and a Build task entry without a stored SNAP is redone.
  - Unattended mode (`[FEAT-054]`) binds the agents, not the orchestrator session: the run file is inside the orchestrator's write surface, so a hand edit could set `unattended` just as it could forge an approval, and Guard 6 does not stop it. Its deterministic plan check covers only the orchestrator write surface, any `Files` entry outside printable ASCII (`[BUG-086]`) and the control-plane files, including those that run code outside the run (git hooks and config-read hook runners, editor and container auto-run files, package-manager and build-system files, CI pipelines) and any `CLAUDE.md`, `CLAUDE.local.md` or package-manager or build-system manifest at any depth (`[BUG-080]`, `[BUG-081]`, `[BUG-082]`, `[BUG-085]`); every other judgement is the delegated reviewer's.

  The role agent definitions it dispatches ship from `1.37.0`; their limits are the next item.
- **Codex CLI support is partial.** Most of these limits are Codex's own; the [full list](https://github.com/yeisonrestrepo/code-conductor/wiki/Harness-Support#known-limits-on-codex) is in the wiki.
  - Nothing is enforced until you approve the hooks in `/hooks`, and again after any change to `.codex/hooks.json`.
  - Hosted tools such as web search never reach the hooks, and text sent to a command that is already running is not checked again. Guard 3 denies opening an interactive shell or interpreter with no script or command, which narrows that gap without closing it: programs with their own command input, such as `psql`, `vim` or `ssh`, still take later input.
  - Codex's hooks are a guardrail, not a security boundary. They cannot ask you, so a question in Claude Code is a block in Codex, with the `lean` profile too.
  - Codex has no sandbox per agent: a band agent inherits the session's sandbox and approvals, and only the guards limit it.
  - `.git` is read-only in Codex's default sandbox, so a commit needs your approval.
  - There is no custom status line; ask for `cc-flow` instead.
  - On Linux and WSL, Codex's sandbox can break Node tools that read a child process through a pipe ([openai/codex#64509](https://github.com/openai/codex/issues/64509)). The bundled scripts avoid it; your own test runner may not.
  - CI runs the real Codex CLI with a scripted model for Guards 1 to 5 and 7 (the sample calls' rows, POSIX on Linux and PowerShell on Windows), the `lean` profile, the verbosity line, a patch, a subagent's call, band agents dispatched by name, and `.codex/logs/` staying read-only to the agent. On Linux it also runs the `cc-orchestrate` envelope commands and a run that starts, dispatches a role and ends in Codex's default sandbox. A whole run by a real model has not been tried.
- **The role agents (`1.37.0`) are bounded by their tool masks, and Guard 7 bounds one thing beneath them: the shell.**
  - `qa`'s test command is enforcement: Guard 5 keeps qa from writing, so qa only ever runs files it did not write. `code`'s identical allowance is process discipline, not a security boundary, because code writes the tests that command runs.
  - The profiles are live in this repository, because the mirror convention puts them in `.claude/agents/`. The standing rule forbids starting an orchestrator run here; it does not forbid the files being present. A role dispatched by hand through `/agents` or `Agent` creates no band envelope, so Guard 5 allows every write its mask holds, which is `[ARCH-010]`'s no-envelope rule. Guard 7 still denies it the shell. This is named, not fixed.
  - Installing or updating copies `.claude/agents/{spec,plan,test-writer,code,audit,security,qa,docs,release,analyst,ux,define-review,proxy}.md` over the host project's files of the same names, as it does every shipped `.claude/` asset.
  - A gate certifies protocol position and the claim its role states, never the truth of the work beyond that claim.
- **The review loop (`1.39.0`) is process discipline.** The spec or plan envelope stays installed after its hand-back, so the role can revise. Outside a round, its writes are bounded by its tool mask, Guard 5's scope, the hash-bound `approve` (`[FEAT-056]`), and your review. Gating Guard 5 on an open round is a follow-up candidate.
- **A re-run against an untouched `project.md` prints a recovery hint it cannot prove is needed.** If you install, never write anything into `.claude/memory/project.md`, and install again, you get a line suggesting the file may have been overwritten by a pre-`1.30.0` re-run. It was not; it equals the stub because it was seeded and never edited. The check compares content and **cannot distinguish "seeded and untouched" from "clobbered"**, which is why the wording is hedged to "may have been" rather than "was". This residual is named and accepted in [`BUG-039`'s spec at `:129`](docs/superpowers/specs/2026-09-27-bug039-installer-host-owned-state-design.md), where the alternative (restoring from the host's own git history) was rejected as writing host files out of the host's history with new failure modes. A **fresh** install is silent, which the Quickstart shows.
- **`[BUG-136]`, open:** the injection guard skips any file git classes as binary, and one NUL byte makes a text file binary, so a Markdown prompt can carry zero-width or bidirectional characters past it while the guard reports OK and counts only "1 binary file(s) skipped". Until it is fixed, treat that count as a finding: open any skipped file with a text extension (`.md`, `.mjs`, `.json`, `.yml`, `.sh`, …) before merging.
- **`[BUG-137]`, open:** the Antigravity search server tests a glob pattern against every project file outside the time limit that bounds `grep` patterns, so a glob with repeated `{**,**}` groups followed by a literal that does not match backtracks exponentially and hangs the search tool at full CPU for the rest of the session. It gives no access to files and runs no code. Until it is fixed, restart the Antigravity session if a glob search never returns.
- **`[BUG-138]`, open:** the 5-second `vm` time limit on a `grep` pattern in the Antigravity search server does not stop every pattern: V8 does not interrupt some expressions with many `.*` choices, so the search server stays at full CPU and never answers again in that session. It gives no access to files and runs no code. Until it is fixed, restart the Antigravity session if a grep search never returns.
- **Three open dossiers**, which are the evidence-collection pipeline working rather than a backlog: a session denial tally, one for interleaved-artifact reports, and an intermittent commit-hook hang in the `snap-build` suite. A dossier holds specimens until a mechanism is characterized by probe; an id is minted only when the written condition is met. `[BUG-047]` is what that pipeline produces when it completes: an out-of-scope note, then a dossier, then four specimens across four sessions, then a mint, then a release.

**The living artifact is [`AGENT-READABLE BACKLOG.md`](AGENT-READABLE%20BACKLOG.md).** It is not a tidy issue list. It carries amendments above the text they amend, premises that measurement later corrected, and wrong guesses recorded beside the probe that overturned them. If you are evaluating this for a team, that file is the best due-diligence read in the repository.

---

## Instruments: releases that verify their own record

Ten checks live in `tools/` as tracked repository infrastructure, by the repo invariant's own count of tracked `tools/*.mjs`: eight merge-gate checks, one paid measurement and its profile report. Five of the eight run in full on every pull request, and two more, `records-guard.mjs` and `issue-link-guard.mjs`, on every pull request not opened by the owner, so a divergence blocks the merge rather than waiting for someone to remember; the eighth, `id-ceiling.mjs`, runs its duplicate-free half on every pull request too, and its ceiling query by hand before each mint. The ninth, `orch-eval.mjs`, is the paid measurement, run only when a person chooses to, and the tenth, `orch-eval/profile-report.mjs`, turns its results into the strict vs lean table:

- **`version-gate.mjs`** takes `VERSION` as the authority and checks four other locations against it, five in all. Agreement reports as agreement, which sounds trivial until you learn that its predecessor reported `FAIL` on five locations that agreed, because it compared against a literal frozen two releases earlier. It runs at the merge gate through `tests/tools/repo-invariants.test.js`, and by hand at closeout.
- **`record-parity.mjs`** asserts that every item the `CHANGELOG` claims has a closed backlog entry naming the version it shipped in. It exists because `[BUG-044]` shipped, was closed out in memory, and left its backlog entry reading `[ ]` for an entire release with no instrument comparing the two documents. It runs at the merge gate through `tests/tools/repo-invariants.test.js`, and by hand at closeout.
- **`skip-baseline.mjs`** asserts each CI leg's exact skipped-test set against `tools/skip-baseline.json`, where every set is copied from that leg's own run rather than typed. It runs directly in `.github/workflows/test.yml` on the Node 20 and Node 24 legs, after the suite. It exists because CI was green with 96 tests skipped on Node 20 against 12 locally, and nothing asserted either number.
- **`records-guard.mjs`** compares the owner-side records between a pull request's base and head by parsed value, not by line: the `VERSION` content, the `package.json` and `package-lock.json` root versions, the set of `CHANGELOG.md` release headings, and the backlog's heading states and DONE lines. A dependency bump, an `[Unreleased]` entry or a new open item passes. It runs in `.github/workflows/records-guard.yml` on every pull request not opened by the repository owner. It exists because PR #59 shipped release records from a contributor branch and only a human reviewer caught it.
- **`issue-link-guard.mjs`** checks that a pull request closes an issue whose id the owner minted, and that its title carries that id. An id counts only when the backlog files it, so typing one in an issue title is not enough. Each failure tells a first-time contributor which step is missing. It runs in `.github/workflows/issue-link-guard.yml`, and exists because several pull requests were opened without an issue and somebody explained the process by hand each time.
- **`injection-guard.mjs`** reads the title, the description, the commit messages, the paths and the added lines of a pull request, and fails on characters that a person does not see in the diff but an agent reads: zero-width, text-reordering, filler and control characters. HTML comments and phrases that address a reviewer only warn. It runs in `.github/workflows/injection-guard.yml` on every pull request, and never prints the text it matched. It lowers the risk and does not detect every injection, so a green check is not proof that the text is safe.
- **`secure-coding-guard.mjs`** checks the rules of [Secure coding](CONTRIBUTING.md#secure-coding) that a machine can decide, over every tracked script and workflow: text run as code, shell strings, shell scripts without strict mode, expressions inside a workflow `run`, and broad or misused workflow permissions. Its few exceptions carry a reason and an exact count. It runs at the merge gate through `tests/tools/secure-coding-guard.test.js`. It does not see code inside a string, so a green run is not proof that the code is safe.
- **`id-ceiling.mjs`** reports the highest filed id over the working tree **union** `origin/main`, counting only filed headings. Its predecessor counted id-shaped tokens anywhere, so it once read a plan file's prediction of its own output back as evidence. It is local-only by ruling: a person or agent runs it, over both legs, before minting an id. Its remote leg needs history the CI checkout does not fetch, so CI asserts only its duplicate-free half.
- **`orch-eval.mjs`** runs the reference corpus through real orchestrated `claude -p` sessions in two arms, proxy-on and proxy-off, and scores the outcomes. It is **opt-in only**: a person runs it by hand; it is wired into no CI workflow, no installer path and no hook, and a test pins that absence. **Every real run bills the runner's own Claude account**: it is a dry run by default, printing the plan and a dated cost estimate, and dispatches nothing until `--yes`. How to run it and read its reports is on the [Orchestration Eval wiki page](https://github.com/yeisonrestrepo/code-conductor/wiki/Orchestration-Eval).
- **`orch-eval/profile-report.mjs`** reads the results of an `orch-eval.mjs --profiles strict,lean` run and writes the per-profile table of pass rate, tokens, wall time and guard denials and asks, with the rule that the default may change only if lean matches strict's pass rate at lower cost ([FEAT-084]). It dispatches nothing and bills no one; the committed table is `docs/evals/feat084-strict-vs-lean.md`.

**The example worth checking.** `[BUG-046]`'s own release ran those instruments against itself, then proved the green rather than trusting it: with the item's backlog heading deliberately flipped to `[ ]`, `record-parity` reported `FAIL [A] 1.32.2 claims BUG-046 but its heading reads [ ]` once per claim bullet and exited 1; flipped back, `RECORD_PARITY_OK`. The first release whose record cannot silently diverge is the release that made divergence detectable.

`tools/README.md` carries a **registry of five retired instruments**, each with the failure mode that retired it, so every new instrument gets written by someone who has met the list. The sixth, `orch-eval.mjs`, was, and its entry in that file names the failure modes it was built to avoid.

---

## Uninstall notes

Hook removal (`rm ~/.claude/hooks/verbosity-remind.sh`) and `settings.json` cleanup work identically in every environment; no git is required.

No uninstall step needs a git working tree. In CI/CD pipelines, Docker containers, or directories that are not git repositories, uninstall the same way as anywhere else: delete `~/.claude/skills/verbosity/SKILL.md` (and any other skill directories you want gone) and remove the `verbosity-remind` entry from `~/.claude/settings.json`.

---

## About

code-conductor is built and maintained by Yeison Restrepo ([LinkedIn](https://www.linkedin.com/in/yeisonrestrepo/), [GitHub](https://github.com/yeisonrestrepo)). It started as the setup I use for my own client work with Claude Code. It is published so that others can run the same harness, and check every claim in it against the repository.

---

## Contributing

GitHub Issues are the inbox: an issue or PR is a candidate until the owner mints it an id. Nothing merges without a minted id and owner review, one item per PR. Versions, release branches, tags and GitHub Releases are owner-only. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a PR; its hard constraints bind AI agents working on a contributor's behalf as well.

---

## License

See [LICENSE](LICENSE).
