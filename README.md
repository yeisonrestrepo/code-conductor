# code-conductor

[![npm version](https://img.shields.io/npm/v/%40yeison.restrepo.r%2Fcode-conductor.svg)](https://www.npmjs.com/package/@yeison.restrepo.r/code-conductor)
[![npm downloads](https://img.shields.io/npm/dw/%40yeison.restrepo.r%2Fcode-conductor.svg)](https://www.npmjs.com/package/@yeison.restrepo.r/code-conductor)
[![License](https://img.shields.io/github/license/yeisonrestrepo/code-conductor.svg)](https://github.com/yeisonrestrepo/code-conductor/blob/main/LICENSE)
[![GitHub issues](https://img.shields.io/github/issues/yeisonrestrepo/code-conductor.svg)](https://github.com/yeisonrestrepo/code-conductor/issues)

**Make Claude Code work like a senior engineer, not an enthusiastic intern.**

code-conductor is a drop-in governance layer for [Claude Code](https://www.anthropic.com/claude-code): slash commands, hooks, guardrails, and a persistent memory system that turn free-form AI coding sessions into a disciplined, repeatable engineering workflow. What an agent may run is checked before it runs, what it decided is written where the next session will read it, and what shipped is asserted against the record by instruments that run in CI. It cuts token usage along the way.

One command to install: `npx @yeison.restrepo.r/code-conductor@latest --project`. No code changes to your project. Works with any stack. And every claim below is checkable against a commit in this repository.

---

## Why this exists

If you have used Claude Code for more than a week, you have probably seen all of this:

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

---

## Quickstart

Three commands, from nothing to a guarded session. The output below is **real**, captured by running exactly these commands in a scratch directory.

**Minimum safe version: `1.34.4`.** Older versions can strip or damage an existing `CLAUDE.md`: every release before `1.24` overwrote it with no backup, `1.24` through `1.34.3` silently removed your sections whose headings matched the managed block's, and an older pre-sentinel version left at least one field file (a `CLAUDE.md` whose installer-managed field lines, `- Stack:` and friends, it fills in) with damaged lines. Always install `code-conductor@latest`, as below.

```bash
mkdir demo && cd demo && git init -q && npm init -y >/dev/null
npx @yeison.restrepo.r/code-conductor@latest --project
```

The installer exits 0. Its only output is the superpowers plugin offer (see [Dependencies](#dependencies)): an interactive run asks first, and a declined or non-interactive offer prints one stderr line with the manual install command. The scaffold itself says nothing, and that is asserted by a test: the stub-detection check runs *before* the seed, so a fresh scaffold cannot warn about the file it was just given (`tests/installer/deploy.test.js`, "says nothing on a fresh scaffold, whose stub it just wrote").

You now have `.claude/` with `commands/`, `hooks/`, `memory/`, `scripts/`, and `settings.json`, and the guardrails are already live. The third command is any command at all:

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
| Claude Code | The environment every command, skill and hook here runs inside | See [Anthropic's Claude Code docs](https://code.claude.com/docs) |
| **superpowers plugin** | `/cc-spec` (`brainstorming`), `/cc-plan` (`writing-plans`), and `/cc-debug`, `/cc-refactor`, `/cc-review`, `/cc-test` (all four via `subagent-driven-development`) | The installer offers it: an interactive run asks first (default No), and a non-interactive run installs it only with `--with-plugins`. If it cannot install it, it prints the manual fallback and still succeeds: run `/plugin install superpowers@claude-plugins-official` inside Claude Code, then `/reload-plugins`, **before** using these commands; without it, their `Skill(...)` calls fail |
| GitHub CLI (`gh`), authenticated | Only `/cc-orchestrate --ticket` and `ticket.mjs writeback`. code-conductor holds no credential; `gh` owns authentication | Install GitHub CLI, then run `gh auth login` |
| Frontend design skills: `impeccable`, `emil-design-eng`, `design-taste-frontend` | Frontend UI/UX work on a project the stack detector classifies as `frontend` or `fullstack` (the delegation row in `CLAUDE.md`) | `code-conductor --project` offers them: an interactive run asks first (default Yes), and a non-interactive run installs them only with `--with-frontend-skills`. Impeccable comes from `npx impeccable@4.11.1 install` with its design hook; the other two from `npx skills@1.9.0 add`, pinned to commits `64eb3deb9a5fbfa041faf783e0bc3fd635872e9c` and `952435f63acece7d2fcb4b4d3c1786c1c43603e0` in `skills-lock.json`. If an install cannot run, the installer prints the manual command and still succeeds |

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

- **Every phase opens with a resume read.** `/cc-spec`, `/cc-plan` and `/cc-implement` restore any context stored for the current git commit, so work survives branch switches, rollbacks, and multi-day gaps (see [Local state cache and session persistence](#local-state-cache-and-session-persistence)).
- **Memory does the remembering.** Decisions land in `.claude/memory/project.md` (committed, shared with the team) and preferences in `~/.claude/memory/personal.md` (local). The next session reads them instead of asking you.

### The proxy front door

In a project install, a free-text request goes to the `proxy` agent first (FEAT-009). It runs on the fast model with `Read`, `Grep` and `Glob` only, so the core model is spent on planning and code, not on reading a noisy request.

- **Inbound.** The proxy strips the conversational noise and keeps every requirement, path and error text verbatim. It answers a repository lookup itself, or hands the core model an intent block that names the command owning the work. `proxy-intent.mjs check` derives the tier from the route, so the fast model cannot promote or demote its own request. A block that does not parse (`PROXY_INTENT_INVALID`) falls back to the raw request.
- **Outbound.** A reply that would run past 20 lines goes back through the proxy, which shortens it. `proxy-intent.mjs wrap-check <source>` then compares the rewrite with its source and refuses it with `PROXY_WRAP_INVALID` when it drops a backticked span, an error code or a `[SECURITY]` or `[BUG]` line, is longer than the source, or does not end in a single `END REPLY` line. On a refusal you get the original text. A reply that holds a `[SECURITY]` or `[BUG]` line, or that asks you to confirm or approve an action, is never wrapped.
- **What skips it.** A request that starts with `/`, a live `/cc-orchestrate` run, and any project whose `CLAUDE.md` holds the line `- Proxy: off`.

The rule lives in the `### Proxy-First` section of the managed block in the project `CLAUDE.md`. It is an instruction, not a hook: the main session follows it the way it follows Search-First, and nothing denies a turn that skips it. Guard 3 allows both `proxy-intent.mjs` lines the rule runs, and a test pins that.

---

## Walkthrough: hands-off delivery with `/cc-orchestrate`

For a well-defined backlog item, you do not have to drive every phase yourself. The orchestrator routes the item through **Define, Build and Verify** using seven role agents (`spec`, `plan`, `test-writer`, `code`, `audit`, `security`, `qa`), each boxed in by its own scope envelope.

Two more Define-band roles run from `/cc-spec`, outside any run, and only when asked. `/cc-spec --analyst` has the `analyst` agent turn the ticket into a requirements document of a fixed shape (`scripts/requirements.mjs check` decides whether one is complete), and `/cc-spec` then asks only its open questions; naming a complete `*-requirements.md` skips the analyst. `/cc-spec --ux` has the read-only `ux` agent read the installed frontend design skills and emit constraints, never code, into the spec's `## UX Constraints` section; with no design skill installed the seat stays closed (`ORCH_UX_NO_SKILLS`).

Launch Claude Code in the permission mode you normally use. The define review loop needs no launch settings, for example:

```bash
claude --permission-mode auto
```

Then, inside the session:

```
/cc-orchestrate FEAT-123
```

What happens:

1. **Start.** The orchestrator resolves your project's test command and records it in the run file. That exact command, and nothing else, is the only shell access the build roles will have. It is the package manager's `test` invocation when a root `package.json` has a `test` script (`npm test`, `pnpm test`, `yarn test`, or `bun run test` by lockfile, and `npm test` with none), detect-stack's test command when there is no `package.json`, and otherwise a halt (`ORCH_TEST_COMMAND_UNRESOLVED`). A resolved command carrying a chaining character halts too (`ORCH_TEST_COMMAND_UNSAFE`), so nothing is recorded that Guard 7 would deny.
2. **Define.** A `spec` agent writes the spec. Before you approve it, a review loop runs: a fresh read-only `define-review` agent checks it against a declared checklist, its report is saved as a temporary review file, and a fresh dispatch of the author role revises the spec from that file; a revision that leaves the document's hash unchanged ends the loop as a failed round (see [Review loop configurations](#review-loop-configurations)). Then the same happens for the `plan` agent. **Both documents pause for your explicit approval**, shown with their SHA-256 hash and re-hashed immediately before approval, so what you approved is what ships.
3. **Build.** A `code` agent is dispatched once per plan task, serially. For a task that declares a file in the test surface, a `test-writer` agent goes first and writes that task's tests, which `code` then has to turn green without editing them. The test surface is the globs of the `- Test files:` line of the project `CLAUDE.md`, `tests/**` when the line is absent; a glob that starts with a wildcard, reaches a reserved folder or overlaps the spec or plan folder halts `start`. For each role the orchestrator builds, validates (`snap-validate --to`) and installs a SNAP v3 band envelope, dispatches the agent named after the role, waits for its completion notice, and checks the one `SNAP_HANDBACK` line of its hand-back before the next. A wall of prose never reaches your context.
4. **Verify.** An `audit` agent reviews the work statically and ends its report in one verdict line. A blocker or major finding (`VERDICT: RETURN`) sends the files it names back to a fresh `code` agent and re-audits, up to the run's audit rounds (`--audit-rounds`, default 2); a `RETURN` past them, or a decision only you can take (`VERDICT: ESCALATE`), halts the run before `qa`. Then a `security` agent runs the project's own dependency audit (`npm audit` or `pnpm audit`, chosen from the lockfile; `not covered` otherwise, or off with `--no-dependency-audit`) and a local scan for credentials and guard-denied `package.json` scripts in the change, and ends its report in the audit's verdict line. It cannot write files and fixes nothing. A finding the change introduces at or above `--security-threshold` (default `high`) is a `blocker`, and its `VERDICT: RETURN` halts the run before `qa`. A finding already present at the base commit is written only to `.conductor/security-pre-existing.txt`, for you, and never to the run's output or record, so a vulnerability in a released version is not disclosed. This changes 1.48.0 behavior: such a finding, a dependency advisory included, no longer blocks the run at any level. After updating an installed project, commit the updated `.claude/scripts/security-scan.mjs` before the next `start`. Then a `qa` agent runs the recorded test command. `qa` cannot write files (enforced by Guard 5), so it only ever tests code it did not write.
5. **Report.** You get every hand-back, both approvals and each review-loop outcome. **Release stays human.**

Useful variations:

- `--auto` skips the pause between role dispatches. The spec and plan approvals always pause.
- `--ticket 42` (or an issue URL) binds the run to a GitHub issue. `start` fetches it once through `gh`, halts on a pull request, a closed issue, or an empty or over-65536-byte body, and writes the body into a fenced, hashed snapshot at `.conductor/ticket/<ITEM>.md`, which **only the spec role reads, as untrusted requirement input**. After release, the owner runs `node .claude/scripts/ticket.mjs writeback <ITEM> --version <v> --pr <N|url> [--changelog <file>] [--close]`, which posts one outcome comment to the bound issue, never twice for the same version, and closes it only with `--close`.
- `- Role models: default` in the project `CLAUDE.md` puts each role on the model its profile ships as `default-model:` (`opus` for `spec`, `plan`, `audit`, `security` and the `define-review` reviewer, `sonnet` for `code`, `haiku` for `qa`), so the auditor reviews on another model than the author. `<role>=<opus|sonnet|haiku|inherit>` tokens override single roles (`- Role models: default, qa=sonnet`) or set only some. `start` freezes the map in the run file and every dispatch carries the model the script prints. When an audit returns a plan task a second time, that fix round runs on `opus`, and the audit entry records why. Without the line, every role inherits the session's model, as before.

What it needs: an agent definition for each role it dispatches (`spec`, `plan`, `test-writer`, `code`, `audit`, `security`, `qa`) in `.claude/agents/` or `~/.claude/agents/`, or `install` halts `ORCH_AGENT_MISSING`; a resolvable test command, as above; and plans in the writing-plans format (`### Task N` with a `**Files:**` block). A failed validation halts the run: recover with `orchestrate.mjs resume`, which keeps every gate whose record still validates (`[FEAT-055]`), or with `end`, then `start`.

While a run is live, hooks enforce the boundaries: the orchestrator itself cannot write tracked files, role agents can only write inside their envelope, and only the orchestrator can dispatch agents. These are process guardrails for cooperative agents, not a security sandbox; see [What this is not](#what-this-is-not) and [Known limits](#known-limits).

Role agents load no CLAUDE.md layer (user, parent-folder or project): each profile sets `omitClaudeMd: true`, so a role starts from its profile and its brief while the guards enforce its boundaries without CLAUDE.md, and a Claude Code version that does not know `omitClaudeMd` ignores the key and falls back to inheriting every layer.

### Review loop configurations

Before each define approval, `/cc-orchestrate` runs a review loop (`[FEAT-041]`, `[FEAT-058]`): a fresh read-only `define-review` agent checks the spec or plan against a declared checklist, the orchestrator saves its report under `.conductor/review/`, and while rows stay open a fresh dispatch of the role that wrote the document revises it from that file, up to three reviewer passes and two revisions. No agent is ever messaged and none depends on another's context, so the loop needs no launch settings: it runs the same way in every permission mode, headless included. The script reads each verdict from the review file itself, and a revision that leaves the document's hash unchanged closes the loop `unchanged`, a failed round. Review files exist only while the loop is open; only its outcome, round and the last reviewed hash stay in the run record. The loop never halts the run and never replaces your approval, which comes only from a message you send, but `approve` refuses until the loop has recorded an outcome, so a skipped loop is always shown to you.

| Configuration | Per round |
|---|---|
| Plain auto mode | The same loop; no step is a message to an agent, so there is no revision request for the classifier to deny |
| Auto mode with `--settings .claude/review-loop.settings.json` | The same loop; the file is no longer needed |
| Default (ask) permission mode | One approval per revision write, plus the orchestrator's `review` calls and report writes |

`.claude/review-loop.settings.json` still ships and holds the one auto mode allow rule `[FEAT-041]` wrote for its revision messages; the loop no longer sends them. The installer never writes `autoMode` into `~/.claude/settings.json`, and Claude Code ignores `autoMode` in project settings, so the rule applies only when you pass the file yourself. Read it before you pass it: a cloned repository could ship a different file under the same name.

---

## Walkthrough: diagnosis before surgery with `/cc-debug`

Most AI debugging goes: paste the error, watch the agent grep around, accept whatever fix it lands on. `/cc-debug` replaces that with a method:

```
/cc-debug "checkout total is wrong when a coupon is applied twice"
```

1. **Characterize first.** The agent states the symptom, expected behavior, reproduction steps, frequency, and context, before touching anything.
2. **Hypothesize.** It lists 2 to 4 root-cause hypotheses **ordered by probability** and asks which to investigate first. You stay in control of where the tokens go.
3. **Investigate surgically.** Sub-agents do the digging with grep and `git log`; whole files are never read inline, and raw file contents never flood the main context. For visual or UI bugs, it offers to inspect through Playwright MCP.
4. **Report with evidence.** Root cause at `file:line`, why it happens, what else could be affected, and the exact proposed change.
5. **Fix only after you confirm.** The fix passes an adversarial resilience check (does it introduce a silent failure? a new boundary condition?) before it is applied. Afterward, it suggests the test that would have caught the bug.

The result is a debugging session that reads like an incident write-up, not a casino.

---

## Where the token savings come from

Claude Code is priced in tokens, and unstructured sessions waste them in predictable ways. code-conductor attacks each one:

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

---

## Guard 3, and what it learned

Guard 3 scans every Bash command for **mass content dumps**: `cat *.ts`, `find` without a depth bound, a pager over a glob, a shell loop reading files. It denies before the command runs and names an alternative. It is not a sandbox and not a security boundary (see [What this is not](#what-this-is-not)).

The interesting part is what it got wrong, because that is what the record documents.

**It read quoted content as code.** A grep pattern, a commit message, an English sentence with a period: all scanned as though they were shell. Fixed in `1.31.x` by masking quoted spans before the checks, with two checks kept unmasked on purpose because a grep pattern and an alias value are the data those checks exist to read.

**It read heredoc bodies as code.** Writing a file whose content contained `[`, `?`, a `$(...)`, or an odd number of apostrophes was denied by patterns written to catch *reads*. Four specimens accumulated across four consecutive working sessions before it was fixed in `1.33.0` by giving both scanners a sixth state. The argument is one sentence: **a heredoc body is content being written and is already inside the command string the scanner is holding, so it cannot flood anything.**

### The honest numbers

Every figure here is cited, and none of them is rounded in the project's favor.

| Measurement | Value | Source |
|---|---|---|
| Guard 3 denials recovered from one real working session | **47 events, 43 unique commands** | `.claude/memory/project.md:991` |
| ...of which flipped `deny` to `allow` after the `1.31.x` fixes | **36 of 43** | same table |
| unplanned regressions from those fixes | **0** | same table |
| this session's own denials, replayed verbatim against today's hook | **3: one now allowed, two still denied** | reproducible, below |
| ...of the two still denied, the guard being **right** | **1** (a genuine shell loop) | corpus control row |
| ...the guard being **wrong** | **1** (a surviving `P7` parity inversion) | recorded in `[BUG-041]`'s entry |

The population in row 1 grew from 41 to 43 *mid-measurement, because two of the scripts written to perform the measurement were themselves denied by the bug they were measuring.* That sentence is in the record, not in the marketing.

**One known false positive remains**, and it is named rather than buried: a mixed `grep` with pager pipelines still denies under `P7`. It is the residual the `[BUG-041]` entry describes, where the fragment starts inside an enclosing quoted region and every subsequent quote is parity-inverted.

---

## How it works

code-conductor operates at three layers:

- **Global core** (`~/.claude/`) applies to every project on your machine: the spec-first workflow, token-efficiency rules, safety checks, simplicity rules, and memory conventions. Installed once; always active.
- **Project template** (`.claude/`) lives in your repository and is shared with your team through git: project slash commands, write-guarding hooks, role agent definitions, and the shared memory file for decisions, conventions, and technical debt.
- **Dynamic stack discovery and skills.** `/cc-stack` runs the bundled `detect-stack.mjs` scanner and writes your detected build/test/lint/format commands, plus a concise generated ruleset, straight into your project `CLAUDE.md`, so the agent never guesses them. Skills enforce cross-cutting behavior (code simplicity, adversarial self-review, verbosity, memory-first, delegation) in every session.

---

## Command reference

All commands are tagged `(Conductor)` in the Claude Code command palette, so they are easy to spot alongside commands from other sources.

### Global (all projects)

| Command | What it does |
|---|---|
| `/cc-checkpoint` | Read the current session, extract decisions, conventions, and debt, and write them to `project.md` and `personal.md` with a timestamp. Run before `/compact`, after completing a feature, and after key architectural decisions. |
| `/cc-stack` | Run the dynamic detector and write the detected commands and a generated ruleset into your project `CLAUDE.md` (the `- Stack:` line and the `## Active Stack Profiles` block). On later sessions it asks whether anything changed before re-detecting. |
| `/cc-lang [code]` | Switch response language for this session (`en` `es` `pt` `fr` `de` `it` `zh` `ja` `ko`). Code identifiers, file names, and commit messages stay English. |
| `/cc-compact` | Phase-boundary command. Serializes the current phase's essential state (decisions, pending steps, files touched, constraints) into a single-line SNAP JSON snapshot at `.claude/memory/session-snapshot.json` and, on Node `>= 22.5`, a git-hash-keyed row in the local `.conductor/cache.db`, then prompts you to run `/compact`. Run it at the end of every phase. |

### Project (requires `--project` install)

| Command | What it does |
|---|---|
| `/cc-init` | Initialize or re-sync the project environment: detect stack, checkpoint memory, verify hook integrity. Run at the start of every session. |
| `/cc-resume` | Restore full session context in one command: project identity, memory, latest spec and plan, git state, and the detected stack. Scans the active plan for `[>]` (interrupted) and `[!]` (failed) task markers and surfaces them. |
| `/cc-spec [name] [--delegate] [--analyst] [--ux]` | Search the codebase first, ask only for missing context, write a full feature spec, and **wait for your approval** before any plan is made. With `--delegate`, the `spec` role agent writes the file inside an envelope scoped to the spec folder. `--analyst` and `--ux` run the optional `analyst` and `ux` agents first (see the [walkthrough](#walkthrough-hands-off-delivery-with-cc-orchestrate)). |
| `/cc-plan [--delegate]` | From an approved spec, map the codebase and write an ordered plan with exact file paths, a test list, a commit order, and risks. Every task line carries a unique `[T-NNN]` ID (at least 3 digits, unlimited suffix depth) with plain ASCII checkboxes. With `--delegate`, the `plan` role agent writes the file inside an envelope scoped to the plan folder. |
| `/cc-implement` | Execute plan tasks with a surgical 5-step ritual: grep-locate pending tasks, single-line Read verify, pre-flip `[ ]` to `[>]`, execute, post-flip to `[X]` or `[!]`. Never reads or rewrites the full plan file. Includes dependency evaluation, drift detection, and a Step 6 hook that records each task's final state to the local SQLite cache. |
| `/cc-orchestrate <ITEM> [--auto] [--ticket <N\|issue URL>] [--audit-rounds <0-5>] [--security-threshold <low\|moderate\|high\|critical>] [--no-dependency-audit] [--known-failure '<text>']...` | Route one backlog item through Define, Build and Verify with role agents, validated SNAP envelopes, a review loop and human approval gates. With `--unattended` (`[FEAT-054]`), a delegated review stands in for your approval at spec, plan and build; see [Known limits](#known-limits). Each `--known-failure` declares a known pre-existing test failure for the run; quote a value that holds a space or a shell character, as in `--known-failure 'tests/x.test.js > suite > title'`. A value must be at least 12 characters and more than one word, or `start` refuses it. See the [walkthrough](#walkthrough-hands-off-delivery-with-cc-orchestrate). |
| `/cc-review [--spec <path> --plan <path>] [file\|dir]` | Review in three layers (Critical / Important / Suggestion), deliver a verdict, and offer to auto-fix. With `--spec` and `--plan`, the read-only `audit` role agent reviews against them instead and ends in one `VERDICT:` line. |
| `/cc-debug [problem]` | Hypothesis-driven debugging. See the [walkthrough](#walkthrough-diagnosis-before-surgery-with-cc-debug). |
| `/cc-refactor [file\|module]` | Diagnose complexity, plan ordered changes, apply one step at a time, and verify tests pass after each step. |
| `/cc-test [scope]` | Find coverage gaps, write AAA-pattern tests (plus Playwright E2E where applicable), run after confirmation, and report results. The suite run is the `qa` role agent's, which may run only the project's test command; during a live run it writes no test. |
| `/cc-docs [scope]` or `/cc-docs --release <ref> [--since <ref>]` | Audit documentation, write inline docs in your stack's format (JSDoc / docstrings / Javadoc / GoDoc), and preview before writing. With `--release`, the `docs` role agent reconciles the README, the managed section of `project-template/CLAUDE.md`, top-level docs, guides and wiki pages with that shipped release, checked out clean: every changed line cites the commit or source file that makes it true, `docs-sync.mjs check` judges the diff, and the uncommitted diff is the proposal you review, or `no drift found`. |
| `/cc-release --init`, `/cc-release <version> [--items <IDs>] [--date <YYYY-MM-DD>]` or `/cc-release --handoff <version> [--pr <N>]` | Cut a release from the project's committed release profile, `.claude/release-profile.json`. `--init` detects the version locations, the changelog, the tag format, the remote, the checks and the publish step, and writes the profile only after you confirm it. A version runs the profile's checks, dispatches the `release` role agent to edit exactly the release surface, then `release.mjs check` judges the diff line by line and runs the checks again, halting with the name of the first red one; the diff is left for you to commit. `--handoff`, after the merge, prints the tag, push, publish and ticket writeback steps and runs each only after you confirm it. |
| `/cc-metrics [--dir <path>]` | Read-only report of token and time spend from Claude Code's local session logs, grouped by tool, command, phase, branch, pillar and session, with recommendations that quote the numbers they rest on. Registers no hook and writes no file. |
| `/cc-flow` | Print the guard lanes with per-guard pass, deny and ask counts, then the newest 20 hook decisions. See [Flow status](#flow-status). |

**The `proxy` agent (`[FEAT-009]`).** `--project` also installs `.claude/agents/proxy.md`, a read-only front door the main session can dispatch before core work. It runs on `haiku` with `Read`, `Grep` and `Glob` only, answers a repository lookup itself, and otherwise ends its report in one `INTENT` block (`GOAL`, `CONSTRAINTS`, `CONTEXT`, `ROUTE`) naming the one command that owns the work: `answer`, or one of `/cc-spec`, `/cc-plan`, `/cc-implement`, `/cc-debug`, `/cc-refactor`, `/cc-review`, `/cc-test`, `/cc-docs`, `/cc-orchestrate`. `node .claude/scripts/proxy-intent.mjs check < report` parses the block, prints `PROXY_ROUTE <route> tier=<fast|core>` and exits 0, or exits 1 naming the bad field. The tier is derived from the route (`answer` is `fast`, every command `core`), never claimed by the agent. It is not a band role: no envelope, no gate, no hand-back.

---

## Skills

Skills extend agent behavior for cross-cutting concerns that apply regardless of stack.

- **code-simplifier (always active).** Applied to every piece of code written or reviewed: no speculative abstractions; functions of at most 30 lines doing one thing; flat over nested, with guard clauses and early returns; descriptive names (no `Base`, `Abstract`, `Manager`, `Handler`); comments explain why, never what.
- **critical-review (always active during implementation).** A 4-phase adversarial protocol: (1) **Pre-Flight**, identifying the happy path, failure points, and boundary conditions before any code is written; (2) **Adversarial Review** for RESILIENCE (silent failures), EFFICIENCY (code smells) and FRICTION (happy-path friction); (3) **Self-Correction**, each weakness refactored and re-verified in isolation; (4) a required **`[VALIDATION]`** closing section: edge cases covered, justification, residual risks.
- **verbosity (always active).** Controls how much Claude writes per turn. The level is set at install time with `--verbosity` and stored in `~/.claude/memory/verbosity.md`; the default is `MIN`.

  | Level | Behavior |
  |---|---|
  | `MIN` | One declarative sentence. `[CHANGES]` tag with file list only. |
  | `INFO` | Bullet list of what changed and why, at most 5 bullets. `[CHANGES]` + `[REASON]`. |
  | `VERBOSE` | Full explanation, prose allowed. All response tags. |

- **memory-first (always active).** Before reading any file, Claude walks a lookup chain and stops at the first step that answers: (1) memory, both `.claude/memory/project.md` and `~/.claude/memory/personal.md`; (2) Grep/Glob; (3) a targeted read, last resort, always with `offset` + `limit`, at most 150 lines.
- **agent-delegation (always active).** Keeps the main context clean. Sub-agents handle exploration and parallel work and return a summary of at most 200 words; raw file contents and intermediate data never enter the main context.
- **Frontend design skills (offered on frontend projects).** `code-conductor --project` offers three third-party skills when the project classifies as `frontend` or `fullstack`: Impeccable (`impeccable@4.11.1`, the lead design skill, with its design hook), `emil-design-eng` (`emilkowalski/skill`) and `design-taste-frontend` (`Leonxlnx/taste-skill`), the last two through `skills@1.9.0` and pinned to a commit in `skills-lock.json`. They are third-party code and run with the agent's permissions. Impeccable's hook runs on the agent's edits even when you deny the model's own commands and can download Impeccable's engine binary (checksum-verified) on first use; the Impeccable skill fetches visual directions from `impeccable.style` when a new design starts, and its skill content is signed by the vendor and not pinned to a commit, so the installer records the sha256 of each installed file in `.claude/frontend-skills.json`. The installer turns the CLIs' telemetry off (`DISABLE_TELEMETRY`, `DO_NOT_TRACK`). A `ui-ux-pro-max` copy left by the retired shell installers is removed only when it matches the `uipro-cli` 2.2.3 output byte for byte; any other copy stays and is named in the report.

---

## Guardrails (hooks)

Hooks run automatically at specific points in a Claude Code session and need no manual setup. The pre-tool-use front door is a single zero-dependency Node script (`pre-tool-use.mjs`): it fires before `Read`, `Write`, `Edit`, `create_file`, `write_file`, `Bash`, `Agent` and `SendMessage` (the `PreToolUse` matcher in `.claude/settings.json`), reads the `PreToolUse` payload from stdin, dispatches on `tool_name`, and returns its verdict as `hookSpecificOutput.permissionDecision`. Every path exits 0: a denial is data, never a crash.

| Guard | Fires on | What it enforces |
|---|---|---|
| **1: Large-file read** | `Read` | A file over 150 lines needs an explicit `limit`; otherwise denied with a redirect to memory, grep, then a bounded read. |
| **2: Duplicate write** | `Write`, `create_file`, `write_file` | Writing to an existing path asks first, showing the path, line count, and last-modified time: edit in place, confirm the overwrite, or cancel. `Edit` is deliberately not gated, because editing in place is what this guard recommends. |
| **3: Bash scan** | `Bash` | Twelve mass content-dump patterns denied before execution. Commands over 8192 characters, and commands with unclosed quotes, are denied fail-closed. |
| **4: node_modules** | `Read` | A path carrying `node_modules` as an exact path component is denied, with backslashes and `..` resolved first. Use Glob for existence checks. `.claude/.flow-events.jsonl` is denied too: see [Flow status](#flow-status). |
| **5: Band scope** | role-agent writes | During orchestration, a band role can only write inside its installed envelope's scope. |
| **6: Orchestrator writes** | live orchestrate runs | The orchestrator session can only write its own run-state surface; nested agent dispatch is denied. |
| **7: Role shell** | role-agent `Bash` | `spec`, `plan`, `audit`, `docs`, `release`, `analyst` and `ux` get no shell; `code`, `test-writer` and `qa` may run exactly one command, the recorded test command, byte for byte, no chaining; `security` may run its two recorded commands. |

**Guard 3 in detail.** The twelve patterns are: deep `find` without `-maxdepth 1`, `find -exec` with readers or shells, `xargs` with readers, `cat` followed by an unquoted glob, a pager followed by an unquoted glob, command substitution as a reader's argument, `grep -r` with a match-all pattern, `ls -R`, shell loops, `mapfile` and `readarray`, dynamic execution (`eval`, `source`, and the dot operator, one pattern), and alias remapping to a reader. A separate thirteenth check catches obfuscation sequences.

Permanent exceptions live in `.claude/memory/bash-scan-allowlist.txt`, one entry per line, blank lines and `#` comments ignored and whitespace trimmed. An entry ending in `/` covers paths under that prefix, rejecting any suffix that walks up the tree with `..`; any other entry matches a whole command token. **Entries match literally: regex metacharacters carry no special meaning, so `file.ts` matches `file.ts` and nothing else.** The installer ships this file once as a commented template and creates it only when it is absent; it never overwrites an existing one. Every line in it disarms patterns for matching commands, so give each entry a comment saying why it exists; an uncommented entry is a review smell. An agent may *propose* an entry but must never add one to clear its own denial.

Hit a block you believe is wrong? Re-run the command with `CC_GUARD3_WARN=1` and the guard asks instead of denying, carrying the same pattern ids. That is a triage aid for reporting a false positive while you keep working, not a configuration mode: the allowlist is the sanctioned permanent exception. The variable affects Guard 3 alone.

**Guard 5 in detail.** A `Write`, `Edit`, `create_file` or `write_file` from a sub-agent whose `agent_type` names a band role (`spec`, `plan`, `code`, `audit`, `qa`, `security`, `docs`, `release`, `test-writer`, `analyst`, `ux`) is checked against the nearest `.claude/memory/band-envelope.json` above its working directory, a SNAP v3 envelope. A malformed envelope, an agent that is not the envelope's role, a role not holding `RW`, or a path outside the envelope's `scope` globs (anchored at the band root, the directory whose `.claude/` holds the envelope) is denied with a named reason. The main session, any other agent, and any project without an envelope are untouched. It assumes cooperative agents: `agent_type` is a name taken on trust, and `Bash`, `NotebookEdit`, MCP write tools, and symlinked paths are not covered. During a run, Guard 5 also splits Build by path: a `code` write inside the run's test surface and a `test-writer` write outside it are denied `BAND_TEST_SURFACE`, whatever the envelope's scope lists, and a `test-writer` with no recorded test surface is denied every write. That split holds against the write tools only, and a file the test command changes is no tool write, so `orchestrate.mjs` checks it at the hand-back: `install` records a fingerprint of the work tree's changed, non-ignored files for each `test-writer` and `code` dispatch (it halts `ORCH_RUN_FILE_FULL` rather than write a fingerprint that would carry the run file past its 8 MiB bound), with the commit `HEAD` names and a hash of `.git/info/exclude` and of the `core.excludesFile` file, and `handback`, diffing against that recorded commit, halts `ORCH_HANDBACK_SURFACE_CROSSED`, naming the files, when one on the other role's side of the split changed during the dispatch, whatever `ops.f` lists, or when `HEAD` or either ignore file moved. A fingerprint that is missing or malformed, or that git can no longer check, halts `ORCH_HANDBACK_SPLIT_UNVERIFIED`, recovered with `resume`; the one case that fails open is a git already unavailable at `install`, whose hand-back is recorded with `split check: unavailable (<reason>)`. Two known false positives: a runner artifact outside the surface that no ignore rule hides (a coverage report, a cache) stops `test-writer` on every dispatch, so ignore its folder and delete it before `resume`; a snapshot created on `code`'s first passing run stops `code`, so review it and keep it (or delete it) before `resume`. `resume` does not revert a crossing: keep or revert the named files by hand first.

**Guard 6 in detail.** While a `/cc-orchestrate` run is live, its run file `.claude/memory/orchestrator-run.json` binds it to one session by `session_id`. In that session, a `Write`, `Edit`, `create_file` or `write_file` from anything but a band role (the main session, a payload carrying only `agent_id`, any other agent) is denied with `ORCH_WRITE_DENIED` unless its target lies inside the orchestrator's write surface, anchored at the run root: `.claude/memory/orchestrator-run.json`, `.claude/memory/band-envelope.json`, `.claude/memory/session-snapshot.json` and `.conductor/**`. Band roles stay under Guard 5. A run file from another session is stale and an unreadable one is invalid: both warn (`ORCH_RUN_STALE`, `ORCH_RUN_INVALID`) with the cleanup command and never block. While the run is live, a sub-agent's `Agent` or `SendMessage` call is denied with `ORCH_NESTED_DISPATCH`, so only the orchestrator dispatches or messages agents (R7, `[FEAT-011]`'s nested-dispatch requirement; the hook's matcher names both tools). Outside a live run there is no Guard 6. Its limits are listed under [Known limits](#known-limits).

**Guard 7 in detail.** A `Bash` call from a sub-agent whose `agent_type` names a band role is decided before Guard 3, so Guard 3's `CC_GUARD3_WARN` ask can never outrank it. `spec`, `plan`, `audit`, `docs`, `release`, `analyst` and `ux` have no shell (`ROLE_SHELL_DENIED`). `code`, `test-writer` and `qa` may run exactly one command, byte for byte: the `test_command` that `orchestrate.mjs start` recorded in the run file of a run live in their session. Outside every run, `qa` may instead run the `test_command` a phase command put in its band envelope, as `/cc-test` does (`[FEAT-061]`); any run file, even a foreign or unreadable one, withholds it. A command carrying `;`, `&`, `|`, a backtick, `$(`, `<`, `>`, or a line break is denied first (`ROLE_SHELL_CHAINING`). No run file, a run of another session, or no recorded command is denied (`ROLE_SHELL_UNRESOLVED`), and any other command is denied naming the allowed one (`ROLE_SHELL_NOT_ALLOWED`). `security` may run exactly its two recorded commands, the `audit_command` (when not `null`) and the `scan_command`; any other is denied naming both (`ROLE_SHELL_NOT_ALLOWED`). An error inside the guard denies too, and `CC_HOOK_ALLOW` does not reach it. The main session and every other agent are untouched.

**Unparseable input fails closed.** It is denied with one stderr line naming `CC_HOOK_ALLOW=1`, which overrides that denial alone and leaves every guard fully active on every payload the hook can read. Set `CC_HOOK_DEBUG=1` to see the diagnostic lines it otherwise swallows.

### Flow status

After each decision is written, the pre-tool-use hook appends one JSON line to `.claude/.flow-events.jsonl`: the tool, the verdict, the deciding guard and its reason code, the guards that passed before it, and a short target (a path relative to the project, an agent type, or the first word of a Bash command after any `VAR=value` words, never the full command; quotes are honored when finding that word, and an unclosed quote or a `$( )`, backtick or `${ }` substitution among those words records an empty target instead of a guess). The file is capped at about 160 KiB and rotated to its last 250 lines, it is git-ignored by the managed `.gitignore` block, and Guard 4 keeps the agent from reading it into context. Writing it can never block or change a tool call: any error is swallowed.

- **Status line.** `--project` sets `"statusLine": {"type": "command", "command": "node .claude/flow-status.mjs"}` in `.claude/settings.json`. It shows one line below the prompt for the current session, for example `⛔ G3 P9 · 12 calls · 3 deny` after a denial or `✓ 12 calls · 3 deny` after an allow. Claude Code refreshes it when a new assistant message arrives, not on every tool call.
- **`/cc-flow`.** Prints one lane per tool family with each guard's pass, deny and ask counts, then the newest 20 events.
- **What Guard 4 covers.** It denies the `Read` tool on `.claude/.flow-events.jsonl` and on rotation's `.flow-events.jsonl.tmp`. A plain `cat .claude/.flow-events.jsonl` through Bash is not caught: Guard 3 looks for mass-dump shapes, not this file's name.
- **`CC_FLOW_OFF=1`** stops the hook from writing events; the status line goes blank and `/cc-flow` says the log is off.
- **An existing status line wins.** If your project or user `settings.json` already has a `statusLine`, the installer leaves both files untouched and prints a line saying the flow status line was skipped; `/cc-flow` still works, and you can set the entry above by hand. An entry whose command names `flow-status.mjs` is treated as the installer's own and kept current.

### The other hooks

- **context-guard** (project). Fires on every `UserPromptSubmit` and atomically increments a turn counter in `.claude/memory/turn-count.txt`. At 80% of the threshold it emits a CONTEXT WARNING; at or above the threshold, CONTEXT CRITICAL. The threshold is read from `.claude/memory/context-threshold.txt` (default 25). Ships for Unix (`context-guard.sh`) and Windows (`context-guard.ps1`). `CC_GUARD_DEBUG=1` prints debug info to stderr; `CC_PROJECT_ROOT` overrides the project root used for the memory directory.
- **post-compact.** Fires after `/compact`. Resets the turn counter to 0, reads `project.md`, shows the timestamp of the last `/cc-checkpoint`, and reminds you to checkpoint if this session's context has not been saved. Ships for Unix and Windows.
- **verbosity-remind** (global + project). Fires on every `UserPromptSubmit` and re-injects the active MIN/INFO/VERBOSE constraint, so the level does not drift as the window fills (BUG-014). The global hook defers to a project-level hook if one exists (upward traversal from `$PWD`), and the level is read from the nearest `.claude/memory/verbosity.md` ancestor file. Set `CC_VERBOSITY_SKIP=1` to disable it in CI/CD.

  When `$HOME` is unset (some CI containers, `sudo -H` shells, minimal Docker images), `verbosity-remind.sh` exits 0 with no output and Claude falls back to MIN. Set `HOME` to the appropriate home directory in the container to restore full hook behavior. The hook never raises an error when `$HOME` is absent, so your session is never blocked.

---

## Memory architecture

```
~/.claude/memory/
  personal.md      local only, never committed: your preferences and shortcuts
  verbosity.md     agent-managed, set by the installer: active MIN/INFO/VERBOSE level

<project>/.claude/memory/
  project.md       in git, shared with the team: decisions, conventions,
                   debt, workarounds
```

`/cc-checkpoint` writes to both. Run it before `/compact`, after completing a feature, and after any key architectural decision. The payoff compounds: every decision captured once is a conversation (and a few thousand tokens) the team never has again.

### Local state cache and session persistence

On top of the markdown memory, `/cc-implement`'s Step 6 hook records each task's final state to a local SQLite cache at `.conductor/cache.db`, written by the bundled `scripts/conductor-db.mjs` engine, a zero-dependency ES module wrapping Node's built-in `node:sqlite`.

- **Schema (v2, ARCH-008):** `task_state(plan_file, task_id, state, updated_at)` keyed by `(plan_file, task_id)`, with `plan_file` normalized to a repo-relative POSIX path so the same plan de-duplicates across working directories; plus `sessions`, `snapshots` (one verbatim SNAP blob per git commit, newest wins), and `raw_history`. Upserts on every write.
- **Runtime-gated:** `node:sqlite` needs Node `>= 22.5`, so every caller probes the Node version and self-disables below it. `engines.node` stays `>=20`; the cache is an optimization, never a requirement.
- **Non-authoritative and fail-safe:** the plan markdown and the `.claude/memory/session-snapshot.json` handoff remain the sources of truth. Every failure path (absent `node:sqlite`, a corrupt or non-regular file at the db path, `SQLITE_BUSY`, a newer schema, CLI misuse) degrades to a single `CONDUCTOR_DB:` stderr line and exit 0. A corrupt db is renamed aside, never deleted, and recreated.
- **Gitignored:** `.conductor/` is local-only and never committed.

**Phase-entry resume.** `/cc-spec`, `/cc-plan` and `/cc-implement` open each phase by running `scripts/resume-read.mjs`, which resolves the current git commit hash and restores any context stored for it, surviving branch switches and rollbacks. A valid DB snapshot for the commit wins; otherwise it falls back to the `.claude/memory/session-snapshot.json` handoff written by `/cc-compact`. A hit prints a `RESUME_HIT` block the command adopts as its starting context; a clean miss proceeds fresh; a readable-but-corrupt handoff halts the phase (exit `4`) with a `SNAP_INVALID` notice so you can inspect it. This completed the **ARCH-008** milestone: relational schema (v1.20.0), checkpoint/compact writers (v1.21.0), phase-entry readers (v1.22.0).

---

## Install

**Minimum safe version: `1.34.4`.** Older versions can strip or damage an existing `CLAUDE.md`: every release before `1.24` overwrote it with no backup, `1.24` through `1.34.3` silently removed your sections whose headings matched the managed block's, and an older pre-sentinel version left at least one field file (a `CLAUDE.md` whose installer-managed field lines, `- Stack:` and friends, it fills in) with damaged lines. Always install `code-conductor@latest`, as below.

```bash
npx @yeison.restrepo.r/code-conductor@latest             # one-shot global setup
# or
npm install -g @yeison.restrepo.r/code-conductor && code-conductor
```

**Add to a project.** `--project` performs the global setup **and** scaffolds the project template in one call; there is no separate step to run first:

```bash
npx @yeison.restrepo.r/code-conductor@latest --project   # global setup + scaffold ./.claude
```

By default, only the global core files are installed. Flags extend that:

| Flag | Description |
|---|---|
| `--project` / `-Project` | Also install the project template into the current directory |
| `--no-deps` / `-NoDeps` | Accepted for compatibility with the retired shell installers; a no-op that copies agent files only and does not affect the superpowers offer or the frontend skills offer (see `--with-plugins` and `--with-frontend-skills`) |
| `--verbosity MIN\|INFO\|VERBOSE` / `-Verbosity LEVEL` | Default response verbosity (default `MIN`). `MIN` = one sentence per response, `INFO` = bullet list, `VERBOSE` = full explanation. Re-run the installer to change it. PowerShell's `-Verbosity:INFO` form is not supported; it warns and the level stays `MIN`. |
| `--opencode` | With `--project`, also install the OpenCode guard plugin at `.opencode/plugin/conductor-guard.js`, the context plugin at `.opencode/plugin/conductor-context.js`, the `cc-*` commands in `.opencode/command/` and the band agents in `.opencode/agent/` (see [OpenCode](#opencode)). Without `--project` it warns and writes nothing for OpenCode |
| `--antigravity` | With `--project`, also install the Antigravity CLI guard and context adapter: `.agents/hooks/conductor-guard.mjs` and `.agents/hooks/conductor-context.mjs`, with a `PreToolUse` and a `PreInvocation` entry merged into `.agents/hooks.json`, plus the band agents as the plugin `.agents/plugins/code-conductor/` (see [Antigravity CLI](#antigravity-cli)). Without `--project` it warns and writes nothing for Antigravity |
| `--codex` | With `--project`, also merge into `.codex/hooks.json` a `PreToolUse` entry that runs the project's guard and a `UserPromptSubmit` entry that injects the verbosity and context-guard lines (see [Codex CLI](#codex-cli)). Without `--project` it warns and writes nothing for Codex |
| `--with-plugins` | Install the superpowers plugin without asking, through `claude plugin install superpowers@claude-plugins-official` (60 s timeout). A non-interactive run installs it only with this flag; an interactive run asks instead. If the install cannot run, the installer prints `/plugin install superpowers@claude-plugins-official` and still exits 0 |
| `--with-frontend-skills` | With `--project` on a `frontend` or `fullstack` project, install the three frontend design skills without asking (120 s timeout per command). A non-interactive run installs them only with this flag; an interactive run asks instead (default Yes). `--with-plugins` does not imply it, nor the reverse. The outcome, the pins and the sha256 of Impeccable's installed files are recorded in `.claude/frontend-skills.json` |
| `--version` / `-v`, `--help` / `-h` | Print the version or the usage line on stdout and exit 0, writing nothing |

**Updating:** re-run the same install command. User-configured files are never overwritten; agent-managed files are always updated.

Two cautions:

- Do **not** clone this repository under a directory named `node_modules`. Guard 4 checks path components and will block agent `Read` calls on its source files.
- `--project` refuses to run in a directory whose `package.json` names this package, such as a clone of this repository (`[BUG-052]`, fixed in `1.39.1`): the installer exits 1 before writing anything, global half included, because its project half would land on its own source tree.

### OpenCode

`--project --opencode` adds `.opencode/plugin/conductor-guard.js`, an [OpenCode](https://opencode.ai) plugin, plus a context plugin, the `cc-*` commands in `.opencode/command/` and the band agents in `.opencode/agent/`. It does not copy the guard: before each `bash`, `read`, `write`, `edit`, `multiedit`, patch or `task` call it sends the call to the project's own `.claude/hooks/pre-tool-use.mjs`, in the payload Claude Code sends, and blocks the call when the guard denies it. Read-only tools pass, and every other tool is blocked, because the guard cannot inspect it. A Claude Code install without the flag is unchanged.

This is part of `[FEAT-048]` (issue #97), and it covers enforcement, the commands, the band agents and the context hooks:

| On OpenCode | Status |
|---|---|
| Guards 1, 2, 3 and 4 | Enforced. Guard 2's "file already exists" question blocks the write, because a plugin cannot ask you; the model is told to edit instead |
| Guards 5, 6 and 7 (band roles, orchestrator run) | Enforced for subagents. The plugin asks OpenCode which agent runs the call's session, and sends it as `agent_type` with the `conductor-` prefix removed, under the root session's id. A call whose session it cannot identify is blocked |
| Guard warnings | Not shown |
| `patch`/`apply_patch`, `multiedit` | Sent to the guard; a patch is checked file by file, confined to the project, under a strict marker grammar |
| `bash` with an argument other than `command`, `description` or `timeout`, a working directory included | Blocked: the guard checks a command as if it runs in the project directory, so put any `cd` in the command itself |
| `task` | Sent to the guard as Claude Code's `Agent` call. Blocked with `task_id`, because a resumed session may run another agent than the one it records, and with an `@path` in the prompt, because OpenCode attaches that file without a tool call |
| `batch`, MCP and any other tool | Blocked: the guard cannot inspect them |
| `glob`, `grep`, `list`, `webfetch`, `websearch`, `codesearch` and other read-only tools | Allowed, as on Claude Code |
| `cc-*` commands | Installed in `.opencode/command/` and run as `/cc-spec`, `/cc-plan` and so on. They are rendered from the Claude Code commands by `lib/installer/harness-commands.mjs`, with one change: OpenCode runs every `` !`…` `` in a command in your shell, and attaches every `@path`, without a tool call the guard could see, so the render puts a space after each such `!` and `@`, and between `$ARGUMENTS` and an adjacent backtick, since OpenCode substitutes your arguments before its shell pass. A test fails if a rendered command still has a trigger, with or without sample arguments substituted. A complete `` !`…` `` you type in your own arguments still runs |
| Band agents | Installed in `.opencode/agent/` as subagents named `conductor-<role>`, such as `conductor-audit`, with the `proxy` agent as `conductor-proxy` (read, grep and glob only). The prefix keeps them from overriding OpenCode's built-in `plan` agent or your own. Each one denies every tool its Claude Code tool list does not name. It asks before each shell command or file edit, as Claude Code's permission prompt does, since `allow` in OpenCode would skip that prompt. `/cc-review --spec --plan` and the `--delegate` forms can dispatch them. `/cc-orchestrate` cannot start a run, because it needs `CLAUDE_CODE_SESSION_ID`. A subagent's calls go to the guard under the root session's id, as on Claude Code. Only a `conductor-<role>` agent is a band role to the guard: a subagent of your own, even one named `code`, `docs` or `qa`, reaches it as `opencode:<name>` |
| Verbosity and context hooks | Installed as a second plugin, `.opencode/plugin/conductor-context.js`. On each of your prompts it runs the project's unchanged `verbosity-remind.sh` and `context-guard.sh`, on Windows with Git for Windows' bash, and adds their output to the message as a part only the model sees. A subagent's prompt gets nothing, as on Claude Code. It fails open: a missing hook or bash adds nothing. OpenCode's compaction does not reset the turn counter; a new session does. OpenCode reads `CLAUDE.md` when there is no `AGENTS.md`, and loads `.claude/skills` |

The plugin needs `node` on `PATH`. If the guard cannot run, the call is blocked and the reason names the guard's path. Checked against OpenCode 1.18.33 during the proof of concept, and against 1.19.6 for the commands, the band agents and the context plugin. Two copies follow OpenCode 1.19.6 and are re-checked whenever the supported version moves: the `@path` regex in `conductor-guard.js` and the render test, and the part id shape in `conductor-context.js`.

### Antigravity CLI

`--project --antigravity` adds `.agents/hooks/conductor-guard.mjs` and merges one `PreToolUse` entry (`node hooks/conductor-guard.mjs`) into `.agents/hooks.json`, keeping any entries already there. Google's [Antigravity CLI](https://antigravity.google) (`agy`) runs the adapter before every tool call; the adapter maps `run_command` to `Bash`, `read_file` to `Read` (with `StartLine`/`EndLine` as offset and limit), `write_file` to `Write` and `edit_file` to `Edit`, runs the project's own `.claude/hooks/pre-tool-use.mjs`, and replies `{"decision":"deny"}` when the guard denies or asks. Only the `agy` CLI is covered, not the Antigravity IDE or app.

| On Antigravity CLI | Status |
|---|---|
| Guards 1, 2, 3 and 4 | Enforced. Guard 2's question blocks the write, because a hook cannot ask you |
| Guards 5, 6 and 7 (band roles, orchestrator run) | Guards 5 and 7 are enforced for a band agent dispatched by a phase command. Guard 6 is not in effect: `/cc-orchestrate` cannot start a run on agy, because `orchestrate.mjs` binds a run to `CLAUDE_CODE_SESSION_ID`, which agy does not set. agy does not tell the hook which agent made a call, so the adapter works it out from agy's transcripts. A subagent's transcript opens with its parent's message, and the parent's transcript holds the `invoke_subagent` call with the subagent's `TypeName` and prompt. The calls of the main conversation carry its id as the session id. A band agent's calls carry its role and the root conversation's id. A call with no conversation id, a transcript that does not read this way, or a prompt that two different agents were dispatched with, blocks the call. The prompt must match byte for byte, so if agy ever reshapes it on delivery, the subagent's calls block. Only a `conductor-` name is a band role; a host agent named `docs` is not. This was measured on agy 1.5.18; the format is not documented by Google |
| `run_command`, `read_file`, `write_file` or `edit_file` with an argument outside its known set, measured on agy 1.5.15 (`run_command`: `CommandLine`, `toolSummary`, `WaitMsBeforeAsync`, `BypassSandbox`, `IsDaemon`; `read_file`: `Path`, `StartLine`, `EndLine`, `toolSummary`; `write_file`: `Path`, `Content`, `toolSummary`; `edit_file`: `Path`, `Target`, `Replacement`, `toolSummary`) | Blocked, naming the argument. If a later agy adds an argument to one of these tools, that tool's calls block until the adapter learns it |
| `invoke_subagent` and `send_message` | `invoke_subagent` goes to the guard as `Agent`. A subagent's `send_message` to its own parent is its report, and is allowed without running the guard. Any other `send_message` goes to the guard as `SendMessage`, so Guard 6 denies a band agent dispatching or messaging during a run |
| Any other tool (browser, MCP, `define_subagent`, a tool a later agy adds) | Blocked: the guard cannot inspect it |
| Guard warnings | Not available |
| Context injection (verbosity line, context-guard turn warning) | Injected once per prompt. agy runs no `UserPromptSubmit` hook from `hooks.json`, so a flat `PreInvocation` entry runs `.agents/hooks/conductor-context.mjs` before each model call. Only on the first call of your turn (`invocationNum` 0) does it run the project's unchanged `verbosity-remind.sh` and `context-guard.sh` (Git for Windows' bash on Windows), with the conversation id as the session id. It then injects their output as one system message. Tool rounds add nothing, so the turn counter counts prompts. Each injected message stays in the conversation. It fails open: a missing hook or bash adds nothing |
| `cc-*` commands | Installed as workflows in `.agents/workflows/`; run them as `/cc-spec`, `/cc-plan` and so on. They are rendered from the Claude Code commands by `lib/installer/harness-commands.mjs`, so they still name Claude Code tools and the agent uses its closest equivalent |
| Band agents | Installed as the agents of a project plugin, `.agents/plugins/code-conductor/`. agy loads a plugin found there with no install step, but loads no agent file outside a plugin. Each agent is named `conductor-<role>` and is dispatched with `invoke_subagent`. They are rendered from the Claude Code agents by `lib/installer/harness-commands.mjs`, with agy's tool names: Read, Grep and Glob become `read_file`, Write becomes `write_file`, Edit becomes `edit_file`, Bash becomes `run_command`. agy has no search tool, so a read-only role reads files but cannot grep. No model is set, so each agent runs on agy's default |

The adapter needs `node` on `PATH`. If the guard cannot run, crashes or prints something that is not JSON, the call is blocked. Checked live against agy 1.5.15: `cat *.log` was denied by Guard 3, a read under `node_modules/` by Guard 4, and `echo ok` ran. The context adapter was checked live against agy 1.5.18: the model followed the injected verbosity line, and `invocationNum` was 0 again on the second prompt of a conversation.

### Codex CLI

`--project --codex` installs `.codex/hooks/conductor-guard.mjs` and `.codex/hooks/conductor-context.mjs` and merges a `PreToolUse` and a `UserPromptSubmit` entry into `.codex/hooks.json`, keeping any entries already there. The entry is a short `node -e` bootstrap that finds the project root from the directory Codex runs it in; the adapter then runs the project's guard and blocks the call when the guard cannot run. OpenAI's [Codex CLI](https://github.com/openai/codex) sends Claude Code's own payload and honours its deny. **Codex runs a project's hooks only after you trust them once:** open `codex` in the project and approve them in `/hooks`. Until then nothing is enforced.

| On Codex CLI | Status |
|---|---|
| Guard 3 on shell commands | Enforced after hook trust |
| Guards 1, 2 and 4 | Not reached: Codex has no separate read tool, so reads go through the shell, where Guard 3 applies |
| Guards 5, 6 and 7, guard warnings | Not available |
| Context injection (verbosity line, context-guard turn warning) | Injected on every prompt after hook trust. A second entry, `UserPromptSubmit`, runs `.codex/hooks/conductor-context.mjs`, which runs the project's unchanged `.claude/hooks/verbosity-remind.sh` and `context-guard.sh` with bash (Git for Windows' bash on Windows) and hands their output to Codex as JSON, because Codex drops a plain reply that starts with `[`, the way the verbosity line does. It never blocks a prompt: with no bash, or a hook that fails, nothing is added |
| `cc-*` commands | Installed as skills in `.agents/skills/cc-*/`; ask Codex to use `cc-spec`, `cc-plan` and so on (Codex has no project-level slash commands). Rendered from the Claude Code commands, as for Antigravity |
| Band agents | Not installed for Codex |

Checked live against Codex CLI 0.171.0: after trust, `cat *.log` was refused with `Command blocked by PreToolUse hook: BASH SCAN BLOCKED`. Checked live against 0.172.0: the verbosity line reached the session as `hooks.additional_context`. Editing `.codex/hooks.json` later, including by re-running the installer when it adds an entry, makes Codex ask for trust again.

`codex` may be started from the project root or any subdirectory: the bootstrap walks up to the nearest `.codex/hooks.json`, and if that file has no adapter beside it the call is blocked. The guards are not enforced without `node` on `PATH`. Upgrading an install that has the old `node .claude/hooks/pre-tool-use.mjs` entry rewrites `.codex/hooks.json`; Codex then asks for trust again, and the guards are not enforced until you re-trust the hooks in `/hooks` (the installer says so when it replaces the entry).

### How the installer treats your CLAUDE.md

`CLAUDE.md` and `.gitignore` are **merged**, never overwritten. Everything else the installer ships (`settings.json`, hooks, commands, `scripts/`) is replaced on every run.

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
- **Not a model.** It is configuration, hooks, and scripts around Claude Code.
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
- **The role agents (`1.37.0`) are bounded by their tool masks, and Guard 7 bounds one thing beneath them: the shell.**
  - `qa`'s test command is enforcement: Guard 5 keeps qa from writing, so qa only ever runs files it did not write. `code`'s identical allowance is process discipline, not a security boundary, because code writes the tests that command runs.
  - The profiles are live in this repository, because the mirror convention puts them in `.claude/agents/`. The standing rule forbids starting an orchestrator run here; it does not forbid the files being present. A role dispatched by hand through `/agents` or `Agent` creates no band envelope, so Guard 5 allows every write its mask holds, which is `[ARCH-010]`'s no-envelope rule. Guard 7 still denies it the shell. This is named, not fixed.
  - Installing or updating copies `.claude/agents/{spec,plan,test-writer,code,audit,security,qa,docs,release,analyst,ux,define-review,proxy}.md` over the host project's files of the same names, as it does every shipped `.claude/` asset.
  - A gate certifies protocol position and the claim its role states, never the truth of the work beyond that claim.
- **The review loop (`1.39.0`) is process discipline.** The spec or plan envelope stays installed after its hand-back, so the role can revise. Outside a round, its writes are bounded by its tool mask, Guard 5's scope, the hash-bound `approve` (`[FEAT-056]`), and your review. Gating Guard 5 on an open round is a follow-up candidate.
- **The `P7` false positive** described under [Guard 3, and what it learned](#guard-3-and-what-it-learned) is still live.
- **A re-run against an untouched `project.md` prints a recovery hint it cannot prove is needed.** If you install, never write anything into `.claude/memory/project.md`, and install again, you get a line suggesting the file may have been overwritten by a pre-`1.30.0` re-run. It was not; it equals the stub because it was seeded and never edited. The check compares content and **cannot distinguish "seeded and untouched" from "clobbered"**, which is why the wording is hedged to "may have been" rather than "was". This residual is named and accepted in [`BUG-039`'s spec at `:129`](docs/superpowers/specs/2026-09-27-bug039-installer-host-owned-state-design.md), where the alternative (restoring from the host's own git history) was rejected as writing host files out of the host's history with new failure modes. A **fresh** install is silent, which the Quickstart shows.
- **`[BUG-100]`, open:** upgrading a Codex install edits `.codex/hooks.json`, so Codex asks for hook trust again and the `PreToolUse` guard is not enforced until you re-trust it, but the installer prints only the generic "trust it once in Codex with /hooks" line. Mitigation: after any upgrade of a `--codex` install, run `/hooks` in Codex and trust the entries before working.
- **`[BUG-101]`, open:** the OpenCode render test never substitutes an argument ending in a bare ` @`, so in `cc-spec` and `cc-plan` such an argument becomes `@"` and OpenCode tries to attach a file named `"`. Mitigation: do not end the text typed after an OpenCode `cc-spec` or `cc-plan` command with a bare `@`.
- **`[BUG-102]`, open:** while `.claude/memory/orchestrator-run.json` exists but is unreadable (over the hooks' read cap, invalid JSON or no `session_id`), Guard 5 lets `code` write the test surface, Guard 6 only warns the main session, and a role's nested dispatch is not denied. Mitigation: the orchestrator halts at its next step when it cannot load the run; when it does, run `orchestrate.mjs end` before dispatching anything else.
- **`[BUG-103]`, open:** in OpenCode, `Write` and `Edit` both map to the `edit` permission, which also covers write, patch and multiedit, so `conductor-docs` and `conductor-release` can create files that their Claude Code `Edit`-only masks forbid, and outside a run Guard 5 does not narrow them. Mitigation: after dispatching either agent in OpenCode, check `git status` for new files and discard any it created.
- **`[BUG-104]`, open:** the OpenCode guard's `task` tool check forwards any argument beyond `subagent_type`, `prompt` and `task_id` unchecked, unlike `bash`'s closed set, so an argument a future OpenCode adds would reach the subagent. Mitigation: none is known to be exploitable on OpenCode 1.19.6; before upgrading past it, check the `task` tool's new arguments.
- **`[BUG-105]`, open:** the OpenCode band agents render `bash` and `edit` as `allow`, which in OpenCode also skips the approval prompt, so a project that sets `bash: ask` is not asked inside them; Guard 7 still limits their shell to the run's test command and Guard 5 still scopes their writes. Mitigation: if you rely on approval prompts, change `allow` to `ask` for `bash` and `edit` in the rendered `.opencode/agent/conductor-*.md` files.
- **`[BUG-106]`, open:** the frontend skills survey reports Impeccable as `already installed` from `.claude/frontend-skills.json` alone, without recomputing the digests of `.claude/skills/impeccable/`, so an edited record or changed skill files still read as 4.11.1. Mitigation: if the skill files may have changed since install, delete `.claude/skills/impeccable/` and its record entry and reinstall.
- **`[BUG-107]`, open:** the frontend skills install runs `npx` with the project as `cwd`, so the project's `.npmrc` registry and its `node_modules` decide which code runs under the pinned name and version. Mitigation: do not accept the frontend skills offer inside a checkout you do not trust.
- **`[BUG-108]`, open:** the OpenCode guard passes an unprefixed subagent name through as `agent_type`, so a host-defined subagent named `code`, `qa`, `docs` or another band role is treated as that role; Guards 5 and 7 still restrict it, and Guard 6's role exemption is unreachable while `/cc-orchestrate` cannot start a run on OpenCode. Mitigation: do not define OpenCode subagents named after a band role.
- **Three open dossiers**, which are the evidence-collection pipeline working rather than a backlog: a session denial tally, one for interleaved-artifact reports, and an intermittent commit-hook hang in the `snap-build` suite. A dossier holds specimens until a mechanism is characterized by probe; an id is minted only when the written condition is met. `[BUG-047]` is what that pipeline produces when it completes: an out-of-scope note, then a dossier, then four specimens across four sessions, then a mint, then a release.

**The living artifact is [`AGENT-READABLE BACKLOG.md`](AGENT-READABLE%20BACKLOG.md).** It is not a tidy issue list. It carries amendments above the text they amend, premises that measurement later corrected, and wrong guesses recorded beside the probe that overturned them. If you are evaluating this for a team, that file is the best due-diligence read in the repository.

---

## Instruments: releases that verify their own record

Five checks live in `tools/` as tracked repository infrastructure. Three of them run in full on every pull request, and a fourth, `records-guard.mjs`, on every pull request not opened by the owner, so a divergence blocks the merge rather than waiting for someone to remember; the fifth, `id-ceiling.mjs`, runs its duplicate-free half on every pull request too, and its ceiling query by hand before each mint:

- **`version-gate.mjs`** takes `VERSION` as the authority and checks four other locations against it, five in all. Agreement reports as agreement, which sounds trivial until you learn that its predecessor reported `FAIL` on five locations that agreed, because it compared against a literal frozen two releases earlier. It runs at the merge gate through `tests/tools/repo-invariants.test.js`, and by hand at closeout.
- **`record-parity.mjs`** asserts that every item the `CHANGELOG` claims has a closed backlog entry naming the version it shipped in. It exists because `[BUG-044]` shipped, was closed out in memory, and left its backlog entry reading `[ ]` for an entire release with no instrument comparing the two documents. It runs at the merge gate through `tests/tools/repo-invariants.test.js`, and by hand at closeout.
- **`skip-baseline.mjs`** asserts each CI leg's exact skipped-test set against `tools/skip-baseline.json`, where every set is copied from that leg's own run rather than typed. It runs directly in `.github/workflows/test.yml` on the Node 20 and Node 24 legs, after the suite. It exists because CI was green with 96 tests skipped on Node 20 against 12 locally, and nothing asserted either number.
- **`records-guard.mjs`** compares the owner-side records between a pull request's base and head by parsed value, not by line: the `VERSION` content, the `package.json` and `package-lock.json` root versions, the set of `CHANGELOG.md` release headings, and the backlog's heading states and DONE lines. A dependency bump, an `[Unreleased]` entry or a new open item passes. It runs in `.github/workflows/records-guard.yml` on every pull request not opened by the repository owner. It exists because PR #59 shipped release records from a contributor branch and only a human reviewer caught it.
- **`id-ceiling.mjs`** reports the highest filed id over the working tree **union** `origin/main`, counting only filed headings. Its predecessor counted id-shaped tokens anywhere, so it once read a plan file's prediction of its own output back as evidence. It is local-only by ruling: a person or agent runs it, over both legs, before minting an id. Its remote leg needs history the CI checkout does not fetch, so CI asserts only its duplicate-free half.

**The example worth checking.** `[BUG-046]`'s own release ran those instruments against itself, then proved the green rather than trusting it: with the item's backlog heading deliberately flipped to `[ ]`, `record-parity` reported `FAIL [A] 1.32.2 claims BUG-046 but its heading reads [ ]` once per claim bullet and exited 1; flipped back, `RECORD_PARITY_OK`. The first release whose record cannot silently diverge is the release that made divergence detectable.

`tools/README.md` carries a **registry of five retired instruments**, each with the failure mode that retired it, so the sixth one gets written by someone who has met the list.

---

## Language support

| Priority | Source | How to set |
|---|---|---|
| 1 (highest) | Session | `/cc-lang [code]` |
| 2 | Project | `language:` in project `CLAUDE.md` |
| 3 | Personal | `response_language:` in `personal.md` |
| 4 (default) | Global | English |

**Supported codes:** `en` `es` `pt` `fr` `de` `it` `zh` `ja` `ko`

Code identifiers, file names, and commit messages are always English.

---

## File structure

```
code-conductor/
+-- README.md
+-- VERSION
+-- bin/code-conductor.mjs         npm CLI entry (npx @yeison.restrepo.r/code-conductor)
+-- lib/installer/                 CLI modules (env, config, deploy, settings, merges, host-owned, heal, plugins,
|                                  frontend-skills, stale-uipro, file-digests, harness-commands)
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
|   +-- .codex/hooks.json                    Codex hook entry, merged, only with --codex (FEAT-048)
|   +-- .agents/workflows/cc-*.md            cc-* commands as Antigravity workflows, only with --antigravity
|   +-- .agents/plugins/code-conductor/      band agents as an Antigravity plugin (conductor-<role>), only with --antigravity
|   +-- .agents/skills/cc-*/SKILL.md         cc-* commands as Codex skills, only with --codex
|   +-- .claude/
|       +-- settings.json          Hooks wiring
|       +-- review-loop.settings.json  Auto mode exception for the review loop (FEAT-041)
|       +-- flow-status.mjs        Flow status line (see Flow status)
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
|   +-- orchestrate.mjs            Band router: run file, envelopes, hand-backs (FEAT-011)
|   +-- security-scan.mjs          Security seat's local scan: secrets and guard-denied scripts (FEAT-034)
|   +-- ticket.mjs                 Ticket intake and writeback through gh (FEAT-031)
|   +-- detect-stack.mjs           Stack auto-detection scanner
|   +-- claude-md-fields.mjs       CLAUDE.md field reader/writer
|   +-- adopt-claude-md.mjs        Adoption of a host CLAUDE.md's sections named like the managed block's (FEAT-040)
|   +-- init-wizard.mjs            /cc-init helper
|   +-- doc-locations.mjs          Spec, plan and test-surface location resolver (FEAT-047)
|   +-- docs-sync.mjs              /cc-docs --release digest and diff check (FEAT-036)
|   +-- release.mjs                /cc-release profile, digest, diff check and handoff (FEAT-035)
|   +-- session-metrics.mjs        /cc-metrics report (FEAT-046)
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

---

## Uninstall notes

Hook removal (`rm ~/.claude/hooks/verbosity-remind.sh`) and `settings.json` cleanup work identically in every environment; no git is required.

No uninstall step needs a git working tree. In CI/CD pipelines, Docker containers, or directories that are not git repositories, uninstall the same way as anywhere else: delete `~/.claude/skills/verbosity/SKILL.md` (and any other skill directories you want gone) and remove the `verbosity-remind` entry from `~/.claude/settings.json`.

---

## Contributing

GitHub Issues are the inbox: an issue or PR is a candidate until the owner mints it an id. Nothing merges without a minted id and owner review, one item per PR. Versions, release branches, tags and GitHub Releases are owner-only. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a PR; its hard constraints bind AI agents working on a contributor's behalf as well.

---

## License

See [LICENSE](LICENSE).
