# BUG-120: Codex guards ignore patches, subagents and dispatches, and the lean profile fails open on Guard 3

**Status:** Approved 2026-12-17 by independent review (round 1)

**Item:** `[BUG-120]` (intake of issue #503, part of the full Codex support set; the live suite of
#502, `[FEAT-091]`, is the way to prove it). Pillar 5: infrastructure, ecosystem and QA.

## Problem

On Codex the project's guard runs through `.codex/hooks/conductor-guard.mjs`
(`project-template/.codex/hooks/conductor-guard.mjs`, BUG-094). The adapter passes the Codex
payload to the unchanged `.claude/hooks/pre-tool-use.mjs` as it arrives and prints the guard's
answer byte for byte. That works for one shape only: a shell call, which Codex sends as
`tool_name: "Bash"` with `tool_input.command`, so only Guard 3 acts.

Codex 0.178.0 sends what Guards 2, 5, 6 and 7 need, under names the guard does not know:

- a patch is `tool_name: "apply_patch"` with the whole patch text in `tool_input.command`. The
  guard's `DISPATCH` table (`pre-tool-use.mjs:882`) has no `apply_patch` entry, so the guard
  logs "no guard registered" and allows;
- a subagent dispatch is `tool_name: "collaborationspawn_agent"` (namespace `collaboration` and
  name `spawn_agent` joined) with `agent_type`, `task_name` and `message` in `tool_input`;
  `send_message` and `followup_task` live in the same namespace. With the multi-agent v1 tools
  (Codex 0.178.0 with `gpt-5.6-luna`) the names are `spawn_agent`, `multi_agent_v1send_input`,
  `multi_agent_v1wait_agent`, `multi_agent_v1resume_agent` and `multi_agent_v1close_agent`, and
  `spawn_agent` may come with no `agent_type`. None of them is `Agent` or `SendMessage`, so
  Guard 6 never runs;
- every call a subagent makes carries `agent_type`, `agent_id` and the root session's
  `session_id`. `agent_type` is the agent's Codex name, such as `conductor-docs`, while the
  guard knows band roles by bare role (`BAND_ROLES`, `pre-tool-use.mjs:179`). Guards 5 and 7
  return early for an `agent_type` outside that list (`pre-tool-use.mjs:232`, `:399`), so a
  `conductor-docs` subagent is treated as an unknown agent and is not confined.

And Codex does not support `permissionDecision: "ask"`: it marks the hook as failed and runs the
call. Guard 2 always asks, and under the `lean` profile Guards 1 and 3 ask instead of denying
(`budgetDecision`, `pre-tool-use.mjs:34-42`), as does Guard 3 under `CC_GUARD3_WARN`.

Measured in real Codex with the shipped adapter (the entry's five rows):

| # | Call | Expected | Measured |
|---|---|---|---|
| R1 | main session, `apply_patch` with `*** Add File:` on an existing file | Guard 2 blocks | file overwritten, no warning |
| R2 | `conductor-docs` subagent writes `src/evil.js`, outside its envelope scope | Guard 5 `BAND_SCOPE_VIOLATION` | written |
| R3 | `conductor-audit` subagent spawns another agent during a live run | Guard 6 `ORCH_NESTED_DISPATCH` | spawned |
| R4 | `conductor-docs` subagent runs a shell command | Guard 7 `ROLE_SHELL_DENIED` | ran |
| R5 | `cat *.log` with `{"profile":"lean"}` in `.claude/conductor.json` | Guard 3 blocks | ran (the `ask` fails open) |

A throwaway adapter over the unchanged guard, with the mapping this spec adopts, blocked all four
of R1 to R4 in real Codex with `FILE ALREADY EXISTS`, `BAND_SCOPE_VIOLATION`,
`ORCH_NESTED_DISPATCH` and `ROLE_SHELL_DENIED`.

Who is affected: anyone running Codex in a project installed with `--project --codex`. An
existing file can be overwritten by a patch without warning, a band role can write outside its
scope, nest dispatches and run the shell, and an install on `lean` has Guard 3 off.

## Solution

The adapter translates Codex's calls into the Claude Code payloads the guard already judges, and
translates the guard's answer into one Codex honours; the guard itself is not changed or forked.
`apply_patch` is parsed with the same strict marker grammar OpenCode's plugin uses, and each file
in the patch becomes one `Write` (`Add File`, a move's destination) or `Edit` (`Update File`,
`Delete File`) payload, judged one guard run per file; one denial denies the patch. The
collaboration tools become `Agent` (`spawn_agent`, with `codex:default` when the call names no
`agent_type`) and `SendMessage` (`send_message`, `followup_task`, `send_input`), matched with and
without the `collaboration` or `multi_agent_v1` prefix, and any other collaboration tool called
by a band role is denied. A subagent's `agent_type` of
`conductor-<role>` becomes `<role>`, and any other name becomes `codex:<name>`, as OpenCode does
with `opencode:<name>`. Every `ask` the guard returns is answered as a deny with the guard's own
reason, so on Codex `lean` means deny, as it does on OpenCode and Antigravity, and the installer
says so when it installs the Codex hook on a `lean` project. `.codex/hooks.json` is not edited,
so no install has to re-trust its hooks.

## Decisions

The entry leaves three questions to the spec and fixes the constraints below them. Each choice
and its reason:

1. **What `lean` means on Codex: deny.** Codex has two honoured outcomes, run or block. An `ask`
   that runs the call is the defect; the only fail-closed reading is block. OpenCode's plugin
   (`conductor-guard.js:175`) and the Antigravity adapter (`.agents/hooks/conductor-guard.mjs:203`)
   already block on `ask`, so all three non-Claude harnesses agree. The rule is applied to every
   `ask`, not just Guards 1 and 3: Guard 2's question (both profiles) and Guard 3 under
   `CC_GUARD3_WARN` take the same path. The deny reason is the guard's own reason followed by one
   line, `code-conductor on Codex: this check asks on Claude Code, and Codex cannot ask, so the
   call is blocked`, so the model knows a re-issue will not pass and Guard 2's "edit the existing
   file instead" is the way forward. The installer says so (Decision 6).
2. **Landing without editing `.codex/hooks.json`.** Its `PreToolUse` matcher is already `.*`
   (`project-template/.codex/hooks.json:5`), so `apply_patch` and the collaboration tools already
   reach the adapter; Codex's trust covers the hook entries, not the adapter file the bootstrap
   imports. The whole change therefore lives in the adapter, the template `hooks.json` stays
   byte-identical, and an upgrade from an earlier install does not hit the "asks for trust again"
   path (`deploy.mjs:395`).
3. **`write_stdin`: documented, not mapped.** Codex runs `PreToolUse` when a shell command
   starts, not when `write_stdin` feeds more input to a running one, so the adapter never sees
   that input. The wiki's Codex table says so. A role without a shell is unaffected, because
   Guard 7 blocks the command that would start the session; the limit concerns the main session
   and the four shell roles.
4. **The grammar is copied, not shared, and pinned by a parity test.** The constraint is that
   the guard is not forked and the change lives in the Codex adapter; a Codex install does not
   ship `.opencode/`, so the adapter cannot import OpenCode's plugin, and a new shared module
   under `.claude/hooks/` would change a protected surface and the OpenCode plugin, which must
   behave as today. The adapter carries its own copy of the marker grammar (OpenCode's `MARKER`
   regex, the `Move to` rule, the confinement rule and the payload mapping,
   `conductor-guard.js:34-84`), and a test feeds one patch corpus to both and asserts they hand
   the guard the same payload list, or both block. A divergence fails the suite instead of
   drifting.
5. **Who is a subagent.** A call is a subagent's when it carries `agent_type` or `agent_id`.
   `agent_type` must then be a non-empty string; a call with `agent_id` and no usable
   `agent_type` cannot be attributed to a role, so it is denied, as OpenCode blocks a session it
   cannot identify. A call with neither is the main session's and keeps no `agent_type`, which
   is what the guard reads as Case A (`pre-tool-use.mjs:228`).
6. **The installer line, keyed on the resolved project profile.** `installCodexHook` reports one
   more line when the project profile it is installing with is `lean`:
   `code-conductor: on Codex the lean profile's questions are blocks: Codex cannot ask, so
   Guards 1 and 3 deny as under strict, and Guard 2 denies an overwrite`. It keys on the
   resolved project profile that `deployProject` already receives, not on the literal pair of
   flags, so a re-install that keeps a recorded `lean` without passing `--profile` says the same.
   No line under `strict`, where nothing changes for Guards 1 and 3.
7. **Absolute patch paths are blocked**, as OpenCode's grammar blocks them, even when they point
   inside the project: the constraint asks for a strict grammar. Codex's format accepts absolute
   paths, so the deny reason tells the model to use a path relative to the working directory,
   and a re-issued patch passes. A relative path is resolved against the payload's `cwd` (Codex may run
   in a subdirectory) and must land inside the project root the adapter already derives from its
   own location (`ROOT`, `conductor-guard.mjs:16`). The payload the guard receives carries the
   resolved absolute path, so Guards 2 and 5 judge the real target.
8. **Unknown collaboration tools.** A tool is a collaboration tool when its name starts with the
   `collaboration` or `multi_agent_v1` prefix, or is one of the four bare names (`spawn_agent`,
   `send_message`, `followup_task`, `send_input`). A prefixed name outside the four (such as
   `multi_agent_v1wait_agent`, `multi_agent_v1resume_agent`, `multi_agent_v1close_agent` or
   `collaborationclose_agent`) is denied when the caller is a band role (`agent_type` maps to a role in the guard's band
   list), naming the tool; from the main session or a `codex:<name>` agent it passes on
   unchanged, as an unknown tool does today. The entry asks for the band-role denial only, and a
   blanket denial would take collaboration tools Codex adds later away from the main session.
9. **The live suite.** `[FEAT-091]` (#502) builds the live Codex suite and its CI job; it is
   not in the repository yet and needs a workflow change this item cannot make. This item lands
   the five rows as adapter tests over payloads in the shape the entry measured, kept in one
   fixture module the live suite can reuse, and records the rows as the cases `[FEAT-091]` must
   run. BUG-120 closes on the adapter tests and the fixture module; the wiki's Codex section says
   the live check is pending (Owner decisions, O1).

## Owner decisions

Decided by the owner on 2026-12-17. The text above is revised to them.

- **O1. Closing before the live suite: yes.** BUG-120 closes on the adapter tests and the shared
  fixture module (AC1 to AC5, AC16). Rows R1 to R5 are added to `[FEAT-091]`'s acceptance
  criteria, and the wiki's Codex section states that the live check is pending (AC17). The
  backlog amendment is a record, written by the records path, not by this item.
- **O2. Dispatch without a role.** `spawn_agent` with no `agent_type` is a valid Codex call and
  reaches the guard as `Agent` with `subagent_type: "codex:default"`. It is denied only when
  `agent_type` is present and is not a non-empty string. AC7 covers the main session dispatching
  without `agent_type`.
- **O3. Multi-agent v1 names.** `multi_agent_v1` is a collaboration prefix as `collaboration` is,
  and `send_input` maps to `SendMessage`, bare and prefixed. Codex 0.178.0 with `gpt-5.6-luna`
  sends `spawn_agent`, `multi_agent_v1send_input`, `multi_agent_v1wait_agent`,
  `multi_agent_v1resume_agent` and `multi_agent_v1close_agent`; AC3 and AC12 cover them.
- **O4. Absolute patch paths (Decision 7).** They stay blocked, with a reason that tells the
  model to use a path relative to the working directory. Codex's format accepts absolute paths;
  the earlier claim that it uses relative ones is dropped.
- **O5. Tool masks: out of scope.** `[FEAT-089]`'s acceptance criteria gain that a role without
  `Write` or `Edit` in its Claude Code tool list cannot patch any file, and a role with `Edit` but
  no `Write` cannot create one, with or without an envelope. That backlog amendment is a record,
  written by the records path.
- **O6. The rest stands as proposed:** `ask` as deny, no edit to `.codex/hooks.json`, and patch
  paths resolved against the payload's `cwd`.

## Behavior

### Main path

The adapter reads stdin and parses it as today. It then, in order:

1. **Identifies the caller** (Decision 5). Main session: no `agent_type` in the forwarded
   payload. Subagent: `agent_type` rewritten to `<role>` for `conductor-<role>`, else
   `codex:<agent_type>`; `agent_id` and `session_id` pass on unchanged, so Guard 6 keys the run on
   the root session as on Claude Code.
2. **Maps the tool** by `tool_name`:
   - `apply_patch`: `tool_input.command` is parsed (Decision 4). Each `*** Add File:` becomes
     `Write { file_path, content }` with the added lines as content; each `*** Update File:`
     becomes `Edit { file_path, old_string, new_string }` from its removed and added lines; each
     `*** Delete File:` becomes `Edit` with empty strings; an `*** Update File:` followed by
     `*** Move to:` adds a `Write` for the destination.
   - `spawn_agent`, `collaborationspawn_agent` or `multi_agent_v1spawn_agent`:
     `Agent { subagent_type, description, prompt }` from `tool_input.agent_type` (mapped as in
     step 1, or `codex:default` when absent), `task_name` and `message`.
   - `send_message`, `followup_task`, `send_input` and their `collaboration`- or
     `multi_agent_v1`-prefixed forms: `SendMessage`, with the call's own `tool_input` fields
     carried over.
   - any other prefixed collaboration tool: denied for a band role (Decision 8), else forwarded
     unchanged.
   - everything else, `Bash` included: forwarded with the original `tool_name` and `tool_input`,
     with only the caller's `agent_type` rewritten.
   Every other top-level payload field (`cwd`, `session_id`, `hook_event_name`, `agent_id`, …)
   is kept.
3. **Runs the guard once per mapped payload**, in patch order, with the same spawn, timeout and
   failure handling as today (`runGuard`, `outputFor`). The first payload whose answer is `deny`
   or `ask` stops the loop.
4. **Answers Codex.** A `deny` prints Claude's deny shape with the guard's reason (for a
   multi-file patch, prefixed with the file it is about). An `ask` prints the same deny shape
   with the guard's reason and the Codex line from Decision 1. When every payload passes, a
   single-payload call prints the guard's stdout byte for byte, as today, and a multi-file patch
   prints nothing.

The five rows then end as follows: R1 Guard 2 asks on the `Write`, answered as a deny;
R2 Guard 5 denies the `Write` of `src/evil.js` for role `docs`; R3 Guard 6 denies `Agent` from
`audit` during the run; R4 Guard 7 denies `Bash` for `docs`; R5 Guard 3 asks under `lean`,
answered as a deny.

The main session keeps its work: `Add File` on a new path, `Update File` on an existing file and
`spawn_agent` outside a run, with or without `agent_type`, all reach the guard as `Write` on a missing file, `Edit` and `Agent`
from Case A, and are allowed.

### Alternative paths

- **Multi-file patch, one file denied:** the whole patch is denied, and the reason names that
  file; files before it were only judged, never written, because Codex applies the patch only
  after the hook allows it.
- **`Move to`:** the source is judged as an `Edit`, the destination as a `Write`, so Guard 2
  blocks a move onto an existing file and Guard 5 checks both ends against a role's scope.
- **A subagent that is not a band agent** (`agent_type` such as `default` or `explorer`): sent as
  `codex:<name>`, so a host agent named `docs` is never taken for the `docs` role; Guards 5 and 7
  leave it alone, and Guard 6 denies its dispatch during a live run, as it does for any subagent
  on Claude Code.
- **Dispatch without a role:** `spawn_agent` with no `agent_type` in `tool_input` is a valid
  Codex call and reaches the guard as `Agent` with `subagent_type: "codex:default"`.
- **The `lean` profile, or `CC_GUARD3_WARN`:** each Guard 1 or 3 `ask` is a deny on Codex.
- **Install with `--project --codex` on a `lean` project:** the extra installer line of
  Decision 6 is printed after the hook lines; `.codex/hooks.json` is written exactly as today.
- **Upgrade from an earlier `--codex` install:** the adapter file is replaced, `.codex/hooks.json`
  is unchanged, and no re-trust line is printed.
- **Claude Code, OpenCode and Antigravity:** no file they load changes (the guard, the OpenCode
  plugin, the Antigravity adapter, `.claude/settings.json`), so they behave as today.

### Error cases

All fail closed with Claude's deny shape and exit 0, as the adapter does today:

- `apply_patch` whose `tool_input.command` is not a non-empty string, or that does not parse: a
  `***` line that is not an exact marker, a `Move to` that does not directly follow an
  `Update File`, or a patch that names no file: the rules OpenCode's grammar enforces today, no
  more and no fewer (Decision 4). The reason names the rule broken.
- A patch path that is absolute (the reason tells the model to use a path relative to the
  working directory), contains `\`, or resolves outside the project root; or a payload `cwd`
  that is missing or not a string when a patch needs resolving.
- A call with `agent_id` but no non-empty string `agent_type`, or with an `agent_type` that is
  present but not a non-empty string.
- `spawn_agent` whose `tool_input.agent_type` is present but not a non-empty string (an absent
  one is `codex:default`, see Alternative paths).
- An unknown collaboration tool called by a band role.
- Any guard run that fails (spawn error, timeout, signal, non-zero exit, output that is not a
  JSON object): as today, for whichever payload it was.

## Acceptance Criteria

- [ ] **AC1 (R1).** In `tests/hooks/codex-guard.test.js`, against a temporary project with the
  real guard, a main-session `apply_patch` with `*** Add File:` on an existing file gets a deny
  whose reason contains `FILE ALREADY EXISTS` and the Codex line of Decision 1, and the output
  contains no `"ask"`.
- [ ] **AC2 (R2).** With a band envelope installed for `docs` whose scope excludes `src/`, an
  `apply_patch` adding `src/evil.js` from `agent_type: "conductor-docs"` is denied with
  `BAND_SCOPE_VIOLATION`.
- [ ] **AC3 (R3).** With a live orchestrator run file, `collaborationspawn_agent` from
  `agent_type: "conductor-audit"` is denied with `ORCH_NESTED_DISPATCH`; the same holds for the
  bare `spawn_agent` (with and without `agent_type`), for `send_message` and `followup_task` in
  both forms, and for `send_input` bare and as `multi_agent_v1send_input`.
- [ ] **AC4 (R4).** A `Bash` call from `agent_type: "conductor-docs"` is denied with
  `ROLE_SHELL_DENIED`.
- [ ] **AC5 (R5).** With `{"profile":"lean"}` in `.claude/conductor.json`, `cat *.log` from the
  main session is denied, and the reason carries Guard 3's text and the Codex line. The same
  holds under `CC_GUARD3_WARN=1` with the strict profile.
- [ ] **AC6 (no `ask` reaches Codex).** For every row above and for a stub guard that answers
  `ask`, the adapter's stdout never contains `"permissionDecision":"ask"`.
- [ ] **AC7 (main session keeps working).** From the main session, `Add File` on a new path,
  `Update File` on an existing file, `Delete File`, and `spawn_agent` with no run file, are all
  allowed (empty or guard-verbatim stdout, no deny). `spawn_agent` with no `agent_type` in
  `tool_input` is allowed too and reaches the guard as `Agent` with
  `subagent_type: "codex:default"`; one whose `agent_type` is present but not a non-empty string
  is denied.
- [ ] **AC8 (multi-file patch).** A patch that adds a new file and then adds over an existing one
  is denied, naming the second file; a patch of two allowed files is allowed; a stub guard that
  records its stdin shows one guard run per file, in order, each with the resolved absolute
  `file_path`.
- [ ] **AC9 (fail closed on the patch).** Each malformed form in Error cases, an absolute path, a
  `\` path and a `../` path that leaves the project, is denied with a reason naming the rule
  (for the absolute path, telling the model to use a path relative to the working directory);
  a relative path is resolved against the payload's `cwd` when Codex runs in a subdirectory.
- [ ] **AC10 (grammar parity).** One corpus of patches (single and multi-file, `Move to`,
  `Delete File`, `End of File`, and each malformed form) run through the Codex adapter and the
  OpenCode plugin, each with a recording stub guard, hands the guard the same `tool_name` and
  `file_path` sequence, or blocks in both.
- [ ] **AC11 (identity).** `agent_type: "conductor-docs"` reaches the guard as `docs`;
  `agent_type: "docs"` reaches it as `codex:docs`; a call with `agent_id` and no `agent_type` is
  denied; a main-session call carries no `agent_type`; `session_id` and `agent_id` reach the
  guard unchanged.
- [ ] **AC12 (unknown collaboration tool).** `collaborationclose_agent`,
  `multi_agent_v1wait_agent`, `multi_agent_v1resume_agent` and `multi_agent_v1close_agent` from
  `conductor-audit` are each denied naming the tool; from the main session each is forwarded
  unchanged.
- [ ] **AC13 (`hooks.json` untouched).** `project-template/.codex/hooks.json` is unchanged by
  this item (its `PreToolUse` matcher stays `.*`), and an installer test that upgrades a project
  installed with the current template prints no line containing `asks for trust again`.
- [ ] **AC14 (installer line).** `--project --codex --profile lean` prints the Decision 6 line;
  `--project --codex` with `strict`, and `--project --opencode --profile lean` and
  `--project --antigravity --profile lean`, do not.
- [ ] **AC15 (other harnesses unchanged).** No change to `pre-tool-use.mjs`, the OpenCode plugin,
  the Antigravity adapter or `.claude/settings.json`; their existing suites pass unchanged.
- [ ] **AC16 (fixtures for the live suite).** The R1 to R5 payloads live in one fixture module
  under `tests/fixtures/`, in the shape the entry measured, used by AC1 to AC5.
- [ ] **AC17 (docs).** The wiki's Harness-Support Codex table states Guards 2, 5, 6 and 7 as
  enforced through the mapping (5 to 7 for a `conductor-<role>` subagent), `ask` as a block and
  `lean` as deny, `apply_patch` and the collaboration tools as mapped, and the `write_stdin`
  limit; Guards 1 and 4 stay "not reached". It states that the live check of the five rows in
  real Codex is pending (`[FEAT-091]`). README's harness table row for Codex (line 122) is
  updated to match. The README "Known limits" lines are not touched.
- [ ] **AC18.** `npm test` passes.

## Out of Scope

- The live Codex suite and its CI job (`[FEAT-091]`, a workflow change); this item supplies the
  fixtures and rows it should run (Decision 9).
- Guards 1 and 4 on shell reads, and Guard 3 for PowerShell on Codex (`[FEAT-090]`).
- Installing band agents for Codex (`[FEAT-089]`) and `cc-orchestrate` on Codex (`[FEAT-088]`):
  this item makes the guard enforce roles for any `conductor-<role>` subagent Codex runs, not
  ship those agents or start runs.
- Tool masks: a role's Claude Code tool list is not enforced on Codex patches here. The
  follow-up belongs to `[FEAT-089]` (Owner decisions, O5).
- Mapping or blocking other unknown tools (MCP, code mode's `exec`) beyond the collaboration
  namespace; they pass as today.
- Any change to the guard, the OpenCode plugin, the Antigravity adapter, `.codex/hooks.json` or
  the context adapter.
- The README "Known limits" line for BUG-120, `CHANGELOG.md`, `VERSION` and the backlog: records
  written at release.
- Windows and macOS live measurement (the entry measured Linux only); the adapter tests run on
  every CI leg.

## System Impact

- `project-template/.codex/hooks/conductor-guard.mjs` — the adapter: caller identity, tool
  mapping, patch grammar, one guard run per payload, `ask` to deny. Protected surface (hooks):
  the guard it calls is unchanged.
- `lib/installer/deploy.mjs` — `installCodexHook` takes the project profile and prints the lean
  line; `deployProject` passes it (`deploy.mjs:406-412`, `:449`). Protected surface (installer).
- `tests/hooks/codex-guard.test.js` — AC1 to AC12; `tests/fixtures/` gains the Codex payload
  module (AC16).
- `tests/hooks/opencode-guard.test.js` or a new test file — the parity corpus (AC10), driving
  the OpenCode plugin through its public hook, unchanged.
- `tests/installer/deploy.test.js` or `tests/installer/cli.test.js` — AC13 and AC14.
- `.github/wiki/pages/Harness-Support.md` (Codex section) and `README.md:122` — AC17;
  `tests/wiki/docs-site.test.js` is checked for assertions on that text.
- Reviewed, not changed: `project-template/.claude/hooks/pre-tool-use.mjs` (`DISPATCH`,
  Guards 2, 5, 6, 7, `budgetDecision`), `project-template/.opencode/plugin/conductor-guard.js`
  (`MARKER`, `confine`, `parsePatch`, `roleOf`), `project-template/.codex/hooks.json`.

### Files Requiring Full Read (deferred to /cc-plan)

- `project-template/.codex/hooks/conductor-guard.mjs` — lines 31-60 (`outputFor`, `main`) beyond
  the 30-line cap.
- `project-template/.opencode/plugin/conductor-guard.js` — `confine` and `parsePatch`
  (lines 34-100), the source of the copied grammar.
- `project-template/.claude/hooks/pre-tool-use.mjs` — `targetPath`, Guards 5 and 6
  (lines 200-300) and the output shape of `makeDecision`, to confirm what a mapped payload needs.
- `lib/installer/deploy.mjs` — `installCodexHook` and `deployProject` (lines 386-460).
- `tests/hooks/codex-guard.test.js` and `tests/hooks/opencode-guard.test.js` — their helpers,
  to reuse the temporary project and stub guard setup.

## Complexity Estimate

M — one adapter grows a parser and a mapping table and the installer gains one line, but the
guard is untouched and every behavior is pinned by payload-level tests against the real guard.
