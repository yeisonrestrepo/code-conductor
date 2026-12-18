# FEAT-087: compaction reset, cc-metrics, superpowers and design skills on Codex

**Status:** Approved 2026-12-17 (epic #471 pre-approval; the four choices under Owner decisions approved 2026-12-18)

**Item:** `[FEAT-087]` (issue #507). Pillar 5: infrastructure, ecosystem and QA.

## Problem

Four conveniences a Claude Code install gets are missing on a `--codex` install:

1. The turn counter (`.claude/memory/turn-count.txt`) is reset by Claude Code's `PostCompact`
   hook only, so after a Codex compaction the context warning keeps counting.
2. `cc-metrics` is excluded from the Codex skills (`CODEX_EXCLUDED`), because its reader parses
   Claude Code's logs only.
3. The superpowers offer runs `claude plugin install` and checks Claude Code's registry; on a
   Codex install `superpowers plugin already installed` says nothing about Codex.
4. The frontend design skills are installed to `.claude/skills/`, which Codex does not read.

The flow status line has no Codex equivalent (`tui.status_line` cannot run a command) and is out of scope.

## Measured facts (codex-cli 0.172.0, Windows, 2026-12-17)

- `superpowers` is listed by `codex plugin list` as `superpowers@openai-curated-remote` (7.1.0) for a
  ChatGPT login. `openai/plugins`' git marketplace is named `openai-curated`, but it is not in scope
  on a fresh `CODEX_HOME` (`plugin superpowers was not found in marketplace openai-curated`), and the
  remote catalog needs a ChatGPT login.
- `npx skills@1.9.0 add <src> --skill <name> -a codex --copy -y` writes `.agents/skills/<name>/` and the
  same `skills-lock.json` entry shape as `-a claude-code`.
- `npx impeccable@4.11.1 install -y --providers=codex --scope=project` writes `.agents/skills/impeccable/`
  and merges `PostToolUse` and `Stop` entries into `.codex/hooks.json`, keeping existing entries.
- A rollout file's first record is `session_meta` with `payload.cwd`; `event_msg` records with
  `payload.type: "token_count"` carry `info.total_token_usage` and `info.last_token_usage`
  (`input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`, `total_tokens`)
  and `info.model_context_window`.

## Solution

### 1. Compaction reset

- `project-template/.codex/hooks.json` gains a `PostCompact` entry whose bootstrap is the
  `UserPromptSubmit` one: it imports `.codex/hooks/conductor-context.mjs`, so the existing fingerprint
  owns it and the merge adds it once.
- `conductor-context.mjs` reads `hook_event_name`. On `PostCompact` it runs the project's unchanged
  `.claude/hooks/post-compact.sh` with the same bash, cwd and env as the context hooks and writes
  nothing to stdout (the reset is the effect; Codex's handling of `PostCompact` output is not measured).
  Every other event keeps today's behaviour.
- The installer's line becomes `installed the Codex context hooks (verbosity, context guard, compaction
  reset) in .codex/hooks.json`. An existing install gets the entry by merge, which already reports
  `updated the Codex hooks ... re-trust` (BUG-100), so the trust warning ships with the change.

### 2. cc-metrics on Codex

- New `scripts/codex-metrics.mjs`, read-only and zero-dependency. It walks
  `<--dir | $CODEX_HOME/sessions | ~/.codex/sessions>` (year/month/day, bounded depth) for
  `rollout-*.jsonl`, keeps a file only when its `session_meta` `cwd` is the project root or a folder
  inside it (case-insensitive on Windows), and sums each session's last `total_token_usage`. It
  reports sessions, requests (`token_count` events), unparsable lines, compactions (`compacted`
  records), input / cached / output / reasoning tokens, cache hit, a by-session table with each
  session's peak context, and the existing R3 (context peak) and R4 (cache hit) rules. Unknown or
  malformed records are counted or skipped, never guessed at.
- `scripts/session-metrics.mjs` main: a first argument `--codex` hands the rest to the Codex reader.
  `parseArgs` and every Claude Code path are unchanged.
- `cc-metrics` leaves `CODEX_EXCLUDED` and gains Codex substitutions: the reader runs with `--codex`,
  the intro names Codex's session files, and the worktree sentence names `--dir` as the sessions folder.
  `deploy.mjs` keeps retiring only the still-excluded `cc-orchestrate`; an older `cc-metrics` render
  is overwritten by the new one.

### 3. superpowers on Codex

- `plugins.mjs` gains `offerCodexSuperpowers`, the same consent rule, spawn-through-files, timeout and
  never-throw contract, running `codex plugin add superpowers@openai-curated-remote`. There is no
  pre-check: `codex plugin list` queries a remote catalog, and one measured run took over two minutes.
  So a skipped offer says `not offered` and a declined one `left as it is`, never `not installed`, and an
  `already installed` reply counts as already. An interactive re-run asks again.
- Every line names its agent: `superpowers plugin already installed for Claude Code`,
  `installed the superpowers plugin for Codex; start a new Codex session to load it`,
  `superpowers plugin not installed for Codex (<reason>); install it yourself: codex plugin add ...`
  (a failed install only).
- One answer covers both agents: `bin` memoises the answer, and when `--codex` is set the Claude Code
  prompt names both commands.

### 4. Frontend design skills on Codex

- `frontend-skills.mjs` gains a target table (`claude`, `codex`). Codex: skills in `.agents/skills/`,
  `skills ... -a codex`, `impeccable ... --providers=codex`, the hook looked up in `.codex/hooks.json`,
  the record at `.codex/frontend-skills.json`, every line prefixed `frontend design skill <name> for
  Codex:`. The Claude Code target is byte-for-byte today's behaviour.
- The Codex disclosure stands alone, because Claude Code's offer may not ask: it also says that the hook,
  once approved in `/hooks`, runs on the agent's edits even when the user denies the model's commands (the
  vendor's README; not measured in Codex), that the install puts the engine binary into
  `~/.impeccable/bin` (measured), and that the skill fetches from `impeccable.style` and is not pinned to a
  commit. When one question covers both agents, only what differs on Codex follows Claude Code's text.
- It says Impeccable's hook edits `.codex/hooks.json`, so Codex asks for trust again
  and the guards are off until the hooks are re-trusted; an installed Impeccable says it again.
- `bin` offers the Codex skills on `--project --codex` when the project classifies as frontend or
  fullstack, after the Claude Code offer, with the same memoised answer and one classification.

## Answers to the issue's questions

- superpowers present: the BUG-117 in-session fallbacks stay; the Codex skills do not change on
  superpowers' presence (detecting a plugin at skill time is not reliable). See Owner decisions.
- One `--with-plugins` (and one `--with-frontend-skills`) covers both agents, one line each.
- Not split: the four parts share the `--codex` install path and ship together with the one
  `.codex/hooks.json` change.

## Owner decisions

All four approved 2026-12-18.

1. Marketplace `openai-curated-remote` (measured, ChatGPT login only) versus `openai-curated` (the git
   marketplace, not in scope by default).
2. Codex frontend record at `.codex/frontend-skills.json`.
3. Superpowers-present behaviour of the Codex skills unchanged (fallbacks kept).
4. `scripts/` is deployed whole, so every `--project` install also gets the inert
   `.claude/scripts/codex-metrics.mjs`, and `session-metrics.mjs` gains the `--codex` dispatch. A Claude
   Code session never runs either path.

## Acceptance

- A `PostCompact` payload to the Codex adapter resets `turn-count.txt` to 0 and prints nothing.
- `--codex` installs `.agents/skills/cc-metrics/SKILL.md`, which runs the reader with `--codex`; the
  reader reports only sessions whose cwd is in the project.
- `--codex` offers superpowers and the frontend skills for Codex under the existing consent rules and
  never fails the install; every superpowers line names its agent.
- Without `--codex`, the installed files are byte-identical apart from Owner decisions item 4, and
  the only output change is the Claude Code superpowers `already` line naming Claude Code.
