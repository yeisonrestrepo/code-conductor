---
name: cc-metrics
description: "(Conductor) Report token and time spend from local session logs, with recommendations. Use when the user asks for /cc-metrics or cc-metrics."
---

> code-conductor: in this skill, Read, Grep and Glob mean reading and searching files with your shell; Edit and Write mean your file-editing tool; Bash means your shell. `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the skill. A band agent is the Codex agent conductor-<role> in .codex/agents/: a step that dispatches one says how.


Read-only. This skill reads Codex's local session files (`$CODEX_HOME/sessions`, by default `~/.codex/sessions`) for the sessions started in this project or a folder inside it, and prints one compact report. It registers no hook and writes no file.

## Step 1 — Run the reader

Resolve the reader by presence, the deployed copy first, and run it once:

```bash
M=.claude/scripts/session-metrics.mjs; [ -f "$M" ] || M=scripts/session-metrics.mjs; node "$M" --codex '$ARGUMENTS'
```

If neither file exists, output `"cc-metrics: reader not found. Run the installer with --project."` and stop.

## Step 2 — Relay the report

Output the reader's stdout verbatim, inside one code block. Do not open, grep or summarize the log files yourself: the report already holds every number, and reading the logs would spend the tokens this command measures.

Every recommendation line quotes the number it rests on. Values labelled `est` are estimates (characters / 4). A line starting `cc-metrics: no session logs at` or `cc-metrics: failed:` is the whole report: relay it and stop. `--dir <folder>` reads the session files under another folder instead of `$CODEX_HOME/sessions`.
