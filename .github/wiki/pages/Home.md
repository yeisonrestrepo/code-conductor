# code-conductor

**Make your coding agent work like a senior engineer, not an enthusiastic intern.**

code-conductor is a harness for AI coding agents: the guardrails, the workflow and the memory that sit around the model. It checks what an agent is about to run before it runs, has it agree on a spec and a plan with you before it writes code, and keeps project memory that the next session reads.

It does not replace your coding agent; it installs into it. It was built for **Claude Code** first, and **OpenCode**, **Antigravity CLI** and **Codex CLI** have partial support: [Harness Support](Harness-Support) states what reaches each one.

---

## Quick Navigation

| Page | Description |
|------|-------------|
| [Getting Started](Getting-Started) | Installation and first session |
| [Harness Support](Harness-Support) | Installing on OpenCode, Antigravity CLI and Codex CLI: what works and the known limits |
| [Architecture Overview](Architecture-Overview) | C4 Levels 1 and 2: system context and containers |
| [C4 Components](C4-Components) | C4 Levels 3 and 4: guard chain, orchestrator bands, installer, context guard |
| [Guards Reference](Guards-Reference) | Guards 1–7: what each one enforces |
| [Commands Reference](Commands-Reference) | All `/cc-*` slash commands |
| [Orchestrator Guide](Orchestrator-Guide) | Hands-off delivery with `/cc-orchestrate` |
| [SNAP Protocol](SNAP-Protocol) | Minified JSON handoffs between phases |
| [Band Roles & Agents](Band-Roles-and-Agents) | The eleven band roles, the reviewer and the proxy agent, and their boundaries |
| [Skills](Skills) | Cross-cutting behavior: simplifier, verbosity, memory-first |
| [Memory Architecture](Memory-Architecture) | Project memory, personal memory and the lookup chain |
| [Contributing](Contributing) | How work enters this repository |
| [Orchestration Eval](Orchestration-Eval) | The opt-in, billed A/B eval harness at `tools/orch-eval.mjs` |
| [FAQ](FAQ) | Common questions and troubleshooting |

---

## Key Concepts at a Glance

```
┌─────────────────────────────────────────────────────────┐
│                  Coding Agent Session                   │
│                                                         │
│  ┌───────────────┐  ┌──────────────┐  ┌──────────────┐  │
│  │  /cc-spec     │→ │  /cc-plan    │→ │ /cc-implement│  │
│  │  (approve)    │  │  (approve)   │  │  (execute)   │  │
│  └───────────────┘  └──────────────┘  └──────────────┘  │
│         ↑                                    ↓          │
│  ┌──────┴──────────────────────────────────────────┐    │
│  │              Guards (pre-tool-use)               │    │
│  │  G1: Large reads  G3: Bash scan  G5: Band scope │    │
│  │  G2: Dup writes   G4: node_modules  G6: Orch    │    │
│  │                   G7: Role shell                 │    │
│  └─────────────────────────────────────────────────┘    │
│         ↑                                               │
│  ┌──────┴──────────────────────────────────────────┐    │
│  │                   Memory Layer                   │    │
│  │  project.md (git) │ personal.md (local)          │    │
│  │  session-snapshot  │ .conductor/cache.db          │    │
│  └─────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────┘
```

## Why this exists

Without code-conductor, an AI coding agent reads entire files, forgets conventions between sessions, starts coding before anyone agrees on what to build, and fills the context window until it breaks. These aren't model problems — they're process problems, and process is what code-conductor installs.
