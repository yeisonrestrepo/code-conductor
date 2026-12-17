# BUG-120: Codex guards ignore patches, subagents and dispatches, and the lean profile fails open on Guard 3

**Status:** Approved 2026-12-17 (epic pre-approval); the items under "Needs owner OK" await the owner.

**Item:** `[BUG-120]`, issue #503 (labels `bug`, `security`). Pillar 5: infrastructure, ecosystem and QA.

## Problem

On Codex only Guard 3 acts. `.codex/hooks/conductor-guard.mjs` passes Codex's payload to the
unchanged `.claude/hooks/pre-tool-use.mjs` as received, and the guard does not know Codex's tool
names: `apply_patch` (Guard 2, Guard 5), `collaborationspawn_agent` and its siblings (Guard 6),
and a subagent's `agent_type: conductor-<role>` (Guards 5, 6, 7). Under `lean`, Guards 1 and 3
answer `ask`, which Codex treats as a failed hook and runs the call: a fail-open. Guard 2 always
asks, so it fails open the same way.

## Solution

All in the adapter; the guard is not forked and `.codex/hooks.json` is not edited (its matcher
is already `.*`, so nobody has to trust the hooks again).

1. **Identity.** A non-empty string `agent_type` of `conductor-<role>` becomes `<role>`; any other
   becomes `codex:<name>`, never a band role. A present `agent_type` that is not a non-empty
   string denies the call. Absent means the main session.
2. **`apply_patch`.** `tool_input.command` is parsed with the OpenCode plugin's strict grammar
   (same `MARKER`, pinned by a test). Each file becomes one guard call: `Add File` → `Write`,
   `Update File` / `Delete File` → `Edit`, a `Move to` target → `Write`. Paths resolve against
   the call's `cwd` and must sit strictly inside the project, judged on the real path (the
   deepest existing ancestor is resolved, so a symlink or junction pointing out is caught; a
   dangling link denies). A patch that does not parse, names no file, or has a `\`, absolute or
   outside path is denied. Inside a file section only hunk lines (`+`, `-`, space, `@@`, empty)
   and exact markers are accepted; outside one only exact markers and empty lines. A line whose
   first text after Unicode White_Space or U+FEFF is `***` must be an exact marker, because
   Codex's Rust parser trims U+0085 where JS `trim()` does not. The first denial denies the patch.
3. **Collaboration tools.** Matched by name with or without any namespace prefix:
   `spawn_agent` → `Agent` (`agent_type`, `task_name`, `message` → `subagent_type`, `description`,
   `prompt`), `send_message`, `followup_task`, `send_input`, `resume_agent` → `SendMessage`. Any
   other tool whose name contains `collab`, `agent`, `spawn`, `followup`, `send_input` or
   `send_message` (for example `close_agent`, `spawn_agents_on_csv`) is denied for a band role;
   from anyone else it passes as today.
4. **No ask reaches Codex.** A guard `ask` is rewritten to `deny`, with the guard's reason and a
   note that Codex cannot ask. Every other reply passes byte for byte, as before.
5. **Lean on Codex** means deny. The installer reports it when `--codex` and `--profile lean`
   are used together.
6. **`write_stdin`** is documented as not checked.

Claude Code, OpenCode and Antigravity installs are unchanged; only the Codex adapter, one
installer report line and the wiki's Codex table change.

## Acceptance criteria

- AC1: the five rows of the issue's first table end in a denial in the adapter tests.
- AC2: no `ask` reaches Codex (lean, `CC_PROFILE=lean`, `CC_GUARD3_WARN`, Guard 2).
- AC3: the main session can create a file, edit one, delete one and dispatch an agent during its run.
- AC4: a malformed or escaping patch is denied; a multi-file patch is judged file by file.
- AC5: the existing BUG-094 Codex suite passes unchanged.

## Needs owner OK

- **Absolute patch paths are denied even inside the project**, as in OpenCode. Codex's own
  `apply_patch` instructions ask for relative paths, so the cost should be small.
- **`send_input` and `resume_agent`** (the older multi-agent tool names) are mapped to
  `SendMessage` in addition to the issue's three, so the older catalogue is covered too.
- **A bare `agent_type` such as `docs` stays `codex:docs`**, as the issue's table and BUG-108
  require. Taking it for a band role would also exempt it from Guard 6's write surface during a
  run, which band roles skip. `conductor-<role>`, the name #505 installs, is the band role.
- **Lines outside a file section other than markers and empty lines are denied**, so a patch
  wrapped in a heredoc (`apply_patch <<'EOF'`) is refused; the issue says Codex sends the bare patch.
- **Unknown multi-agent tools from the main session or a non-band subagent pass** (the
  guard allows tool names it does not know); only band roles are denied, as the issue states.
- **Guard 2 now denies on Codex for the main session too**: overwriting with `Add File` is
  refused with a note; editing with `Update File` remains the path.
- **The lean notice is a report line from `installCodexHook`**, printed only when the hook entry
  is installed. The Codex-only install of #485 calls that function without `profile`, so it
  prints nothing there until `profile` is passed.
