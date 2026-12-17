---
name: verbosity
description: "Response verbosity protocol: reads the level from ~/.claude/memory/verbosity.md and applies the MIN, INFO or VERBOSE output rules to every reply"
type: skill
---

# Verbosity

The level lives in `~/.claude/memory/verbosity.md`, as the value after `VERBOSITY:`. It defaults to MIN when the file is absent or the value is unrecognized. Each level exists so the user reads as much as they asked for and no more.

## Levels

### MIN (default)
- A short, direct reply; skip greetings and filler.
- `[CHANGES]` lists the modified files; explain further when the user asks.
- On real ambiguity, ask one clarifying question.

### INFO
- A few bullets: what changed and why.
- Tags: `[CHANGES]` + `[REASON]`.

### VERBOSE
- Full explanation; prose is fine.
- All applicable tags: `[CHANGES]`, `[REASON]`, `[PLAN]`, `[BUG]`.

## Application

A `UserPromptSubmit` hook (`verbosity-remind.sh`) injects a short reminder of the active level before each response, so the level holds as the context fills. A change to `verbosity.md` takes effect on the next prompt. To change the level, re-run the installer with `--verbosity MIN|INFO|VERBOSE` or edit the file. If the reminder shows an unexpected level, check that the file was saved, that `$HOME` resolves where you expect, and that `CC_VERBOSITY_SKIP=1` is not set.

VERBOSITY_HOOK_VERSION: 1.11.0
