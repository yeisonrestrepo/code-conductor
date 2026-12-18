# FEAT-091: run the real Codex CLI in CI against an installed project

**Status:** Approved 2026-12-17. The owner's OK on all five Needs-owner-OK items (triggers, Ubuntu and Windows on
Node 22, Codex pinned at 0.178.0, the Linux sysctl step, not a required check) is recorded in PR #511 comment
7813662167, posted by the contributor.

**Item:** `[FEAT-091]` (issue #502, intake in PR #510). Pillar 5: infrastructure, ecosystem and quality assurance.

## Problem

No test runs Codex. `tests/hooks/codex-guard.test.js` and `tests/hooks/codex-context.test.js` feed the adapters
hand-written payloads, so they prove what the adapter does with that input, not what Codex sends or how it treats the
answer. Four defects were found only by running the real CLI.

## Solution

- `tests/live/codex/mock-provider.mjs`: a local HTTP server that plays the model. Each `POST /v1/responses` streams
  `response.created`, one `response.output_item.done` with the scripted item and `response.completed` with a `usage`
  object. Every request body is kept: the next request carries each call's outcome and the instructions that reached
  the model. Helpers build the measured items: `exec_command`, `apply_patch`, code-mode `exec`, `spawn_agent` and
  `wait_agent`.
- `tests/live/codex/harness.mjs`: temporary `HOME`, `CODEX_HOME` and project; `npm pack` and install of the tarball
  with `INSTALL_FLAGS = ['--project', '--codex', '--no-deps']`; a `config.toml` for the mock provider that trusts only
  the test project; a PreToolUse recorder hook added ahead of the guard in the test project's `.codex/hooks.json`;
  `codex exec --skip-git-repo-check --dangerously-bypass-hook-trust -` with the prompt on stdin.
- `tests/live/codex/payload-shape.mjs`: the PreToolUse fields the adapter and `pre-tool-use.mjs` read, per call kind
  (Bash, apply_patch, spawn_agent, a subagent's Bash), as codex-cli 0.178.0 sends them.
- `tests/live/codex-cli.live.test.js`, run only through `tests/live/vitest.config.mjs`. The root config excludes
  `tests/live/**`, so `npm test` and `tools/skip-baseline.json` are unchanged.
- `.github/workflows/codex-live.yml`: Ubuntu and Windows legs, Node 22, Codex installed with
  `npm install -g @openai/codex@<pinned>` (never added to `package.json`); payloads uploaded as an artifact.
- `tests/unit/codex-live-harness.test.js` covers everything that needs no Codex binary and runs in `npm test`.

## Answers to the issue's questions

- **Trigger:** pull requests to `main` that touch the Codex surface (`project-template/.codex/**`, `.agents/**`,
  `.claude/hooks/**`, `AGENTS.md`, `lib/installer/**`, `bin/**`, `package.json`, `tests/live/**`, the workflow),
  a weekly run on Monday against `latest`, and `workflow_dispatch` with an optional version.
- **Legs:** `ubuntu-latest` and `windows-latest`, `fail-fast: false`.
- **Pinned version:** `CODEX_PINNED: '0.178.0'` in the workflow, moved by hand in its own PR with the wiki's
  "checked against" line.

## Measured while writing this (Windows 11, codex-cli 0.172.0 and 0.178.0)

- `spawn_agent` takes `fork_turns` as a string (`all` or `none`); an integer is rejected, although the hook has already
  seen the call. The hook sees it as `tool_name: "collaborationspawn_agent"`.
- Corrected 2026-12-18 (this line said there was no `agent_type` argument; it was measured with no agents installed).
  With 0.178.0, Codex offers `agent_type`, listing each agent by name, only when the project has `.codex/agents/` and
  is trusted. With no agents, or in an untrusted project, the schema has no such argument.
- `agent_type: "conductor-audit"` with `fork_turns: "none"` starts a child whose request carries that agent's
  `developer_instructions`, and the child's own hook payload carries `agent_type: "conductor-audit"`. The child also
  receives the project's `AGENTS.md`. An unknown name is answered `unknown agent_type '<name>'` and starts no child.
- In the workspace-write sandbox, on Windows and on Linux (WSL2 Ubuntu), a shell command has `CODEX_SESSION_ID`, equal
  to the `session_id` its hooks receive, and `CODEX_SANDBOX_NETWORK_DISABLED=1` (0.178.0, 2026-12-18).
- A minimal `cc-orchestrate` cycle passed on 2026-12-18 with codex-cli 0.178.0 and `sandbox_mode = "workspace-write"`,
  on Windows 11 (PowerShell 5.1, `[windows] sandbox = "unelevated"`, temp folder writable) and on WSL2 Ubuntu (Node
  22.24.0). It was a one-off probe outside this suite, on an install built from `2a11e62` (#506 before its merge). The
  model was scripted, so it shows the mechanics, not a real model following the skill. In one session:
  - `node .claude/scripts/orchestrate.mjs start FEAT-011`: exit 0, `run FEAT-011 started; ... dependency scan not
    covered for no network access in the Codex sandbox`.
  - `node .claude/scripts/orchestrate.mjs install spec`: exit 0, prints the envelope with scope `docs/specs/**`.
  - `spawn_agent` with `agent_type: "conductor-spec"`, `fork_turns: "none"`: `{"task_name":"/root/spec"}`. The child
    added `docs/specs/demo-design.md` with `apply_patch`; the parent saved its report to `.conductor/handback/spec.txt`.
  - `node .claude/scripts/orchestrate.mjs handback spec < .conductor/handback/spec.txt`, inside `cmd /c "..."` on
    Windows: exit 0, `spec handed back boundary_routed`.
  - `node .claude/scripts/orchestrate.mjs end --abandon`: exit 0, `run FEAT-011 abandoned at boundary_routed before
    verify_pass`. No approval, Build or Verify step was run.
- The same probe on Windows with `[sandbox_workspace_write] exclude_tmpdir_env_var = true` and `exclude_slash_tmp = true`
  (this harness's Windows config) failed at `start`, exit 1: `ORCH_TEST_COMMAND_UNRESOLVED: detect-stack returned no
  result for <project>: EPERM: operation not permitted, mkdtemp '<temp folder>\cc-child-XXXXXX'`. The two settings were
  only tried together, and not on Linux.
- A subagent's own call carries `agent_id` and `agent_type`; the parent's calls do not.
- A code-mode `exec` reaches PreToolUse as `Bash` with the inner command.
- On Windows `sandbox_mode = "workspace-write"` was downgraded to read-only and every command was rejected "by policy"
  until `[windows] sandbox = "unelevated"` was set; the harness writes that block on Windows only.
- On the `windows-latest` runner (PR #511, run 50106304998) that sandbox refused every command: "cannot enforce split
  writable root sets directly; refusing to run unsandboxed". A local machine did not reproduce it. On Windows the
  harness therefore also sets `[sandbox_workspace_write] exclude_tmpdir_env_var = true` and `exclude_slash_tmp = true`,
  so the project is the only writable root, and resolves the temp root with `realpathSync.native` so an 8.3 short name
  (`RUNNER~1`) never gives the project a second spelling. This narrows the sandbox; nothing runs unsandboxed.
- The mock provider must run in the same process as an asynchronous `spawn`; `spawnSync` blocks it.

## Acceptance Criteria

1. The live suite asserts: `cat *.log` is denied and its file content never reaches the model, `echo ok` runs, the
   verbosity line reaches the model, the guard blocks from a subdirectory, a patch applies, a subagent's call
   reaches the hook, and a band agent dispatched by name runs with its own instructions and is held to its role.
2. It checks the recorded Bash, apply_patch, spawn_agent and subagent payloads against `payload-shape.mjs` and fails
   when a relied-on field is renamed, retyped or missing.
3. A missing Codex binary skips the suite locally and fails it in CI (`CI` set).
4. The job needs no API key, no secret and no outbound call to a model provider; `dependencies` stays `{}`.
5. `--dangerously-bypass-hook-trust` is used only on the test's temporary project.
6. Every action is pinned to a SHA (the existing BUG-070 test covers the new workflow).

## Extending when the siblings land

`INSTALL_FLAGS` is the one place the install is chosen. When the Codex-only install
(`feat/issue-485-feat085-codex-runtime-dir`) lands, its flag joins that list; when `AGENTS.md` (PR #499) lands, the
verbosity assertion can also check that `AGENTS.md` reached the model. #503 and #504 can add scripted calls and
shape rows for the kinds they teach the adapter.

## Out of Scope

Any change to guard or adapter code (#503, #504); making the job a required check.
