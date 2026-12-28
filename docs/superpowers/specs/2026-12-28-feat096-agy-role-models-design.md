# FEAT-096: a model tier per band role on Antigravity CLI

Issue: #597 (part of epic #593, FEAT-100). Status: approved 2026-12-28 (the user approved the spec and the plan in advance).

## Problem

The band agents rendered for Antigravity CLI (`agy`) set no model. Every role runs on the model of the conversation that dispatches it, so a small job costs as much as a review, and the user cannot choose a model per role.

## Measurement (2026-12-28, agy 1.6.4, Windows 11)

| Question | Result | How |
|---|---|---|
| Values an agent file's `model` takes | `inherit`, `flash_lite`, `flash` and `pro`. `FLASH` and `Pro` also load, and so does an empty value | `agy plugin validate <plugin> --json`, one agent per value |
| A full model id, such as `gemini-4-carbon-high` or `gemini-pro-orchestrator`, both listed by `agy models` | Rejected: `Invalid model tier gemini-4-carbon-high. The loader skips this agent` | same |
| `opus`, `sonnet`, `haiku`, `claude-opus-5-5-high`, `flash-lite`, a label such as `Gemini Carbon (High)` | Rejected | same |
| What happens to a rejected agent in a session | It is missing from the subagents the model says it can dispatch | live run |
| Does the tier take effect | Yes. The parent ran on `gemini-4-carbon-low`. A `flash` agent ran on `gemini-4-hydrogen-tiered-high` and a `pro` agent on `gemini-helium-tiered-xhigh` | live run, `model` in each subagent's transcript |
| When it applies | Only when the agent runs as a subagent; the default is `inherit` | agy's changelog, "Added a `model` option to custom agent frontmatter" |

So agy accepts no Gemini model id in an agent file. It accepts a tier, and agy picks the Gemini model for it.

Not measured: other operating systems, other account types, and whether an account can change the model behind a tier. According to its changelog, agy also lets a subagent run on any Gemini model in the model picker. That is a choice made in the dispatch, through `invoke_subagent`'s `Model` argument, which the guard adapter blocks unless it is `inherit`; it was not tried.

After the change, the installer ran in a temporary project with `audit` set to `flash_lite`. `agy plugin validate` loaded all 13 agents, and with the project's hooks installed both dispatches ran: `conductor-audit` on `gemini-3.5-flash-lite` and `conductor-qa` on `gemini-4-hydrogen-tiered-high`.

## Decisions

1. **Tiers, not ids.** The rendered value is one of the four tiers above. "Any Gemini model agy accepts" in the issue is therefore this list. A full id is refused at install, because agy would drop the agent.
2. **Mapping.** The source is the agent's `model:` or, for a band profile, its `default-model:`. `haiku` is the repository's fast tier (FEAT-009) and becomes `flash`. `sonnet` and `opus` are core and become `pro`. `inherit`, or no key, becomes `inherit`. Any other value fails the render.

   | Tier | Roles |
   |---|---|
   | `flash` | `proxy`, `qa` |
   | `pro` | `analyst`, `audit`, `code`, `define-review`, `plan`, `security`, `spec`, `test-writer`, `ux` |
   | `inherit` | `docs`, `release` |

3. **Always on.** On Claude Code the defaults need a `- Role models:` line. An agy agent file has no such switch, and the issue asks for a model per role, so the tier applies to every dispatch.
4. **Override in `.claude/conductor.json`**, the project's existing config file, whose other keys every install keeps:

   ```json
   { "antigravity": { "roleModels": { "qa": "pro", "code": "inherit" } } }
   ```

   The `- Role models:` line was not reused: it takes Claude aliases, and `orchestrate.mjs` halts on anything else.
5. **Refuse before writing.** With `--project --antigravity` the installer validates the file before it writes anything, the global files included, and exits 1. It refuses an unknown tier, an unknown role, a value of the wrong type, a file that is not valid JSON, and a `conductor.json` that is not a regular file. A value is compared with the list after trimming and lower-casing, and only the list's own string is written, so no text from the file reaches the YAML. The message quotes the value escaped and shortened.
6. **Applied on every install.** The template is copied first, then each overridden role is written from the template with its new tier, never through a symlink. Removing an override and installing again restores the default.

## Guard adapter

No conflict. The adapter judges the arguments of `invoke_subagent`; the tier is in the agent file and is not an argument of the call. The `cc-orchestrate` notes for agy still say to pass no model, but no longer say that every role runs on agy's default model.

## Out of scope

- Codex and OpenCode renders, which do not change.
- The Claude Code tool names in agy workflows and agent bodies (#598) and the guard adapter (#595).
- A full model id through `invoke_subagent`'s `Model` argument.

## Acceptance

- Every rendered agy agent has exactly one `model:` line, from the table above.
- An override is applied and survives a second install.
- An unknown value stops the install with exit 1, a message that names the role and the accepted values, and no file written.
- Tests in `tests/installer/harness-commands.test.js`, `antigravity-models.test.js`, `deploy.test.js` and `cli.test.js`.
