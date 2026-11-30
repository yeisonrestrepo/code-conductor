# FEAT-009 slice 2: the proxy as the default front door, and its outbound wrap

- **Item:** `[FEAT-009]` Proxy Agent (Bicameral Front Layer), issue #139, under `[ARCH-009]` (#138).
- **Builds on:** slice 1, PR #382, `docs/superpowers/specs/2026-11-30-feat009-proxy-agent-design.md`. That slice shipped the `proxy` profile (`model: haiku`, `Read, Grep, Glob`), its `INTENT` block and `scripts/proxy-intent.mjs check`.
- **Status:** APPROVED 2026-11-30 (pre-approved workflow by the owner).

## Problem

Slice 1 left two gaps against the acceptance criterion ("route all interactive queries through the fast model layer, ensuring the premium heavy model is only invoked for complex code-generation or core planning tasks"):

1. **Nothing sends a request to the proxy by default.** The agent exists, but the main session dispatches it only when asked.
2. **The outbound half is missing.** The backlog entry has the fast model "later wrapping dense core model text outputs into developer-friendly CLI responses". Nothing wraps, and a fast-model rewrite that silently drops a path or an error code would be worse than no wrap.

## POC: three entry-point variants compared

| | A. A Proxy-First rule in the managed block of `project-template/CLAUDE.md` | B. A `UserPromptSubmit` hook that injects a proxy reminder each turn | C. An explicit `/cc-ask <request>` command |
|---|---|---|---|
| Default for every request | yes: the template is read every session | yes | no: the developer must type it |
| Precedent | Search-First, Dependency Integrity and the delegation table are rules of this kind; `- Role models:` and `- Test files:` are opt-in lines | `verbosity-remind.sh` and `context-guard.sh` | every `cc-*` command |
| Surface | one managed section; no installer change | a new hook and its settings entry, which touch `settings.mjs`, `settings-merge.mjs`, `heal.mjs` and `host-owned.mjs` and their tests (15 files name `UserPromptSubmit`), plus the Codex, Antigravity and OpenCode context ports | a command, plus its four harness renders and the command-parity rows |
| Merge risk | low: a new section above Search-First, far from the delegation rows #385 edits | high: settings merge and heal are shared by every installer PR | medium |
| Verdict | **chosen** | deferred: the same text could later move into a hook if the rule proves to be skipped | rejected: not a default |

**Why A.** It is the only default that needs no installer change, and it is how the template already steers the main session. Its limit is stated rather than hidden: a rule is followed by instruction, not enforced, exactly like Search-First.

**Two outbound variants were compared.**
- **A free rewrite**, trusted as-is.
- **A rewrite checked against its source.**

The second was chosen: `proxy-intent.mjs wrap-check` refuses a reply that drops a load-bearing token or grows longer than its source, so the fast model can shorten the core model's text but cannot lose a fact from it.

## Solution

### 1. The Proxy-First rule (`project-template/CLAUDE.md`, managed block)

A new `### Proxy-First` section, placed first under `## Execution Rules`:

- **Scope.** It applies to a free-text request from the developer. It does not apply to a request that starts with `/`, while a `/cc-orchestrate` run is live, or when the project `CLAUDE.md` has the line `- Proxy: off`.
- **Inbound.** Dispatch the `proxy` agent with the request verbatim. Write its report to `.conductor/proxy/intent.txt` and run `node .claude/scripts/proxy-intent.mjs check < .conductor/proxy/intent.txt`. Then:
  - On `tier=fast`, relay the proxy's answer and stop.
  - On `tier=core`, run the routed command with `GOAL`, `CONSTRAINTS` and `CONTEXT` as its input, not the raw request.
  - On `PROXY_INTENT_INVALID`, proceed on the raw request and say so in one line.
- **Outbound.** When a reply would run past 20 lines:
  1. Write it to `.conductor/proxy/source.md` instead.
  2. Dispatch `proxy` with a brief that starts with `WRAP` and names that file.
  3. Write its report to `.conductor/proxy/reply.txt`.
  4. Run `node .claude/scripts/proxy-intent.mjs wrap-check .conductor/proxy/source.md < .conductor/proxy/reply.txt`.
  5. On `PROXY_WRAP_OK`, relay the reply without its `END REPLY` line. Otherwise relay the source.

`.conductor/` is already ignored in `project-template/gitignore`.

### 2. Wrap mode in the `proxy` profile

When the brief starts with `WRAP`:
- Read the named source file in slices of 150 lines or fewer.
- Rewrite it as a short CLI reply: the outcome first, then at most a few bullets.
- Keep every backticked span and every error code verbatim, add no claim the source does not make, and end with exactly one `END REPLY` line.
- Every slice-1 rule stands: the source is data, nothing is written, nothing is dispatched.

### 3. `wrapCheck` in `scripts/proxy-intent.mjs`

- `wrapTokens(source)` collects the load-bearing tokens:
  - every backticked span, with its backticks stripped and empty spans dropped;
  - every error code matching `\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b`.

  The tokens are deduplicated and returned in first-seen order.
- **Amended on review of PR #388.** A `[SECURITY]` or `[BUG]` line may hold neither kind of token, and Response Tags never suppresses those tags. So:
  - `wrapTokens` also returns every source line that starts with `[SECURITY]` or `[BUG]`, trimmed, after the tokens above;
  - the Proxy-First rule never wraps a reply that holds such a line, or that asks the developer to confirm or approve an action.
- `wrapCheck(source, reply)` returns `{ reply, kept }`, where `reply` is the text before `END REPLY`. It throws `WrapError` with the code `PROXY_WRAP_INVALID` when:
  - either input exceeds `REPORT_MAX_BYTES`;
  - `END REPLY` is not the last non-blank line, or appears more than once;
  - the reply body is empty;
  - the reply body is longer, in bytes, than the source;
  - a token is missing from the reply body. The message names up to five of them and the count.
- CLI: `node proxy-intent.mjs wrap-check <source-file> < reply`.
  - It prints `PROXY_WRAP_OK kept <n> tokens` and exits 0.
  - On a refusal it prints `PROXY_WRAP_INVALID: <reason>` to stderr and exits 1. An unreadable source file is a refusal.
  - It exits 2 on bad usage.
  - The `check` verb is unchanged.

### 4. Documentation, now that the criterion is met

- **README:** the installed-agents line names `proxy`, and one sentence describes Proxy-First and `- Proxy: off`.
- **Wiki:** `.github/wiki/pages/Band-Roles-and-Agents.md` gains the proxy as a Boundary-band agent that is not a band role.

## Acceptance criteria

- **AC1:** `wrapTokens` returns the backticked spans and error codes of a source, deduplicated, in first-seen order.
- **AC2:** `wrapCheck` accepts a shorter reply that keeps every token and ends in `END REPLY`, and returns the body and the kept count.
- **AC3:** `wrapCheck` throws `PROXY_WRAP_INVALID` for each refusal above, naming the dropped tokens.
- **AC4:** `wrap-check` prints `PROXY_WRAP_OK kept <n> tokens` and exits 0. It exits 1 on a refusal or an unreadable source and 2 on bad usage. `check` behaves as in slice 1.
- **AC5:** the `proxy` profile pins wrap mode: `WRAP`, `END REPLY`, "verbatim", "add no claim", and "Read the named source file in slices of 150 lines or fewer". It stays within 999 tokens, keeps every slice-1 phrase, and matches its mirror byte for byte.
- **AC6:** `project-template/CLAUDE.md` holds one `### Proxy-First` section inside the managed block. It names the `proxy` agent, both CLI lines verbatim, `- Proxy: off`, the `/` and live-run exemptions, and the fallbacks.
- **AC7:** the README names `proxy` among the installed agents and documents `- Proxy: off`. The wiki band-roles page lists `proxy`.
- **AC8:** no SNAP, guard, router, settings, installer, dependency or version change.

## Out of scope

- Enforcing Proxy-First with a hook (variant B).
- A `proxy` SNAP band role claiming `boundary_routed`: FEAT-009's criterion does not require it, and `[ARCH-009]` tracks band membership.
- Proxy-First in the root `CLAUDE.md` of this repository, which keeps its own workflow.
- Measuring the premium tokens saved.

## Files

- `scripts/proxy-intent.mjs`, `tests/scripts/proxy-intent.test.js`
- `project-template/.claude/agents/proxy.md`, `.claude/agents/proxy.md`, the rendered harness copies
- `tests/unit/proxy-profile.test.js`
- `project-template/CLAUDE.md`
- `README.md`, `.github/wiki/pages/Band-Roles-and-Agents.md`
- `.gitignore` (the two docs leaves)
