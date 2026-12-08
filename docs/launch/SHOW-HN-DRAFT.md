# Show HN draft

**Nothing here publishes from an agent session.** Posting is the owner's act. This file is for review.

**Regenerated 2026-12-08 against `main` at `10a1f62`, version `1.64.0`.** This replaces the draft frozen by the 2026-09-29 pre-launch audit, whose figures were known stale. Every figure below was recomputed by its own stated method from that tree; the methods are in [Pre-post verification](#pre-post-verification). The rule that froze the old draft still holds: no figure here is patched piecemeal. On posting eve, re-run the whole verification list, and if the tree has moved in a way that changes the story, regenerate.

## Title candidates

Hacker News cuts a title at 80 characters. The length of each is counted by script, not estimated.

1. **Show HN: My AI agent's guardrail punished obedience to its own advice, twice** (76)
2. **Show HN: A governance layer for AI coding agents, every claim tied to a commit** (78)
3. **Show HN: Guardrails for Claude Code, OpenCode and Codex that log their own bugs** (79)
4. **Show HN: Seventeen releases in five days, each claim bisectable to a commit** (75)

Title 1 is the strongest because it states a specific, checkable, slightly humiliating fact, and "twice" is the part a reader will want explained. Title 3 names the harnesses, which helps a reader self-select, at the cost of sounding like a product line. Title 4 is the weakest: velocity is not a virtue and a reader is right to be suspicious of it.

The frozen draft's first title ran to 106 characters and would have been cut.

---

## Body

**Word count: 599**, counted by script over the body between the horizontal rules, not estimated. Under the 600 ceiling.

---

code-conductor is a governance layer for AI coding agents: hooks that check what an agent may run before it runs, a spec and a plan you approve before any code is written, and memory the next session reads. I built it for Claude Code. It now also installs for OpenCode, Antigravity CLI and Codex CLI, with less coverage on each; the README states how much.

It started as a personal config. It became something I would show you because of what auditing it turned up.

The chain opened on a cosmetic bug: `git add` printed a warning on files that staged correctly.

Chasing it, I found something worse. The flagship guard, a scanner that denies mass content dumps like `cat *.ts` before they burn the context window, walked the command string by match *length* instead of match *index*, until it reported an unquoted glob that was not there. The guard was fabricating the evidence for its own denials.

Worse than fabricating: it punished obedience. Its deny message tells you to use targeted greps instead of dumps. Doing exactly that produced commands the guard then denied, because it read quoted patterns as code. I recovered every denial from one real working session and re-scanned each one: **47 events, 43 unique commands.** The population grew from 41 to 43 mid-measurement, because two of the scripts I wrote to perform the measurement were themselves denied by the bug I was measuring.

The fixes flipped **36 of 43** from deny to allow with **zero unplanned regressions**, because the rows that moved were written down as acceptance cases before any code changed.

Then, this month, it did it again, while I recorded the demo at the top of the README. Denied `cat *.ts`, the agent did what the denial said and reached for the Grep and Glob tools the message recommends. It reported that its host exposed neither. It fell back to `find`, and the guard denied that too, without saying that a depth limit would have passed. Same class, ten weeks later: advice that could not be followed. The same recording showed a red hook error on every prompt on a Mac: the template registered a PowerShell hook on every platform. Both were filed from that recording and are fixed, in `1.62.3` and `1.63.0`.

Seventeen releases in five days that September, each with its red states predicted by suite and by case name before they ran. The discipline that made it survivable: **no claim without a measurement, and instruments are as suspect as the code they measure.** A version gate that reported FAIL on five locations that agreed. An id counter that read a plan file's statement of its own expected output back as evidence. A test whose label announced "111 rows" while asserting 127. Each is in a registry of retired instruments, so the next one gets written by someone who has met the list.

**What it is not:** not a sandbox, not a security boundary, not a model. It does not contain a hostile process and was never built to. It is a discipline layer, and it is advisory.

**What is still broken**, because you would find it anyway: one false positive of that guard is still live. A second install can print a recovery hint it cannot prove is needed. And off Claude Code the coverage is partial: on Codex CLI one guard of seven applies. All three are in the README.

The backlog is the artifact I would point you at. It carries amendments above the text they amend, and wrong guesses recorded beside the probe that overturned them.

---

## Link targets

| Link | Target | Why |
|---|---|---|
| the repo | `https://github.com/yeisonrestrepo/code-conductor` | the obvious one |
| the backlog | `AGENT-READABLE BACKLOG.md` | the living artifact; the whole pitch of the post |
| the two issues from the recording | `#442` and `#454` | the "twice": each has the transcript, the cause and the reproduction |
| a closeout record | `.claude/memory/project.md`, the `1.33.0` closeout | the idempotency rule and the self-corrected diagnosis |
| a second closeout | `.claude/memory/project.md`, the `1.32.2` closeout | a release verifying its own record |
| the registry | `tools/README.md` | five retired instruments with their failure modes |
| coverage per harness | README, "Supported harnesses", and the wiki's Harness Support page | the answer to "does it work on mine" |

## Pre-post verification

Every number in the body traces to one of these. **Re-check each before posting**, because a stale figure in a Show HN thread is the one thing that cannot be walked back. The value each method returned on 2026-12-08 is in parentheses.

- 47 events / 43 unique commands, and the population growing from 41 to 43: `.claude/memory/project.md:991` (the line number held; if it moves, `grep -n '47 denial events' .claude/memory/project.md`)
- 36 of 43: the table in that same section, `project.md:1003`
- zero unplanned regressions, and the rows written down in advance: `project.md:1005`
- the walk slicing by match length instead of match index: `project.md:804` and `project.md:1009`
- seventeen releases 2026-09-25 to 2026-09-29: `grep -cE '^## \[[0-9.]+\] - 2026-09-2[5-9]' CHANGELOG.md` (17; the frozen draft said thirteen)
- "ten weeks later": the last September fix release to `1.63.0`, 2026-09-29 to 2026-12-08
- the recording episode: `[BUG-113]` in the `1.62.3` CHANGELOG entry and issue `#442`; `[BUG-114]` in the `1.63.0` entry and issue `#454`, whose body carries the session transcript in which the agent reports it has neither tool
- both issues filed from the recording, on different days: `#442` opened 2026-12-07 and `#454` opened 2026-12-08 (UTC), read with `gh issue view <n> --json createdAt`; the first take, on 2026-12-07, showed both defects
- the version gate failing on five agreeing locations, and the id counter: `tools/README.md`, registry items 3 and 2
- five retired instruments: `grep -c '^### [0-9]' tools/README.md` under "The registry of retired instruments" (5)
- the "111 rows" label against a 127 assertion: the `1.33.0` closeout, `project.md:1617`
- the live false positive: issue `#466`, whose table is re-runnable with the `probe` function in its body (2026-12-08: the `P7` and `P4` chains deny, each half alone allows); also README, "Known limits"
- the recovery hint: README, "Known limits"
- one guard of seven on Codex CLI: README, "Supported harnesses", the Codex CLI row against the Claude Code row

Dropped from the frozen draft because no record backs the wording any more, the defect is fixed, or there was no room:

- "a check that had never once fired correctly in the shape I believed it did": not traced to a record line, so not repeated
- "seven bytes at a time": backed after all, by the comment above the `KNOWN-FP P7` rows in `tests/fixtures/guard3-corpus.js` ("shaving 7 characters off the FRONT per iteration"); left out of the body for length, not for truth
- the installer's stub warning on fresh installs: fixed, and the README's Quickstart now cites the test that pins the silence
- "one filed defect is open": the defect the frozen draft meant closed long ago. Today one is open again, `[BUG-115]` (issue `#466`), and it is the false positive the "still broken" paragraph already names, so it is not counted twice
- the heredoc paragraph (`[BUG-047]`): true and still in the record, cut for length to make room for the December episode
