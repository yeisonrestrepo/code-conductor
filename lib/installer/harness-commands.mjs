// FEAT-048 slice 3: renders every cc-* Claude Code command into an Antigravity CLI workflow
// (.agents/workflows/cc-<x>.md), a Codex CLI skill (.agents/skills/cc-<x>/SKILL.md, with its own
// preamble and fixed substitutions since BUG-117) and,
// since slice 4, an OpenCode command (.opencode/command/cc-<x>.md). Since slice 6, every band
// agent also becomes an OpenCode subagent (.opencode/agent/conductor-<role>.md), and since
// FEAT-089 a Codex agent (.codex/agents/conductor-<role>.toml).
// The rendered files are committed under project-template/ and a drift test re-renders
// them, so they are never hand-maintained copies.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SOURCE_DIRS = ['project-template/.claude/commands', 'global/commands'];

export const PREAMBLE = '> code-conductor: this command was written for Claude Code. Where it names a Claude Code tool (Read, Grep, Glob, Edit, Write, Bash, Skill, Agent), use your closest equivalent. `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the command.';

// BUG-117: the Codex skill's own preamble. It names no Claude Code skill or agent, because the
// Codex install ships neither; the substitutions below rewrite the steps that used them.
export const CODEX_PREAMBLE = '> code-conductor: in this skill, Read, Grep and Glob mean reading and searching files with your shell; Edit and Write mean your file-editing tool; Bash means your shell. `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the skill. A band agent is the Codex agent conductor-<role> in .codex/agents/: a step that dispatches one says how.';

// Commands that cannot run on Codex: neither rendered nor kept on a re-install. None since
// FEAT-087 (cc-metrics) and FEAT-088 (cc-orchestrate).
export const CODEX_EXCLUDED = [];

// Bundled skills the cc-* skills load, shipped to .agents/skills/ under the conductor- prefix.
export const CODEX_BUNDLED_SKILLS = ['critical-review', 'code-simplifier'];
export const BUNDLED_SKILL_DIR = 'skills';

export const AGENT_SOURCE_DIR = 'project-template/.claude/agents';

// The harness name of a band agent on OpenCode and Antigravity. The prefix keeps a render from
// overriding a built-in agent (OpenCode's `plan`) or a host's own `code` or `docs` agent
// (FEAT-048 slice 6). Both guard adapters strip it to find the role, and a test pins them to it.
export const AGENT_NAME_PREFIX = 'conductor-';
export const OPENCODE_AGENT_PREFIX = AGENT_NAME_PREFIX;

const OPENCODE_NOTE = 'A space was inserted after some exclamation marks and at signs, and between the arguments placeholder and an adjacent backtick, so OpenCode does not run or attach text; read the text as if the space were not there. A code-conductor agent this command names, such as audit, is the OpenCode subagent conductor-audit: add that prefix to the agent name you dispatch.';

export const AGENT_PREAMBLE = '> code-conductor: this agent was written for Claude Code. Where it names a Claude Code tool (Read, Grep, Glob, Edit, Write, Bash), use your closest equivalent.';

// Claude Code tool -> OpenCode permission key. A tool missing here throws, so a new tool in
// an agent's mask fails the drift test instead of being silently dropped.
const OPENCODE_PERMISSION = { Read: 'read', Grep: 'grep', Glob: 'glob', Write: 'edit', Edit: 'edit', Bash: 'bash' };
// OpenCode's allow also skips the user's approval prompt, which a Claude Code tool list never
// does, so the keys that act ask; the rest allow (BUG-105).
const OPENCODE_DECISION = { edit: 'ask', bash: 'ask' };

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;

// FEAT-048 slice 4: OpenCode runs every !`...` in a command template in the shell and attaches
// every @path, both outside any tool call, so the guard plugin never sees them. $ARGUMENTS is
// substituted before that pass, so an argument ending in `!` next to a backtick would form one,
// and one ending in a bare ` @` would join the next character into an @path (BUG-101).
function neutralizeForOpencode(body) {
  return body
    .replace(/!`/g, '! `')
    .replace(/\$ARGUMENTS(?=[^\s,])/g, '$ARGUMENTS ')
    .replace(/`\$ARGUMENTS/g, '` $ARGUMENTS')
    .replace(/(?<![\w`])@(?=[^\s`,])/g, '@ ');
}

export const OPENCODE_PREAMBLE = `${neutralizeForOpencode(PREAMBLE)} ${OPENCODE_NOTE}`;

// FEAT-048 slice 9: agy 1.5.18 loads custom subagents only from a plugin, and loads a plugin
// found at <project>/.agents/plugins/<name>/ with no install step.
export const ANTIGRAVITY_PLUGIN_DIR = '.agents/plugins/code-conductor';

const ANTIGRAVITY_NOTE = 'A code-conductor agent this command names, such as audit, is the Antigravity subagent conductor-audit: dispatch it with invoke_subagent and that TypeName.';

// FEAT-097: the plugin's own MCP server, search.mjs. agy names a plugin's server <plugin>_<server>, and the guard adapter
// lets a band agent call this one only.
export const ANTIGRAVITY_SEARCH_SERVER = 'code-conductor_search';

// FEAT-095: the bodies name agy's tools, so a preamble only says what each is for and where grep and glob come from.
const ANTIGRAVITY_SEARCH = `\`grep\` and \`glob\` are the tools of an MCP server: use call_mcp_tool with ServerName ${ANTIGRAVITY_SEARCH_SERVER} and ToolName grep or glob`;

export const WORKFLOW_PREAMBLE = `> code-conductor: \`$ARGUMENTS\` and an \`ARGUMENTS:\` line mean the text the user gave with the command. Read a file with read_file (StartLine and EndLine give a line range), create one with write_file, change one with edit_file, and run a shell command with run_command. ${ANTIGRAVITY_SEARCH}. That server skips files git ignores; for one of those, or if you cannot call it, run one search limited to the files you need with run_command. ${ANTIGRAVITY_NOTE}`;

export const ANTIGRAVITY_AGENT_PREAMBLE = `> code-conductor: read a file with read_file, create one with write_file, change one with edit_file and run a shell command with run_command, each only if your role lists it. ${ANTIGRAVITY_SEARCH}; if you cannot call it, read the files you need with read_file.`;

// Claude Code tool -> agy tool. agy has no grep or glob tool: the search server covers them, and an agent gets MCP
// tools without listing them. A Claude Code name fails the subagent at start ("tool not found in
// registry"), so a tool missing here throws.
const ANTIGRAVITY_TOOL = { Read: 'read_file', Grep: 'read_file', Glob: 'read_file', Write: 'write_file', Edit: 'edit_file', Bash: 'run_command' };

function readField(name, frontmatter, key) {
  const line = frontmatter.split('\n').find((l) => l.startsWith(`${key}:`));
  if (!line) throw new Error(`${name}: missing frontmatter ${key}`);
  const raw = line.slice(key.length + 1).trim();
  const value = raw.startsWith('"') ? JSON.parse(raw) : raw;
  if (!value) throw new Error(`${name}: missing frontmatter ${key}`);
  return value;
}

// Some sources carry a UTF-8 BOM; it is not content and would hide the frontmatter.
function normalizeSource(text) {
  return text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
}

function splitSource(name, text) {
  const source = normalizeSource(text);
  const match = FRONTMATTER.exec(source);
  if (!match) throw new Error(`${name}: missing frontmatter description`);
  return { frontmatter: match[1], body: source.slice(match[0].length) };
}

// Maps an agent's Claude Code tools through a harness table, in order, without duplicates.
function mapTools(name, toolsCsv, table, missing) {
  const mapped = [];
  for (const tool of toolsCsv.split(',').map((t) => t.trim()).filter(Boolean)) {
    const value = table[tool];
    if (!value) throw new Error(`${name}: tool "${tool}" has no ${missing}`);
    if (!mapped.includes(value)) mapped.push(value);
  }
  return mapped;
}

// "*": deny comes first, so every tool the source does not list is denied (measured on 1.19.6).
function opencodePermission(name, toolsCsv) {
  const keys = mapTools(name, toolsCsv, OPENCODE_PERMISSION, 'OpenCode permission mapping');
  return ['  "*": deny', ...keys.map((k) => `  ${k}: ${OPENCODE_DECISION[k] ?? 'allow'}`)].join('\n');
}

export function renderAgent(name, text) {
  const { frontmatter, body } = splitSource(name, text);
  const description = readField(name, frontmatter, 'description');
  const permission = opencodePermission(name, readField(name, frontmatter, 'tools'));
  return `---\ndescription: ${JSON.stringify(description)}\nmode: subagent\npermission:\n${permission}\n---\n\n${AGENT_PREAMBLE}\n\n${body.replace(/^\n+/, '')}`;
}

// FEAT-096: what agy 1.6.4 takes as an agent file's model. Its loader skips an agent with any other value, a full
// Gemini model id included, so nothing outside this list may be rendered.
export const ANTIGRAVITY_MODEL_TIERS = ['inherit', 'flash_lite', 'flash', 'pro'];

// Claude Code model alias -> agy tier: haiku is the fast tier, sonnet and opus are core.
const ANTIGRAVITY_TIER = { haiku: 'flash', sonnet: 'pro', opus: 'pro', inherit: 'inherit' };

// A band profile names its model under default-model, a key Claude Code does not read (FEAT-053).
function antigravityTier(name, frontmatter) {
  const key = ['model', 'default-model'].find((k) => frontmatter.split('\n').some((l) => l.startsWith(`${k}:`)));
  if (!key) return 'inherit';
  const alias = readField(name, frontmatter, key);
  if (!Object.hasOwn(ANTIGRAVITY_TIER, alias)) throw new Error(`${name}: model "${alias}" has no Antigravity model tier`);
  return ANTIGRAVITY_TIER[alias];
}

export function renderAntigravityAgent(name, text) {
  const { frontmatter, body } = splitForAntigravity(ANTIGRAVITY_AGENT_SUBSTITUTIONS, 'Antigravity agent substitution', name, text);
  const description = readField(name, frontmatter, 'description');
  const tools = mapTools(name, readField(name, frontmatter, 'tools'), ANTIGRAVITY_TOOL, 'Antigravity tool mapping');
  return `---\nname: ${AGENT_NAME_PREFIX}${name}\ndescription: ${JSON.stringify(description)}\ntools: [${tools.join(', ')}]\nmodel: ${antigravityTier(name, frontmatter)}\n---\n\n${ANTIGRAVITY_AGENT_PREAMBLE}\n\n${body.replace(/^\n+/, '')}`;
}

// BUG-118: a --codex install writes the project rules to AGENTS.md, the file Codex reads, so a
// Codex skill names that file. Every CLAUDE.md a command names is the project's rules file.
const forCodex = (text) => text.replace(/CLAUDE\.md/g, 'AGENTS.md');

// FEAT-089: the Codex form of `Agent({ subagent_type, description, prompt })`. Without agent_type Codex runs the
// default agent, which no guard confines, and without fork_turns "none" the agent inherits the whole conversation.
// A failed spawn is shown, never retried another way, so a role is never replaced by the main session.
function codexDispatch(role, task) {
  return `Call \`spawn_agent\` with \`agent_type\` set to \`"${AGENT_NAME_PREFIX}${role}"\`, \`fork_turns\` set to \`"none"\`, \`task_name\` set to \`"${task}"\` and the brief as \`message\`. Running this skill is the user's request to spawn that agent: spawn it, and never without that \`agent_type\`, which is what confines it. Wait for its report. If \`spawn_agent\` fails, for example with \`unknown agent_type\`, show its answer as it is and never retry it another way.`;
}

// The dispatch step as the Claude Code commands write it.
const claudeDispatch = (role, description, lead) => `${lead}\`Agent({ subagent_type: "${role}", description: "${description}", prompt })\`.`;

// Codex accepts only lowercase letters, digits and underscores in a task name, and the dispatch forbids a retry.
function dispatchEntry(role, description, lead = 'Dispatch ') {
  return [claudeDispatch(role, description, lead), codexDispatch(role, description.toLowerCase().replace(/ /g, '_'))];
}

// Shared by the harnesses whose shell on Windows is PowerShell.
const POWERSHELL_NOTE = `- **PowerShell.** The commands here are POSIX shell. Where your shell is PowerShell, never wrap one in \`bash -c\`: the nested quotes cut a value at its spaces and its \`>\` writes a file. Skip the \`S=\` line and run the script by its path, \`node .claude/scripts/orchestrate.mjs <verb> ...\`, with each flag value that is more than letters, digits and \`-\` in single quotes, an apostrophe inside doubled: \`--known-failure 'tests/x.test.js > suite'\`. PowerShell has no \`<\`, so hand back with \`cmd /c "node .claude/scripts/orchestrate.mjs handback <role> < <that file>"\`. If a value holds a double quote, or holds a space and ends in \`\\\`, which gains a stray \`"\`, do not run \`start\`: ask the owner for a value without it.`;

// FEAT-088: what a run needs to know about Codex, beside the dispatch itself. In its default sandbox `.git` is read-only
// and the network is off; widening either is the owner's choice, so each such step asks or stops.
const CODEX_RUN_NOTES = `## On Codex

- **Session.** The run binds to this Codex session (\`CODEX_SESSION_ID\`). Run every verb in the session that started it.
- **Commits.** \`.git\` is read-only in the default sandbox, and no step of a run commits. If the owner asks you to run \`git add\` or \`git commit\`, request approval for that command. If approvals are off or it is refused, name the command for the owner and stop.
- **Network.** \`start --ticket\` and \`ticket.mjs writeback\` call GitHub, so request approval for that one command. If approvals are off or it is refused, report it and stop; never ask the owner to turn network access on for the sandbox. With the network off, \`start\` records the dependency scan as \`not covered for no network access in the Codex sandbox\`: say so in the run header and in the report.
${POWERSHELL_NOTE}

## Resolve the script (D11)`;

const CODEX_RUN_DISPATCH = `Call \`spawn_agent\` with \`agent_type\` set to \`"${AGENT_NAME_PREFIX}<role>"\`, \`fork_turns\` set to \`"none"\`, \`task_name\` set to the role in lowercase letters, digits and underscores (\`spec\`, \`code_1\`, \`test_writer_2\`, \`define_review_1\`) and the brief below as \`message\`. Running this skill is the user's request to spawn that agent: spawn it, and never without that \`agent_type\`, which is what confines it. If \`spawn_agent\` fails, for example with \`unknown agent_type\`, show its answer as it is, dispatch nothing further and stop; never do the role's work in this session. Dispatch one agent at a time, never in parallel (D8). **Model (FEAT-053).** Pass no model, also when \`install\` prints a last line \`model: <alias>\`: those aliases name models Codex does not have, so every role runs on this session's model. When the start line has \`role models:\`, tell the owner it has no effect here, and say so in the report.`;

// Each entry replaces a step the Codex install cannot run, and a miss throws so a source edit cannot ship it.
export const CODEX_SUBSTITUTIONS = {
  'cc-debug': [
    [
      "Before doing anything else, invoke both skills in order:\n\n```\nSkill({ skill: \"subagent-driven-development\", args: \"$ARGUMENTS\" })\nSkill({ skill: \"critical-review\" })\n```\n\n`subagent-driven-development` delegates investigation to sub-agents (grep + git log — no inline file reads). `critical-review` Phase 2 RESILIENCE check then runs on the proposed fix before it is applied — confirm the fix doesn't introduce a silent failure or new boundary condition. The fix must pass Phase 3 self-correction before being committed. End with `[VALIDATION]`.",
      "Before doing anything else, investigate in a sub-agent, if your harness offers one, or in this session, with grep and git log and no inline file reads. Then load the `conductor-critical-review` skill: its Phase 2 RESILIENCE check runs on the proposed fix before it is applied — confirm the fix doesn't introduce a silent failure or new boundary condition. The fix must pass Phase 3 self-correction before being committed. End with `[VALIDATION]`.",
    ],
  ],
  'cc-docs': [
    dispatchEntry('docs', 'reconcile docs'),
  ],
  'cc-orchestrate': [
    ['You move work only through `orchestrate.mjs` and the `Agent` tool.', 'You move work only through `orchestrate.mjs` and `spawn_agent`.'],
    ['## Resolve the script (D11)', CODEX_RUN_NOTES],
    ['fresh Agent dispatches over review files, no SendMessage; it needs no launch settings', 'fresh agent dispatches over review files, no messages; it needs no launch settings'],
    ["Use the `Agent` tool with `subagent_type: <role>` and the brief below. Dispatch one agent at a time, never in parallel (D8). **Model (FEAT-053).** When `install` printed a last line `model: <alias>`, pass that alias as the `Agent` call's `model` parameter; on `model: inherit`, or when `install` printed no `model:` line, pass no `model`. Take the model from that line only: never choose a model yourself, and never retry a failed dispatch on another one.", CODEX_RUN_DISPATCH],
    ["Write the agent's **delivered `SubagentHandback` report** with the Write tool, verbatim, to `.conductor/handback/<role>.txt`. That is the one report the binary delivered, never a later message.", "Write the agent's **final report** with the Write tool, verbatim, to `.conductor/handback/<role>.txt`. That is the one report the agent delivered when it finished, never a later message."],
    ['Dispatch a fresh `define-review` agent with the `Agent` tool and the reviewer brief below.', 'Dispatch a fresh `define-review` agent as step 2.4 says, with the reviewer brief below.'],
    ['dispatch a fresh `<role>` agent with the `Agent` tool and the revision brief below,', 'dispatch a fresh `<role>` agent as step 2.4 says, with the revision brief below,'],
    // A role on Codex reads one named file at a time and cannot search, so the orchestrator finds the entry.
    ['otherwise the backlog entry for <ITEM>, found with Grep; plan:', 'otherwise the backlog entry for <ITEM>, as the file and line range you found; plan:'],
    ['~/.claude/skills/critical-review/SKILL.md', '.agents/skills/conductor-critical-review/SKILL.md'],
    ['in the writing-plans format: `### Task N` headings', 'in this format: `### Task N` headings'],
  ],
  // FEAT-087: the reader's --codex mode reads Codex's session files instead of Claude Code's logs.
  'cc-metrics': [
    [
      "This command reads Claude Code's local session logs for this project",
      "This skill reads Codex's local session files (`$CODEX_HOME/sessions`, by default `~/.codex/sessions`) for the sessions started in this project or a folder inside it,",
    ],
    [
      "node \"$M\" '$ARGUMENTS'",
      "node \"$M\" --codex '$ARGUMENTS'",
    ],
    [
      "From a git worktree, the project's logs live under the main checkout's directory; pass it with `--dir`.",
      "`--dir <folder>` reads the session files under another folder instead of `$CODEX_HOME/sessions`.",
    ],
  ],
  'cc-plan': [
    [
      "Before doing anything else, invoke both skills in order:\n\n```\nSkill({ skill: \"writing-plans\", args: \"$ARGUMENTS\" })\nSkill({ skill: \"critical-review\" })\n```\n\n`writing-plans` structures the format and sequencing strategy. `critical-review` Phase 1 then runs the Pre-Flight Analysis on the implementation approach — surface failure points and boundary conditions before committing to an ordered step list. Do not generate steps until both have completed.",
      "Before doing anything else, structure the plan's format and sequencing strategy in this session. Then load the `conductor-critical-review` skill: its Phase 1 runs the Pre-Flight Analysis on the implementation approach — surface failure points and boundary conditions before committing to an ordered step list. Do not generate steps until both have completed.",
    ],
    dispatchEntry('plan', 'write plan'),
  ],
  'cc-refactor': [
    [
      "Invoke both skills before doing anything else:\n\n```\nSkill({ skill: \"code-simplifier\", args: \"$ARGUMENTS\" })\nSkill({ skill: \"subagent-driven-development\", args: \"$ARGUMENTS\" })\n```\n\n`code-simplifier` defines the refactoring rules to apply. `subagent-driven-development` governs how to delegate each step to sub-agents — one per change, keeping the main context clean.",
      "Before doing anything else, load the `conductor-code-simplifier` skill: it defines the refactoring rules to apply. Make each change as its own step, one change at a time, in a sub-agent, if your harness offers one, or in this session, keeping the main context clean.",
    ],
  ],
  'cc-release': [
    dispatchEntry('release', 'prepare release'),
  ],
  'cc-resume': [
    [
      "in a fresh Claude Code session",
      "in a fresh session",
    ],
  ],
  'cc-review': [
    dispatchEntry('audit', 'audit review'),
    [
      "Before doing anything else, invoke both skills in order:\n\n```\nSkill({ skill: \"subagent-driven-development\", args: \"$ARGUMENTS\" })\nSkill({ skill: \"critical-review\" })\n```\n\n`subagent-driven-development` spawns one `Explore` sub-agent per review layer (Critical / Important / Suggestions) — each returns findings, the main context aggregates only. `critical-review` then runs Phases 2–4: Adversarial Review (RESILIENCE / EFFICIENCY / FRICTION checks), Self-Correction Loop for any weakness found, and the mandatory `[VALIDATION]` section at the end.",
      "Before doing anything else, review each layer (Critical / Important / Suggestions) in a sub-agent, if your harness offers one, or in this session — each returns findings, the main context aggregates only. Then load the `conductor-critical-review` skill: it runs Phases 2–4: Adversarial Review (RESILIENCE / EFFICIENCY / FRICTION checks), Self-Correction Loop for any weakness found, and the mandatory `[VALIDATION]` section at the end.",
    ],
  ],
  'cc-spec': [
    [
      "Before doing anything else, invoke both skills in order:\n\n```\nSkill({ skill: \"brainstorming\", args: \"$ARGUMENTS\" })\nSkill({ skill: \"critical-review\" })\n```\n\n`brainstorming` explores the problem space and surfaces unknowns. `critical-review` Phase 1 then runs the Pre-Flight Analysis (Happy Path / Failure Points / Boundary Conditions) on the proposed solution before the spec is written. Do not write the spec until both have completed.",
      "Before doing anything else, explore the problem space and surface unknowns in this session. Then load the `conductor-critical-review` skill: its Phase 1 runs the Pre-Flight Analysis (Happy Path / Failure Points / Boundary Conditions) on the proposed solution before the spec is written. Do not write the spec until both have completed.",
    ],
    dispatchEntry('analyst', 'write requirements'),
    dispatchEntry('ux', 'UX constraints'),
    dispatchEntry('spec', 'write spec'),
  ],
  'cc-test': [
    dispatchEntry('qa', 'run the suite', ''),
    [
      "Before doing anything else, invoke the `subagent-driven-development` Superpowers skill:\n\n```\nSkill({ skill: \"subagent-driven-development\", args: \"$ARGUMENTS\" })\n```\n\nDelegate coverage analysis to an `Explore` sub-agent. Delegate each test file to a separate sub-agent. The main context receives summaries and final file paths only.",
      "Before doing anything else, run the coverage analysis in a sub-agent, if your harness offers one, or in this session. Write each test file in a separate sub-agent, if your harness offers one, or in this session. The main context receives summaries and final file paths only.",
    ],
  ],
};

function applySubstitutions(table, label, name, text) {
  let result = text;
  (table[name] ?? []).forEach(([from, to], index) => {
    const count = result.split(from).length - 1;
    if (count !== 1) throw new Error(`${name}: ${label} ${index + 1} matched ${count} times, expected 1`);
    result = result.replace(from, () => to);
  });
  return result;
}

// FEAT-099: what a run needs to know about agy. The adapter blocks invoke_subagent with an argument it does not know, so
// a model on the dispatch would stop the run.
const ANTIGRAVITY_RUN_NOTES = `## On Antigravity CLI

- **Session.** The run binds to this agy conversation (\`ANTIGRAVITY_ROOT_CONVERSATION_ID\`). Run every verb in the conversation that started it.
- **Model.** Pass no model on a dispatch, also when \`install\` prints a last line \`model: <alias>\`: those aliases name models agy does not have, and the guard blocks a dispatch that carries one. Each role's agent file sets its model tier. When the start line has \`role models:\`, tell the owner it has no effect here and that \`antigravity.roleModels\` in \`.claude/conductor.json\` sets the tiers at the next install, and say so in the report.
- **Report.** A role's report is the message it sends you when it finishes.
${POWERSHELL_NOTE}

## Resolve the script (D11)`;

const applyCodexSubstitutions = (name, text) => applySubstitutions(CODEX_SUBSTITUTIONS, 'Codex substitution', name, text);

function skillSentence(description) {
  return description.endsWith('.') ? description : `${description}.`;
}

export function renderCodexSkill(name, text) {
  const { frontmatter, body } = splitSource(name, applyCodexSubstitutions(name, normalizeSource(text)));
  const skillDescription = `${skillSentence(readField(name, frontmatter, 'description'))} Use when the user asks for /${name} or ${name}.`;
  return forCodex(`---\nname: ${name}\ndescription: ${JSON.stringify(skillDescription)}\n---\n\n${CODEX_PREAMBLE}\n\n${body}`);
}

// FEAT-089: a Codex agent file cannot set its own tools, sandbox or approval policy, so the preamble says what each
// Claude Code tool means there and that the guard denies the rest. Read is one plain shell read.
export const CODEX_AGENT_PREAMBLE = '> code-conductor: on Codex, Read means one plain read of one file inside the project through your shell: cat <file>, cat -n <file>, head [-n N] <file>, tail [-n N] <file> or sed -n \'A,Bp\' <file>, or Get-Content <file> with -TotalCount, -Head, -First, -Tail or -Last N, and at most 150 lines at a time of a longer file. Grep and Glob have no Codex counterpart: work from the paths your brief, your envelope and the plan name. Edit and Write mean apply_patch. Bash means your shell, for a role that lists it, and runs only the commands your brief names. The guard denies anything else, another tool or an agent dispatch included.';

// The agents whose text names a Claude model or a Claude Code path, or is not true on Codex. Applied to the whole source, each entry matching once.
export const CODEX_AGENT_SUBSTITUTIONS = {
  // FEAT-086: omitClaudeMd has no Codex counterpart, so a spawned agent receives the project's AGENTS.md.
  audit: [[': no CLAUDE.md is loaded into your context.', ". The project's AGENTS.md is also loaded into your context."]],
  // FEAT-086: forCodex would turn this path into project-template/AGENTS.md, which does not exist.
  docs: [['In `project-template/CLAUDE.md`, edit only', 'In the rules template under `project-template/`, edit only']],
  'define-review': [['~/.claude/skills/critical-review/SKILL.md', '.agents/skills/conductor-critical-review/SKILL.md']],
  proxy: [
    ['Reads one raw developer request on the fast model,', 'Reads one raw developer request in its own context,'],
    ['You run on the fast model so the core model reads only clean, structured work.', "You run in your own context, on the session's model, so the core model reads only clean, structured work."],
  ],
};

// A step whose Codex text holds on agy too: the one Codex entry whose source text contains `anchor`. Not finding exactly
// one throws, so an edit of a Codex table cannot drop an agy step unseen.
function codexEntry(table, name, anchor) {
  const found = table[name].filter(([from]) => from.includes(anchor));
  if (found.length !== 1) throw new Error(`${name}: ${found.length} Codex entries contain "${anchor}", expected 1`);
  return found[0];
}

const skillStep = (name) => codexEntry(CODEX_SUBSTITUTIONS, name, 'Skill({');
const orchestrateStep = (anchor) => codexEntry(CODEX_SUBSTITUTIONS, 'cc-orchestrate', anchor);

// FEAT-095: TypeName is what confines the agent, since the guard reads the role from it, and the guard blocks any Model
// but inherit. A failed dispatch is shown, never retried another way, so a role is never replaced by the main conversation.
function antigravityDispatch(role, description, lead = 'Dispatch ') {
  return [claudeDispatch(role, description, lead), `Call \`invoke_subagent\` with \`TypeName\` set to \`${AGENT_NAME_PREFIX}${role}\`, \`Role\` set to \`${description}\` and the brief as \`Prompt\`, and pass no \`Model\`. Never call it without that \`TypeName\`, which is what confines the agent. Wait for its report, the message it sends when it finishes. If the call fails or is blocked, show its answer as it is and never retry it another way.`];
}

const ANTIGRAVITY_RUN_DISPATCH = `Call \`invoke_subagent\` with \`TypeName\` set to \`${AGENT_NAME_PREFIX}<role>\`, \`Role\` set to the role's name and the brief below as \`Prompt\`. Never call it without that \`TypeName\`, which is what confines the agent. If the call fails or is blocked, show its answer as it is, dispatch nothing further and stop; never do the role's work in this conversation. Dispatch one agent at a time, never in parallel (D8). **Model (FEAT-053).** Pass no \`Model\`, also when \`install\` prints a last line \`model: <alias>\`.`;

// The bounded read of project.md that cc-implement and cc-plan open with. agy reads a line range, not an offset and a limit.
const memoryRead = (lead, agyLead) => [
  `${lead}Read \`.claude/memory/project.md\` with \`limit: 60\` and stop at its \`<!-- end current state -->\` line: that \`## Current State\` digest is the bounded summary. For detail, Grep \`project.md\` with \`-n\` for the heading its \`Active spec:\` or \`Last checkpoint:\` line names, then Read that entry with \`offset\` and \`limit: 60\`. If the file has no \`## Current State\` section, Read it with \`limit: 40\` instead, then Grep \`^## (Spec|Checkpoint)\` with \`-n\` and Read the last match of each with \`offset\` and \`limit: 60\`.`,
  `${agyLead} lines 1 to 60 of \`.claude/memory/project.md\` and stop at its \`<!-- end current state -->\` line: that \`## Current State\` digest is the bounded summary. For detail, search \`project.md\` with \`grep\` for the heading its \`Active spec:\` or \`Last checkpoint:\` line names, then read the 60 lines that start there. If the file has no \`## Current State\` section, read its lines 1 to 40 instead, then search it with \`grep\` for \`^## (Spec|Checkpoint)\` and read the 60 lines that start at the last match of each.`,
];

// FEAT-095: each entry replaces a step agy cannot run as written, and a miss throws. ANTIGRAVITY_NAMES below rewrites the
// plain tool names.
export const ANTIGRAVITY_SUBSTITUTIONS = {
  'cc-checkpoint': [
    ['read with a `limit` instead of the whole file', 'read by line range instead of the whole file'],
    ['in one Edit. It inserts', 'in one `edit_file` call. It inserts'],
    ['one Edit per bullet', 'one `edit_file` call per bullet'],
    ['in its own Edit.', 'in its own `edit_file` call.'],
  ],
  'cc-debug': [skillStep('cc-debug')],
  'cc-docs': [antigravityDispatch('docs', 'reconcile docs')],
  'cc-implement': [
    memoryRead('Before starting any task, ', 'Before starting any task, read'),
    ['Take the Read result verbatim;', 'Take the line `read_file` returned verbatim;'],
    // The search server has no offset, stops at 200 matches and cuts a line at 300 characters.
    [
      '- `head_limit: 20`\n- `offset`: total results examined so far in this scan loop (starts at 0)\n\n**Fallback**: if `offset` is unsupported, replace the loop with a single `head_limit: 200` Grep.',
      '\nOne call returns at most 200 matches, as `file:line:text` with the text cut at 300 characters. Evaluate them in order; there is no second page.',
    ],
    ['skip; advance offset and re-run Grep', 'skip to the next match'],
    [
      '**Scan loop cap**: 10 Grep iterations maximum (<=200 tasks). If the cap is reached with no eligible task, halt',
      '**Scan cap**: 200 matches. If there are matches and none is eligible, halt',
    ],
    [
      'If Grep returns no `[ ]` matches and `offset = 0`: output a completion summary and stop. If Grep returns no `[ ]` matches and `offset > 0`: halt with `SCAN_LIMIT_EXCEEDED`; all pending tasks are blocked (do not output a completion summary).',
      "If the search returns no `[ ]` match, confirm it, because the search server skips a plan that git ignores: run `git grep --no-index -nE '\\[ \\] \\[T-[0-9]{3}' -- <plan file>` with `run_command`. If it prints nothing and exits 1, output a completion summary and stop. If it prints tasks, git ignores the plan: use them as the batch, and run every later search of this ritual on the plan that way. On any other exit, halt and report it (do not output a completion summary).",
    ],
    ['`Read` the active plan file with `offset: N-1, limit: 1` (N = 1-based line number from Step 1).', 'Read line N of the active plan file: `read_file` with `StartLine` and `EndLine` set to N (N = 1-based line number from Step 1).'],
    ['to both the Read result and the Grep match:', 'to both the line `read_file` returned and the match (when the match was cut, compare only the part it holds):'],
    ['proceed to Step 3 using the Read result for', 'proceed to Step 3 using the line `read_file` returned for'],
    ['`Read` the matched line (`offset: N-1, limit: 1`) → construct `old_string` from the Read result verbatim', 'read the matched line with `read_file` (`StartLine` and `EndLine` set to its number) → construct `Target` from the line it returned verbatim'],
    ['Post-flip Edit no-match (unexpected', 'Post-flip `edit_file` finds no match (unexpected'],
    ['| Pre-flip Edit no-match < 3 (same task) |', '| Pre-flip `edit_file` finds no match, < 3 times (same task) |'],
    ['| Pre-flip Edit no-match >= 3 (same task) |', '| Pre-flip `edit_file` finds no match, >= 3 times (same task) |'],
    ['| Post-flip Edit no-match |', '| Post-flip `edit_file` finds no match |'],
    ['Step 1 returned no `[ ]` match at `offset = 0`, so', 'Step 1 found and confirmed no `[ ]` match, so'],
  ],
  'cc-init': [
    ['It is loaded by `node` through the PreToolUse command in `.claude/settings.json`, so', 'The guard adapter that `.agents/hooks.json` wires runs it with `node`, so'],
  ],
  // The reader has no agy mode, so the workflow says whose spend the report holds.
  'cc-metrics': [
    ["This command reads Claude Code's local session logs for this project and prints one compact report.", 'This command prints one compact report of the sessions Claude Code ran in this project, from their local logs. It does not count agy conversations: say so when you relay the report.'],
  ],
  'cc-orchestrate': [
    ['You move work only through `orchestrate.mjs` and the `Agent` tool.', 'You move work only through `orchestrate.mjs` and `invoke_subagent`.'],
    ['Bash is outside Guard 6, as', 'The shell, `run_command`, is outside Guard 6, as'],
    ['## Resolve the script (D11)', ANTIGRAVITY_RUN_NOTES],
    ['Begin every Bash call that', 'Begin every `run_command` call that'],
    orchestrateStep('no SendMessage'),
    [orchestrateStep('`subagent_type: <role>`')[0], ANTIGRAVITY_RUN_DISPATCH],
    orchestrateStep('SubagentHandback'),
    orchestrateStep('Dispatch a fresh `define-review` agent'),
    orchestrateStep('dispatch a fresh `<role>` agent'),
    ['| CR | critical-review Phase 1:', '| CR | conductor-critical-review Phase 1:'],
    ['| critical-review Phase 1 per task:', '| conductor-critical-review Phase 1 per task:'],
    orchestrateStep('~/.claude/skills/critical-review/SKILL.md'),
    orchestrateStep('writing-plans format'),
  ],
  'cc-plan': [
    skillStep('cc-plan'),
    memoryRead('before doing anything else. ', 'before doing anything else. Read'),
    antigravityDispatch('plan', 'write plan'),
  ],
  'cc-refactor': [skillStep('cc-refactor')],
  'cc-release': [antigravityDispatch('release', 'prepare release')],
  'cc-resume': [
    codexEntry(CODEX_SUBSTITUTIONS, 'cc-resume', 'Claude Code'),
    ['Read `.claude/memory/project.md` with `limit: 60` and stop', 'Read lines 1 to 60 of `.claude/memory/project.md` and stop'],
    ['Grep that heading with `-n` and Read the entry with `offset` and `limit: 60`', 'search for that heading with `grep` and read the 60 lines that start there'],
    [
      'Read it with `limit: 40` instead, then Grep `^## (Spec|Checkpoint)` with `-n`, Read the last `## Checkpoint` match with `offset` and `limit: 60` for its 3 bullets,',
      'read its lines 1 to 40 instead, then search it with `grep` for `^## (Spec|Checkpoint)`, read the 60 lines that start at the last `## Checkpoint` match for its 3 bullets,',
    ],
    ['\n- `output_mode`: `content`', ''],
  ],
  'cc-review': [antigravityDispatch('audit', 'audit review'), skillStep('cc-review')],
  'cc-spec': [
    skillStep('cc-spec'),
    ['(`offset` omitted, `limit: 30`)', '(`StartLine` 1, `EndLine` 30)'],
    antigravityDispatch('analyst', 'write requirements'),
    antigravityDispatch('ux', 'UX constraints'),
    antigravityDispatch('spec', 'write spec'),
    ['in one Edit. If the section', 'in one `edit_file` call. If the section'],
  ],
  'cc-test': [antigravityDispatch('qa', 'run the suite', ''), skillStep('cc-test')],
};

// The plugin agents' own steps that name a Claude Code skill or path.
export const ANTIGRAVITY_AGENT_SUBSTITUTIONS = {
  'define-review': [codexEntry(CODEX_AGENT_SUBSTITUTIONS, 'define-review', '~/.claude/skills/')],
  plan: [['Use the writing-plans format, because', 'Use this format, because']],
};

// The plain tool and argument names, in the forms that cannot be an English verb ("Read, Grep or Glob" included). A verb-like form, such as "in one
// Edit", needs an entry above; tests/installer/antigravity-tool-names.test.js fails on any that is left.
const ANTIGRAVITY_NAMES = { ...ANTIGRAVITY_TOOL, Grep: 'grep', Glob: 'glob', old_string: 'Target', new_string: 'Replacement' };
const CLAUDE_NAME = /\bthe (Read|Write|Edit|Bash) tool\b|`(Read|Write|Edit|Bash|Grep|Glob|old_string|new_string)`|\b(Grep|Glob|Read(?=, Grep\b))\b/g;
const forAntigravity = (text) => text.replace(CLAUDE_NAME, (_, tool, code, word) => `\`${ANTIGRAVITY_NAMES[tool ?? code ?? word]}\``);

// Only the body is renamed: an agent's frontmatter lists the Claude Code tools mapTools reads.
function splitForAntigravity(table, label, name, text) {
  const { frontmatter, body } = splitSource(name, applySubstitutions(table, label, name, normalizeSource(text)));
  return { frontmatter, body: forAntigravity(body) };
}

export function renderWorkflow(name, text) {
  const { frontmatter, body } = splitForAntigravity(ANTIGRAVITY_SUBSTITUTIONS, 'Antigravity substitution', name, text);
  return `---\ndescription: ${JSON.stringify(readField(name, frontmatter, 'description'))}\n---\n\n${WORKFLOW_PREAMBLE}\n\n${body}`;
}

// A TOML basic string: a control character other than newline and tab has no safe form, so it throws.
function tomlText(name, text) {
  const control = /[\u0000-\u0008\u000B-\u001F\u007F]/.exec(text);
  if (control) throw new Error(`${name}: control character U+${control[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')} cannot be rendered in a Codex agent`);
  return text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

// Three keys and no model, sandbox or approval: the agent runs on the session's model under the session's policy.
export function renderCodexAgent(name, text) {
  const { frontmatter, body } = splitSource(name, applySubstitutions(CODEX_AGENT_SUBSTITUTIONS, 'Codex agent substitution', name, normalizeSource(text)));
  const description = tomlText(name, forCodex(readField(name, frontmatter, 'description')));
  const instructions = tomlText(name, `${CODEX_AGENT_PREAMBLE}\n\n${forCodex(body.replace(/^\n+/, ''))}`);
  return `name = "${AGENT_NAME_PREFIX}${name}"\ndescription = "${description}"\ndeveloper_instructions = """\n${instructions}"""\n`;
}

// A bundled skill keeps its body; only the name gains the prefix and the type line goes.
export function renderBundledSkill(file, text) {
  const { frontmatter, body } = splitSource(file, text);
  const name = readField(file, frontmatter, 'name');
  const description = readField(file, frontmatter, 'description');
  return `---\nname: ${AGENT_NAME_PREFIX}${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${body.replace(/^\n+/, '')}`;
}

// JSON string quoting is valid YAML double-quoted scalar syntax, so any description stays parseable.
export function renderCommand(name, text) {
  const { frontmatter, body: sourceBody } = splitSource(name, text);
  const description = readField(name, frontmatter, 'description');
  const header = `---\ndescription: ${JSON.stringify(description)}\n---\n`;
  return {
    workflow: renderWorkflow(name, text),
    skill: renderCodexSkill(name, text),
    opencode: `${header}\n${OPENCODE_PREAMBLE}\n\n${neutralizeForOpencode(sourceBody)}`,
  };
}

export function renderAll(repoRoot) {
  const out = new Map();
  for (const dir of SOURCE_DIRS) {
    for (const file of readdirSync(join(repoRoot, dir)).filter((f) => /^cc-.*\.md$/.test(f)).sort()) {
      const name = file.slice(0, -3);
      const { workflow, skill, opencode } = renderCommand(name, readFileSync(join(repoRoot, dir, file), 'utf8'));
      out.set(`.agents/workflows/${name}.md`, workflow);
      if (!CODEX_EXCLUDED.includes(name)) out.set(`.agents/skills/${name}/SKILL.md`, skill);
      out.set(`.opencode/command/${name}.md`, opencode);
    }
  }
  for (const skill of CODEX_BUNDLED_SKILLS) {
    const file = `${BUNDLED_SKILL_DIR}/${skill}/SKILL.md`;
    out.set(`.agents/skills/${AGENT_NAME_PREFIX}${skill}/SKILL.md`, renderBundledSkill(file, readFileSync(join(repoRoot, file), 'utf8')));
  }
  for (const file of readdirSync(join(repoRoot, AGENT_SOURCE_DIR)).filter((f) => f.endsWith('.md')).sort()) {
    const name = file.slice(0, -3);
    const source = readFileSync(join(repoRoot, AGENT_SOURCE_DIR, file), 'utf8');
    out.set(`.opencode/agent/${OPENCODE_AGENT_PREFIX}${name}.md`, renderAgent(name, source));
    out.set(`${ANTIGRAVITY_PLUGIN_DIR}/agents/${AGENT_NAME_PREFIX}${name}.md`, renderAntigravityAgent(name, source));
    out.set(`.codex/agents/${AGENT_NAME_PREFIX}${name}.toml`, renderCodexAgent(name, source));
  }
  return out;
}

// cc-* renders present under project-template/ that renderAll no longer produces.
export function staleRenders(repoRoot, rendered) {
  const template = join(repoRoot, 'project-template');
  const stale = [];
  const renderDirs = [['.agents/workflows', 'cc-'], ['.opencode/command', 'cc-'], ['.opencode/agent', OPENCODE_AGENT_PREFIX], [`${ANTIGRAVITY_PLUGIN_DIR}/agents`, AGENT_NAME_PREFIX], ['.codex/agents', AGENT_NAME_PREFIX]];
  for (const [dir, prefix] of renderDirs) {
    const abs = join(template, dir);
    if (!existsSync(abs)) continue;
    for (const f of readdirSync(abs)) if (f.startsWith(prefix) && !rendered.has(`${dir}/${f}`)) stale.push(`${dir}/${f}`);
  }
  const skills = join(template, '.agents', 'skills');
  if (existsSync(skills)) {
    for (const d of readdirSync(skills)) if ((d.startsWith('cc-') || d.startsWith(AGENT_NAME_PREFIX)) && !rendered.has(`.agents/skills/${d}/SKILL.md`)) stale.push(`.agents/skills/${d}`);
  }
  return stale;
}

function writeAll(repoRoot) {
  const rendered = renderAll(repoRoot);
  for (const rel of staleRenders(repoRoot, rendered)) rmSync(join(repoRoot, 'project-template', rel), { recursive: true, force: true });
  for (const [rel, text] of rendered) {
    const target = join(repoRoot, 'project-template', rel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return rendered.size;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv[2] !== '--write') {
    process.stderr.write('usage: node lib/installer/harness-commands.mjs --write\n');
    process.exit(2);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  process.stdout.write(`rendered ${writeAll(root)} files\n`);
}
