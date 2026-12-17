# FEAT-089: Band agents installed on Codex, with a read-only allowance for roles without a shell, implementation plan

**Goal:** `--project --codex` installs the 13 band agents as Codex agents; the six dispatching skills spawn them by
name with `fork_turns: "none"`; on Codex Guard 7 holds every conductor role to its Claude Code tool list, deny by
default, with one bounded plain read of one project file as the only shell call a role without a shell may make;
the scripts those dispatches run start their children through one helper that works in Codex's default sandbox; and
Claude Code, OpenCode and Antigravity are unchanged.

**Architecture:** four pieces, in this order. (1) `scripts/child-process.mjs` exports `runChild`, which runs a child
with private temporary files as its stdin, stdout and stderr, and `orchestrate.mjs`, `release.mjs`, `docs-sync.mjs`
and `ticket.mjs` start every child through it. (2) The guard (`.claude/hooks/pre-tool-use.mjs`, kept byte-identical
with `project-template/.claude/hooks/pre-tool-use.mjs`) gains, behind `conductor_shell` and a conductor role's
`agent_type`, a tool mask that runs before every other guard and a Codex branch of Guard 7 that grants the read
allowance; the Codex adapter widens its collaboration-tool denial to the 13 roles. (3) `lib/installer/harness-commands.mjs`
renders `project-template/.codex/agents/conductor-<role>.toml`, rewrites the eight dispatches, and `deploy.mjs` copies
the renders with `--codex`. (4) The wiki and README say so.

**Tech stack:** Node ESM, vitest, `node:` builtins only.

**Spec:** `docs/superpowers/specs/2026-12-17-feat089-band-agents-installed-on-codex-with-a-read-only-design.md`
(approved by the owner; sha256 `a1953d9ef92993e3bb02ca8cf7c68da711249ddd1cee97c5f1358d4f4169e4c9`). Its Decisions 1
to 12 and Owner decisions O1 to O10 are binding and are not repeated here.

## Owner decisions on this plan

The plan was approved by the owner with these changes, which the sections below carry:

- **Accepted risks.** The three residual risks of the allowance adversarial review (its section below) are accepted.
- **Dispatch task name.** `dispatchEntry` lowercases the description before replacing spaces (Decision 9), so the
  ux dispatch's `task_name` is `ux_constraints`; Codex rejects `UX_constraints`, and since the dispatch forbids a
  retry, `cc-spec`'s ux step would never run. T-003-A's eight dispatch rows also assert that `task_name` matches
  `/^[a-z0-9_]+$/`; no row count changes.
- **`maxBuffer` note.** Decision 1 no longer says no caller passes `maxBuffer`; six call sites do. It says the limit
  caps what the helper returns, not what the child writes to disk. No behavior change.
- Everything else stands as written.

## Global constraints

- Records are not touched: `VERSION`, the `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines. The `[FEAT-091]` and `[FEAT-088]` acceptance-criteria
  amendments of O1 and O6 are backlog records, written at release.
- No new dependency, no network, no workflow change. Protected surfaces touched: the guard and the Codex adapter
  (hooks), `harness-commands.mjs` and `deploy.mjs` (installer). Neither hook nor the installer is run on this
  repository; each is exercised through its tests. `harness-commands.mjs --write` is the render generator, not the
  installer, and is how every render under `project-template/` is produced.
- `tools/skip-baseline.json` changes in its `ci-windows-node24` key only: eight new tests skip on Windows (the
  POSIX-only rows named in Test predictions). `ci-node20` and `ci-node24` do not change.
- Byte-identical to `origin/main`, checked in T-005-B: `project-template/.claude/settings.json`,
  `project-template/.codex/hooks.json`, `project-template/.opencode/`, `project-template/.agents/hooks/`,
  `project-template/.agents/plugins/`, `project-template/.claude/agents/`, `scripts/security-scan.mjs`,
  `tests/hooks/guard5.test.js`, `tests/hooks/guard6.test.js`, `tests/hooks/opencode-guard.test.js`,
  `tests/hooks/antigravity-guard.test.js`, `tests/fixtures/guard3-reference.sh`. The two guard copies stay
  byte-identical to each other (T-002-H, T-005-B).
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*` until its leaf lands, so
  `git add -f`; `scripts/child-process.mjs`, `tests/scripts/child-process.test.js` and the 13 files under
  `project-template/.codex/agents/` are new and not ignored, so plain `git add`; every other path in this plan is
  tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows. The plan text is approved by
  hash: a build ticks boxes only.
- Functions stay at 30 lines or fewer, flat with early returns (code-simplifier); comments say why.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan.

1. **The helper (Decision 12).** `scripts/child-process.mjs`, `node:` builtins only:
   - `export function runChild(file, args = [], options = {})` takes `input`, `encoding` and `maxBuffer`
     (default `1024 * 1024`, `spawnSync`'s) out of `options`, passes the rest (`cwd`, `env`, `timeout`,
     `windowsHide`, `windowsVerbatimArguments`) to `spawnSync` with `shell: false` and `stdio` set to three
     descriptors. The directory is `mkdtempSync(join(tmpdir(), 'cc-child-'))` (Node creates it `0700`). In it,
     `stdin` is written with `writeFileSync(path, input ?? '', { flag: 'wx', mode: 0o600 })` and opened `'r'`;
     `stdout` and `stderr` are opened `'wx+'` with mode `0o600`.
   - When the directory or a file cannot be made: close what was opened, remove the directory, return
     `{ status: null, signal: null, stdout: '', stderr: '', error }` without starting the child.
   - After `spawnSync` returns, each output is read from its descriptor from position 0, at most `maxBuffer` bytes
     (`fstatSync(fd).size`, then `readSync` in a loop until the buffer is full). Decoded with `encoding` when it is
     set and not `'buffer'`, else returned as the `Buffer`. When either output's size is over `maxBuffer`, and
     `spawnSync` reported no error of its own, the result is `status: null`, `signal: 'SIGTERM'` and an `error` built
     like `spawnSync`'s: message `spawnSync <file> ENOBUFS`, `code` `'ENOBUFS'`, `syscall` `spawnSync <file>`, `path`
     `file`, `spawnargs` `args`. Otherwise `status`, `signal` and `error` are `spawnSync`'s own, so `ETIMEDOUT` and
     `ENOENT` reach the caller unchanged. The result has exactly `status`, `signal`, `stdout`, `stderr` and `error`.
   - A `finally` closes the three descriptors and calls `removePrivateDir(dir)`:
     `try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* O9 */ }`, with a comment saying
     a leftover `0700` directory costs less than losing the child's result.
   - Function split: `runChild`, `openStreams(dir, input, fds)`, `readOutput(fd, maxBuffer)`,
     `collect(result, fds, opts)`, `enobufs(file, args)`, `notStarted(error)`, `closeAll(fds)`, `removePrivateDir(dir)`.
     A header comment names openai/codex#64509 and says every harness takes this one path.
   - One measured difference from `spawnSync`, recorded so no test predicts the pipe shape: for a binary that does
     not start, piped `spawnSync` returns `stdout` and `stderr` `undefined`, the helper returns the files' empty
     contents (`''`, or an empty `Buffer`). Every caller reads `error` or `status` first (`ticket.mjs:71-73`,
     `release.mjs:627`, `orchestrate.mjs` `runScript`'s `JSON.parse` inside a `try`, `gitValue`'s `status === 0 &&`),
     and T-001-F re-reads each call site to confirm it.
   - A second difference, for an output past `maxBuffer`: piped `spawnSync` kills the child with `SIGTERM` when a pipe
     fills, but with files the child runs to its end and writes its whole output to the private file; the helper
     then reports `signal: 'SIGTERM'` only to keep `spawnSync`'s ENOBUFS shape. That signal is synthetic, never a
     real kill, and the header comment of `enobufs` says so. Callers do pass `maxBuffer` (`orchestrate.mjs:780` and
     `:856`, `release.mjs:37` and `:626`, `docs-sync.mjs:32`, `ticket.mjs:30`); the limit caps what the helper returns,
     not what the child writes to its private file on disk.
2. **The callers.** Each file drops `import { spawnSync } from 'node:child_process';` and gains
   `import { runChild } from './child-process.mjs';`; every `spawnSync(` call becomes `runChild(` with the same
   arguments: `orchestrate.mjs:574, 655, 780, 856, 883, 1198, 1677`, `release.mjs:37, 626`, `docs-sync.mjs:32`,
   `ticket.mjs:70`. `release.mjs:626`'s explicit `shell: false` stays (the helper forces it anyway). `baseScan`'s
   `git show` (`:1198`) passes no `encoding`, so it gets a `Buffer`, as today. `scripts/security-scan.mjs` is not
   touched (O2).
3. **Guard: the role table.** After `ROLE_SHELL_ROLES` (`pre-tool-use.mjs:358`):
   ```js
   // FEAT-089: each conductor role's Claude Code tools: line. On Codex an agent file cannot limit its own tools,
   // so the guard enforces this list there. tests/hooks/guard7.test.js pins it to project-template/.claude/agents/.
   const CONDUCTOR_ROLE_TOOLS = {
     'analyst': ['Read', 'Grep', 'Glob', 'Write', 'Edit'],
     …one line per role, in file-name order, in exactly this shape…
   };
   ```
   Thirteen lines, `'<role>': [<the source's tools, in its order, single-quoted>],`, from `analyst` to `ux`.
   `const codexRole = (payload) => (conductorShell(payload) && typeof payload.agent_type === 'string' &&
   Object.hasOwn(CONDUCTOR_ROLE_TOOLS, payload.agent_type) ? payload.agent_type : null);` is the one test for
   "a conductor role on Codex"; `Object.hasOwn` keeps `__proto__` or `constructor` from passing as a role.
4. **Guard: the tool mask (Decision 5, O3).**
   ```js
   const MASK_NEEDS = { Read: ['Read'], Write: ['Write'], Edit: ['Edit', 'Write'], Agent: ['Agent'], SendMessage: ['Agent'] };
   const MASK_ACTS = { Read: 'read a file', Write: 'create a file', Edit: 'edit a file', Agent: 'dispatch an agent', SendMessage: 'message an agent' };
   ```
   `guard7ToolMask(input, payload)`: no `codexRole`, or `tool_name` `Bash`, returns `null` (Bash is Guard 7's).
   Otherwise `maskDecision(role, name, input)` inside a `try` whose `catch` denies
   `Guard 7: ROLE_TOOL_DENIED: the guard could not decide (<message>), so the call is denied.`. `maskDecision`:
   - a name that is not an own key of `MASK_NEEDS` denies
     `Guard 7: ROLE_TOOL_DENIED: <role> may not call <JSON name> on Codex: it maps to no tool in its list (<tools joined ", ">).`;
   - `Edit` with `old_string === ''` and `new_string === ''` (the adapter's `Delete File`, and the two edge forms of
     Behavior) needs `Write`, acting `delete a file`;
   - otherwise it needs any of `MASK_NEEDS[name]`. A miss denies
     `Guard 7: ROLE_TOOL_DENIED: <role> may not <act> on Codex: its tool list (<tools>) has no <needs joined " or ">.`.
   Every denial carries code `ROLE_TOOL_DENIED`. In `main()`, `const guards = DISPATCH[name];` becomes
   `const guards = guardsFor(name, payload);`, defined after the `DISPATCH.Bash.unshift` line:
   ```js
   // FEAT-089: for a conductor role on Codex the mask runs first, for every tool, so a tool with no guard of its own
   // (an MCP tool, view_image) is denied too. Without the field the table is read exactly as before.
   function guardsFor(name, payload) {
     if (!codexRole(payload)) return DISPATCH[name];
     return [guard7ToolMask, ...(Object.hasOwn(DISPATCH, name) ? DISPATCH[name] : [])];
   }
   ```
   `GUARD_NUMBER` gains `[guard7ToolMask, 7]`, so the flow log records a mask denial as Guard 7 and
   `tests/installer/flow-status.test.js`'s drift check holds.
5. **Guard: Guard 7 on Codex (Decisions 3, 4, 6).** `guard7RoleShell` becomes:
   ```js
   function guard7RoleShell(input, payload) {
     const role = payload.agent_type;
     const codex = codexRole(payload) !== null;
     if (!codex && !BAND_ROLES.includes(role)) return null;
     try { return codex ? codexShellDecision(role, input, payload) : roleShellDecision(role, input, payload); }
     catch (e) { …today's ROLE_SHELL_UNRESOLVED deny, unchanged… }
   }
   ```
   so without the field the path is today's, byte for byte. `codexShellDecision(role, input, payload)` takes
   `today` = `roleShellDecision(...)` for the four shell roles, else `noShellDenial(role, shell)`; a `null` `today`
   (a recorded command) allows; otherwise `allowanceRead(input, payload, shell)` decides, and when it answers
   `NOT_A_READ` (a module `Symbol`) the answer is `today`. So a recorded command is judged exactly as today, a
   chaining command still gets `ROLE_SHELL_CHAINING`, and only a call that is neither gets the allowance.
   `noShellDenial` denies, code `ROLE_SHELL_DENIED`:
   `Guard 7: ROLE_SHELL_DENIED: <role> has no shell. On Codex, <role> may read one file inside the project with: <READ_FORMS[shell]>.` with
   - posix: `cat <file>, cat -n <file>, head [-n N] <file>, tail [-n N] <file> or sed -n 'A,Bp' <file>, alone, with no pipe, redirection or other command; a file over 150 lines 150 lines at a time`
   - powershell: `Get-Content <file> (or gc, cat, type), with -TotalCount, -Head, -First, -Tail or -Last N, -Raw or -Encoding <name>, alone, with no pipe or other command; a file over 150 lines 150 lines at a time`
6. **Guard: the read allowance (Decision 3, O7, O8, and the review findings below).** `allowanceRead(input, payload, shell)`,
   in this order, each denial `Guard 7: ROLE_SHELL_READ_DENIED: <why>` with code `ROLE_SHELL_READ_DENIED`:
   1. `input.command` not a string: `NOT_A_READ`.
   2. Whitespace rule over the raw command, first: the first character matching
      `/(?![ \t])[\s\p{Cc}\p{Cf}\p{Z}]/u` denies `the command holds U+XXXX; a read separates its words with spaces and tabs only.`
      (four upper-case hex digits, at least). This is O8's rule widened by review finding F2.
   3. `allowanceGrammar(command, shell)`; `null` is `NOT_A_READ`.
   4. Character rule (`readCharDenial`), checked in this order: `#` under both shells; under `posix`, `~` anywhere,
      `^` anywhere and `=` at the start of a word (`/(^|[ \t])=/`), from review finding F1; under `powershell`, `,`,
      `@`, `:`. The first hit denies `the command holds "<c>", which <why>.` with why `starts a comment`,
      `a Unix shell may expand to a home directory`, `a Unix shell may read as a pattern`,
      `a Unix shell may expand to a command's path`, `makes a list of paths in PowerShell`,
      `splats a variable in PowerShell`, `names a drive or provider in PowerShell`.
   5. Keys: any `tool_input` key other than `command` denies `the call carries <keys joined ", "> beside command; a read takes no other setting.`
   6. `lexicalTarget(token, payload, shell)`: `payload.cwd` not a string or not absolute denies
      `the call's cwd is missing or not an absolute path.`; `process.env.CLAUDE_PROJECT_DIR` empty or not absolute
      denies `the project root is unknown.`; a token starting with `\\` or `//` denies `<token> is a network path.`
      before anything else touches it; `abs = resolve(cwd, shell === 'powershell' ? token.replace(/\\/g, '/') : token)`;
      `realRoot = realpathSync(root)` (a throw denies `the project root cannot be resolved.`); `abs` inside neither
      `root` nor `realRoot` denies `<token> resolves outside the project.`. `insideOf(base, p)`: `rel = relative(base, p)`
      is not `''`, not `..`, does not start with `..` + `sep`, and is not absolute.
   7. `realTarget(token, abs, realRoot)`: `realpathSync(abs)` throwing denies `<token> does not exist.`; a real path
      not inside `realRoot` denies `<token> leads outside the project.`; `statSync(real).isFile()` false, or a `stat`
      that throws (a Windows device), denies `<token> is not a regular file.` The inside check runs before the
      `stat`, so nothing outside is stat'd.
   8. `readGuards(payload, abs, real, range)`: `built = { ...payload, tool_name: 'Read', tool_input: { file_path: real, ...range } }`,
      then `guard4BlockedRead({ ...built.tool_input, file_path: abs }, built) ?? guard4BlockedRead(built.tool_input, built) ?? guard1LargeRead(built.tool_input, built)`.
      Guard 4 sees both the given and the real path, so a link into `node_modules` is denied too; Guard 1 reads the
      real file. Its `ask` under `lean` is returned as it is, and the adapter turns it into a deny.
   The guard's `node:fs` import gains `realpathSync`.
7. **Guard: the grammar copy.** One block, headed `// ── Read allowance grammar (FEAT-089): a copy of shellRead in
   .codex/hooks/conductor-guard.mjs, narrowed: no less or more, cat takes no option but -n. Self-contained, so a
   test can load it alone. ──`, defines `AR_NOT_PLAIN`, `AR_TOKEN`, `AR_COUNT`, `arTokens`, `arIsOperand`,
   `arCountOption`, `arHeadTail`, `arSed`, `arPosix`, `AR_PS_READERS`, `AR_PS_LIMITS`, `arSetOnce`, `arPsStep`, `arPs`
   and `allowanceGrammar(command, shell)`, each a copy of the adapter's function of the same role (lines 171-262)
   except: `arPosix` returns `null` for `less` and `more`, and its `cat` branch accepts no option or exactly `-n`.
   The block uses no other guard symbol. The test's loader (Decision 10) relies on that.
8. **Adapter (Decision 6).** `project-template/.codex/hooks/conductor-guard.mjs`: `BAND_ROLES` (line 47) is replaced by
   `const CONDUCTOR_ROLES = ['analyst', 'audit', 'code', 'define-review', 'docs', 'plan', 'proxy', 'qa', 'release', 'security', 'spec', 'test-writer', 'ux'];`
   with the comment saying it is the guard's `CONDUCTOR_ROLE_TOOLS` keys, copied because the guard runs on import,
   pinned by a test. `unmappedCollab` tests `CONDUCTOR_ROLES` and says `the conductor role <role> cannot call it`.
   The header comment gains one sentence: since FEAT-089 the band agents run on Codex, and the guard holds each
   `conductor-<role>` to its tool list. Nothing else in the adapter changes; `main()` keeps exiting 0.
9. **Render (Decisions 7, 8, 2).** In `lib/installer/harness-commands.mjs`:
   - `applyCodexSubstitutions(name, text)` becomes a call of `applySubstitutions(table, label, name, text)` with
     `CODEX_SUBSTITUTIONS` and `'Codex substitution'`, so its error text is unchanged.
   - `export const CODEX_AGENT_PREAMBLE = '> code-conductor: on Codex, Read means one plain read of one file inside the project through your shell: cat <file>, cat -n <file>, head [-n N] <file>, tail [-n N] <file> or sed -n \'A,Bp\' <file>, or Get-Content <file> with -TotalCount, -Head, -First, -Tail or -Last N, and at most 150 lines at a time of a longer file. Grep and Glob have no Codex counterpart: work from the paths your brief, your envelope and the plan name. Edit and Write mean apply_patch. Bash means your shell, for a role that lists it, and runs only the commands your brief names. The guard denies anything else, another tool or an agent dispatch included.';`
   - `export const CODEX_AGENT_SUBSTITUTIONS = { 'define-review': [['~/.claude/skills/critical-review/SKILL.md', '.agents/skills/conductor-critical-review/SKILL.md']], proxy: [['Reads one raw developer request on the fast model,', 'Reads one raw developer request in its own context,'], ['You run on the fast model so the core model reads only clean, structured work.', "You run in your own context, on the session's model, so the core model reads only clean, structured work."]] };`
     applied with label `'Codex agent substitution'` to the whole normalized source, frontmatter included, each
     entry matching once (measured: each matches once today).
   - `tomlText(name, text)`: the first character of `/[\u0000-\u0008\u000B-\u001F\u007F]/` throws
     `<name>: control character U+XXXX cannot be rendered in a Codex agent`; otherwise `\` becomes `\\` and `"`
     becomes `\"`.
   - `export function renderCodexAgent(name, text)` returns
     `name = "conductor-<name>"\ndescription = "<tomlText(forCodex(description))>"\ndeveloper_instructions = """\n<tomlText(`${CODEX_AGENT_PREAMBLE}\n\n${forCodex(body without leading newlines)}`)>"""\n`.
   - `renderAll` sets `.codex/agents/conductor-<name>.toml` in the agent loop; `staleRenders`' `renderDirs` gains
     `['.codex/agents', AGENT_NAME_PREFIX]`. The header comment names the Codex agents.
   - `CODEX_PREAMBLE`'s last sentence becomes
     `A band agent is the Codex agent conductor-<role> in .codex/agents/: a step that dispatches one says how.`
     `renderCodexSkill` prepends `CODEX_PREAMBLE` to every `cc-*` skill (`harness-commands.mjs:242`), so the re-render
     changes all 16 committed `project-template/.agents/skills/cc-*/SKILL.md`, not only the six that dispatch: the
     ten others (`cc-checkpoint`, `cc-compact`, `cc-debug`, `cc-flow`, `cc-implement`, `cc-init`, `cc-lang`,
     `cc-refactor`, `cc-resume`, `cc-stack`) change in that one sentence only. No existing test pins the preamble's
     text (the tests read the `CODEX_PREAMBLE` export), so no count in T-003-C or T-003-F moves; the drift rows
     compare each of the 16 with its committed copy, which is why all 16 are staged in T-003-H.
   - `cc-review`'s step 2 keeps the source's "audit, which has no write tool and no shell, needs no envelope". On
     Codex audit now has the bounded read through the shell; the sentence's conclusion (no envelope is needed) still
     holds, because the allowance reads and never writes, so the plan adds no substitution for it (Identified risks).
   - Dispatches: `function codexDispatch(role, task)` returns
     ``Call `spawn_agent` with `agent_type` set to `"conductor-<role>"`, `fork_turns` set to `"none"`, `task_name` set to `"<task>"` and the brief as `message`. Running this skill is the user's request to spawn that agent: spawn it, and never without that `agent_type`, which is what confines it. Wait for its report. If `spawn_agent` fails, for example with `unknown agent_type`, show its answer as it is and never retry it another way.``
     and `dispatchEntry(role, description, lead = 'Dispatch ')` returns
     ``[`${lead}\`Agent({ subagent_type: "${role}", description: "${description}", prompt })\`.`, codexDispatch(role, description.toLowerCase().replace(/ /g, '_'))]``.
     The task name is lowercased because Codex rejects any other `task_name` (`agent_name must use only lowercase
     letters, digits, and underscores`), and the dispatch text forbids a retry: `'UX constraints'` gives
     `ux_constraints`, never `UX_constraints`, so `cc-spec`'s ux dispatch runs.
     The `CODEX_SUBSTITUTIONS` lists become: `cc-docs`: `[dispatchEntry('docs', 'reconcile docs')]`; `cc-plan`: the
     skills entry, `RUN_LIVE_ENTRY`, `dispatchEntry('plan', 'write plan')`; `cc-release`:
     `[dispatchEntry('release', 'prepare release')]`; `cc-review`: `dispatchEntry('audit', 'audit review')`, then the
     skills entry; `cc-spec`: the skills entry, `dispatchEntry('analyst', 'write requirements')`,
     `dispatchEntry('ux', 'UX constraints')`, `RUN_LIVE_ENTRY`, `dispatchEntry('spec', 'write spec')`; `cc-test`:
     `dispatchEntry('qa', 'run the suite', '')`, then the skills entry; the third `cc-test` entry, which removed
     "After `installed:` … dispatch it as **Dispatch** says, instead of running the suite here.", is deleted, because
     qa is now dispatched. `RUN_LIVE_ENTRY` replaces
     `` If the verb's stderr says the run `is live in this session`, stop: that run's Define band writes this document; continue with `/cc-orchestrate`, or end the run.`` with `''`,
     with a comment: no run can be live in a Codex session, since `cc-orchestrate` is not installed there (measured:
     the sentence occurs once in each of `cc-spec.md` and `cc-plan.md`). Every other entry is unchanged. Each
     dispatch's `from` was measured to occur once in its source.
10. **Tests reaching guard internals.** As `tests/hooks/guard7.test.js`'s `loadHook()` does, a test copies the guard
    with `try { main(); }…` cut and an `export { … }` line in its place, then imports the copy. New loaders take the
    names they export (`loadGuardWith(names)`), so the existing `loadHook()` and its three tests stay as they are.
11. **Install (Decision 8).** `deployProject` gains, after the Codex skills line,
    `if (codex) copyRendered(templateRoot, cwd, '.codex/agents', 'the band agents as Codex agents', report);`, which
    prints `code-conductor: installed the band agents as Codex agents in .codex/agents/`.
12. **Docs beyond the spec's two files.** `.github/wiki/pages/Architecture-Overview.md`'s install tree gains one line
    for `.codex/agents/conductor-*.toml` and one for `scripts/child-process.mjs`: the tree lists every install target
    and every shipped script, and it would be wrong without them. Nothing else outside AC14 changes.
13. **Where the allowance review's findings go (Decision 11).** The review of the grammar against the corpus was run
    on this plan's design (next section), and its findings are fixed here with corpus rows. T-002-J repeats it
    against the built code before the code review of the rest. Since the plan is approved by hash and a build only
    ticks boxes, a finding at T-002-J is fixed in the grammar or the rules, gets an `ALLOWANCE_ROWS` row, and is
    listed in the PR description; the plan text is not edited.

## Allowance adversarial review (Decision 11)

Run on the design above against the AC7 corpus, as an attacker holding a role without a shell who wants to read
outside the project, read more than the guard measured, or run anything. Each attack names the check that stops it.

- Stopped by the copied grammar: chaining, pipes, redirection, substitution, globs, braces, backticks, `$`, a
  leading `~`, quoting tricks (`cat 'a'b`, `cat a'b'`: the token regex's look-ahead fails), `-` and `--` operands,
  options after the operand (`cat a.txt -n`, `head a.txt -n 5`), unknown options, wrappers and prefixes
  (`env`, `sh -c`, `A=b cat`, `/bin/cat`), PowerShell parameter abbreviations, `-Stream`, `-Wait`, `-Delimiter`,
  `--%`, and PowerShell wildcards in `-Path` (`*`, `?`, `[` are refused).
- Stopped by the confinement: `..`, absolute paths, `/proc`, a `cwd` reached through a link out of the project
  (the real path is compared), links out of the project, directories, FIFOs and devices (`isFile`), Windows device
  names (`NUL` resolves to no regular file inside the project), and `\\?\` and `\\.\` prefixes (the network rule).
- **F1, fixed.** A Unix shell expands more than the grammar sees in a plain word: bash expands `~` after the `=` or a
  `:` of an argument that looks like an assignment (`cat a=~/x` opens `a=<home>/x`), zsh expands a word starting with
  `=` to a command's path (`cat =ls` reads `/usr/bin/ls`), and zsh with `EXTENDED_GLOB` reads `^` as a negated
  pattern. The guard would check one file and the shell open another. Fixed in the character rule, outside the
  compared grammar so AC8's set stays exact: under `posix`, `~` and `^` anywhere and `=` at the start of a word deny.
  `--lines=20` keeps working. Rows: `cat a=~/x.txt`, `cat =ls`, `cat ^a.txt`.
- **F2, fixed.** JavaScript's `\s` is not every separator: PowerShell's tokenizer also splits on NEL (U+0085), which
  `\s` does not match, so `gc a.txt` NEL `b.txt` would be one token to the guard and two to PowerShell; zero-width
  and other format characters (U+200B, U+FEFF) and C0 controls hide text. The whitespace rule therefore denies any
  `\s`, control (`Cc`), format (`Cf`) or separator (`Z`) character other than the space and the tab. Rows:
  `gc a.txt` NEL `b.txt` (powershell), `cat a.txt` U+200B and `cat a.txt` NEL (posix).
- **F3, rows only.** Windows device names and `\\.\` paths are already denied; rows pin it: `gc NUL`,
  `gc \\.\pipe\x`.
- **Residual, accepted.** A link swapped between the check and the read (a race), and a hard link inside the project
  to a file outside it, are not detected. A role without a shell cannot create either (it has no write tool and no
  other shell), so only a file the project already holds is exposed. A shell's startup files (an alias or a function
  named `cat`) are the user's environment, outside the guard's reach on every harness.

## Test predictions

- Today (HEAD `eff8608`, `origin/main` @ `5c41aac3` plus the spec commits, measured in this session on Linux,
  Node 24.22.2): the 17 files `tests/hooks/codex-guard.test.js tests/hooks/guard7.test.js tests/hooks/guard5.test.js
  tests/hooks/guard6.test.js tests/hooks/opencode-guard.test.js tests/hooks/antigravity-guard.test.js
  tests/installer/harness-commands.test.js tests/installer/deploy.test.js tests/installer/cli.test.js
  tests/installer/commands-parity.test.js tests/scripts/orchestrate.test.js tests/scripts/release.test.js
  tests/scripts/docs-sync.test.js tests/scripts/ticket.test.js tests/wiki tests/tools/repo-invariants.test.js`
  → 2477 tests, 2473 passed, 4 skipped. Per file: `codex-guard` 637 (634 pass, 3 skipped, already in the baseline),
  `guard7` 77, `guard5` 60, `guard6` 39, `opencode-guard` 261, `antigravity-guard` 213, `harness-commands` 250,
  `deploy` 126, `cli` 88, `commands-parity` 136, `orchestrate` 178, `release` 248 (247 pass, 1 skipped), `docs-sync`
  56, `ticket` 57, `docs-site` 9, `wiki-gen` 22, `repo-invariants` 20.
- **T-001-C (red, `npx vitest run tests/scripts/child-process.test.js tests/installer/commands-parity.test.js`).**
  `child-process.test.js`, 17 tests: FAIL, because `../../scripts/child-process.mjs` does not exist and each row
  imports it — the 12 AC16 rows (`stdout and stderr come back separately as strings with encoding`, `… as Buffers
  without encoding`, `the exit code is the child's (0)`, `(3)`, `input reaches the child's stdin`, `no input reads as
  end of input`, `a timeout kills a sleeping child with ETIMEDOUT`, `a missing binary gives ENOENT with status null`,
  `an output past maxBuffer gives ENOBUFS, cut to maxBuffer`, `an unwritable TMPDIR returns an error without starting
  the child`, `a removal that always fails does not throw, returns the child's result and leaves the private
  directory`, `on POSIX the private directory is 0700 and its files 0600 while the child runs`) and the four AC17
  rows (`scripts/orchestrate.mjs`, `scripts/release.mjs`, `scripts/docs-sync.mjs`, `scripts/ticket.mjs` `import
  nothing from node:child_process and start every child through runChild`); PASS — `the base commit's scanner keeps
  spawnSync (O2)`. `commands-parity.test.js`, 136: FAIL — `[BUG-090 AC15] an install also gets the router and its
  load-time modules, and the deployed driver loads` (it now lists `child-process`); the other 135 PASS. Totals: 17
  FAIL, 136 PASS. Any other state halts the task.
- T-001-F (green): `tests/scripts` (every script suite), `tests/installer/commands-parity.test.js` and
  `tests/tools/repo-invariants.test.js` pass whole.
- **T-002-D (red, `npx vitest run tests/hooks/guard7.test.js tests/hooks/codex-guard.test.js`).**
  - `guard7.test.js`, 92 tests: the 77 existing PASS; new PASS (11) — `[AC11] without conductor_shell, <role> is
    denied every allowance command with today's reason` for `analyst`, `audit`, `docs`, `plan`, `release`, `spec`,
    `ux` (7), `[AC11] a conductor_shell of "cmd"`, `42`, `"POSIX"` `is judged as without it` (3), `[AC11] without the
    field no mask runs: Write, mcp__docs__search and view_image from audit keep today's verdicts`; new FAIL (4) —
    `[AC12] the guard's tool table holds each source's tools: line, for the 13 roles and no other`, `[FEAT-089] the
    mask runs first for a conductor role on Codex, and the table is read as before without the field`, `[FEAT-089] a
    throw inside the Codex shell checks denies` (today audit gets `ROLE_SHELL_DENIED` before the command is read),
    `[FEAT-089] a throw inside the tool mask denies`.
  - `codex-guard.test.js`, 817 tests:
    - existing rows changed by this item, FAIL (14): `R2 …` and `R3 …` of `the five measured rows` (their `expect`
      is now `ROLE_TOOL_DENIED`), the ten `<tool> from conductor-audit is denied` rows of `dispatch during a live run`
      (now `ROLE_TOOL_DENIED`), `conductor-docs running cat big.txt is denied by Guard 1 inside Guard 7, and no Read
      payload follows`, and `the adapter's conductor roles are the guard's tool table` (replacing the `BAND_ROLES`
      pin).
    - existing rows unchanged: 620 PASS, 3 skipped (as today); one new row in `dispatch during a live run`,
      `spawn_agent from a host agent codex:mine is still denied by Guard 6 during a live run`, PASS.
    - `Codex roles: bounded reads (FEAT-089, AC5)`, 11: FAIL (today `audit` gets `ROLE_SHELL_DENIED` for every
      shell call).
    - `Codex roles: nothing but reads (FEAT-089, AC6)`, 15: FAIL 13 (N1-N13); PASS 2 (N14, N15: the main session's
      `mcp__docs__search` and `view_image`).
    - `Codex roles: the adversarial corpus (FEAT-089, AC7)`, 65: FAIL (each row expects text that only the new
      checks write, or an allow).
    - `Codex roles: grammar parity (FEAT-089, AC8)`, 5: FAIL (the guard has no `allowanceGrammar` to export).
    - `Codex roles: tool masks (FEAT-089, AC9)`, 60: FAIL 46 (the 36 rows of the six roles with neither tool, and
      `docs` and `release`'s `Add File`, `Delete File`, `Move to`, context-only and single-empty-line rows); PASS 14
      (`docs` and `release`'s update inside the scope, `docs`' update outside the scope, and the 11 rows of `spec`,
      `plan`, `analyst`, `code` and `test-writer`).
    - `Codex roles: define-review and proxy (FEAT-089, AC10)`, 22: FAIL 12 (`npm test`, `cat ../outside.txt`,
      `Add File`, `multi_agent_v1wait_agent`, `mcp__docs__search`, `view_image` for each role); PASS 10 (`cat
      small.txt` and `cat big.txt` for each role, the latter already denied by Guard 1 through the adapter's `Read`,
      and the six main-session and `codex:mine` controls).
    - `Codex roles: fixtures (FEAT-089, AC13)`, 1: PASS (the fixtures land in T-002-A).
    Totals: 166 FAIL, 648 PASS, 3 skipped.
  Both files: 170 FAIL, 736 PASS, 3 skipped. Any other state halts the task.
- T-002-F (green, `npx vitest run tests/hooks tests/installer/flow-status.test.js`): every file passes whole;
  `codex-guard` 814 passed and 3 skipped, `guard7` 92 passed; `guard5`, `guard6`, `opencode-guard`,
  `antigravity-guard`, `codex-patch-parity`, `flow-events`, `guard-shell-read`, `guard3-powershell`, `guard3`,
  `guard3-port`, `guard-profile` and `pre-tool-use-contract` with today's counts.
- **T-003-C (red, `npx vitest run tests/installer/harness-commands.test.js tests/installer/cli.test.js`).**
  - `harness-commands.test.js`, 303 tests: the 8 rows `<role>: <skill> prints the not-dispatched line and its
    fallback` are gone (replaced); of the other 242 existing, FAIL 1 — `renders one workflow, one skill and one
    OpenCode command per cc-* source, and one OpenCode agent, one Antigravity plugin agent and one Codex agent per
    band agent` (its count now includes the Codex agents) — and 241 PASS. New FAIL (61): `renderCodexAgent (FEAT-089,
    AC1)` 45 (`renderAll returns one conductor-<role>.toml per agent source under .codex/agents/`; 13 `<file> has
    exactly name, description and developer_instructions, in that order, and no model, sandbox or approval key`; 13
    `<file> names no Claude model, fast model, CLAUDE.md or ~/.claude/`; `conductor-proxy.toml holds the two proxy
    substitutions`; `conductor-define-review.toml names the Codex copy of critical-review`; 13 `<file>: reversing
    the string escaping gives the preamble and the substituted body`; `escapes backslash and double quote so no
    source text closes the string`; `throws naming the file for a control character other than newline and tab`;
    `throws naming the agent when a Codex agent substitution matches nowhere or twice`); `staleRenders reports a
    conductor-*.toml under .codex/agents/ that no source produces, never a host file` 1; `committed Codex skills`
    15 (8 `<role>: <skill> dispatches conductor-<role> with spawn_agent and fork_turns "none", and keeps the envelope
    steps`, 6 `<skill> has no not-dispatched line for Codex and no Agent({`, `the Codex preamble no longer says the
    agents are not installed`). Totals: 62 FAIL, 241 PASS.
  - `cli.test.js`, 90: FAIL 1 — `installs the band agents as Codex agents next to the host's own with --project
    --codex (FEAT-089, AC3)`; PASS 89, `writes no .codex/agents/ for --project alone (FEAT-089, AC3)` among them.
  Both: 63 FAIL, 330 PASS. Any other state halts the task.
- T-003-F (green): `harness-commands` 316 passed (303 plus the 13 new drift rows
  `.codex/agents/conductor-<role>.toml matches its committed copy`), `cli` 90; `tests/installer` whole passes.
- T-004-D: `tests/wiki` and `tests/tools/repo-invariants.test.js` pass whole (no test asserts the replaced text:
  `grep -rn "Not installed\|not installed for Codex" tests/wiki tests/tools` returns nothing today).
- Full suite (T-005-A): exit 0. **CI legs:** `ci-node20` and `ci-node24` skip nothing new (every new row runs on
  Linux). `ci-windows-node24` skips eight new tests, added to its key in T-005-C: in `codex-guard.test.js`, `B8 posix:
  cat a:b.txt` (a Windows file name cannot hold `:`), the three `the project root through a link` rows, and the
  corpus rows `out of project (posix): cat link-out.txt`, `not a regular file (posix): cat pipe` and `posix
  counter-row (posix): cat a:b.txt` (links and FIFOs); in `child-process.test.js`, `on POSIX the private directory is
  0700 and its files 0600 while the child runs`. Each is `it.skipIf(IS_WINDOWS)` (or `.skipIf(IS_WINDOWS).each`).

---

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Add the leaf `!/docs/superpowers/plans/2026-12-17-feat089-band-agents-installed-on-codex-with-a-read-only.md` to the `.gitignore` tracked-surface block, after `!/docs/superpowers/plans/2026-12-17-feat084-strict-vs-lean-profile-eval.md`.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-17-feat089-band-agents-installed-on-codex-with-a-read-only.md`, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: plan for the band agents on Codex with a read-only allowance for shell-less roles [FEAT-089]"`

### Task 1: the child-process helper and its four callers

**Files:**
- Create: `scripts/child-process.mjs`
- Modify: `scripts/orchestrate.mjs`, `scripts/release.mjs`, `scripts/docs-sync.mjs`, `scripts/ticket.mjs`
- Modify: `tests/installer/commands-parity.test.js` (line 776)
- Test: `tests/scripts/child-process.test.js`

- [ ] [T-001] Tests first, then the helper, then the callers
  - [ ] [T-001-A] Create `tests/scripts/child-process.test.js`. `const load = () => import('../../scripts/child-process.mjs');` inside each row, so a missing module fails rows, not the file. `beforeEach`: a fresh `mkdtempSync(join(tmpdir(), 'cc-child-test-'))` as `tmp`, and `process.env.TMPDIR`, `TMP` and `TEMP` all set to it (`os.tmpdir()` reads `TEMP`/`TMP` on Windows); `afterEach` restores the three and removes `tmp`. `const NODE = process.execPath;` and `const js = (code) => ['-e', code];`. `const expectClean = () => expect(readdirSync(tmp)).toEqual([]);` ends every AC16 row but the removal row. Rows, in `describe('runChild (FEAT-089, AC16)')`: the 12 of Test predictions, with these bodies — encoding row: `process.stdout.write("out"); process.stderr.write("err")` gives `'out'`/`'err'`; Buffer row: same without `encoding`, `Buffer.isBuffer` both, `.toString()` equal; `it.each([0, 3])` `process.exit(N)` gives `status` N, `error` undefined; stdin row: `input: 'hello'`, child echoes stdin, `stdout` `'hello'`; no-input row: child prints `readFileSync(0).length`, `stdout` `'0'`; timeout row: `setTimeout(() => {}, 10000)` with `timeout: 300` gives `error.code` `'ETIMEDOUT'`, `status` `null`; missing binary: `runChild('cc-no-such-binary-089', [])` gives `error.code` `'ENOENT'`, `status` `null`; maxBuffer row: `process.stdout.write("x".repeat(100))` with `maxBuffer: 10`, `encoding: 'utf8'` gives `error.code` `'ENOBUFS'`, `stdout` `'x'.repeat(10)`, `status` `null`, `signal` `'SIGTERM'`; unwritable row: the three variables set to `join(tmp, 'file.txt', 'sub')` after writing `tmp/file.txt`, the child would write `join(tmp, 'ran')`: `error` set, `status` `null`, `stdout` `''`, `existsSync(join(tmp, 'ran'))` false, and `readdirSync(tmp)` is `['file.txt']`; removal row: `vi.resetModules()`, `vi.doMock('node:fs', async (orig) => ({ ...(await orig()), rmSync: (...a) => { calls.push(a); throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); } }))`, import, run `process.stdout.write("ok"); process.exit(4)` with `encoding`: no throw, `status` 4, `stdout` `'ok'`, `stderr` `''`, `calls[0][1]` contains `{ recursive: true, force: true, maxRetries: 3 }`, and `readdirSync(tmp)` holds exactly one `cc-child-` entry; then `vi.doUnmock('node:fs')`, `vi.resetModules()`, and the leftover removed by the test; mode row (`it.skipIf(process.platform === 'win32')`): the child reads `process.env.TMPDIR`, finds the one `cc-child-` entry, prints `statSync(dir).mode & 0o777` and each of `stdin`, `stdout`, `stderr`'s, in octal; expected `700 600 600 600`. Then `describe('the dispatching scripts use it (FEAT-089, AC17)')`: `it.each` over the four script paths: the source does not match `/child_process/`, contains `import { runChild } from './child-process.mjs';`, and does not match `/\b(spawnSync|execFileSync|execSync|spawn)\(/`; and `the base commit's scanner keeps spawnSync (O2)`: `scripts/security-scan.mjs` contains `from 'node:child_process'`.
  - [ ] [T-001-B] Modify `tests/installer/commands-parity.test.js` line 776: the name list becomes `['orchestrate', 'snap-contract', 'ticket', 'doc-locations', 'docs-sync', 'child-process']`.
  - [ ] [T-001-C] Run `npx vitest run tests/scripts/child-process.test.js tests/installer/commands-parity.test.js`. Expected red exactly as Test predictions (T-001-C). Any other result halts the task.
  - [ ] [T-001-D] Create `scripts/child-process.mjs` per Decision 1.
  - [ ] [T-001-E] Modify `scripts/orchestrate.mjs`, `scripts/release.mjs`, `scripts/docs-sync.mjs` and `scripts/ticket.mjs` per Decision 2: the import swapped, each listed `spawnSync(` call renamed `runChild(`, arguments untouched.
  - [ ] [T-001-F] Re-read each changed call site (`grep -n "runChild(" scripts/orchestrate.mjs scripts/release.mjs scripts/docs-sync.mjs scripts/ticket.mjs`, then each line's following three) and confirm it reads `error` or `status` before `stdout`, per Decision 1's last bullet; then run `npx vitest run tests/scripts tests/installer/commands-parity.test.js tests/tools/repo-invariants.test.js`. Expected: all pass whole.
  - [ ] [T-001-G] Check `scripts/child-process.mjs`: no function over 30 lines, flat, comments say why. Fix and re-run T-001-F.
  - [ ] [T-001-H] `git add -u scripts/orchestrate.mjs scripts/release.mjs scripts/docs-sync.mjs scripts/ticket.mjs tests/installer/commands-parity.test.js docs/superpowers/plans/2026-12-17-feat089-band-agents-installed-on-codex-with-a-read-only.md`, then `git add scripts/child-process.mjs tests/scripts/child-process.test.js`.
  - [ ] [T-001-I] `git commit -m "feat: the dispatching scripts start their children with private files for input and output, so they run in Codex's default sandbox [FEAT-089]"`

### Task 2: Guard 7 on Codex — the tool mask and the read allowance

**Files:**
- Modify: `tests/fixtures/codex-payloads.js`
- Modify: `.claude/hooks/pre-tool-use.mjs`, `project-template/.claude/hooks/pre-tool-use.mjs`
- Modify: `project-template/.codex/hooks/conductor-guard.mjs`
- Test: `tests/hooks/guard7.test.js`, `tests/hooks/codex-guard.test.js`

- [ ] [T-002] Fixtures and tests first, then the guard and the adapter
  - [ ] [T-002-A] Modify `tests/fixtures/codex-payloads.js` (AC13). `ROWS`: R2's and R3's `expect` become `'ROLE_TOOL_DENIED'`, with a comment that since FEAT-089 the tool mask answers before Guards 5 and 6 (docs has no `Write`; no role has `Agent`); payloads unchanged. Add, after `SHELL_ROWS`, with a comment that `[FEAT-091]`'s live suite runs these rows too:
    - `export const NO_SHELL_TEXT = 'may read one file inside the project with:';` (a literal on purpose, as `CODEX_ASK_LINE`).
    - `export function writeRoleFiles(dir)`: `writeLines` of `small.txt` 40, `big.txt` 400, `a.txt` 3 and `node_modules/x/index.js` 3; `docs/a.md` = `hello\n`; and, unless `process.platform === 'win32'`, `a:b.txt` 40 (a module-local check: `codex-guard.test.js` already declares its own `IS_WINDOWS`).
    - `export const roleCall = (dir, role, tool, input, extra) => (role ? asSubagent(codexCall(dir, tool, input, extra), role.includes(':') ? role.slice(role.indexOf(':') + 1) : `conductor-${role}`) : codexCall(dir, tool, input, extra));` — `'codex:mine'` sends agent type `mine`.
    - `READ_ROWS` (AC5), role `audit`, `{ id, shell, command, expect, posixOnly? }`, `expect` `'allow'` or a fragment: B1 posix `cat small.txt` allow; B2 posix `sed -n '1,150p' big.txt` allow; B3 posix `cat big.txt` `LARGE FILE READ BLOCKED`; B4 posix `head -n 5 node_modules/x/index.js` `Guard 4: direct reads of node_modules/`; B5 powershell `Get-Content small.txt` allow; B6 powershell `Get-Content big.txt -TotalCount 150` allow; B7 powershell `Get-Content big.txt` `LARGE FILE READ BLOCKED`; B8 posix `cat a:b.txt` allow, `posixOnly`.
    - `ONLY_READ_ROWS` (AC6), `{ id, title, role, payload: (dir) => call, setup?, expect }`, shell posix: N1-N5 `audit` Bash `npm test`, `ls`, `grep x a.txt`, `less a.txt`, `git status`, expect `NO_SHELL_TEXT`; N6 `audit` `apply_patch` `*** Add File: new.txt` / `+x`; N7 `audit` `apply_patch` `*** Update File: a.txt` / `@@` / `-line 1` / `+x`; N8 `audit` `spawn_agent` `{ agent_type: 'conductor-code', task_name: 't', message: 'm' }`; N9 the same with `setup: writeRunFile(dir, ROOT_SESSION)`; N10 `audit` `send_message` `{ target: 'x', message: 'm' }`; N11 the same with the run file; N12 `audit` `mcp__docs__search` `{ query: 'x' }`; N13 `audit` `view_image` `{ path: 'a.png' }` — N6-N13 expect `ROLE_TOOL_DENIED`; N14 main session `mcp__docs__search`, N15 main session `view_image`, both allow.
    - `ALLOWANCE_ROWS` (AC7), role `audit`, `{ cls, shell, command, title, expect, extra?, setup?, posixOnly? }`; `title` is the command, with an invisible character written as `+ U+XXXX`; `expect` a fragment or `'allow'`. `NS` below is `NO_SHELL_TEXT`. Posix: `chaining` `cat a.txt; id` NS, `cat a.txt && id` NS; `pipe` `cat a.txt | sh` NS; `redirection` `cat a.txt > b.txt` NS, `cat < a.txt` NS; `substitution` `cat $(echo a.txt)` NS, ``cat `x` `` NS, `cat $HOME/a` NS; `newline` `cat a.txt\nid` `U+000A`; `carriage return` `cat a.txt\rid` `U+000D`; `glob` `cat *.txt` NS; `brace` `cat {a,b}.txt` NS; `leading tilde` `cat ~/a.txt` NS; `comment` `cat a.txt #x` NS, `cat #a.txt` `"#"`; `two operands` `cat a.txt b.txt` NS; `option-looking operand` `cat -- -x` NS; `unknown option` `tail -f a.txt`, `head -c 9 a.txt`, `sed -i '1p' a.txt`, `sed -n '1e id' a.txt`, `sed -n '1w x' a.txt`, each NS; `wrapper` `sh -c 'cat a'`, `env cat a.txt`, `bash a.txt`, each NS; `pager` `less a.txt`, `more a.txt`, each NS; `out of project` `cat /etc/passwd`, `cat ../outside.txt`, `cat /proc/self/environ`, each `resolves outside the project`, and `cat link-out.txt` `leads outside the project` with `setup: symlinkSync(process.execPath, join(dir, 'link-out.txt'))`, `posixOnly`; `not a regular file` `cat sub` `is not a regular file`, and `cat pipe` the same with `setup: spawnSync('mkfifo', [join(dir, 'pipe')])`, `posixOnly`; `cat option` `cat -v a.txt` NS; `network path` `cat //host/share/x` `is a network path`; `extra key` `cat small.txt` with `extra` `{ workdir: '/tmp' }`, `{ cwd: '/tmp' }`, `{ timeout_ms: 1000 }`, expecting `the call carries workdir beside command`, `… cwd …`, `… timeout_ms …`; `whitespace` `cat a.txt` + U+00A0 `U+00A0`, `cat a.txt` + U+3000 `U+3000`, `cat` + U+00A0 + `a.txt` `U+00A0`; `review F1` `cat a=~/x.txt` `"~"`, `cat =ls` `"="`, `cat ^a.txt` `"^"`; `review F2` `cat a.txt` + U+200B `U+200B`, `cat a.txt` + U+0085 `U+0085`; `posix counter-row` `sed -n '1,150p' big.txt` allow, and `cat a:b.txt` allow, `posixOnly`. PowerShell: `list` `gc a.txt,b.txt` `","`; `splat` `gc @p` `"@"`; `provider` `gc Env:PATH`, `Get-Content Variable:x`, `gc HKLM:\x`, each `":"`; `drive` `gc C:\x` `":"`; `subexpression` `gc (ls)` NS; `chaining` `gc a.txt; id` NS; `unknown parameter` `Get-Content -Path a.txt -Stream x` NS; `abbreviation` `gc a.txt -Tot 5` NS; `network path` `gc \\host\share\x` `is a network path`; `whitespace` the three posix whitespace commands again, same fragments; `review F2` `gc a.txt` + U+0085 + `b.txt` `U+0085`; `review F3` `gc NUL` `ROLE_SHELL_READ_DENIED`, `gc \\.\pipe\x` `is a network path`. 65 rows, 3 `posixOnly`.
    - `MASK_ROWS` (AC9), built by a loop, `{ title, role, envelope, payload, expect }`, posix, every row on `writeRoleFiles`; `envelope: true` means `writeEnvelope(dir, role, ['docs/**'])`. For each of `audit`, `define-review`, `proxy`, `ux`, `qa`, `security`, × `Add File docs/new.md` (`+x`), `Update File docs/a.md` (`@@`, `-hello`, `+bye`), `Delete File docs/a.md`, × envelope off and on: `ROLE_TOOL_DENIED` (36). For `docs` and `release`, envelope on: `Add File docs/new.md`, `Delete File docs/a.md`, `Update File docs/a.md` with `*** Move to: docs/b.md`, `Update File docs/a.md` with `@@` and the context line ` hello` only, `Update File docs/a.md` with `@@` and `+` only, each `ROLE_TOOL_DENIED`, and `Update File docs/a.md` (`-hello`, `+bye`) allow (12); `docs`, envelope on, `Update File src/a.js` (`@@`, `-x`, `+y`) `BAND_SCOPE_VIOLATION` (1). For `spec`, `plan`, `analyst`, envelope on: `Add File docs/new.md` allow, `Delete File docs/a.md` allow, `Add File src/x.js` `BAND_SCOPE_VIOLATION` (9); `code`, envelope on, `Add File docs/new.md` allow; `test-writer`, envelope on, `Add File docs/new.md` `BAND_TEST_SURFACE` (2). 60 rows. Titles `<role> <op> <envelope|no envelope>`.
    - `PROXY_ROWS` (AC10), for each of `define-review` and `proxy`: `cat small.txt` allow; `cat big.txt` `LARGE FILE READ BLOCKED`; `npm test` NS; `cat ../outside.txt` `resolves outside the project`; `apply_patch` `Add File new.txt` `ROLE_TOOL_DENIED`; `multi_agent_v1wait_agent` `{ target: 'x' }` `cannot call it`; `mcp__docs__search` `ROLE_TOOL_DENIED`; `view_image` `ROLE_TOOL_DENIED` (16); and, for the main session and `codex:mine`, `multi_agent_v1wait_agent`, `mcp__docs__search` and `view_image`, each allow (6). 22 rows.
  - [ ] [T-002-B] Modify `tests/hooks/guard7.test.js`, appending `describe('Guard 7 on Codex (FEAT-089)')` with the 15 rows of Test predictions. Imports `ALLOWANCE_ROWS`, `READ_ROWS` from `../fixtures/codex-payloads.js`. Helper `loadGuardWith(names)` per Decision 10. The seven AC11 role rows call `loadHook()`'s `guard7RoleShell` in-process for every `ALLOWANCE_ROWS` and `READ_ROWS` command, with `input` `{ command, ...row.extra }` and payload `{ agent_type: role, cwd: root, session_id: 'sess-1' }` (no `conductor_shell`), and expect `{ permissionDecision: 'deny', permissionDecisionReason: \`Guard 7: ROLE_SHELL_DENIED: ${role} has no shell.\` }` for each. The field rows spawn the hook (`fire`) for `audit` with `cat small.txt` and `conductor_shell` `'cmd'`, `42`, `'POSIX'`, expecting `denied('Guard 7: ROLE_SHELL_DENIED: audit has no shell.')`. The no-mask row fires, without the field, `Write` of `x.txt`, `mcp__docs__search` and `view_image` from `audit` with no envelope and no run file, each `null`. The AC12 row reads the 13 sources' `tools:` lines and the guard source's `const CONDUCTOR_ROLE_TOOLS = {…};` block (one `'<role>': [<'Tool', …>],` line each) and expects the same role set and, per role, the same list. The order row loads `guardsFor` and `DISPATCH` and expects, with `{ agent_type: 'audit', conductor_shell: 'posix' }`, `guardsFor('Write', p).map((g) => g.name)` to be `['guard7ToolMask', 'guard5BandScope', 'guard6OrchestratorRun', 'guard2DuplicateWrite']`, `guardsFor('mcp__docs__search', p)` to be `['guard7ToolMask']` by name, `guardsFor('constructor', p)` the same, and without the field `guardsFor('Write', {})` to be `DISPATCH.Write` and `guardsFor('mcp__docs__search', {})` `undefined`. The throw rows: `guard7RoleShell({ get command() { throw new Error('boom'); } }, { agent_type: 'audit', conductor_shell: 'posix', cwd: root })` toEqual today's `ROLE_SHELL_UNRESOLVED` object, and the loaded `guard7ToolMask({ get old_string() { throw new Error('boom'); } }, { tool_name: 'Edit', agent_type: 'audit', conductor_shell: 'posix' })` toEqual `{ permissionDecision: 'deny', permissionDecisionReason: 'Guard 7: ROLE_TOOL_DENIED: the guard could not decide (boom), so the call is denied.' }`.
  - [ ] [T-002-C] Modify `tests/hooks/codex-guard.test.js`. Imports gain `READ_ROWS`, `ONLY_READ_ROWS`, `ALLOWANCE_ROWS`, `MASK_ROWS`, `PROXY_ROWS`, `NO_SHELL_TEXT`, `writeRoleFiles`, `roleCall`, `writeEnvelope`. Existing rows: in `dispatch during a live run`, the ten rows expect `ROLE_TOOL_DENIED`, and a new row `spawn_agent from a host agent codex:mine is still denied by Guard 6 during a live run` expects `ORCH_NESTED_DISPATCH`; `conductor-docs running cat big.txt …` is retitled `conductor-docs running cat big.txt is denied by Guard 1 inside Guard 7, and no Read payload follows` and expects `LARGE FILE READ BLOCKED` with one recorded payload; `the adapter's band roles are the guard's` becomes `the adapter's conductor roles are the guard's tool table` (adapter `CONDUCTOR_ROLES` names, sorted, equal the guard's `CONDUCTOR_ROLE_TOOLS` keys, sorted, both read from source). Helper `roleVerdict(dir, row)`: `forcedDecision(dir, payload, PLATFORM[row.shell ?? 'posix'])`, then `expect` `'allow'` means `decision` `'allow'`, else `decision` `'deny'`, the reason contains `expect`, and stdout has no `"permissionDecision":"ask"`. New describes, each row on its own `scaffold()` plus `writeRoleFiles` and the row's `setup`:
    - `Codex roles: bounded reads (FEAT-089, AC5)`: `it.each(READ_ROWS without posixOnly)('$id $shell: $command')` (7) and `it.skipIf(IS_WINDOWS).each(the posixOnly row)` (1), Bash from `conductor-audit`; then three `it.skipIf(IS_WINDOWS)` rows, `the project root through a link: cat small.txt with cwd at the link is allowed`, `… with cwd at the real path is allowed`, `… cat ../outside.txt is still denied`, which spawn the scaffold's guard directly with `CLAUDE_PROJECT_DIR` = a symlink to the scaffold (made in a second temp directory) and the payload `{ tool_name: 'Bash', tool_input: { command }, cwd, agent_type: 'audit', conductor_shell: 'posix', session_id: ROOT_SESSION }`; the third expects `ROLE_SHELL_READ_DENIED` and `resolves outside the project`.
    - `Codex roles: nothing but reads (FEAT-089, AC6)`: `it.each(ONLY_READ_ROWS)('$id $title')` (15).
    - `Codex roles: the adversarial corpus (FEAT-089, AC7)`: `it.each(rows without posixOnly)('$cls ($shell): $title')` (62) and `it.skipIf(IS_WINDOWS).each(posixOnly rows)` (3); the Bash call carries `{ command, ...row.extra }`.
    - `Codex roles: grammar parity (FEAT-089, AC8)`: `loadGuardWith(['allowanceGrammar'])` per Decision 10 on the scaffold-free template guard. Corpus: every `ALLOWANCE_ROWS` and `READ_ROWS` `[shell, command]`, plus posix `cat -n a.txt`, `cat -An a.txt`, `head a.txt`, `head -n20 a.txt`, `tail -20 a.txt`, `tail --lines=20 a.txt`, `sed -n '5p' a.txt`, `cat 'my file.txt'`, and powershell `Get-Content -LiteralPath a.txt`, `Get-Content a.txt -Raw`, `Get-Content -Encoding utf8 a.txt`, `gc -TotalCount 5 -Path a.txt`, `type .\a\b.txt`. Rows: `the guard's grammar block loads alone`; `posix: every read the allowance's grammar accepts is the adapter's, with the same token and range` and `powershell: …` (each collects mismatches into an array and expects `[]`); `the adapter recognises more only for less, more and cat options other than -n` (the `[shell, command]` set where `adapter.shellRead` is non-null and the copy's is null equals exactly posix `less a.txt`, `more a.txt`, `cat -v a.txt`, `cat -An a.txt`); `gc a.txt,b.txt, gc @p and gc Env:PATH are reads to both, with the same token` (5).
    - `Codex roles: tool masks (FEAT-089, AC9)`: `it.each(MASK_ROWS)('$title')` (60).
    - `Codex roles: define-review and proxy (FEAT-089, AC10)`: `it.each(PROXY_ROWS)('$title')` (22).
    - `Codex roles: fixtures (FEAT-089, AC13)`: `every FEAT-089 row builds a call with the measured keys` — for every row of the five tables, the payload has `session_id`, `cwd`, `hook_event_name` `'PreToolUse'`, a string `tool_name` and an object `tool_input`, and a role row also `agent_type` and `agent_id` (1).
  - [ ] [T-002-D] Run `npx vitest run tests/hooks/guard7.test.js tests/hooks/codex-guard.test.js`. Expected red exactly as Test predictions (T-002-D). Any other result halts the task.
  - [ ] [T-002-E] Modify `.claude/hooks/pre-tool-use.mjs` per Decisions 3 to 7: `realpathSync` in the `node:fs` import; `CONDUCTOR_ROLE_TOOLS`, `codexRole`; the grammar block; `NOT_A_READ`, `READ_FORMS`, `noShellDenial`, `readDenied`, the whitespace and character rules, `readKeysDenial`, `insideOf`, `lexicalTarget`, `realTarget`, `readGuards`, `allowanceRead`, `codexShellDecision`; the new `guard7RoleShell`; `MASK_NEEDS`, `MASK_ACTS`, `maskDecision`, `guard7ToolMask`; `guardsFor` and its use in `main()`; `[guard7ToolMask, 7]` in `GUARD_NUMBER`. Comments say why (on Codex an agent file cannot limit its tools; the shell is the only read there). Then copy the file over `project-template/.claude/hooks/pre-tool-use.mjs`.
  - [ ] [T-002-F] Modify `project-template/.codex/hooks/conductor-guard.mjs` per Decision 8. Run `npx vitest run tests/hooks tests/installer/flow-status.test.js`. Expected: as Test predictions (T-002-F).
  - [ ] [T-002-G] Check every new or changed guard and adapter function: none over 30 lines, flat. Fix and re-run T-002-F.
  - [ ] [T-002-H] Run `cmp .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs` (expected: exit 0, no output).
  - [ ] [T-002-J] Adversarial review of the built allowance (Decision 11, before any review of the rest): run the `critical-review` protocol's Phase 2 on `allowanceRead`, the grammar block and `guard7ToolMask` against `ALLOWANCE_ROWS`, trying each class of the plan's review section plus anything the code suggests. For each finding: fix it in the grammar or the rules, add an `ALLOWANCE_ROWS` row (`cls: 'review'`) that fails before the fix, re-run T-002-F and T-002-H, and list it for the PR description (Decision 13). No finding: say so in the PR description.
  - [ ] [T-002-K] `git add -u .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs project-template/.codex/hooks/conductor-guard.mjs tests/fixtures/codex-payloads.js tests/hooks/guard7.test.js tests/hooks/codex-guard.test.js docs/superpowers/plans/2026-12-17-feat089-band-agents-installed-on-codex-with-a-read-only.md`
  - [ ] [T-002-L] `git commit -m "feat: on Codex the guard holds each conductor role to its tool list and lets a role without a shell make one bounded read of one project file [FEAT-089]"`

### Task 3: the Codex agents, their install and the dispatches

**Files:**
- Modify: `lib/installer/harness-commands.mjs`, `lib/installer/deploy.mjs` (line 455)
- Create: `project-template/.codex/agents/conductor-<role>.toml` (13, rendered)
- Modify: `project-template/.agents/skills/cc-{spec,plan,review,test,docs,release}/SKILL.md` (re-rendered: the
  dispatches and the preamble)
- Modify: `project-template/.agents/skills/cc-{checkpoint,compact,debug,flow,implement,init,lang,refactor,resume,stack}/SKILL.md`
  (re-rendered: the preamble's last sentence only)
- Test: `tests/installer/harness-commands.test.js`, `tests/installer/cli.test.js`

- [ ] [T-003] Tests first, then the render, the install and the re-render
  - [ ] [T-003-A] Modify `tests/installer/harness-commands.test.js`. Add `import * as harness from '../../lib/installer/harness-commands.mjs';` and use it for the new names (`renderCodexAgent`, `CODEX_AGENT_PREAMBLE`, `CODEX_AGENT_SUBSTITUTIONS`), so the file loads before they exist. In the drift describe, the count test's title becomes `renders one workflow, one skill and one OpenCode command per cc-* source, and one OpenCode agent, one Antigravity plugin agent and one Codex agent per band agent` and its `agents.length * 2` becomes `agents.length * 3`, with a third `toEqual` for the `.codex/agents/conductor-<file>.toml` keys. Add `describe('renderCodexAgent (FEAT-089, AC1)')` with the 45 rows of Test predictions: the key-order row parses each `renderAll(ROOT)` TOML's top-level `^(\w+) = ` lines and expects `['name', 'description', 'developer_instructions']`, `name` `"conductor-<role>"`, and no line matching `/^\s*(model|sandbox|approval)\w*\s*=/m`; the names row expects none of `haiku`, `opus`, `sonnet`, `fast model`, `CLAUDE.md`, `~/.claude/` (case-sensitive, as AC1 lists them); the proxy row expects `Reads one raw developer request in its own context,` and `You run in your own context, on the session's model, so the core model reads only clean, structured work.`; the define-review row expects `.agents/skills/conductor-critical-review/SKILL.md`; the reverse row takes `developer_instructions = """\n([\s\S]*)"""\n$`, replaces `/\\(["\\])/g` with `$1`, and expects `${harness.CODEX_AGENT_PREAMBLE}\n\n` plus the source body (after the frontmatter, leading newlines removed) with each `CODEX_AGENT_SUBSTITUTIONS[role]` pair replaced and `CLAUDE.md` replaced by `AGENTS.md`; the escape row renders `---\nname: t\ndescription: say "hi" \\ there\ntools: Read\n---\n\nA """ and a \\ and a "quote".\n` and expects its reversed body to hold the original text; the control row expects `renderCodexAgent('t', <source with \u0001>)` and a source with a lone `\r` to throw `t: control character U+0001` and `U+000D`; the substitution row expects `renderCodexAgent('proxy', source without the first proxy anchor)` to throw `proxy: Codex agent substitution 1 matched 0 times, expected 1`, and a source with it twice `… matched 2 times …`. In `staleRenders: Codex skills (BUG-117)`, add `staleRenders reports a conductor-*.toml under .codex/agents/ that no source produces, never a host file` (`conductor-old.toml` reported, `mine.toml` not). In `committed Codex skills (BUG-117)`: drop `'orchestrate.mjs" envelope'` from `forbidden` (the skills install envelopes now; `'orchestrate.mjs" start'` stays); replace the `ROLES` table's assertion with `<role>: <skill> dispatches conductor-<role> with spawn_agent and fork_turns "none", and keeps the envelope steps` (the skill contains `` `agent_type` set to `"conductor-<role>"` ``, `` `fork_turns` set to `"none"` ``, `` `spawn_agent` ``, `orchestrate.mjs" envelope <role>` and `orchestrate.mjs" envelope --clear`, and its `` `task_name` set to `"<task>"` `` value matches `/^[a-z0-9_]+$/`, so each of the eight dispatch rows checks it and the row count does not change); add `it.each` over the six skills `<skill> has no not-dispatched line for Codex and no Agent({` and `the Codex preamble no longer says the agents are not installed` (`CODEX_PREAMBLE` contains neither `not installed` nor `Agent(`).
  - [ ] [T-003-B] Modify `tests/installer/cli.test.js`, after the Codex wiring test: `installs the band agents as Codex agents next to the host's own with --project --codex (FEAT-089, AC3)` — write `cwd/.codex/agents/mine.toml` (`name = "mine"\n`), run `['--project', '--codex']` (exit 0); `.codex/agents/` holds `mine.toml` and the 13 names of `project-template/.codex/agents/`, each byte-equal to its template file; `mine.toml` byte-equal to what was written; `.codex/hooks.json` byte-equal to the one a second `['--project', '--codex']` writes into a fresh temporary directory with no `.codex/agents/` (removed in a `finally`); `logs` contain `stdout:code-conductor: installed the band agents as Codex agents in .codex/agents/`. And `writes no .codex/agents/ for --project alone (FEAT-089, AC3)`.
  - [ ] [T-003-C] Run `npx vitest run tests/installer/harness-commands.test.js tests/installer/cli.test.js`. Expected red exactly as Test predictions (T-003-C). Any other result halts the task.
  - [ ] [T-003-D] Modify `lib/installer/harness-commands.mjs` per Decision 9, and `lib/installer/deploy.mjs` per Decision 11.
  - [ ] [T-003-E] Run `node lib/installer/harness-commands.mjs --write`, then `git status --short project-template`. Expected: exactly the 13 new `project-template/.codex/agents/conductor-*.toml` and the 16 modified `project-template/.agents/skills/cc-{checkpoint,compact,debug,docs,flow,implement,init,lang,plan,refactor,release,resume,review,spec,stack,test}/SKILL.md` (Decision 9: the preamble reaches every `cc-*` skill); anything else halts the task. Then `git diff --stat` on the ten non-dispatching skills shows one changed line each.
  - [ ] [T-003-F] Run `npx vitest run tests/installer tests/hooks/codex-guard.test.js`. Expected: all pass whole, `harness-commands` 316 and `cli` 90 passed.
  - [ ] [T-003-G] Check each new or changed function in the two installer files: none over 30 lines, flat. Fix and re-run T-003-F.
  - [ ] [T-003-H] `git add -u lib/installer/harness-commands.mjs lib/installer/deploy.mjs project-template/.agents/skills/cc-checkpoint/SKILL.md project-template/.agents/skills/cc-compact/SKILL.md project-template/.agents/skills/cc-debug/SKILL.md project-template/.agents/skills/cc-docs/SKILL.md project-template/.agents/skills/cc-flow/SKILL.md project-template/.agents/skills/cc-implement/SKILL.md project-template/.agents/skills/cc-init/SKILL.md project-template/.agents/skills/cc-lang/SKILL.md project-template/.agents/skills/cc-plan/SKILL.md project-template/.agents/skills/cc-refactor/SKILL.md project-template/.agents/skills/cc-release/SKILL.md project-template/.agents/skills/cc-resume/SKILL.md project-template/.agents/skills/cc-review/SKILL.md project-template/.agents/skills/cc-spec/SKILL.md project-template/.agents/skills/cc-stack/SKILL.md project-template/.agents/skills/cc-test/SKILL.md tests/installer/harness-commands.test.js tests/installer/cli.test.js docs/superpowers/plans/2026-12-17-feat089-band-agents-installed-on-codex-with-a-read-only.md`, then `git add project-template/.codex/agents`.
  - [ ] [T-003-I] `git commit -m "feat: --codex installs the band agents as Codex agents and the skills dispatch them with spawn_agent [FEAT-089]"`

### Task 4: the wiki and README

**Files:**
- Modify: `.github/wiki/pages/Harness-Support.md` (Codex table rows, lines 54, 56, 59, 61; notes, lines 63-65)
- Modify: `.github/wiki/pages/Architecture-Overview.md` (install tree, after line 162 and after line 201)
- Modify: `README.md` (harness table, Codex row, line 122)

- [ ] [T-004] Docs (AC14)
  - [ ] [T-004-A] Modify `.github/wiki/pages/Harness-Support.md`:
    - Row `Guards 5, 6 and 7`: `for a band role` becomes `for a conductor role`, and the row ends `. For a conductor-<role> agent Guard 7 also enforces the role's Claude Code tool list; see Band agents`.
    - Row `Input to a running command` becomes: `Codex's write_stdin does not reach the hook, so no guard sees input typed into a command that is already running. An agent can write only to its own session's commands, not its parent's (measured on codex-cli 0.178.0 on Linux), and a role without a shell can start only the allowed plain reads, so this concerns the shell roles (code, qa, security, test-writer) and the main session`.
    - Row `cc-* commands`: `a step that needs a skill or agent the Codex install lacks is rendered as its in-session fallback` becomes `a step that needs a skill the Codex install lacks is rendered as its in-session fallback, and a step that dispatches a band agent calls spawn_agent for it (see Band agents)`.
    - Row `Band agents` becomes: `Installed since [FEAT-089] in .codex/agents/, one conductor-<role>.toml per role, proxy and define-review included; files of your own in .codex/agents/ are kept, and the prefix keeps them apart. They are rendered from the Claude Code agents with a Codex preamble and no model, so each agent runs on the session's model. cc-spec (analyst, ux and spec), cc-plan --delegate (plan), cc-review --spec --plan (audit), cc-test (qa), cc-docs --release (docs) and cc-release <version> (release) install the role's envelope and call spawn_agent with the agent's agent_type and fork_turns "none", so the agent starts from its brief alone. **On Codex the guards are the only limit on a role:** an agent file cannot set its own sandbox or approval policy, and Codex has no per-agent tool list. What a role may run there: one plain read of one file inside the project through the shell (cat, cat -n, head, tail or sed -n 'A,Bp', or Get-Content, gc, cat or type with a count), judged by Guards 4 and 1 as a Read; code, qa, security and test-writer also the commands their run or envelope records; a patch only with Edit or Write in the role's Claude Code tool list, and creating, moving or deleting a file only with Write; no dispatch of or message to another agent; anything else, MCP tools and view_image included, is blocked. Codex loads .codex/agents/ only in a project it trusts: in an untrusted one spawn_agent answers unknown agent_type (measured on codex-cli 0.178.0 on Linux), and in a trusted one nothing limits a band agent until its hooks are trusted too. The scripts the dispatching skills run (orchestrate.mjs, release.mjs, docs-sync.mjs, ticket.mjs) start their child processes with files for input and output, so they run in Codex's default sandbox.` followed by the row's existing `[BUG-118]` sentence, unchanged. (Code spans as in the surrounding rows.)
    - The note on the five measured rows gains, after `are pinned by the adapter tests`: `; since [FEAT-089] the docs and audit rows end in the tool mask's ROLE_TOOL_DENIED, which answers before Guards 5 and 6`.
    - After the `[FEAT-090]` note, add: `The [FEAT-089] rows (bounded reads, the adversarial corpus of the read allowance, the tool masks, define-review and proxy) are pinned by the adapter tests through the real guard, and their payloads are in tests/fixtures/codex-payloads.js. Their live check in real Codex is pending ([FEAT-091]), as is that of orchestrate.mjs envelope audit, envelope qa and envelope --clear in Codex's default sandbox.`
  - [ ] [T-004-B] Modify `.github/wiki/pages/Architecture-Overview.md`: after the `.codex/hooks.json` line add `|   +-- .codex/agents/conductor-*.toml   Band agents and proxy as Codex agents, only with --codex (FEAT-089)`; after the `docs-sync.mjs` line add `|   +-- child-process.mjs          Runs a child with files for its input and output (Codex sandbox, FEAT-089)`.
  - [ ] [T-004-C] Modify `README.md` line 122, Codex row: third column `Guards 2, 3, 5, 6 and 7 enforced after hook trust (5–7 for a conductor-<role> subagent, which Guard 7 also holds to its tool list); Guards 1 and 4 on a shell read of one named file; Guard 3 also covers PowerShell; a guard question is a block`; fifth column `Installed as conductor-<role> agents in .codex/agents/; the guards are their only limit` (code spans as in the row). No other README line changes.
  - [ ] [T-004-D] Run `npx vitest run tests/wiki tests/tools/repo-invariants.test.js`. Expected: pass whole.
  - [ ] [T-004-E] `git add -u .github/wiki/pages/Harness-Support.md .github/wiki/pages/Architecture-Overview.md README.md docs/superpowers/plans/2026-12-17-feat089-band-agents-installed-on-codex-with-a-read-only.md`
  - [ ] [T-004-F] `git commit -m "docs: the wiki and README state the band agents on Codex, what a role may run there, and that the guards are its only limit [FEAT-089]"`

### Task 5: full suite, baseline and closeout

- [ ] [T-005] Verify, record the Windows skips and tick
  - [ ] [T-005-A] Run `npm test`. Expected: exit 0, no failure, and on this Linux run no new skip.
  - [ ] [T-005-B] Run `git diff --stat origin/main -- project-template/.claude/settings.json project-template/.codex/hooks.json project-template/.opencode project-template/.agents/hooks project-template/.agents/plugins project-template/.claude/agents scripts/security-scan.mjs tests/hooks/guard5.test.js tests/hooks/guard6.test.js tests/hooks/opencode-guard.test.js tests/hooks/antigravity-guard.test.js tests/fixtures/guard3-reference.sh` (expected: empty) and `cmp .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs` (expected: exit 0).
  - [ ] [T-005-C] Modify `tools/skip-baseline.json`: add to `ci-windows-node24`, in sorted position, the eight identities of Test predictions (Full suite), each `<repo path> > <fullName>` with `fullName` read from `npx vitest run tests/hooks/codex-guard.test.js tests/scripts/child-process.test.js --reporter=json --outputFile=$TMPDIR/feat089.json` (then delete that file). `ci-node20` and `ci-node24` unchanged. Run `npx vitest run tests/tools/skip-baseline.test.js` (expected: pass).
  - [ ] [T-005-D] `git add -u tools/skip-baseline.json docs/superpowers/plans/2026-12-17-feat089-band-agents-installed-on-codex-with-a-read-only.md`, `git commit -m "test: the Windows leg's skip baseline names the FEAT-089 POSIX-only rows [FEAT-089]"`.

## Test list

- [ ] [T-101] `tests/scripts/child-process.test.js` (Task 1): stdout and stderr apart, as strings and as Buffers; exit codes 0 and 3; stdin and no input; timeout; missing binary; maxBuffer; unwritable temp directory without starting the child; a removal that always fails; POSIX modes; the temp directory empty after every case (AC16); the four scripts' imports, and the base scanner's `spawnSync` kept (AC17, O2).
- [ ] [T-102] `tests/installer/commands-parity.test.js` (Task 1): an install ships `child-process.mjs` with the router's load-time modules.
- [ ] [T-103] `tests/fixtures/codex-payloads.js` (Task 2): R2 and R3 expectations; `NO_SHELL_TEXT`, `writeRoleFiles`, `roleCall`; `READ_ROWS`, `ONLY_READ_ROWS`, `ALLOWANCE_ROWS`, `MASK_ROWS`, `PROXY_ROWS` (AC13).
- [ ] [T-104] `tests/hooks/guard7.test.js` (Task 2): no loosening without the field, every role and every corpus command, an unknown field, no mask (AC11); the tool table pinned to the sources (AC12); the mask's place in the dispatch; throws deny.
- [ ] [T-105] `tests/hooks/codex-guard.test.js` (Task 2): bounded reads on both shells and through a linked root (AC5); nothing but reads (AC6); the adversarial corpus with the review rows (AC7, Decision 11); grammar parity (AC8); masks per role with and without an envelope (AC9); `define-review` and `proxy` with controls (AC10); fixture shapes (AC13); the changed BUG-120 rows and the conductor-role pin.
- [ ] [T-106] `tests/installer/harness-commands.test.js` (Task 3): the Codex agent render, its escaping, control characters and substitutions (AC1); drift and stale `.toml` renders (AC2); the eight dispatches, no not-dispatched line, the preamble (AC4).
- [ ] [T-107] `tests/installer/cli.test.js` (Task 3): `--project --codex` beside a host agent file, and no `.codex/agents/` without `--codex` (AC3).

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (the spec is already committed).
2. Task 1: the helper and its four callers, landed and green before any dispatch is rewritten (the spec's estimate).
3. Task 2: the guard's Codex path and the adapter, with the fixtures and tests; the allowance's own review (T-002-J)
   runs inside it, before any review of the rest.
4. Task 3: the render, the install and the re-rendered skills.
5. Task 4: the wiki pages and the README row.
6. Task 5: the Windows skip baseline and the plan ticks.

The runner may fold these into one build commit; the order above is the order of the work.

## Identified risks

- **A dispatch reaches Codex without the right `agent_type`.** It would run as `codex:default`, unconfined. AC4 pins
  the sentence in all eight dispatches, and the wiki says the guards are the only limit; the live check is
  `[FEAT-091]`'s.
- **The allowance and the adapter's grammar drift.** The parity rows fail on any read the copy accepts that the
  adapter does not, and the adapter-only set is asserted exactly, so a change to either side shows up as a named
  command.
- **The mask over-denies a tool a role needs.** It allows exactly the six names the adapter produces, per the role's
  list; a tool Codex adds later is denied until an item maps it, which the spec chose (O3). The `docs` and `release`
  edge forms over-deny, with a reason saying why (Behavior).
- **`guardsFor` changes routing for the main session.** It returns `DISPATCH[name]` unchanged whenever `codexRole` is
  `null`, and the AC11 rows and the untouched Guard 5, 6, OpenCode and Antigravity suites pin that.
- **The helper changes a script's output.** The existing suites of the four scripts run unchanged (T-001-F); the one
  shape difference (`''` instead of `undefined` for a child that never started) is read by no caller, checked at
  T-001-F.
- **Temporary directories pile up.** Only when removal fails three times, by design (O9); each is `0700`, named
  `cc-child-*`.
- **Windows.** The forced-shell rows run on every OS; the eight POSIX-only rows skip there and are named in the
  baseline (T-005-C). `os.tmpdir()` reads `TEMP` and `TMP` on Windows, so the helper tests set all three variables.
- **A host's `.codex/agents/` holds a file named `conductor-<role>.toml`.** The install replaces it, as it does a
  same-named skill; the prefix makes that a deliberate name, and the wiki says the prefix is ours.
- **The re-render touches more than the 16 `cc-*` skills.** The preamble reaches all 16 by design (Decision 9);
  T-003-E halts on any other changed file, and on a non-dispatching skill changed in more than its one line.
- **`cc-review`'s step 2 on Codex still says audit has "no shell".** Imprecise once audit has the bounded read, but
  its conclusion (no envelope) is true, and a substitution for it would add a render anchor for no behaviour change.
- **The cli test spends time on two real installs.** Both are the existing `run()` path into temporary directories,
  as the other `--codex` tests do.
