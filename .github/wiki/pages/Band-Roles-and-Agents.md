# Band Roles and Agents

Eleven band roles handle specific phases: seven are seated in an orchestrated run, and `docs`, `release`, `analyst` and `ux` are dispatched outside one. Each is defined in `.claude/agents/` with a fixed tool mask, success condition, and scope constraint.

## Role Matrix

| Agent | Role | Band | Tool Kind | Shell | Can Write |
|-------|------|------|-----------|-------|-----------|
| `spec.md` | spec | define | RW | No (Guard 7) | Spec files only |
| `plan.md` | plan | define | RW | No (Guard 7) | Plan files only |
| `analyst.md` | analyst | define | RW | No (Guard 7) | Its item's `*-<item>-requirements.md` in the spec folder only |
| `ux.md` | ux | define | R | No (Guard 7) | Nothing (no write tools; Guard 5 denies `tk: R`) |
| `code.md` | code | build | RW | Test command only | Task scope from envelope |
| `test-writer.md` | test-writer | build | RW | Test command only | The task's files inside the run's test surface only |
| `audit.md` | audit | verify | R | No (Guard 7) | Nothing (no write tools; Guard 5 denies `tk: R`) |
| `security.md` | security | verify | X | Its recorded dependency audit and scan commands only | Nothing (no write tools; Guard 5 denies `tk: X`) |
| `qa.md` | qa | verify | X | Test command only | Nothing (no write tools; Guard 5 denies `tk: X`) |
| `docs.md` | docs | ship | RW | No (Guard 7) | Documentation surface only |
| `release.md` | release | ship | RW | No (Guard 7) | Release surface from the project's release profile only |

Two more agents are not band roles. `define-review.md` is an advisory reviewer for the review loop. `proxy.md` (FEAT-009) is the Boundary band's front door: the main session can dispatch it with a raw request before core work. It runs on `haiku` with `Read`, `Grep` and `Glob` only, answers a repository lookup itself, and otherwise ends its report in one `INTENT` block (`GOAL`, `CONSTRAINTS`, `CONTEXT`, `ROUTE`) naming the command that owns the work. `node .claude/scripts/proxy-intent.mjs check < report` parses the block and prints `PROXY_ROUTE <route> tier=<fast|core>`; the tier is derived from the route (`answer` is `fast`), never claimed by the agent. It writes no `SNAP_HANDBACK` line and claims no gate.

`security.md` is seated in Verify after `audit`: it runs the project's dependency audit (`npm audit` or `pnpm audit` by lockfile, off with `--no-dependency-audit`) and the local `security-scan.mjs`, fixes nothing, and hands back `build_executed` with one verdict line; `qa` may not forward `verify_pass` unless that verdict is `APPROVE`.

`analyst.md` and `ux.md` (FEAT-032) are not seated in a run: `/cc-spec --analyst` and `/cc-spec --ux` dispatch them before the spec is written, and `orchestrate.mjs envelope` refuses them while a run is live. Both exist only in SNAP v8 envelopes and hand back `boundary_routed`. `analyst` turns the ticket into a requirements document of a fixed shape (`Problem`, `Users`, `User Stories`, `Requirements`, `Constraints`, `Similar Features`, `Open Questions`), which `requirements.mjs check` judges complete before `/cc-spec` uses it. `ux` reads the installed frontend design skills and emits `- UX<k>:` constraints, never code; with no design skill installed its envelope is refused `ORCH_UX_NO_SKILLS`.

Outside a run, `/cc-review --spec --plan` dispatches `audit`, `/cc-test` dispatches `qa` with the test command in its envelope, and `/cc-spec --delegate` and `/cc-plan --delegate` dispatch `spec` and `plan`.

`proxy.md` is the front door of the Boundary band and is not a band role: it has no SNAP envelope, claims no gate, and holds `Read`, `Grep` and `Glob` on the fast model.

- **Default entry point.** The `### Proxy-First` rule in the managed block of the project `CLAUDE.md` sends every free-text request to it first. The rule skips a request that starts with `/`, a live `/cc-orchestrate` run, and a project whose `CLAUDE.md` holds the line `- Proxy: off`. It is an instruction to the main session, not a hook.
- **Inbound.** It answers a repository lookup itself, or ends its report in an `INTENT` block that names the command owning the work. `proxy-intent.mjs check` derives the tier from the route; an unparseable block (`PROXY_INTENT_INVALID`) falls back to the raw request.
- **Outbound.** On a brief that starts with `WRAP` it shortens a long core-model reply and ends with one `END REPLY` line. `proxy-intent.mjs wrap-check <source>` refuses the rewrite with `PROXY_WRAP_INVALID` when it drops a backticked span, an error code or a `[SECURITY]` or `[BUG]` line, is longer than its source, or does not end in a single `END REPLY` line; the developer then gets the source text. A reply that holds a `[SECURITY]` or `[BUG]` line, or that asks the developer to confirm or approve an action, is never wrapped.

`test-writer.md` is seated in a run, before `code`, for every plan task that declares a file in the run's test surface: the `- Test files:` globs of the project `CLAUDE.md`, `tests/**` by default; a glob that starts with a wildcard, reaches a reserved folder or overlaps the spec or plan folder halts `start`. It exists only in SNAP v7 envelopes, claims only `build_executed`, ticks no box, and runs the recorded test command expecting a red suite. Guard 5 denies `BAND_TEST_SURFACE` to a `code` write inside the surface and to a `test-writer` write outside it, whatever the envelope's scope lists. That split holds against direct writes only; a file changed through the test command is caught at the hand-back, where `orchestrate.mjs` halts `ORCH_HANDBACK_SURFACE_CROSSED` when one on the other role's side changed during the dispatch.

`docs.md` is not seated in a run: `/cc-docs --release <ref>` dispatches it against one shipped release, outside any run. It exists only in SNAP v5 envelopes, claims only `verify_pass`, and leaves its edits uncommitted for you to review.

`release.md` is not seated in a run either: `/cc-release <version>` dispatches it outside any run, in every installed project, driven by that project's committed release profile (`.claude/release-profile.json`, written by `/cc-release --init`). It exists only in SNAP v6 envelopes, claims only `verify_pass`, and edits only the profile's version locations, changelog and, when bound, backlog; `release.mjs check` judges the diff and runs the profile's checks before you commit it.

## Agent Constraints

Each agent's frontmatter declares:

- **`tools:`** — The role's tool mask (what tools it can call)
- **Success condition** — What constitutes a completed task
- **Stop-on-denial** — If a guard denies, the agent stops
- **One hand-back** — Claims only the role's own gate
- **No dispatch** — Agents cannot dispatch other agents (Guard 6: `ORCH_NESTED_DISPATCH`)
- **Scope copy** — Verbatim scope from the SNAP envelope

All prompts fit in 999 tokens or fewer.

The tool mask each agent declares:

<!-- wiki-gen:agent-tools -->

## The Hand-back

When a role completes, it returns exactly one `SNAP_HANDBACK` line. The orchestrator validates this before the next dispatch. A wall of prose never reaches the orchestrator's context.

## Guard Enforcement

```
                    ┌──────────────┐
                    │  Orchestrator │
                    │   (Guard 6)   │
                    └──────┬───────┘
                           │ dispatch
              ┌────────────┼────────────┐
              ▼            ▼            ▼
         ┌────────┐   ┌────────┐   ┌────────┐
         │  spec  │   │  code  │   │   qa   │
         │  G5+G7 │   │  G5+G7 │   │  G5+G7 │
         └────────┘   └────────┘   └────────┘
         No shell     Test only    Test only
         Spec scope   Task scope   No writes
```

## The Review Loop

Before each define approval:

1. A fresh `define-review` agent checks the spec/plan against a declared checklist; the orchestrator saves its report under `.conductor/review/`
2. While rows stay open, a fresh dispatch of the generating role revises the document from that file; no agent is messaged (FEAT-058)
3. Up to 3 reviewer passes, 2 revisions; a revision that leaves the document's hash unchanged closes the loop `unchanged`
4. `ORCH_REVIEW_CAP` refuses a fourth round (no halt)
5. Advisory only — your approval is always required

## How roles are dispatched

1. Orchestrator builds a SNAP v3 envelope with the role's scope
2. Validates: `snap-validate --to <role>`
3. Installs envelope at `.claude/memory/band-envelope.json`
4. Dispatches via `Agent` tool with `agent_type` matching the role name
5. Waits for completion
6. Validates the `SNAP_HANDBACK` response
7. Proceeds to next role or phase
