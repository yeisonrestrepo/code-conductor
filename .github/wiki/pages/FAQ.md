# FAQ

## General

### What is code-conductor?

A harness for AI coding agents: it installs slash commands, hooks, guardrails, and a persistent memory system into the agent you already use, enforces a spec-first workflow and cuts token usage. It was built for Claude Code first, and OpenCode, Antigravity CLI and Codex CLI have partial support: see [Harness Support](Harness-Support).

### Does it modify my project's code?

No. It creates and manages files inside `.claude/` and `.conductor/` (gitignored), and merges one marked block into `CLAUDE.md` and one labelled block into `.gitignore`, backing each file up first. With `--codex` it also writes `.codex/`, `.agents/` and `AGENTS.md`, and [a Codex-only install](Harness-Support#where-the-files-live) creates no `.claude/`. Your source code is untouched.

### Does it work with Codex?

Yes, with limits. Install with `--project --codex`, then approve the hooks in Codex with `/hooks`: no guard runs until you do. [Harness Support](Harness-Support#codex-cli) lists what works and the [known limits](Harness-Support#known-limits-on-codex).

### What stacks does it support?

Any stack. `/cc-stack` auto-detects from `package.json`, `go.mod`, `Cargo.toml`, `pom.xml`, `build.gradle`, `pyproject.toml`, `Gemfile`, and others.

### Is it a security sandbox?

No. The guards are **process guardrails for cooperative agents**, not a security boundary. They assume `agent_type` is reported honestly and do not cover every write path (e.g., `Bash` can still write files). See the [Known Limits section in the README](https://github.com/yeisonrestrepo/code-conductor#known-limits).

---

## Installation

### I get errors about CLAUDE.md being damaged

Install `@latest` (minimum `1.34.4`). Older versions could strip or damage existing CLAUDE.md files.

### What does the installer print?

Little: the scaffold itself is silent on a fresh install and on a re-run that changes nothing. It prints a line when it has something to say:

- the superpowers plugin offer: `superpowers plugin already installed for Claude Code`, the install result, or, when declined or non-interactive without `--with-plugins`, one stderr line with the manual install command;
- on a `frontend` or `fullstack` project, the frontend design skills offer and its outcome;
- with `--opencode`, `--antigravity` or `--codex`, what it installed for that harness;
- each backup it takes before merging a file, for example `code-conductor: backed up CLAUDE.md to CLAUDE.md.installer-backup.<UTC timestamp> before merging`;
- the removal of the retired graphify hook from `~/.claude/settings.json`, with a backup beside it;
- warnings on stderr: an invalid `--verbosity`, an unrecognized argument, damaged `cc:managed` markers, or a `project.md` that still matches the shipped stub.

Exit 1 means a pre-flight or environment failure (Node below 20, `--project` in a clone of code-conductor, an unwritable target); exit 2 means a partial write.

### How do I update?

```bash
npx @yeison.restrepo.r/code-conductor@latest --project
```

Add the same agent flags you installed with, such as `--codex`. The installer is idempotent: it merges settings, preserves your content, and only updates managed sections.

---

## Guards

### Guard 3 blocked a command I need — what do I do?

Three options, in order of preference:

1. **Use the targeted alternative** shown in the denial message (grep, glob, bounded read)
2. **Add an allowlist entry** in `.claude/memory/bash-scan-allowlist.txt` (`.codex/bash-scan-allowlist.txt` on a Codex-only install) with a comment explaining why
3. **Set `CC_GUARD3_WARN=1`** for triage (ask instead of deny) — this is a triage aid, not a permanent setting

### How do I debug a guard denial?

```bash
CC_HOOK_DEBUG=1   # shows diagnostic lines the hook normally swallows
CC_HOOK_ALLOW=1   # overrides an unparseable-input denial only
```

### Can I disable all guards?

Don't. If a specific guard is wrong, report it as an issue. The guards are the value proposition — disabling them returns you to unguarded Claude Code.

---

## Orchestrator

### What's the difference between `/cc-implement` and `/cc-orchestrate`?

`/cc-implement` is manual: you drive each phase yourself. `/cc-orchestrate` is automated: it dispatches role agents through Define → Build → Verify with validation at every boundary.

### The orchestrator halted — how do I recover?

Resume it, or end it and start again. `resume` (FEAT-055) keeps the approved spec and plan and every Build task hand-back that still validates, and redoes everything after; it refuses, writing nothing, when an approved document changed or HEAD no longer descends from an approval's commit:

```bash
# Resume from the last gate whose record still validates
node .claude/scripts/orchestrate.mjs resume

# Or end the current run (removes the run file and the band envelope)
node .claude/scripts/orchestrate.mjs end
```

After `resume`, `/cc-orchestrate` continues with the step it prints. After `end`, start fresh with `/cc-orchestrate <ITEM>`, which runs `orchestrate.mjs start <ITEM>` for you.

### Do I still need to approve things in `--auto` mode?

Yes. `--auto` skips pauses between role dispatches, but **spec and plan approvals always require your explicit approval**.

---

## Memory

### Where is my project memory?

`.claude/memory/project.md` — committed to git, shared with your team. On a Codex-only install it is `.conductor/memory/project.md`.

### Where are my personal preferences?

`~/.claude/memory/personal.md` — local, never committed.

### How often should I run `/cc-checkpoint`?

Before `/compact`, after completing a feature, and after key architectural decisions. The more you checkpoint, the less you re-explain.

---

## Token Usage

### How much does code-conductor save?

Depends on your usage pattern. Claude Code is priced in tokens, and unstructured sessions waste them in predictable ways; code-conductor attacks each one:

| Mechanism | What it does |
|---|---|
| **memory-first lookup chain** | Before reading any file, the agent checks project and personal memory, then Grep/Glob, and only then does a targeted read, always bounded, max 150 lines. |
| **Guard 1: large-file reads** | A `Read` of a file over 150 lines with no `limit` is **denied before it runs**, with a redirect to the lookup chain. |
| **Guard 3: mass content dumps** | Every Bash command is scanned against twelve dump patterns (`cat *.ts`, unbounded `find`, recursive match-all greps, shell read-loops, and more) and denied with a targeted alternative. In one measured real-world session it caught **47 denial events across 43 unique commands**. |
| **Guard 4: node_modules** | Reads into `node_modules` are denied outright. Your context window is not for vendored code. |
| **Agent delegation** | Exploration runs in sub-agents that return a summary of at most 200 words. Intermediate data never enters the main context. |
| **SNAP handoffs** | Phase state is serialized as minified single-line JSON, schema-validated, at least 15% smaller than the markdown format it replaced. |
| **Context turn counter** | A hook counts turns and warns at 80% of a configurable threshold, then flags critical, so you compact on *your* schedule, at a phase boundary, with state snapshotted, instead of letting auto-compact shred the session. |
| **Verbosity control** | Responses default to `MIN` (one sentence plus a change list). A hook re-injects the level every turn so it never drifts as the window fills. `INFO` and `VERBOSE` are available per install. |

### Does code-conductor itself consume tokens?

The hooks are lightweight (pre-tool-use.mjs is pure Node, no model calls). Commands like `/cc-spec` and `/cc-plan` do consume tokens for their model work, but they prevent the much larger waste of building the wrong thing.
