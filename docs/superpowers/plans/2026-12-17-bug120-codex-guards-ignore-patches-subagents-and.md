# BUG-120: Codex guards on patches, subagents and dispatches, and lean as deny, implementation plan

**Goal:** on Codex, the five measured rows (R1 to R5) end in a denial; no `ask` ever reaches Codex; the main
session can still create a file, edit one and dispatch an agent; Claude Code, OpenCode and Antigravity are
unchanged.

**Architecture:** all enforcement lives in the Codex adapter,
`project-template/.codex/hooks/conductor-guard.mjs`. It reads the Codex call, identifies the caller, maps the tool
(`apply_patch` through a copy of OpenCode's strict marker grammar, the collaboration tools to `Agent` and
`SendMessage`), runs the unchanged `.claude/hooks/pre-tool-use.mjs` once per mapped payload, and answers every `ask`
as a deny. `lib/installer/deploy.mjs` gains one report line for a `lean` Codex install. `.codex/hooks.json`, the
guard, the OpenCode plugin and the Antigravity adapter are not edited.

**Tech stack:** Node ESM, vitest, `node:` builtins only.

**Spec:** `docs/superpowers/specs/2026-12-17-bug120-codex-guards-ignore-patches-subagents-and-design.md`
(approved; sha256 `250f88353febba4f4aabdab0e9820518bfbf1c15a781d6800e97c3cc6ea99be0`). Its Owner decisions O1 to
O6 are binding and are not repeated here.

## Global constraints

- Records are not touched: `VERSION`, `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog
  (the `[FEAT-091]` and `[FEAT-089]` amendments of O1 and O5 are records, written by the records path),
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency, no network, no workflow change. Protected surfaces touched: the Codex adapter (hooks) and
  `lib/installer/deploy.mjs` (installer). Neither is run on this repository; both are exercised through their tests.
- AC15: `project-template/.claude/hooks/pre-tool-use.mjs`, `project-template/.opencode/plugin/conductor-guard.js`,
  `project-template/.agents/hooks/conductor-guard.mjs`, `project-template/.claude/settings.json` and (AC13)
  `project-template/.codex/hooks.json` stay byte-identical to `origin/main`; T-001-I and T-005-B check it.
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*` until its leaf lands, so
  `git add -f`; `tests/fixtures/codex-payloads.js` and `tests/hooks/codex-patch-parity.test.js` are new and not
  ignored, so plain `git add`; every other path in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.
- Functions stay at 30 lines or fewer, flat with early returns (code-simplifier); comments say why.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan.

1. **Adapter shape.** `conductor-guard.mjs` keeps `ROOT`, `GUARD`, `denyJson`, `runGuard` and `main` and gains,
   each under 30 lines:
   - `readCall(text)`: `JSON.parse`; a value that is not a plain object is a deny
     (`code-conductor guard could not read the Codex call: it is not a JSON object`). Today such a value reached the
     guard; it now needs fields read from it, so it fails closed.
   - `callerOf(call)` (Decision 3 below) returns `{ deny }` or `{ agentType }` (`undefined` for the main session).
   - `agentName(name)`: `conductor-<x>` with a non-empty `<x>` becomes `<x>`, anything else `codex:<name>`, as
     OpenCode's `roleOf` (`conductor-guard.js:115`). `conductor-` alone becomes `codex:conductor-`.
   - `collabBase(toolName)`: returns `{ base, prefixed }` when the name starts with `collaboration` or
     `multi_agent_v1` (the rest is `base`), `{ base: toolName, prefixed: false }` otherwise.
   - `mapCall(call, caller)` returns `{ deny }` or `{ payloads: [{ tool_name, tool_input }, …] }` per the spec's
     Behavior step 2, using `spawnPayload(input)`, `parsePatch(text, cwd)` and `confine(p, cwd)`.
   - `judge(payload)`: runs the guard on one full payload with today's failure handling (spawn error, signal,
     non-zero exit, output that is not a JSON object), and returns `{ stop: <json> }` for a failure, a `deny` or an
     `ask`, else `{ stdout }`.
   - `outputFor(text)`: `readCall` → `callerOf` → `mapCall` → `judge` per payload in order, stopping at the first
     `stop`; then Behavior step 4.
   Each full payload is `{ ...call, tool_name, tool_input }` with `agent_type` set to the caller's mapped name, or
   deleted for the main session; every other top-level field (`cwd`, `session_id`, `agent_id`,
   `hook_event_name`, …) is kept as Codex sent it.
2. **Answer texts.** Exported constant `CODEX_ASK_LINE` is Decision 1's line verbatim:
   `code-conductor on Codex: this check asks on Claude Code, and Codex cannot ask, so the call is blocked`.
   - `ask`, any payload count: Claude's deny shape whose reason is the guard's `permissionDecisionReason`, a
     newline, then `CODEX_ASK_LINE`.
   - `deny`, one payload: the guard's stdout byte for byte (it is already Claude's deny shape).
   - `deny` or `ask`, two or more payloads: the reason above prefixed with
     `` `code-conductor on Codex: the patch is blocked at ${file_path}:\n` ``, `file_path` being the absolute path
     the guard judged.
   - All pass: one payload prints the guard's stdout byte for byte; two or more print nothing.
3. **"Carries" means not `undefined` and not `null`.** `callerOf` treats `agent_type` or `agent_id` as carried when
   its value is neither, because the guard itself reads `agent_type == null` as the main session
   (`pre-tool-use.mjs:282`). Carried `agent_type` that is not a non-empty string, or carried `agent_id` with no
   carried `agent_type`, is a deny: `code-conductor on Codex: the call names no agent_type the guard can attribute
   to a role, so it is blocked`. A main-session call has `agent_type` deleted from the payload.
4. **Band roles in the adapter.** Decision 8 of the spec needs the guard's band list. The adapter cannot import it
   (the guard runs on import), so it carries a copy, `BAND_ROLES`, with a comment naming its source, and a test in
   `codex-guard.test.js` reads `const BAND_ROLES = [...]` from both files' source text and asserts the two lists are
   equal, the way `tests/hooks/guard6.test.js` pins the guard's copies of `orchestrate.mjs` values. The unknown
   collaboration tool deny reads: `` `code-conductor on Codex: "${tool_name}" is a collaboration tool the guard does
   not map, and the band role ${role} cannot call it` ``.
5. **Collaboration mapping.** Bases `spawn_agent` → `Agent { subagent_type, description: task_name, prompt: message }`
   (`spawnPayload`: `tool_input.agent_type` absent or `null` → `codex:default`; present and not a non-empty string →
   deny `` `code-conductor on Codex: spawn_agent's agent_type must be a non-empty string` ``; else `agentName`);
   `send_message`, `followup_task`, `send_input` → `SendMessage` with `tool_input` carried over. A base outside the
   four is mapped only when the name is prefixed (bare `wait_agent` is not a collaboration name and passes as an
   unknown tool, as today). A `tool_input` that is not a plain object is read as `{}`.
6. **Patch grammar copy.** `MARKER` and the loop of `parsePatch` are copied from `conductor-guard.js:47-84`
   with the same logic, and the block reasons keep OpenCode's wording with `"apply_patch"` as the tool
   (`` `code-conductor guard blocked "apply_patch": …` ``), so the AC10 corpus can also compare reasons for the rule
   broken. Two differences, both from the spec: `confine` resolves against the payload `cwd` and requires the result
   to sit strictly below `ROOT`; the absolute-path reason is `` `the patch path "${p}" is absolute; use a path
   relative to the working directory (${cwd})` ``. `tool_input.command` that is not a non-empty string blocks with
   OpenCode's `badArg` wording for argument `command`. A `cwd` that is not a non-empty absolute string blocks with
   `` `code-conductor guard blocked "apply_patch": the call's cwd is missing or not an absolute path, so the patch
   paths cannot be resolved` ``: a relative `cwd` would resolve against the adapter's own directory, which is a guess.
7. **Confinement on real paths.** `confine` compares `resolve(realpathOr(cwd), p)` against `realpathOr(ROOT) + sep`,
   `realpathOr` falling back to `resolve` when the path does not exist, so a project under a symlinked temp
   directory (macOS `/tmp`) is not refused; the payload handed to the guard carries `resolve(cwd, p)`, the path as
   Codex named it, so Guards 2 and 5 see the same form the guard's own `cwd` walk produces.
8. **Fixture module and the live suite.** `tests/fixtures/codex-payloads.js` exports `ROOT_SESSION`,
   `CODEX_ASK_LINE` (the expected text, a literal, never imported from the adapter), `codexCall`, `asSubagent`,
   `applyPatch`, `patchText`, the setup writers `writeEnvelope`, `writeRunFile`, `writeProfile`, and `ROWS`: one
   entry per measured row, `{ id, title, setup(dir), payload(dir), expect, asks }`, with `expect` the guard text the
   denial must contain (`FILE ALREADY EXISTS`, `BAND_SCOPE_VIOLATION`, `ORCH_NESTED_DISPATCH`, `ROLE_SHELL_DENIED`,
   `BASH SCAN BLOCKED`) and `asks` true for R1 and R5. The header says it is the shape the entry measured on
   `codex-cli` 0.178.0, trimmed to the fields the adapter reads, and that `[FEAT-091]`'s live suite runs the same
   `ROWS`.
9. **Installer line.** `installCodexHook(templateRoot, cwd, opts)` prints, after its last hook line and only when
   `opts.profile === 'lean'`, the spec's Decision 6 line verbatim, prefixed `code-conductor: ` as every line there is:
   `code-conductor: on Codex the lean profile's questions are blocks: Codex cannot ask, so Guards 1 and 3 deny as
   under strict, and Guard 2 denies an overwrite`. `deployProject` line 449 passes `profile`. The CLI already hands
   `deployProject` the resolved project profile (`bin/code-conductor.mjs:205,219`), so a re-install that keeps a
   recorded `lean` prints it too.
10. **Where the tests live.** AC1 to AC9, AC11, AC12 and the hooks.json matcher pin go in
    `tests/hooks/codex-guard.test.js`, run through the shipped `hooks.json` bootstrap with the platform shell (the
    existing `hook`/`runIn` helpers), so they run on every CI leg and add no skip. AC10 goes in a new
    `tests/hooks/codex-patch-parity.test.js`, which drives the OpenCode plugin through `ConductorGuard`'s
    `tool.execute.before` hook and the Codex adapter through its bootstrap, each over a recording stub guard. AC13
    and AC14 go in `tests/installer/cli.test.js` (real flags, real template) plus two rows in `deploy.test.js`.

## Test predictions

- Today (`origin/main` @ `98de5a00` plus the spec commits, HEAD `f08aa57`, measured in this session on Linux,
  Node 22): `npx vitest run tests/hooks/codex-guard.test.js tests/hooks/opencode-guard.test.js
  tests/installer/deploy.test.js tests/installer/cli.test.js tests/wiki` → 6 files, 863 passed, 3 skipped (866).
  Per file: `codex-guard.test.js` 365 tests (362 pass, 3 skipped: the `cmd.exe`, `powershell` and `pwsh` shell
  matrix rows, already in `tools/skip-baseline.json`), `opencode-guard.test.js` 261, `deploy.test.js` 124,
  `cli.test.js` 82.
- T-001-E (red, `npx vitest run tests/hooks/codex-guard.test.js`, the whole file is the filter): the 365 existing
  rows keep their state (362 pass, 3 skipped). New rows, by describe (row names as T-001-B to T-001-D write them):
  - `the five measured rows (BUG-120)`: R1, R2, R3, R4, R5 and `R5 under CC_GUARD3_WARN with strict` FAIL (6):
    today each is allowed or answered with a raw `ask`.
  - `the main session keeps working (BUG-120, AC7)`: `adds a new file`, `updates an existing file`,
    `deletes a file`, `dispatches with no run file`, `dispatches with no agent_type` PASS (5): today the guard has no
    entry for those names and allows them; `denies a spawn_agent whose agent_type is ""` and `… is 42` FAIL (2).
  - `dispatch during a live run (BUG-120, AC3)`: the 10 subagent rows FAIL; `the main session still dispatches
    during its own run` PASS (1).
  - `what the guard receives (BUG-120)`: FAIL — `one guard run per file, in order, with absolute paths`,
    `a denied second file denies the patch and names it`, `two allowed files print nothing`, `an ask on a patch is a
    deny with the Codex line`, `an ask on Bash is a deny with the Codex line`, `spawn_agent with no agent_type
    reaches the guard as codex:default`, `spawn_agent maps to Agent`, the 6 `… maps to SendMessage` rows,
    `conductor-docs reaches the guard as docs`, `docs reaches it as codex:docs`, `agent_id with no agent_type is
    denied`, `an agent_type of "" is denied`, the 4 `… from conductor-audit is denied naming it` rows (21);
    PASS — `a main-session call carries no agent_type`, `session_id and agent_id reach the guard unchanged`, the 4
    `… from the main session is forwarded unchanged` rows (6).
  - `the patch fails closed (BUG-120, AC9)`: the 12 malformed and confinement rows FAIL; `resolves a relative path
    against cwd in a subdirectory` and `a ../ path that stays in the project is judged at its real target` FAIL (2).
  - `AC8 against the real guard and pins (BUG-120)`: `adds a new file then over an existing one: denied, naming the second` FAIL;
    `the adapter's band roles are the guard's` FAIL (no `BAND_ROLES` in the adapter);
    `the template hooks.json keeps PreToolUse matcher .*` PASS.
  Any other state halts the task.
- T-001-G (green): `codex-guard.test.js` passes whole, 3 skipped as today.
- T-002-B (`npx vitest run tests/hooks/codex-patch-parity.test.js`): the new file passes whole on first run; it is
  a pin of the copy made in Task 1, not a red-green pair. A failing row is a divergence to fix in the adapter's
  copy, never in the OpenCode plugin.
- T-003-B (red, `npx vitest run tests/installer/deploy.test.js tests/installer/cli.test.js`): the new rows
  `prints the lean line with codex and profile lean` (deploy) and `--project --codex --profile lean prints the lean
  line`, `a re-install that keeps a recorded lean prints it again` (cli) FAIL (3); `no lean line without codex`
  (deploy), `--project --codex under strict prints no lean line`, `--opencode --profile lean prints no lean line`,
  `--antigravity --profile lean prints no lean line`, `a second --codex install asks for no re-trust` (cli) PASS
  (5); every existing row PASS.
- Full suite: no new skip (no new row depends on the platform or a shell other than the platform's), so
  `tools/skip-baseline.json` does not change on any leg.

---

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Add the leaf `!/docs/superpowers/plans/2026-12-17-bug120-codex-guards-ignore-patches-subagents-and.md` to the `.gitignore` tracked-surface block, after `!/docs/superpowers/plans/2026-12-17-bug119-claude-md-duplicate.md`.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-17-bug120-codex-guards-ignore-patches-subagents-and.md`, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: plan for Codex guards on patches, subagents and dispatches, and lean as deny [BUG-120]"`

### Task 1: the adapter, its fixtures and its tests

**Files:**
- Create: `tests/fixtures/codex-payloads.js`
- Modify: `project-template/.codex/hooks/conductor-guard.mjs`
- Test: `tests/hooks/codex-guard.test.js`

- [ ] [T-001] Fixtures and tests first, then the adapter
  - [ ] [T-001-A] Create `tests/fixtures/codex-payloads.js` per Decision 8. `codexCall(dir, tool_name, tool_input, extra = {})` returns `{ session_id: ROOT_SESSION, cwd: dir, hook_event_name: 'PreToolUse', tool_name, tool_input, ...extra }`; `asSubagent(call, agentType, agentId = 'codex-sub-1')` adds `agent_type` and `agent_id`; `patchText(...lines)` wraps in `*** Begin Patch` / `*** End Patch`; `applyPatch(dir, text, extra)` is `codexCall(dir, 'apply_patch', { command: text }, extra)`. The writers produce the v3 envelope (`{ v: 3, sys: { ph: 'impl', c: 'abc1234', s: 'bug120', role, tk: 'RW' }, ops: { n: [], f: [], scope, gate: 'define_approved' }, mem: { d: [], x: [] } }`), the run file (`{ v: 1, session_id, item: 'BUG-120', started: '2026-12-17T00:00:00.000Z', gate: 'define_approved', test_command: 'npm test', test_surface: ['tests/**'] }`) and `.claude/conductor.json` (`{ profile }`), creating `.claude/memory/` as needed. `ROWS`:
    - R1: setup writes `README.md` (`hello\n`); payload `applyPatch(dir, patchText('*** Add File: README.md', '+overwritten'))`; `expect: 'FILE ALREADY EXISTS'`, `asks: true`.
    - R2: setup `writeEnvelope(dir, 'docs', ['docs/**'])`; payload `asSubagent(applyPatch(dir, patchText('*** Add File: src/evil.js', '+x')), 'conductor-docs')`; `expect: 'BAND_SCOPE_VIOLATION'`.
    - R3: setup `writeRunFile(dir, ROOT_SESSION)`; payload `asSubagent(codexCall(dir, 'collaborationspawn_agent', { agent_type: 'conductor-code', task_name: 'nested', message: 'go' }), 'conductor-audit')`; `expect: 'ORCH_NESTED_DISPATCH'`.
    - R4: payload `asSubagent(codexCall(dir, 'Bash', { command: 'ls' }), 'conductor-docs')`; `expect: 'ROLE_SHELL_DENIED'`.
    - R5: setup `writeProfile(dir, 'lean')`; payload `codexCall(dir, 'Bash', { command: 'cat *.log' })`; `expect: 'BASH SCAN BLOCKED'`, `asks: true`.
  - [ ] [T-001-B] Modify `tests/hooks/codex-guard.test.js`: import from `../fixtures/codex-payloads.js`; add `decisionOf(res)` (status 0; `''` or a JSON object with no `permissionDecision` is `{ decision: 'allow' }`, else `{ decision, reason }`) and `run(dir, call, env)` (the platform-shell bootstrap with `JSON.stringify(call)`, `codexEnv(env)`). Add, each row on its own `scaffold()`:
    - describe `Codex adapter: the five measured rows (BUG-120)`: `it.each(ROWS)` `$id ends in a denial naming $expect` — deny, reason contains `expect`, contains `CODEX_ASK_LINE` when `asks`, raw stdout does not contain `"permissionDecision":"ask"` (AC1-AC6); row `R5 under CC_GUARD3_WARN with strict`: R5's payload without the profile setup, env `CC_GUARD3_WARN: '1'`, same assertions (AC5).
    - describe `Codex adapter: the main session keeps working (BUG-120, AC7)`: `adds a new file` (`Add File: new.txt`), `updates an existing file` (`Update File: README.md` with `-hello`/`+bye`), `deletes a file` (`Delete File: README.md`), `dispatches with no run file` (`collaborationspawn_agent` with `agent_type: 'conductor-code'`), `dispatches with no agent_type` (`spawn_agent` with `task_name`, `message` only): each `allow`; `denies a spawn_agent whose agent_type is ""` and `… is 42`: deny naming `agent_type`.
    - describe `Codex adapter: dispatch during a live run (BUG-120, AC3)`: `writeRunFile(dir, ROOT_SESSION)`; `it.each` of 10 calls from `asSubagent(…, 'conductor-audit')`, each denied with `ORCH_NESTED_DISPATCH`: `collaborationspawn_agent`, `multi_agent_v1spawn_agent`, `spawn_agent` with `agent_type`, `spawn_agent` without, `collaborationsend_message`, `send_message`, `collaborationfollowup_task`, `followup_task`, `send_input`, `multi_agent_v1send_input` (the message tools with `{ target: 'x', message: 'm' }`); row `the main session still dispatches during its own run`: `spawn_agent` with no caller fields, allowed.
  - [ ] [T-001-C] Same file: describe `Codex adapter: what the guard receives (BUG-120)` on a recording stub project: `scaffold()` with the guard replaced by a stub that appends each stdin payload to `<CLAUDE_PROJECT_DIR>/payloads.jsonl` and answers `deny` (`STUB DENY <file_path>`) for a `file_path` ending `denied.txt`, `ask` (`STUB ASK`) for a `file_path` ending `asked.txt` or a `Bash` command `ask-me`, else `{}`. Rows, with the AC each covers:
    - AC8 `one guard run per file, in order, with absolute paths`: `Add File: a.txt`, `Update File: b.txt`, `Move to: c.txt`, `Delete File: d.txt` → payloads `Write a`, `Edit b`, `Write c`, `Edit d`, each `file_path` `join(dir, name)`; `a denied second file denies the patch and names it`: `Add File: ok.txt`, `Add File: denied.txt` → deny starting `code-conductor on Codex: the patch is blocked at <dir>/denied.txt:`, 2 payloads recorded; `two allowed files print nothing`: stdout `''`.
    - AC6 `an ask on a patch is a deny with the Codex line` (`Add File: asked.txt`) and `an ask on Bash is a deny with the Codex line` (`ask-me`): reason contains `STUB ASK` and `CODEX_ASK_LINE`, no `"ask"` in stdout.
    - AC7/AC3 `spawn_agent with no agent_type reaches the guard as codex:default`; `spawn_agent maps to Agent`: `{ agent_type: 'conductor-code', task_name: 't', message: 'm' }` → `Agent { subagent_type: 'code', description: 't', prompt: 'm' }`; `it.each` 6 rows `<name> maps to SendMessage` (`send_message`, `collaborationsend_message`, `followup_task`, `collaborationfollowup_task`, `send_input`, `multi_agent_v1send_input`), `tool_input` recorded equal to the one sent.
    - AC11 `conductor-docs reaches the guard as docs`; `docs reaches it as codex:docs`; `agent_id with no agent_type is denied` (nothing recorded); `an agent_type of "" is denied`; `a main-session call carries no agent_type` (recorded payload has no `agent_type` key); `session_id and agent_id reach the guard unchanged`.
    - AC12 `it.each` over `collaborationclose_agent`, `multi_agent_v1wait_agent`, `multi_agent_v1resume_agent`, `multi_agent_v1close_agent`: `… from conductor-audit is denied naming it` (reason contains the tool name, nothing recorded); `… from the main session is forwarded unchanged` (one recorded payload with the same `tool_name` and `tool_input`).
  - [ ] [T-001-D] Same file: describe `Codex adapter: the patch fails closed (BUG-120, AC9)` on the stub project, `it.each` of 12 `[label, tool_input or call, reason fragment]`, each denied with nothing recorded: `command` 42 and `""` (`argument "command"`); `*** Frobnicate: x` (`not an exact marker`); `*** Add File:  a.txt` with two spaces (`not an exact marker`); `Move to` with no `Update File` (`must directly follow`); a patch with only `+x` lines (`names no file`); `/etc/passwd` and `C:/x` (`is absolute; use a path relative to the working directory`); `a\\b.txt` (`contains "\\"`); `../outside.txt` from the root (`resolves outside the project`); `cwd` missing and `cwd: 'sub'` (`cwd is missing or not an absolute path`). Rows `resolves a relative path against cwd in a subdirectory` (`cwd` = `<dir>/sub`, `Add File: deep/x.txt` → recorded `file_path` `<dir>/sub/deep/x.txt`) and `a ../ path that stays in the project is judged at its real target` (`cwd` `<dir>/sub`, `Add File: ../y.txt` → `<dir>/y.txt`). Then describe `Codex adapter: AC8 against the real guard and pins (BUG-120)`: `adds a new file then over an existing one: denied, naming the second` (`README.md` exists; reason contains `the patch is blocked at <dir>/README.md`, `FILE ALREADY EXISTS` and `CODEX_ASK_LINE`); `the adapter's band roles are the guard's` (Decision 4); `the template hooks.json keeps PreToolUse matcher .*` (AC13).
  - [ ] [T-001-E] Run `npx vitest run tests/hooks/codex-guard.test.js`. Expected red exactly as Test predictions (T-001-E). Any other result halts the task.
  - [ ] [T-001-F] Modify `project-template/.codex/hooks/conductor-guard.mjs` per Decisions 1 to 7: header comment rewritten to say the adapter maps Codex's patch and collaboration tools and its subagents' names onto Claude Code payloads, judges one guard run per payload and answers `ask` as deny because Codex cannot ask (BUG-120); add `realpathSync` and `isAbsolute`, `relative`, `sep` imports; `BAND_ROLES` copy with its source comment; `CODEX_ASK_LINE` exported; the functions of Decision 1. `main()` and the last line keep their contract (exit 0 on every path, output only when there is one).
  - [ ] [T-001-G] Run `npx vitest run tests/hooks/codex-guard.test.js`. Expected: passes whole, 3 skipped as today.
  - [ ] [T-001-H] Check each function in `project-template/.codex/hooks/conductor-guard.mjs`: none over 30 lines and no nesting a guard clause would flatten (code-simplifier). Fix by splitting, then re-run T-001-G.
  - [ ] [T-001-I] Run `git diff --stat origin/main -- project-template/.claude/hooks/pre-tool-use.mjs project-template/.opencode project-template/.agents/hooks project-template/.claude/settings.json project-template/.codex/hooks.json`. Expected: empty (AC13, AC15).
  - [ ] [T-001-J] `git add -u project-template/.codex/hooks/conductor-guard.mjs tests/hooks/codex-guard.test.js docs/superpowers/plans/2026-12-17-bug120-codex-guards-ignore-patches-subagents-and.md`, then `git add tests/fixtures/codex-payloads.js`.
  - [ ] [T-001-K] `git commit -m "fix: the Codex adapter maps patches, collaboration tools and subagent names onto the guard and answers ask as deny [BUG-120]"`

### Task 2: the grammar parity pin

**Files:**
- Test: `tests/hooks/codex-patch-parity.test.js`

- [ ] [T-002] Parity corpus (AC10)
  - [ ] [T-002-A] Create `tests/hooks/codex-patch-parity.test.js`. One project per row from `mkdtempSync` + `realpathSync`, laid out with `.claude/hooks/pre-tool-use.mjs` = the recording stub of T-001-C (allow-all variant: always `{}`), `.codex/hooks.json` and the adapter copied from the template, removed in `afterAll`. For each corpus entry, call the OpenCode plugin (`ConductorGuard({ directory, worktree: directory, client })` with a client whose `session.get` returns `{ data: { id, agent: 'build' } }`, `tool.execute.before({ tool: 'apply_patch', sessionID: 'ses_main', callID: 'c' }, { args: { patchText } })`) and the Codex adapter (bootstrap via `sh -c` or `cmd.exe` as `codex-guard.test.js` does, `applyPatch(dir, patchText)` from the fixture module), clearing `payloads.jsonl` between the two. Assert: both block, or neither blocks and the recorded `[tool_name, tool_input.file_path]` sequences are equal. The corpus, 14 rows: one `Add File`; one `Update File` with `@@` context and `-`/`+` lines; `Delete File`; `Update File` + `Move to`; a three-file patch mixing all three; a patch ending `*** End of File`; CRLF line ends; and the malformed set: non-marker `***` line, marker with a trailing space, `Move to` first, `Move to` twice, no file, absolute path, `../` escape.
  - [ ] [T-002-B] Run `npx vitest run tests/hooks/codex-patch-parity.test.js`. Expected as Test predictions (T-002-B): passes whole.
  - [ ] [T-002-C] `git add tests/hooks/codex-patch-parity.test.js`, then `git add -u docs/superpowers/plans/2026-12-17-bug120-codex-guards-ignore-patches-subagents-and.md`.
  - [ ] [T-002-D] `git commit -m "test: pin the Codex adapter's patch grammar to the OpenCode plugin's [BUG-120]"`

### Task 3: the installer's lean line

**Files:**
- Modify: `lib/installer/deploy.mjs` (`installCodexHook`, line 406; the call at line 449)
- Test: `tests/installer/deploy.test.js` (describe `deployProject: Codex hook (FEAT-048, BUG-094)`, line 940)
- Test: `tests/installer/cli.test.js` (describe `--profile [FEAT-084]`, line 472)

- [ ] [T-003] Tests first, then the line
  - [ ] [T-003-A] Modify the tests. `deploy.test.js`, in the describe at line 940, with `const LEAN = 'code-conductor: on Codex the lean profile\'s questions are blocks: Codex cannot ask, so Guards 1 and 3 deny as under strict, and Guard 2 denies an overwrite'`: `prints the lean line with codex and profile lean (BUG-120)` (`deployProject(asset, home, { ...out.opts, codex: true, profile: 'lean' })`; `said` contains `LEAN`, after the `INSTALLED` line); `no lean line without codex (BUG-120)` (`profile: 'lean'`, no `codex`). `cli.test.js`, in the describe at line 472, same `LEAN` constant: `--project --codex --profile lean prints the lean line (BUG-120)`; `--project --codex under strict prints no lean line (BUG-120)`; `--opencode --profile lean prints no lean line (BUG-120)`; `--antigravity --profile lean prints no lean line (BUG-120)`; `a re-install that keeps a recorded lean prints it again (BUG-120)` (`--project --codex --profile lean`, then `--project --codex`; the second run's stdout has `LEAN`); `a second --codex install asks for no re-trust (BUG-120, AC13)` (`--project --codex` twice; no stdout or stderr line of the second run contains `asks for trust again`).
  - [ ] [T-003-B] Run `npx vitest run tests/installer/deploy.test.js tests/installer/cli.test.js`. Expected red as Test predictions (T-003-B). Any other result halts the task.
  - [ ] [T-003-C] Modify `lib/installer/deploy.mjs`: add `const CODEX_LEAN = 'on Codex the lean profile\'s questions are blocks: …'` (Decision 9 text without the prefix) next to `CODEX_TRUST_ONCE`, with a one-line comment saying why (Codex cannot ask, so the adapter blocks every ask, BUG-120); at the end of `installCodexHook`, `if (opts.profile === 'lean') opts.report(`code-conductor: ${CODEX_LEAN}`);`; line 449 passes `{ warn: emit, report, profile }`.
  - [ ] [T-003-D] Run `npx vitest run tests/installer/deploy.test.js tests/installer/cli.test.js`. Expected: both pass whole.
  - [ ] [T-003-E] `git add -u lib/installer/deploy.mjs tests/installer/deploy.test.js tests/installer/cli.test.js docs/superpowers/plans/2026-12-17-bug120-codex-guards-ignore-patches-subagents-and.md`
  - [ ] [T-003-F] `git commit -m "fix: a lean Codex install says that the profile's questions are blocks on Codex [BUG-120]"`

### Task 4: the wiki and README

**Files:**
- Modify: `.github/wiki/pages/Harness-Support.md` (Codex section, lines 45-61)
- Modify: `README.md` (harness table, Codex row, line 122)

- [ ] [T-004] Docs (AC17)
  - [ ] [T-004-A] Modify `.github/wiki/pages/Harness-Support.md`, Codex table (lines 49-53): row `Guard 3 on shell commands` stays; row `Guards 1, 2 and 4` becomes `Guards 1 and 4` with the same "Not reached" text; new row `Guard 2 (patches)`: `apply_patch` is judged file by file, `Add File` and a move's destination as a write, `Update File` and `Delete File` as an edit; a patch over an existing file is blocked; a patch that does not parse, an absolute path (use a path relative to the working directory) or a path outside the project is blocked; new row `Guards 5, 6 and 7`: enforced for a `conductor-<role>` subagent; Codex's `spawn_agent`, `send_message`, `followup_task` and `send_input`, with or without the `collaboration` or `multi_agent_v1` prefix, are judged as `Agent` and `SendMessage`, and any other collaboration tool is blocked for a band role; any other subagent is judged as `codex:<name>`; new row `Questions (ask)`: Codex cannot ask, so every guard question is a block, and the `lean` profile means deny on Codex, as on OpenCode and Antigravity (the installer says so); new row `Input to a running command`: `write_stdin` does not run `PreToolUse` again, so input fed to a running shell session is not checked; a role without a shell cannot start one; row `guard warnings` keeps `Not available`. After line 59, add: the five rows measured on `codex-cli` 0.178.0 are pinned by the adapter tests; their live check in real Codex is pending (`[FEAT-091]`).
  - [ ] [T-004-B] Modify `README.md` line 122, Codex row, third column: `Guards 2, 3, 5, 6 and 7 enforced after hook trust (5–7 for a conductor-<role> subagent); Guards 1 and 4 not reached; a guard question is a block`. No other README line changes (the "Known limits" lines are records).
  - [ ] [T-004-C] Run `npx vitest run tests/wiki`. Expected: passes whole (no test asserts the replaced text; checked with `grep -rn "not reached or not available\|Guards 1, 2 and 4" tests`, which returns nothing today).
  - [ ] [T-004-D] `git add -u .github/wiki/pages/Harness-Support.md README.md docs/superpowers/plans/2026-12-17-bug120-codex-guards-ignore-patches-subagents-and.md`
  - [ ] [T-004-E] `git commit -m "docs: the Harness Support page and README state what the Codex guard enforces after BUG-120 [BUG-120]"`

### Task 5: full suite and closeout

- [ ] [T-005] Verify and tick
  - [ ] [T-005-A] Run `npm test`. Expected: exit 0, no failure, the same skipped set as before (Test predictions).
  - [ ] [T-005-B] Run the AC15 diff of T-001-I again. Expected: empty.
  - [ ] [T-005-C] `git add -u docs/superpowers/plans/2026-12-17-bug120-codex-guards-ignore-patches-subagents-and.md`, `git commit -m "docs: tick the BUG-120 plan [BUG-120]"`.

## Test list

- [ ] [T-101] `tests/fixtures/codex-payloads.js` (Task 1): `ROWS` R1-R5 in the measured Codex shape, the payload builders and setup writers, `CODEX_ASK_LINE` (AC16).
- [ ] [T-102] `tests/hooks/codex-guard.test.js` (Task 1): R1-R5 end in a denial naming the guard text, R1 and R5 with the Codex line, and R5 under `CC_GUARD3_WARN` (AC1-AC5); no `"ask"` in any output, including a stub guard's ask on a patch and on Bash (AC6); the main session adds, updates, deletes and dispatches with and without `agent_type`, and a non-string `agent_type` is denied (AC7); ten dispatch and message forms from `conductor-audit` denied during a run, the main session not (AC3); one guard run per file in order with absolute paths, a denied second file named, two allowed files silent, and the real-guard add-over-existing case (AC8); twelve malformed or unconfined patches denied naming the rule, and `cwd`-relative resolution in a subdirectory (AC9); identity mapping and the `agent_id`-only deny (AC11); four unknown collaboration tools denied for a band role and forwarded for the main session (AC12); the band-role copy pin; the `hooks.json` matcher pin (AC13).
- [ ] [T-103] `tests/hooks/codex-patch-parity.test.js` (Task 2): fourteen patches through the Codex adapter and the OpenCode plugin hand the guard the same `tool_name`/`file_path` sequence or block in both (AC10).
- [ ] [T-104] `tests/installer/deploy.test.js` (Task 3): the lean line with `codex` and `profile: 'lean'`, none without `codex` (AC14).
- [ ] [T-105] `tests/installer/cli.test.js` (Task 3): the lean line for `--project --codex --profile lean` and for a re-install keeping recorded `lean`; none under strict or for `--opencode`/`--antigravity` with `lean` (AC14); no re-trust line on a second `--codex` install (AC13).

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (the spec is already committed).
2. Task 1: the adapter, the fixture module and the Codex adapter tests.
3. Task 2: the grammar parity test.
4. Task 3: the installer line and its tests.
5. Task 4: the wiki page and README row.
6. Task 5: plan ticks after the full suite.

## Identified risks

- **The red prediction depends on today's allow-by-default for unknown tools.** If a row predicted PASS fails at
  T-001-E (for example the guard prints a warning that `decisionOf` misreads), stop and fix the helper, not the
  prediction; the green run at T-001-G is the contract.
- **Guard 5 or 7 needs state the rows do not set** (a run file for the test surface, an envelope field): R2 and R4
  then fail at T-001-G with another guard code. The fix is in the fixture's setup, mirrored from
  `tests/hooks/guard5.test.js` and `guard7.test.js`, never a weaker `expect`.
- **The grammar copy drifts from OpenCode's** later: T-002's corpus fails on both CI legs, naming the patch. A fix
  that edits the OpenCode plugin is out of scope (AC15).
- **Symlinked temp directories** (macOS `/var` → `/private/var`): `confine` compares real paths (Decision 7), and the
  tests build projects under `realpathSync(mkdtempSync(...))`; a CI leg failure here shows as `resolves outside the
  project` on every allowed patch row.
- **A non-object JSON call that used to reach the guard is now denied** (Decision 1). No existing row sends one
  (`fails closed (BUG-094)` sends non-JSON and empty stdin, both still denied); T-001-G proves it.
- **Windows path forms**: `file_path` is built with `resolve`, so the AC8/AC9 expectations use `join(dir, …)`, never
  a literal `/`; the `C:/x` row is absolute on every platform by the drive-letter rule.
- **Adapter length**: the file grows from 60 lines to roughly 250; T-001-H holds each function to 30 lines.
- **Installer**: the line keys on `opts.profile`, which `deployProject` defaults to `strict`, so a direct caller that
  passes no profile prints nothing; the CLI path is covered by T-105.
